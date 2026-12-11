import { load } from 'cheerio';
import { getPage } from './http.js';
import { normalize, parsePrice, safeUrl } from './schema.js';
import { tokens } from './k24.js';
import { extractHardware } from './hardware.js';
import { createPartPricer, partQuality, parsePartResults, pickPart } from './repairParts.js';

// Spare parts for laptop repairs. Three shops allow automated reading:
// - Notebook díly (notebookdily.cz): keyboards, DC connectors and hinges named by model ("Klávesnice pro LENOVO
//   IDEAPAD 700-15ISK"). Its search is closed to robots and category lists are drawn by script, but the site map
//   lists every product; robots.txt asks for 5 s between requests.
// - BatteryShop (batteryshop.cz): batteries found by model; only compatible ones (T6 Power), never originals.
// - Mobilní díly: MacBook parts named by the A-number ("Baterie A2389 pro MacBook Air A2337").
// Displays of other laptops are not sold by model (a panel fits by size and connector), so they stay estimated.
const notebookDily = 'https://www.notebookdily.cz';
const batteryShop = 'https://www.batteryshop.cz';
const mobilniDily = 'https://www.mobilnidily.cz';

// Defect id → how to recognise its part in a product name.
export const laptopParts = {
  display: { is: /\b(?:lcd|displej\w*|display|matrice)\b/, not: /\b(?:kabel\w*|flex|kryt\w*|ramec\w*|panty|pant|zaves\w*|lepen\w*|lepic\w*|folie|ochrann\w*|sklo|kryci|pruh)\b/ },
  battery: { is: /\bbateri\w*\b/, not: /\b(?:cmos|rtc|bios|kabel\w*|flex|lepen\w*|lepic\w*|konektor\w*|kryt\w*)\b/ },
  keyboard: { is: /\bklavesnic\w*\b/, not: /\b(?:prelepk\w*|folie|ochrann\w*|kabel\w*|flex|samolepk\w*|palmrest|vrchni kryt)\b/ },
  // "DC konektor + kabel", "Konektor USB-C (nabíjecí) Flex".
  charging: { is: /\b(?:dc[ -]konektor\w*|napajeci konektor\w*|konektor usb-?c \(nabijeci\)|nabijeci konektor\w*|magsafe)/, not: /\b(?:adapter\w*|nabijecka|zdroj\w*|autoadapter)\b/ },
  chassis: { is: /\b(?:panty|pant|zavesy?)\b/, not: /\bkolejnick\w*\b/ },
};
const names = { display: 'Displej', battery: 'Baterie', keyboard: 'Klávesnice', charging: 'Napájecí konektor', chassis: 'Panty' };
export const laptopPartNames = names;

// Model lines a laptop name starts with; the words after it are the model itself ("ThinkPad T480" → t480).
const families = new Set(['thinkpad', 'ideapad', 'thinkbook', 'yoga', 'legion', 'probook', 'elitebook', 'pavilion', 'envy', 'omen', 'victus', 'zbook', 'latitude', 'inspiron', 'vostro', 'xps', 'precision', 'aspire', 'nitro', 'predator', 'swift', 'travelmate', 'extensa', 'zenbook', 'vivobook', 'rog', 'tuf', 'expertbook', 'satellite', 'tecra', 'portege', 'dynabook', 'lifebook', 'surface', 'thin', 'gaming', 'notebook', 'laptop']);
const familyLabel = { thinkpad: 'ThinkPad', ideapad: 'IdeaPad', thinkbook: 'ThinkBook', probook: 'ProBook', elitebook: 'EliteBook', zbook: 'ZBook', latitude: 'Latitude', inspiron: 'Inspiron', vostro: 'Vostro', xps: 'XPS', aspire: 'Aspire', nitro: 'Nitro', zenbook: 'ZenBook', vivobook: 'VivoBook', satellite: 'Satellite', lifebook: 'LifeBook', pavilion: 'Pavilion', envy: 'Envy', omen: 'Omen', victus: 'Victus', legion: 'Legion', yoga: 'Yoga', travelmate: 'TravelMate', swift: 'Swift', predator: 'Predator' };

// MacBooks are named by their A-number in parts; a listing often gives only the chip and size instead.
const macModels = [
  ['air', 'm1', null, ['a2337']], ['air', 'm2', 15, ['a2941']], ['air', 'm2', null, ['a2681']], ['air', 'm3', 15, ['a3114']], ['air', 'm3', null, ['a3113']],
  ['air', 'm4', 15, ['a3241']], ['air', 'm4', null, ['a3240']], ['pro', 'm1', 13, ['a2338']], ['pro', 'm2', 13, ['a2338']], ['pro', 'm1', 14, ['a2442']], ['pro', 'm1', 16, ['a2485']],
  ['pro', 'm2', 14, ['a2779']], ['pro', 'm2', 16, ['a2780']], ['pro', 'm3', 14, ['a2918', 'a2992']], ['pro', 'm3', 16, ['a2991']], ['pro', 'm4', 14, ['a3112', 'a3185', 'a3401']], ['pro', 'm4', 16, ['a3186', 'a3403']],
];
const macCategory = {
  air: '/nahradni-dily-macbook-air/', pro13: '/nahradni-dily-macbook-pro-13/', pro14: '/macbook-pro-14/', pro15: '/nahradni-dily-macbook-pro-15/', pro16: '/macbook-pro-16/', mb12: '/nahradni-dily-macbook-12/',
};
const macOfA = Object.entries({
  air: ['a1369', 'a1370', 'a1465', 'a1466', 'a1932', 'a2179', 'a2337', 'a2681', 'a2941', 'a3113', 'a3114', 'a3240', 'a3241'],
  pro13: ['a1278', 'a1425', 'a1502', 'a1706', 'a1708', 'a1989', 'a2159', 'a2251', 'a2289', 'a2338'],
  pro14: ['a2442', 'a2779', 'a2918', 'a2992', 'a3112', 'a3185', 'a3401'], pro15: ['a1286', 'a1398', 'a1707', 'a1990'],
  pro16: ['a2141', 'a2485', 'a2780', 'a2991', 'a3186', 'a3403'], mb12: ['a1534'],
}).flatMap(([category, list]) => list.map(a => [a, category]));
const categoryOfA = new Map(macOfA);

function macbookModel(title, specs) {
  const t = normalize(title);
  let aNumbers = [...new Set(t.match(/\ba\d{4}\b/g) ?? [])].filter(a => categoryOfA.has(a));
  const type = /\bair\b/.test(t) ? 'air' : /\bpro\b/.test(t) ? 'pro' : /\bmacbook 12\b/.test(t) ? 'mb12' : null;
  const size = Number(/\b(1[2-6])(?:[.,]\d)?(?:\s*(?:"|''|”|palc\w*|inch\w*|in)\b|(?=\s|$))(?!\s*(?:gb|tb))/.exec(t.replace(/\b20\d\d\b/g, ''))?.[1]) || null;
  const chip = /\bm([1-6])\b/.exec(normalize(specs.cpu ?? '') || t)?.[0] ?? null;
  if (!aNumbers.length && type && chip) {
    const found = macModels.find(([ty, ch, sz]) => ty === type && ch === chip && (sz == null ? size == null || size === 13 : sz === size))
      ?? macModels.find(([ty, ch]) => ty === type && ch === chip);
    if (found) aNumbers = found[3];
  }
  if (!aNumbers.length) return null;
  return { kind: 'macbook', aNumbers, category: categoryOfA.get(aNumbers[0]), label: `MacBook ${aNumbers.map(a => a.toUpperCase()).join('/')}` };
}

// Which laptop a listing is: "Lenovo ThinkPad T480" → ThinkPad + [t480]; "HP ProBook 450 G5" → ProBook + [450, g5].
export function laptopModel(item) {
  const specs = item.specs ?? extractHardware(item);
  const title = item.title ?? '';
  if (specs.brand === 'APPLE' || /macbook/i.test(title)) return macbookModel(title, specs);
  let model = specs.model ? normalize(specs.model).replace(/\bgen\s*(\d+)\b/g, 'g$1') : null;
  // "Lenovo IdeaPad 700-15ISK", "Acer Aspire VN7-592G": a code with a dash names the model.
  if (!model) model = /\b[a-z]{0,4}\d{1,4}[a-z]{0,3}-\d{2,3}[a-z]{0,5}\b/.exec(normalize(title))?.[0] ?? null;
  if (!model) return null;
  const words = tokens(model);
  const family = words.find(w => families.has(w)) ?? [...tokens(title)].find(w => familyLabel[w]) ?? null;
  const core = words.filter(w => !families.has(w));
  // "Inspiron 15" or a bare "450" is a whole range, not one model.
  if (!core.length || (core.length === 1 && /^\d{1,3}$/.test(core[0]))) return null;
  const brand = { LENOVO: 'Lenovo', HP: 'HP', DELL: 'Dell', ACER: 'Acer', ASUS: 'Asus', MSI: 'MSI', TOSHIBA: 'Toshiba', FUJITSU: 'Fujitsu', SAMSUNG: 'Samsung' }[specs.brand] ?? null;
  // The shop search keeps the dash: "IdeaPad 700-15ISK".
  const coreText = model.split(/\s+/).filter(w => !families.has(w)).join(' ').toUpperCase();
  const label = [familyLabel[family] ?? brand, coreText].filter(Boolean).join(' ');
  return { kind: 'laptop', family, core, query: label, label };
}

// A product named for this laptop: its words hold the model in a row ("… T400 T500 …" holds t500) or its A-number.
export function namesLaptop(name, model) {
  const t = tokens(name);
  if (model.kind === 'macbook') return model.aNumbers.some(a => t.includes(a));
  for (let i = 0; i + model.core.length <= t.length; i++) if (model.core.every((w, j) => t[i + j] === w)) return true;
  return false;
}

export function needLaptopParts(item) {
  if (item.specs?.kind) return null;
  const model = laptopModel(item);
  return model ? { ...model, model: model.label, ids: Object.keys(laptopParts) } : null;
}

// Notebook díly product page: price and stock from its JSON-LD. The ".price" boxes on the page belong to the
// recommended products below; a sale shows ".price-new" in the product's own "Cena:" block.
export function parseNotebookDilyProduct(html, url) {
  const $ = load(html);
  let product = null;
  $('script[type="application/ld+json"]').each((_, e) => { try { const j = JSON.parse($(e).text()); if (j['@type'] === 'Product') product = j; } catch {} });
  const title = String(product?.name ?? $('h1').first().text()).replace(/\s+/g, ' ').trim();
  const offer = [product?.offers].flat().find(Boolean);
  const own = $('h2').filter((_, h) => /^\s*Cena:/.test($(h).text())).first();
  const priceCzk = parsePrice(own.find('.price-new').first().text()) ?? parsePrice(offer?.price) ?? parsePrice(own.text().replace(/^\s*Cena:/, ''));
  if (!title || !priceCzk) return null;
  const quality = partQuality(title);
  return { title, url, priceCzk, inStock: /InStock$/.test(offer?.availability ?? ''), source: 'Notebook díly', quality: quality.rank === 3 ? { rank: 3, label: 'kvalita neuvedena' } : quality };
}

// BatteryShop search results: each product carries its name, category and price incl. VAT in its order form.
export function parseBatteryShop(html, base) {
  const $ = load(html);
  return $('input[name=NameItem]').map((_, input) => {
    const form = $(input).closest('form');
    let box = form;
    for (let i = 0; i < 6 && !box.find('a[href*="/produkt/"]').length; i++) box = box.parent();
    const value = name => form.find(`input[name=${name}]`).attr('value');
    const url = safeUrl(box.find('a[href*="/produkt/"]').first().attr('href'), base, ['www.batteryshop.cz']);
    const priceCzk = Math.round(Number(value('PriceWDph')));
    if (!url || !/^Baterie do NOTEBOOKU/i.test(value('Category') ?? '') || !(priceCzk > 0)) return null;
    return { title: value('NameItem'), url, priceCzk, inStock: !/nen[ií] skladem|na objedn/i.test(box.text()), source: 'BatteryShop', quality: { rank: 3, label: 'kompatibilní' } };
  }).get().filter(Boolean);
}

// Reads every shop that may sell this laptop's parts; a shop that fails leaves the others.
export async function lookupLaptopParts(need, signal, dependencies = {}) {
  const page = dependencies.getPage ?? getPage;
  const pages = dependencies.pageCache ?? new Map();
  const read = url => {
    if (!pages.has(url)) pages.set(url, page(url, signal));
    return pages.get(url);
  };
  const products = [];
  let answered = 0, failed = 0;
  const attempt = async fn => { try { await fn(); answered++; } catch (error) { if (signal?.aborted) throw error; failed++; } };
  // Notebook díly: product names from the site map, then the page of the best candidate for each part.
  await attempt(async () => {
    const map = await read(`${notebookDily}/mapa-stranky`);
    const $ = load(map.html), seen = new Set();
    const links = $('a[href]').map((_, a) => ({ url: safeUrl($(a).attr('href'), map.url, ['www.notebookdily.cz']), title: $(a).text().replace(/\s+/g, ' ').trim() })).get()
      .filter(l => l.url && l.title && !seen.has(l.url) && seen.add(l.url) && namesLaptop(l.title, need));
    for (const id of need.ids) {
      const rule = laptopParts[id];
      for (const link of links.filter(l => rule.is.test(normalize(l.title)) && !rule.not.test(normalize(l.title))).slice(0, 2)) {
        signal?.throwIfAborted();
        const detail = await read(link.url);
        const product = parseNotebookDilyProduct(detail.html, detail.url);
        if (product) products.push(product);
      }
    }
  });
  if (need.kind === 'laptop' && need.ids.includes('battery')) await attempt(async () => {
    const result = await read(`${batteryShop}/search.asp?EXPS=${encodeURIComponent(need.query)}&SearchType=all`);
    // The search also offers batteries of neighbouring models ("T490" finds the T490s one); each battery page
    // lists the models it fits, so only the cheapest few are opened and kept when they name this laptop.
    for (const battery of parseBatteryShop(result.html, result.url).sort((a, b) => a.priceCzk - b.priceCzk).slice(0, 4)) {
      signal?.throwIfAborted();
      const detail = await read(battery.url);
      if (namesLaptop(load(detail.html)('body').text(), need)) products.push(battery);
    }
  });
  if (need.kind === 'macbook' && macCategory[need.category]) await attempt(async () => {
    const base = `${mobilniDily}${macCategory[need.category]}`;
    const first = await read(base);
    const list = parsePartResults(first.html, first.url);
    const $ = load(first.html);
    const more = [...new Set($('a[href*="/strana-"]').map((_, a) => Number(/\/strana-(\d+)\//.exec($(a).attr('href'))?.[1])).get())].filter(n => n >= 2 && n <= 3);
    for (const n of more) { const next = await read(`${base}strana-${n}/`); list.push(...parsePartResults(next.html, next.url)); }
    products.push(...list.filter(p => namesLaptop(p.title, need)).map(p => ({ ...p, source: 'Mobilní díly' })));
  });
  if (products.length) return { status: 'matched', name: need.label, products, url: notebookDily };
  return { status: answered ? 'not_found' : 'unavailable', url: notebookDily };
}

export const pickLaptopPart = (products, id) => pickPart(products, id, laptopParts);

export function createLaptopPartPricer(job, signal, dependencies = {}) {
  return createPartPricer(job, signal, dependencies, {
    needed: needLaptopParts, pick: pickLaptopPart, lookup: dependencies.lookupLaptopParts ?? lookupLaptopParts,
    key: need => ['laptop-parts/2', need.kind, need.kind === 'macbook' ? need.aNumbers : need.core],
  });
}
