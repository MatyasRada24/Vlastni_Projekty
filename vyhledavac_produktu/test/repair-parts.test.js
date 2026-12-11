import test from 'node:test';
import assert from 'node:assert/strict';
import { sameModel, parsePartResults, neededParts, partDefects, pickPart, partQuality, lookupModelParts, createPartPricer } from '../src/repairParts.js';
import { calculateNet, calculateProfit } from '../public/pricing.js';
import { extractPhone } from '../src/hardware.js';
import { searchSchema } from '../src/schema.js';
import { createPlan } from '../src/planner.js';
import { evaluate } from '../src/matching.js';

const phone = (title, description = '') => ({ title, description, condition: '', specs: extractPhone({ title, description }) });
const card = (name, price, available = 'Skladem (5 ks)') => `<div class="product"><a class="name" href="/${encodeURIComponent(name)}/">${name}</a><div class="availability">${available}</div><div class="price-final"><strong>${price} Kč</strong></div></div>`;

test('A broken display on a known phone needs a display', () => {
  assert.deepEqual(neededParts(phone('Samsung Galaxy S25 256GB', 'Prasklý displej, jinak funkční')), { model: 'Galaxy S25', ids: ['display', 'battery', 'charging', 'chassis'] });
  assert.deepEqual(neededParts(phone('Samsung Galaxy S25 nezapne se')).ids, ['display', 'battery', 'charging', 'chassis'], 'every repair is priced, even when the defect needs no single part');
  assert.deepEqual(partDefects(phone('iPhone 15 nenabíjí')), ['charging']);
  assert.deepEqual(partDefects(phone('Samsung Galaxy S25 nezapne se')), [], 'no single part for "does not power on"');
});

test('The model page is the one with the same model name', () => {
  assert.ok(sameModel('Samsung Galaxy S25 (S931)', 'Galaxy S25'));
  assert.ok(sameModel('Samsung Galaxy S25+ (S936)', 'Galaxy S25 Plus'));
  assert.equal(sameModel('Samsung Galaxy S25 Ultra (S938)', 'Galaxy S25'), false);
  assert.ok(sameModel('Xiaomi Redmi Note 13 Pro 4G', 'Redmi Note 13 Pro'), '4G/5G may be left out');
  assert.equal(sameModel('iPhone 15 Pro', 'iPhone 15'), false);
});

test('The original part is taken before copies; glass, adhesive and covers are not parts', async () => {
  const html = `<div class="products">${[
    card('iPhone 15 Originální OLED displej (Service Pack)', '8 899', 'Na objednání (5 dnů)'),
    card('LCD Displej pro Apple iPhone 15 (Soft OLED - Diagnostic)', '1 739'),
    card('Sklo Displeje + OCA Lepidlo iPhone 15', '129'),
    card('Voděodolná samolepka pod displej pro Apple iPhone 15', 'od 49'),
    card('Baterie pro iPhone 15 3349mAh Li-Ion (Bulk)', '459'),
    card('Lepení baterie pro Apple iPhone 14 / 15', '69'),
    card('Samsung S931B Galaxy S25 Deska vč. Dobíjecího Konektoru', '539'),
    card('Samsung S931B Galaxy S25 Kryt Baterie Black', '1 039'),
  ].join('')}</div>`;
  const products = parsePartResults(html, 'https://www.mobilnidily.cz/iphone-15/');
  assert.equal(products.length, 8);
  const display = pickPart(products, 'display');
  assert.equal(display.priceCzk, 8899, 'the original display, though it must be ordered');
  assert.equal(display.quality, 'originál');
  assert.equal(pickPart(products.filter(p => !/Originální/.test(p.title)), 'display').quality, 'neoriginál', 'a diagnosed copy only when no original is sold');
  assert.equal(pickPart(products, 'battery').priceCzk, 459);
  assert.equal(pickPart(products, 'charging').priceCzk, 539);
  assert.equal(pickPart(products, 'chassis').priceCzk, 1039);
  assert.equal(pickPart([{ title: 'Sklo zadního krytu s větším otvorem na kameru pro Apple iPhone 13 modrá (s logem)', priceCzk: 149, inStock: true }, { title: 'iPhone 13 Hlavní Zadní Kamera', priceCzk: 569, inStock: true }], 'chassis').priceCzk, 149, 'back glass counts, the rear camera does not');
  const home = '<a href="/iphone-15-pro/">iPhone 15 Pro</a><a href="/iphone-15/">iPhone 15</a>';
  const r = await lookupModelParts({ model: 'iPhone 15' }, null, { getPage: async url => ({ url, html: url.endsWith('.cz/') ? home : html }) });
  assert.equal(r.status, 'matched');
  assert.equal(r.url, 'https://www.mobilnidily.cz/iphone-15/');
});

test('A found part replaces the flat repair estimate', () => {
  const item = { priceCzk: 3000, shippingCzk: 0, defects: [{ id: 'display', label: 'Displej' }, { id: 'power', label: 'Nezapne se' }], partPrices: { display: { status: 'matched', priceCzk: 1377, title: 'Galaxy S25 LCD', url: 'https://www.mobilnidily.cz/x/', source: 'Mobilní díly', inStock: true } } };
  const net = calculateNet(calculateProfit(16835, 3000).resaleEstimate, item);
  assert.deepEqual(net.repairLines.map(l => [l.label, l.czk]), [['Displej / obraz · díl', 1377], ['Nezapne se (odhad)', 1500]]);
  assert.equal(net.netProfit, 16835 - 3000 - 1377 - 1500);
});

test('Every listing of a model gets the part price from one lookup', async () => {
  const job = { filters: { priceLookupLimit: 5 }, items: [phone('Samsung Galaxy S25', 'rozbitý displej'), phone('Samsung Galaxy S25 128GB', 'prasklý displej')] };
  for (const item of job.items) item.defects = [{ id: 'display' }];
  let calls = 0;
  await createPartPricer(job, new AbortController().signal, { lookupModelParts: async () => { calls++; return { status: 'matched', name: 'Samsung Galaxy S25 (S931)', products: [{ title: 'LCD display Samsung Galaxy S25', priceCzk: 1377, url: 'https://www.mobilnidily.cz/x/', inStock: true }] }; } }).finish(job.items);
  assert.equal(calls, 1);
  assert.deepEqual(job.items.map(i => i.partPrices.display.priceCzk), [1377, 1377]);
});

test('Covers from foreign eBay sellers are not phones; a broken phone priced "do 3000" still is', async () => {
  const f = searchSchema.parse({ prompt: 'Samsung Galaxy S25', sources: ['ebay'], category: 'phones', condition: 'any', maxPrice: null });
  const plan = await createPlan(f, { env: {} });
  const listing = title => ({ id: 'ebay:1', source: 'ebay', category: 'phones', title, description: '', price: 1000, currency: 'CZK', shipping: null, location: '', condition: '', saleType: 'classified' });
  for (const title of ['Nakładka Matt TPU do Samsung Galaxy S25 FE ciemnoniebieska', 'Etui Silikon Case do Samsung Galaxy S25', 'Hülle für Samsung Galaxy S25 Schutzhülle', 'Coque pour Samsung Galaxy S25']) assert.equal(evaluate(listing(title), plan, f), null, title);
  assert.ok(evaluate(listing('Samsung Galaxy S25 rozbitý displej, prodám do 3000'), plan, f));
  assert.ok(evaluate(listing('Rozbitý displej Samsung Galaxy S25, cena do 3000'), plan, f));
});

test('Part quality is read from the name', () => {
  assert.equal(partQuality('Originální Baterie iPhone 15 (Service Pack) 661-35885').label, 'originál');
  assert.equal(partQuality('Nabíjecí Konektor a flex pro Apple iPhone 15 černá (Original)').label, 'originál');
  assert.equal(partQuality('LCD Display + Dotyk pro Apple iPhone 15 (Original Refurbished)').label, 'originál, repasovaný');
  assert.equal(partQuality('Konfigurovatelná Baterie iPhone 15 (Diagnostic = Genuine)').label, 'originál, repasovaný');
  assert.equal(partQuality('Baterie Google Pixel 8 - GS35E - Li-Ion 4575mAh (OEM)').label, 'OEM');
  assert.equal(partQuality('LCD Displej pro Apple iPhone 15 (INCELL)').label, 'neoriginál');
});
