import { load } from 'cheerio';
import { getPage } from './http.js';
import { normalize, parsePrice, safeUrl } from './schema.js';
import { extractPhone } from './hardware.js';
import { extractPart, partBrands } from './parts.js';
import { calculateProfit } from '../public/pricing.js';

// New price for phones, graphics cards and processors from K24. Heureka, Alza, Datart and Zboží.cz block
// automated access or forbid search in robots.txt; K24 allows it and lists price, stock and category in JSON-LD.
const host = 'www.k24.cz';
export const k24SearchUrl = query => `https://${host}/search/category/1?query=${encodeURIComponent(query)}`;
const productPath = /^\/product\/\d+\/[^/]+\.html$/;

// "RX 6700 XT" and "RX 6700XT", "RTX 3060 Ti" and "RTX 3060TI" are written both ways.
// "S25+" is the S25 Plus, not the S25.
const plus = text => normalize(text).replace(/([a-z0-9])\+/g, '$1 plus');
export const tokens = text => plus(text).replace(/[^a-z0-9]+/g, ' ').replace(/\b(\d{3,5}) (xtx|xt|ti|super|gre)\b/g, '$1$2').trim().split(' ').filter(Boolean);
// A word right after the model makes it another model: "Pixel 10 Pro" is not "Pixel 10 Pro XL".
const variants = new Set(['pro', 'max', 'plus', 'ultra', 'xl', 'mini', 'lite', 'fe', 'edge', 'neo', 'fold', 'flip', 'e', 's', 'x', 'a', 't', 'ti', 'super', 'xt', 'xtx', 'x3d', 'note', 'prime', 'turbo']);
// "… pro Apple iPhone 15" is Czech for "for iPhone 15": glass, cases and chargers name the phone too.
const accessory = /\bpro (?:apple|iphone|samsung|galaxy|google|pixel|xiaomi|redmi|poco|honor|huawei|motorola|moto|oneplus|nothing|realme|oppo|vivo|nokia|sony|xperia)\b|\b(?:pouzdr\w*|obal\w*|kryt\w*|sklo|skla|folie|case|cover|armor|\w*glass|crystal|protector|\w*case|nabijec\w*|kabel\w*|drzak\w*|stojan\w*|remin\w*|adapter\w*|chladic\w*|backplate|vodni blok|waterblock)\b/;
const pcBuild = /\||\bwindows\b|\bsestav/;
const categoryOf = { phone: /^(?:mobilni telefony|smartphony)$/, gpu: /^graficke karty$/, cpu: /^procesory$/,
  ram: /^pameti(?: ram)?$/, ssd: /^(?:disky|ssd(?: disky)?|interni disky)$/, psu: /^(?:pc )?zdroje$/, mb: /^zakladni desky$/, case: /^(?:pc )?skrine$/, cooling: /^(?:chladice|chlazeni|vodni chlazeni|chladice procesoru|ventilatory)$/ };

const phoneFamilies = /\b(iphone|galaxy|pixel|redmi|poco|oneplus|xperia|moto|honor|nothing phone|realme|oppo|vivo|nokia|huawei|xiaomi)\s+((?:(?:[a-z]{0,3}\d{1,4}[a-z]{0,3}|note|pro|max|plus|ultra|mini|xl|lite|fe|se|edge|neo|fold\d?|flip\d?|z|a|s)\b\s*){1,4})/;
const brandWords = { APPLE: 'Apple', SAMSUNG: 'Samsung', GOOGLE: 'Google', XIAOMI: 'Xiaomi', HUAWEI: 'Huawei', HONOR: 'Honor', MOTOROLA: 'Motorola' };
// "Google Pixel 10 Pro XL - Obsidian (Verizon) - FOR PARTS" → "Pixel 10 Pro XL".
export function phoneModel(title) {
  const m = plus(title).replace(/[^a-z0-9]+/g, ' ').match(phoneFamilies);
  if (!m) return null;
  // A bare number after the model number is memory ("S25 Ultra 12/512") and "G950F" or "SM A155F" a model code,
  // not part of the name.
  const words = [];
  for (const w of m[2].trim().split(' ')) {
    const afterNumber = words.some(x => /\d/.test(x));
    if (/^\d+(?:gb|tb)$/.test(w) || /^[2-6]g$/.test(w) || (afterNumber && (/^\d+$/.test(w) || /^[a-z]{1,3}\d{3,4}[a-z]{0,3}$/.test(w)))) break;
    words.push(w);
  }
  while (words.length && !/\d/.test(words.join(' '))) words.pop();
  if (!words.length && m[1] !== 'iphone') return null;
  return [m[1], ...words].join(' ').replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/^Iphone/, 'iPhone').replace(/\b(Xl|Fe|Se|Xt)\b/g, w => w.toUpperCase());
}

// "Corsair RM750x 750W plně modulární" → "Corsair RM750x"; "Samsung 990 Pro 1TB NVMe" → "Samsung 990 Pro".
// The model is the brand word and the words after it, up to a size, a generic word or the end (at most four).
const partStop = /^(?:\d+(?:gb|tb|w|mhz|mm)|\d+x\d+gb|ddr\d\w*|cl\d+|zdroj\w*|pamet\w*|ram|disk\w*|ssd|hdd|nvme|sata|m|2|pcie\w*|skrin\w*|chladic\w*|chlazeni|deska|desky|zakladni|atx|matx|itx|e|modularni|modular|plne|semi|kit|pc|novy|nova|nove|funkcni|vadn\w*|rozbit\w*|na|do|s|se|a|v|black|cerny|cerna|white|bily|bila|rgb|argb|led|aio|vodni|80|plus|gold|bronze|silver|platinum|titanium|am\d|lga\d+|socket)$/;
export function partModel(title, kind) {
  const words = tokens(title);
  const names = (partBrands[kind] ?? []).flatMap(([, , n]) => n.map(w => tokens(w)));
  for (let i = 0; i < words.length; i++) {
    const brand = names.find(n => n.every((w, j) => words[i + j] === w));
    if (!brand) continue;
    const model = [];
    for (const w of words.slice(i + brand.length)) { if (partStop.test(w) || model.length === 4) break; model.push(w); }
    // "Kingston 16GB" names no model; "Fractal Design North" and "RM750x" do.
    if (!model.length || (model.length === 1 && !/\d/.test(model[0]) && kind !== 'case')) return null;
    return [...brand, ...model].join(' ');
  }
  return null;
}
// Size facts that must agree: a 16 GB DDR4 kit is not priced from a 32 GB DDR5 one.
const partFacts = { ram: ['capacityGb', 'memType'], ssd: ['capacityGb'], psu: ['watts'] };
const partLabels = { capacityGb: v => v >= 1000 && v % 1000 === 0 ? `${v / 1000} TB` : `${v} GB`, memType: v => v.toUpperCase(), watts: v => `${v} W` };
// Integrated graphics are part of the CPU, never bought apart.
const integratedGpu = /\b(?:uhd|iris|hd graphics|intel hd|vega \d+$|radeon graphics|radeon \d{3}m|radeon vega|m\d)\b/i;

// What to search for, and which tokens a product name must contain in a row. Desktops and mini PCs are priced
// from their parts: the new processor and graphics card ("build"); a whole used PC is rarely sold new.
export function k24Query(item, specs = item.specs ?? {}, category) {
  if (category === 'desktops' || category === 'minipc') {
    if (specs.kind) return null;
    const parts = [specs.cpu ? { title: specs.cpu, specs: { kind: 'cpu', model: specs.cpu } } : null, specs.gpu && !integratedGpu.test(specs.gpu) ? { title: specs.gpu, specs: { kind: 'gpu', model: specs.gpu } } : null].filter(Boolean);
    return parts.length ? { kind: 'build', parts } : null;
  }
  if (partFacts[specs.kind] || ['mb', 'case', 'cooling'].includes(specs.kind)) {
    const model = partModel(item.title ?? '', specs.kind);
    if (!model) return null;
    const facts = Object.fromEntries((partFacts[specs.kind] ?? []).map(k => [k, specs[k] ?? null]));
    return { kind: specs.kind, query: model, required: tokens(model), facts };
  }
  // K24 finds "RX 6700 XT", not "RADEON RX 6700XT"; "GeForce RTX 5070" finds the cards, "RTX 5070" mostly finished PCs.
  if (specs.kind === 'gpu' || specs.kind === 'cpu') return specs.model ? { kind: specs.kind, query: (specs.kind === 'gpu' && /^(?:RTX|GTX) /.test(specs.model) ? 'GeForce ' : '') + specs.model.replace(/^RADEON /, '').replace(/(\d)(XTX|XT|TI|SUPER|GRE)\b/, '$1 $2'), required: tokens(specs.model).filter(t => !['radeon', 'geforce', 'intel', 'core', 'amd'].includes(t)) } : null;
  if (specs.kind === 'phone') {
    const model = phoneModel(item.title);
    if (!model) return null;
    const brand = brandWords[specs.brand];
    return { kind: 'phone', query: [brand && !normalize(model).startsWith('iphone') ? brand : null, model.replace(/ Plus$/, '+')].filter(Boolean).join(' '), required: tokens(model), storageGb: specs.storageGb ?? null };
  }
  return null;
}

export function nameMatches(name, required) {
  const t = tokens(name);
  if (accessory.test(normalize(name))) return false;
  for (let i = 0; i + required.length <= t.length; i++) {
    if (required.every((r, j) => t[i + j] === r)) return !variants.has(t[i + required.length]);
  }
  return false;
}

export function parseK24Results(html, base) {
  const $ = load(html);
  // The list shows each price, so the cheapest matching products are opened first.
  return $('#products-list .product-entry2').map((_, card) => {
    const a = $(card).find('.pe2-head a[href]').first();
    return { url: safeUrl(a.attr('href'), base, [host]), name: a.text().replace(/\s+/g, ' ').trim(), priceCzk: parsePrice($(card).find('.pe2-price').first().text()) };
  }).get()
    .filter(r => r.url && new URL(r.url).hostname === host && productPath.test(new URL(r.url).pathname));
}

// Mironet lists "Google Pixel 11 Pro Obsidian"; the storage is in the address ("…-12gb-ram-256gb+dp1063826/").
export const mironetSearchUrl = query => `https://www.mironet.cz/ProductList/showSearch?EXPF=${encodeURIComponent(query)}`;
export function parseMironetResults(html, base) {
  const $ = load(html), seen = new Map();
  $('.nazev a[href]').each((_, a) => {
    const url = safeUrl($(a).attr('href'), base, ['www.mironet.cz']);
    if (url && /\+dp\d+\/$/.test(new URL(url).pathname) && !seen.has(url)) seen.set(url, $(a).text().replace(/\s+/g, ' ').trim());
  });
  return [...seen].map(([url, name]) => ({ url, name, hint: decodeURIComponent(new URL(url).pathname).replace(/\+dp\d+\/$/, '').replace(/[/-]+/g, ' ') }));
}

// K24 first; Mironet when K24 does not sell the model (K24 has the Pixel 11, not the 11 Pro or 11 Pro XL).
// K24's last crumb is the product's own category; Mironet's last crumb is the series ("Google Pixel 11 Pro").
const shops = {
  k24: { id: 'k24', name: 'K24', at: 'K24', host, searchUrl: k24SearchUrl, results: parseK24Results, inCategory: (p, kind) => categoryOf[kind].test(p.category) },
  mironet: { id: 'mironet', name: 'Mironet', at: 'Mironetu', host: 'www.mironet.cz', searchUrl: mironetSearchUrl, results: parseMironetResults, inCategory: (p, kind) => p.categories.some(c => categoryOf[kind].test(c)) },
};
export const priceShops = Object.keys(shops);

export function parseK24Product(html, url, now = new Date(), shop = shops.k24) {
  const $ = load(html);
  const products = [];
  let category = '', categories = [];
  const visit = value => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      if ([value['@type']].flat().includes('Product')) products.push(value);
      // The last crumb is the product's own category ("Mobilní telefony", not "Fólie a skla pro mobilní telefony").
      if (value['@type'] === 'BreadcrumbList') {
        categories = [...(value.itemListElement ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(e => normalize(e.item?.name ?? e.name ?? ''));
        category = categories.at(-1) ?? '';
      }
      if (value['@graph']) visit(value['@graph']);
    }
  };
  $('script[type="application/ld+json"]').each((_, e) => { try { visit(JSON.parse($(e).text())); } catch {} });
  if (products.length !== 1) return null;
  const offers = [products[0].offers].flat().filter(Boolean);
  if (offers.length !== 1) return null;
  const offer = offers[0], price = parsePrice(offer.price);
  if (offer.priceCurrency !== 'CZK' || !price) return null;
  if (offer.itemCondition && !/\/NewCondition$/.test(offer.itemCondition)) return null;
  const name = String(products[0].name ?? '');
  if (/repas|rozbalen|pouzit|predvadec/.test(normalize(name))) return null;
  return { title: name, url, priceCzk: price, source: shop.name, sourceId: shop.id, category, categories, inStock: /\/(?:InStock|LimitedAvailability)$/.test(offer.availability ?? ''), checkedAt: now.toISOString(), condition: 'new' };
}

// Asks K24, then each further shop only while none has the model; the first shop that has it gives the price.
export async function lookupK24(item, signal, dependencies = {}) {
  const wanted = k24Query(item);
  if (!wanted) return null;
  const results = [];
  for (const id of dependencies.priceShops ?? priceShops) {
    const result = await lookupShop(shops[id], wanted, signal, dependencies);
    results.push(result);
    if (result.status === 'matched') break;
  }
  const found = results.find(r => r.status === 'matched');
  const status = found ? 'matched' : results.every(r => r.status === 'not_found') ? 'not_found' : 'unavailable';
  const names = results.map(r => r.shop).join(' ani ');
  const message = found ? found.message : status === 'not_found' ? `${names} nový ${wanted.query} nenabízí.` : results.map(r => r.status === 'not_found' ? r.message : `${r.shop}: ${r.message}`).join(' ');
  return { ...(found ?? results[0]), status, message, reports: results.flatMap(r => r.reports), searchLinks: results.flatMap(r => r.searchLinks) };
}

async function lookupShop(shop, wanted, signal, dependencies) {
  const page = dependencies.getPage ?? getPage;
  const searchUrl = shop.searchUrl(wanted.query);
  const report = { source: shop.id, name: shop.name, searchUrl, checked: 0, offers: [] };
  const done = (status, message, offers = []) => {
    const sorted = [...offers].sort((a, b) => (a.match === 'configuration' ? 0 : 1) - (b.match === 'configuration' ? 0 : 1) || b.inStock - a.inStock || a.priceCzk - b.priceCzk);
    const reference = sorted[0];
    const comparable = sorted.filter(o => o.match === reference?.match);
    return { shop: shop.name, status, reference, offers: sorted, reports: [{ ...report, status, message, offers: sorted }], searchLinks: [{ source: shop.id, name: shop.name, url: searchUrl }], searchUrl, message,
      range: comparable.length ? { min: Math.min(...comparable.map(o => o.priceCzk)), max: Math.max(...comparable.map(o => o.priceCzk)), count: comparable.length } : null };
  };
  try {
    const search = await page(searchUrl, signal);
    if (new URL(search.url).hostname !== shop.host) throw new Error('Unexpected redirect');
    const candidates = shop.results(search.html, search.url).filter(r => nameMatches(r.name, wanted.required) && !(wanted.kind !== 'phone' && pcBuild.test(normalize(r.name))));
    // Same storage first: a 256 GB phone is priced from a 256 GB new one when the shop has it.
    const storageOf = name => extractPhone({ title: name }).storageGb;
    const listedStorage = r => storageOf(r.hint ?? r.name);
    const ordered = [...candidates].sort((a, b) => (wanted.storageGb ? (listedStorage(b) === wanted.storageGb) - (listedStorage(a) === wanted.storageGb) : 0) || (a.priceCzk ?? Infinity) - (b.priceCzk ?? Infinity));
    const offers = [];
    for (const candidate of ordered.slice(0, 3)) {
      signal?.throwIfAborted();
      const detail = await page(candidate.url, signal);
      report.checked++;
      const product = parseK24Product(detail.html, detail.url, undefined, shop);
      if (!product || !shop.inCategory(product, wanted.kind) || !nameMatches(product.title, wanted.required)) continue;
      if (wanted.facts) {
        // A part whose size differs is another product; an unknown size makes the price indicative.
        const found = extractPart({ title: product.title }, wanted.kind);
        const keys = Object.keys(wanted.facts);
        if (keys.some(k => wanted.facts[k] != null && found[k] != null && found[k] !== wanted.facts[k])) continue;
        const known = keys.filter(k => wanted.facts[k] != null && found[k] === wanted.facts[k]);
        const exact = known.length === keys.length;
        offers.push({ ...product, match: exact ? 'configuration' : 'partial', note: exact ? `Stejný model${known.length ? ` i ${known.map(k => partLabels[k](found[k])).join(', ')}` : ''}` : 'Stejný model, velikost v inzerátu chybí nebo jde ověřit jen částečně' });
        continue;
      }
      const storage = wanted.kind === 'phone' ? storageOf(product.title) : null;
      const exact = wanted.kind !== 'phone' || (wanted.storageGb != null && storage === wanted.storageGb);
      offers.push({ ...product, match: exact ? 'configuration' : 'partial',
        note: wanted.kind === 'phone' ? (exact ? `Stejný model i úložiště (${wanted.storageGb} GB)` : wanted.storageGb ? `Stejný model, jiné úložiště (${storage ?? '?'} GB místo ${wanted.storageGb} GB)` : 'Stejný model, úložiště v inzerátu není') : 'Stejný model čipu' });
    }
    return offers.length ? done('matched', `Nejnižší cena nového kusu na ${shop.at}${offers[0].inStock ? '' : ' (zboží nemusí být skladem)'}.`, offers)
      : done('not_found', `${shop.name} nový ${wanted.query} nenabízí.`);
  } catch (error) {
    if (signal?.aborted) throw error;
    return done('unavailable', error.code === 'blocked' ? error.message : `${shop.name} se nepodařilo načíst.`);
  }
}

// A PC is priced as the sum of its new processor and graphics card. RAM, disk, case and power supply are not
// in it (a listing rarely names their models), so the sum is always indicative and lower than a new PC.
export function buildValue(parts, answers) {
  const names = { cpu: 'procesor', gpu: 'grafika' };
  const found = answers.map((a, i) => ({ a, part: parts[i] })).filter(x => x.a.reference);
  const reports = answers.flatMap(a => a.reports ?? []), searchLinks = answers.flatMap((a, i) => (a.searchLinks ?? []).map(l => ({ ...l, name: `${l.name} (${names[parts[i].specs.kind]})` }))), offers = answers.flatMap(a => a.offers ?? []);
  if (!found.length) {
    const status = answers.every(a => a.status === 'not_found') ? 'not_found' : answers.some(a => a.status === 'limit') ? 'limit' : 'unavailable';
    const message = status === 'not_found' ? `Nový ${parts.map(p => `${names[p.specs.kind]} ${p.specs.model}`).join(' ani ')} se v obchodech nenašel.` : answers.find(a => a.status !== 'not_found')?.message;
    return { status, message, reports, searchLinks, offers, searchUrl: searchLinks[0]?.url };
  }
  const why = { not_found: 'obchody ji nenabízejí', limit: 'nedohledáno, došel limit dohledávání', unavailable: 'obchod neodpověděl' };
  const missing = parts.map((p, i) => [p, answers[i]]).filter(([, a]) => !a.reference).map(([p, a]) => `${names[p.specs.kind]} ${p.specs.model} (${why[a.status] ?? 'bez ceny'})`);
  const lines = found.map(({ a, part }) => `${names[part.specs.kind]} ${part.specs.model} ${Math.round(a.reference.priceCzk).toLocaleString('cs-CZ')} Kč (${a.reference.source})`);
  const first = found[0].a.reference;
  const reference = { ...first, title: found.map(x => x.a.reference.title).join(' + '), priceCzk: found.reduce((s, x) => s + x.a.reference.priceCzk, 0),
    source: [...new Set(found.map(x => x.a.reference.source))].join(' + '), inStock: found.every(x => x.a.reference.inStock), match: 'partial', build: true,
    note: `Součet nových dílů: ${lines.join(' + ')}${missing.length ? `; chybí: ${missing.join(', ')}` : ''}. RAM, disk, skříň a zdroj nejsou započtené.` };
  return { status: 'matched', reference, offers, reports, searchLinks, searchUrl: searchLinks[0]?.url, message: reference.note };
}

// Prices phones and components while the marketplaces are still being scanned: every listing that appears
// queues its model once, a background loop asks K24 (a different host, so marketplace pacing is unaffected),
// and each answer lands on all listings of that model straight away.
export function createK24Pricer(job, signal, dependencies = {}) {
  const lookup = dependencies.lookupK24 ?? lookupK24;
  const limit = job.filters.priceLookupLimit ?? 30;
  const values = new Map(), queued = new Set(), queue = [];
  let running = null, collecting = true;
  job.valuationProgress = { lookups: 0, matched: 0, limit };
  const keyOf = wanted => JSON.stringify(['k24+mironet/2', wanted.kind, wanted.query, wanted.storageGb ?? null, wanted.facts ?? null]);
  const links = wanted => ({ searchUrl: k24SearchUrl(wanted.query), searchLinks: [{ source: 'k24', name: 'K24', url: k24SearchUrl(wanted.query) }] });
  const resolve = async (item, wanted, key) => {
    const cached = await dependencies.priceCache?.getPrice(key);
    if (cached) return cached;
    if (job.valuationProgress.lookups >= limit) return { status: 'limit', message: `Dosažen limit ${limit} dohledaných modelů. Zvýšit ho jde v Dalších filtrech („Ověřit cen nových modelů“, až 200).`, ...links(wanted) };
    job.valuationProgress.lookups++;
    if (!collecting) job.phase = `Hledám cenu nového kusu na K24 a Mironetu · ${job.valuationProgress.lookups}/${limit}`;
    const value = await lookup(item, signal, dependencies);
    if (value.status === 'matched' || value.status === 'not_found') await dependencies.priceCache?.setPrice(key, value);
    return value;
  };
  const apply = items => {
    for (const item of items) {
      const wanted = k24Query(item, item.specs ?? {}, job.plan?.category);
      if (!wanted) continue;
      // A PC waits for each of its parts; every part is looked up once for all PCs that have it.
      const needs = wanted.kind === 'build' ? wanted.parts.map(part => [part, k24Query(part)]) : [[item, wanted]];
      const answers = needs.map(([source, w]) => {
        const key = keyOf(w), value = values.get(key);
        if (!value && !queued.has(key)) { queued.add(key); queue.push([key, source, w]); }
        return value;
      });
      if (answers.some(a => !a)) {
        item.valuation = { status: 'pending', message: 'Hledám cenu nového kusu na K24 a Mironetu…', ...links(needs[0][1]) };
        continue;
      }
      const value = wanted.kind === 'build' ? buildValue(wanted.parts, answers) : answers[0];
      item.valuation = { ...value };
      if (value.reference) item.valuation.calculation = calculateProfit(value.reference.priceCzk, item.priceCzk, job.filters.targetProfit ?? 0);
    }
    job.valuationProgress.matched = items.filter(item => item.valuation?.calculation).length;
    if (queue.length && !running) running = pump();
  };
  const pump = async () => {
    await null;
    while (queue.length && !signal.aborted) {
      const [key, item, wanted] = queue.shift();
      try { values.set(key, await resolve(item, wanted, key)); }
      catch { if (signal.aborted) break; values.set(key, { status: 'unavailable', message: 'Cenu nového kusu se nepodařilo načíst.', ...links(wanted) }); }
      apply(job.items ?? []);
    }
    running = null;
  };
  return {
    apply,
    // Waits for the models still queued once the scan is over.
    async finish(items) {
      collecting = false;
      do { apply(items); while (running) await running; } while (queue.length && !signal.aborted);
      apply(items);
    },
  };
}

export async function enrichK24Prices(job, signal, dependencies = {}) {
  await createK24Pricer(job, signal, dependencies).finish(job.items);
}
