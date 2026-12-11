import { load } from 'cheerio';
import { getPage } from './http.js';
import { normalize, safeUrl } from './schema.js';
import { phoneModel, tokens } from './k24.js';
import { classifyListing } from './defects.js';

// Spare-part prices for phone repairs from Mobilní díly (mobilnidily.cz). Its search is closed to robots, but the
// home page links every model ("Samsung Galaxy S25 (S931)" → /samsung-galaxy-s25--s931/) and each model page
// lists all its parts with price incl. VAT and stock. Servisní díly answers automated requests with a Cloudflare
// challenge and Cellparts closes its search too.
const host = 'www.mobilnidily.cz';
const origin = `https://${host}`;

// Defect id → how to recognise its part in a product name.
export const repairParts = {
  // "Sklo displeje + OCA lepidlo" is only the glass for a refurbishing press, not a working display.
  display: { is: /\b(?:lcd|displej\w*|display|oled)\b/, not: /\b(?:ochrann\w*|tvrzen\w*|lepen\w*|lepic\w*|lepidl\w*|samolepk\w*|flex|kabel\w*|tesnen\w*|ramec\w*|folie|kamer\w*|sklo displeje)\b/ },
  battery: { is: /\bbateri\w*\b/, not: /\b(?:lepen\w*|lepic\w*|konektor\w*|flex kabel|kryt\w*)\b/ },
  // "Nabíjecí konektor a flex", "Deska vč. dobíjecího konektoru".
  charging: { is: /\b(?:nabijec\w*|dobijec\w*) (?:konektor|port)\w*\b/, not: /\b(?:lepen\w*|kabel usb|adapter\w*)\b/ },
  // "Zadní sklo", "Kryt baterie", "Sklo zadního krytu" (the back of a phone).
  chassis: { is: /\bzadni (?:kryt|sklo)\b|\bkryt bateri\w*\b|\bsklo zadniho krytu\b/, not: /\b(?:lepen\w*|lepic\w*|sklicko)\b|(?<!otvor\w{0,6} (?:na|pro) )\bkamer\w*/ }, // "s otvorem na kameru" is still the back
};
// "Samsung Galaxy S25 (S931)" names the Galaxy S25; brand and family words and model codes in brackets are left out.
const family = new Set(['galaxy', 'samsung', 'apple', 'google', 'xiaomi', 'huawei', 'honor', 'motorola', 'oneplus', 'sony', 'nokia', 'realme']);
const nameTokens = text => tokens(String(text).replace(/\([^)]*\)/g, ' ')).filter(t => !family.has(t));
// "Redmi Note 13 Pro 5G" also names a listing that leaves out 4G/5G.
export function sameModel(linkText, model) {
  const a = nameTokens(linkText), b = nameTokens(model);
  const core = /^[45]g$/.test(a.at(-1) ?? '') && b.length === a.length - 1 ? a.slice(0, -1) : a;
  return core.length > 0 && core.length === b.length && core.every((t, i) => t === b[i]);
}

export function parseLinks(html, base) {
  const $ = load(html), seen = new Map();
  $('a[href]').each((_, a) => {
    const text = $(a).text().replace(/\s+/g, ' ').trim(), url = safeUrl($(a).attr('href'), base, [host]);
    if (text && text.length <= 60 && url && !new URL(url).search && !seen.has(url)) seen.set(url, text);
  });
  return [...seen].map(([url, text]) => ({ url, text }));
}

export function parsePartResults(html, base) {
  const $ = load(html);
  return $('.products .product').map((_, card) => {
    const c = $(card), link = c.find('a.name').first();
    const url = safeUrl(link.attr('href'), base, [host]);
    const priceCzk = Number(c.find('.price-final strong, .price-final').first().text().replace(/\s/g, '').match(/\d+/)?.[0]);
    if (!url || !Number.isFinite(priceCzk) || priceCzk <= 0) return null;
    return { title: link.text().replace(/\s+/g, ' ').trim(), url, priceCzk, inStock: /skladem/i.test(c.find('.availability').first().text()) };
  }).get().filter(Boolean);
}

// Which phone a listing is. Every phone gets the price of each repair (display, battery, charging port, back),
// so a listing that names no defect still shows what each fix would cost; only the named defects are charged.
export function neededParts(item) {
  if (item.specs?.kind !== 'phone') return null;
  const model = phoneModel(item.title);
  return model ? { model, ids: Object.keys(repairParts) } : null;
}
// Defects of the listing that one replaceable part fixes.
export const partDefects = item => (item.defects ?? classifyListing(item).defects).map(d => d.id).filter(id => repairParts[id]);

// How good a part is, from its name: a new original first ("Originální … (Service Pack)"), then a refurbished or
// diagnosed original, then OEM, then the rest (INCELL, Bulk, unnamed copies).
export function partQuality(title) {
  const t = normalize(title);
  if (/\b(?:refurbished|repasovan\w*|diagnostic|genuine|soft oled)\b/.test(t)) return /\b(?:original\w*|genuine)\b/.test(t) ? { rank: 1, label: 'originál, repasovaný' } : { rank: 2, label: 'neoriginál' };
  if (/\b(?:original\w*|service pack)\b/.test(t)) return { rank: 0, label: 'originál' };
  if (/\boem\b/.test(t)) return { rank: 2, label: 'OEM' };
  if (/\b(?:kompatibiln\w*|compatible|t6 power)\b/.test(t)) return { rank: 3, label: 'kompatibilní' };
  return { rank: 3, label: 'neoriginál' };
}

// The best matching part: original first, then in stock, then the cheapest.
export function pickPart(products, id, rules = repairParts) {
  const rule = rules[id];
  if (!rule) return null;
  const best = products.filter(p => rule.is.test(normalize(p.title)) && !rule.not.test(normalize(p.title)))
    .map(p => ({ ...p, quality: p.quality ?? partQuality(p.title) }))
    .sort((a, b) => a.quality.rank - b.quality.rank || b.inStock - a.inStock || a.priceCzk - b.priceCzk)[0];
  return best ? { ...best, quality: best.quality.label } : null;
}

// Finds the model's page among the home page links and reads its parts (at most three pages of them).
export async function lookupModelParts({ model }, signal, dependencies = {}) {
  const page = dependencies.getPage ?? getPage;
  const pages = dependencies.pageCache ?? new Map();
  const read = url => {
    if (!pages.has(url)) pages.set(url, page(url, signal).then(r => { if (new URL(r.url).hostname !== host) throw new Error('Unexpected redirect'); return r; }));
    return pages.get(url);
  };
  try {
    const home = await read(`${origin}/`);
    const found = parseLinks(home.html, home.url).find(l => sameModel(l.text, model));
    if (!found) return { status: 'not_found', url: origin };
    const first = await read(found.url);
    const products = parsePartResults(first.html, first.url);
    const $ = load(first.html);
    const more = [...new Set($('a[href*="/strana-"]').map((_, a) => Number(/\/strana-(\d+)\//.exec($(a).attr('href'))?.[1])).get())].filter(n => n >= 2 && n <= 3);
    for (const n of more) { const next = await read(`${found.url.replace(/\/$/, '')}/strana-${n}/`); products.push(...parsePartResults(next.html, next.url)); }
    return { status: 'matched', url: found.url, name: found.text, products };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { status: 'unavailable', url: origin };
  }
}

// Runs beside the scan like the K24 pricer: each model is read once, its parts land on every listing.
// Laptops pass their own way to name the model, read the shops and pick a part (laptopParts.js).
export function createPartPricer(job, signal, dependencies = {}, kind = {}) {
  const lookup = kind.lookup ?? dependencies.lookupModelParts ?? lookupModelParts;
  const needed = kind.needed ?? neededParts, pick = kind.pick ?? pickPart;
  const limit = job.filters.priceLookupLimit ?? 30;
  const values = new Map(), queued = new Set(), queue = [], pageCache = new Map();
  let running = null, lookups = 0;
  const keyOf = need => JSON.stringify(kind.key ? kind.key(need) : ['parts', host, need.model]);
  const apply = items => {
    for (const item of items) {
      const need = needed(item);
      if (!need) continue;
      const key = keyOf(need), value = values.get(key);
      item.partPrices = Object.fromEntries(need.ids.map(id => {
        if (!value) return [id, { status: 'pending' }];
        if (value.status !== 'matched') return [id, { status: value.status, url: value.url }];
        const part = pick(value.products, id);
        return [id, part ? { status: 'matched', ...part, source: part.source ?? 'Mobilní díly', model: value.name } : { status: 'not_found', url: value.url }];
      }));
      if (!value && !queued.has(key)) { queued.add(key); queue.push([key, need]); }
    }
    if (queue.length && !running) running = pump();
  };
  const pump = async () => {
    await null;
    while (queue.length && !signal.aborted) {
      const [key, need] = queue.shift();
      let value = await dependencies.priceCache?.getPrice(key);
      if (!value) {
        if (lookups >= limit) value = { status: 'limit' };
        else {
          lookups++;
          try { value = await lookup(need, signal, { ...dependencies, pageCache }); }
          catch { if (signal.aborted) break; value = { status: 'unavailable' }; }
          if (value.status === 'matched' || value.status === 'not_found') await dependencies.priceCache?.setPrice(key, value);
        }
      }
      values.set(key, value);
      apply(job.items ?? []);
    }
    running = null;
  };
  return {
    apply,
    async finish(items) {
      do { apply(items); while (running) await running; } while (queue.length && !signal.aborted);
      apply(items);
    },
  };
}
