import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneModel, k24Query, nameMatches, parseK24Product, lookupK24, enrichK24Prices } from '../src/k24.js';
import { extractPhone } from '../src/hardware.js';
import { extractPart } from '../src/parts.js';

const phone = title => ({ title, specs: extractPhone({ title }) });
const part = (title, kind) => ({ title, specs: extractPart({ title, description: '' }, kind) });
const product = (name, price, crumb, extra = {}) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'BreadcrumbList', itemListElement: [{ position: 0, item: { name: 'Mobily, hodinky' } }, { position: 1, item: { name: crumb } }] })}</script>
<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name, offers: { '@type': 'Offer', price, priceCurrency: 'CZK', itemCondition: 'https://schema.org/NewCondition', availability: 'https://schema.org/InStock', ...extra } })}</script>`;
const results = names => `<ul id="products-list">${names.map((n, i) => `<li class="product-entry2"><div class="pe2-head"><a href="https://www.k24.cz/product/${i + 1}/p${i + 1}.html">${n}</a></div></li>`).join('')}</ul>`;

test('Phone model and K24 query come from the listing title', () => {
  assert.equal(phoneModel('Google Pixel 10 Pro XL - Obsidian (Verizon) - FOR PARTS'), 'Pixel 10 Pro XL');
  assert.equal(phoneModel('Samsung Galaxy S25 Ultra 256GB rozbitý'), 'Galaxy S25 Ultra');
  assert.equal(phoneModel('iPhone 15 Pro 128GB na díly'), 'iPhone 15 Pro');
  assert.equal(phoneModel('Samsung galaxy s25+ 256gb'), 'Galaxy S25 Plus');
  assert.equal(phoneModel('Samsung Galaxy S25 ultra, 12/512, 14 měsíců'), 'Galaxy S25 Ultra');
  assert.equal(phoneModel('SAMSUNG GALAXY S25 EDGE 5G /256GB'), 'Galaxy S25 Edge');
  assert.equal(k24Query(phone('Samsung galaxy s25+ 256gb')).query, 'Samsung Galaxy S25+');
  assert.equal(nameMatches('Samsung Galaxy S25+ 5G 12/256GB', k24Query(phone('Samsung Galaxy S25 256GB')).required), false, 'S25+ is not the S25');
  assert.equal(k24Query(phone('Google Pixel 10 Pro XL - FOR PARTS')).query, 'Google Pixel 10 Pro XL');
  assert.equal(k24Query(part('Sapphire RX 6700 XT 12GB', 'gpu')).query, 'RX 6700 XT');
  assert.equal(k24Query({ title: 'Herní PC', specs: { cpu: 'I5-10400F' } }), null, 'whole PCs are not priced from K24');
});

test('Only the same model counts, never accessories or a bigger variant', () => {
  const pixel = k24Query(phone('Google Pixel 10 Pro na díly')).required;
  assert.ok(nameMatches('Google Pixel 10 Pro 16GB/256GB Obsidian', pixel));
  assert.equal(nameMatches('Google Pixel 10 Pro XL 16GB/256GB', pixel), false);
  assert.equal(nameMatches('MyScreen Diamond Glass Pro pro Google Pixel 10 Pro', pixel), false);
  assert.equal(nameMatches('Spigen Liquid Air Google Pixel 10 Pro matte black case', pixel), false);
  const rtx = k24Query(part('MSI RTX 3060 Ventus 12GB', 'gpu')).required;
  assert.ok(nameMatches('PNY GeForce RTX 3060 12GB Dual Fan OC', rtx));
  assert.equal(nameMatches('MSI GeForce RTX 3060 Ti Ventus 2X', rtx), false);
});

test('Product page gives price, stock and its own category', () => {
  const p = parseK24Product(product('Samsung Galaxy S25 5G 12/256GB', 16835, 'Mobilní telefony'), 'https://www.k24.cz/product/1/p1.html');
  assert.equal(p.priceCzk, 16835); assert.equal(p.category, 'mobilni telefony'); assert.ok(p.inStock);
  assert.equal(parseK24Product(product('Samsung Galaxy S25', 9000, 'Mobilní telefony', { itemCondition: 'https://schema.org/RefurbishedCondition' }), 'https://www.k24.cz/product/1/p1.html'), null);
});

test('Lookup prefers the same storage and skips other categories', async () => {
  const pages = {
    'search': results(['Samsung Galaxy S25 5G 8/128GB', 'Samsung Galaxy S25 5G 12/256GB', 'Araree Flexield pro Samsung Galaxy S25']),
    1: product('Samsung Galaxy S25 5G 8/128GB', 15000, 'Mobilní telefony'),
    2: product('Samsung Galaxy S25 5G 12/256GB', 16835, 'Mobilní telefony'),
  };
  const getPage = async url => ({ url, html: url.includes('/search/') ? pages.search : pages[url.match(/product\/(\d+)/)[1]] });
  const r = await lookupK24(phone('Samsung Galaxy S25 256GB rozbitý displej'), null, { getPage });
  assert.equal(r.status, 'matched');
  assert.equal(r.reference.priceCzk, 16835);
  assert.equal(r.reference.match, 'configuration');
  assert.equal(r.offers.length, 2, 'the case was never opened');
  const none = await lookupK24(phone('Samsung Galaxy S25 256GB'), null, { getPage: async url => ({ url, html: url.includes('/search/') ? results(['Samsung Galaxy S25 5G 12/256GB']) : product('Samsung Galaxy S25 5G 12/256GB', 300, 'Fólie a skla pro mobilní telefony') }) });
  assert.equal(none.status, 'not_found');
});

test('Search results get the K24 price and a profit estimate', async () => {
  const job = { filters: { priceLookupLimit: 5, targetProfit: 0 }, items: [{ ...phone('Samsung Galaxy S25 256GB'), priceCzk: 5000 }, { ...phone('Samsung Galaxy S25 256GB modrý'), priceCzk: 6000 }, { ...phone('Starý telefon na díly'), priceCzk: 100 }] };
  let calls = 0;
  await enrichK24Prices(job, new AbortController().signal, { lookupK24: async () => { calls++; return { status: 'matched', reference: { priceCzk: 16000, sourceId: 'k24' } }; } });
  assert.equal(calls, 1, 'the same model is looked up once');
  assert.equal(job.items[0].valuation.calculation.grossProfit, 11000, 'new price − purchase, no 75 % factor');
  assert.equal(job.items[2].valuation, undefined, 'no model, no lookup');
});

test('Mironet prices a phone K24 does not sell', async () => {
  const ld = (name, price, crumbs) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name, offers: { '@type': 'Offer', price: String(price), priceCurrency: 'CZK', availability: 'https://schema.org/InStock' } })}</script><script type="application/ld+json">${JSON.stringify({ '@type': 'BreadcrumbList', itemListElement: crumbs.map((name, i) => ({ position: i + 1, item: { name } })) })}</script>`;
  const mironetSearch = `<div class="nazev"><a href="/google-pixel-11-pro-xl-obsidian-smartphone-12gb-ram-256gb+dp2/">Google Pixel 11 Pro XL Obsidian</a></div><div class="nazev"><a href="/google-pixel-11-pro-obsidian-smartphone-16gb-ram-512gb+dp3/">Google Pixel 11 Pro Obsidian</a></div><div class="nazev"><a href="/google-pixel-11-pro-obsidian-smartphone-12gb-ram-256gb+dp1/">Google Pixel 11 Pro Obsidian</a></div>`;
  const getPage = async url => {
    if (url.includes('k24.cz')) return { url, html: '<div id="products-list"></div>' };
    if (url.includes('showSearch')) return { url, html: mironetSearch };
    const n = url.match(/dp(\d)/)[1];
    return { url, html: ld({ 1: 'Google Pixel 11 Pro Obsidian / 12GB RAM / 256GB', 2: 'Google Pixel 11 Pro XL Obsidian / 12GB RAM / 256GB', 3: 'Google Pixel 11 Pro Obsidian / 16GB RAM / 512GB' }[n], { 1: 23246, 2: 27000, 3: 29000 }[n], ['Mobily a tablety', 'Mobilní telefony', 'Google Pixel 11 Pro']) };
  };
  const r = await lookupK24({ title: 'Google Pixel 11 Pro 512GB - Olive - 16GB RAM', specs: { kind: 'phone', brand: 'GOOGLE', storageGb: 512 } }, null, { getPage });
  assert.equal(r.status, 'matched');
  assert.equal(r.reference.source, 'Mironet');
  assert.equal(r.reference.priceCzk, 29000, 'same storage first, the Pro XL is another model');
  assert.deepEqual(r.reports.map(x => [x.name, x.status]), [['K24', 'not_found'], ['Mironet', 'matched']]);
});

test('Parts are searched by brand and model from the title', async () => {
  const { partModel } = await import('../src/k24.js');
  assert.equal(partModel('Corsair RM750x 750W zdroj, plně modulární', 'psu'), 'corsair rm750x');
  assert.equal(partModel('SSD Samsung 990 Pro 1TB NVMe M.2', 'ssd'), 'samsung 990 pro');
  assert.equal(partModel('Kingston Fury Beast 16GB DDR4 3200MHz', 'ram'), 'kingston fury beast');
  assert.equal(partModel('Fractal Design North skříň', 'case'), 'fractal design north');
  assert.equal(partModel('RAM Kingston 16GB DDR4', 'ram'), null, 'no model, no lookup');
  const q = k24Query({ title: 'Kingston Fury Beast 16GB (2x8GB) DDR4 3200MHz', specs: { kind: 'ram', capacityGb: 16, memType: 'ddr4' } });
  assert.deepEqual(q.facts, { capacityGb: 16, memType: 'ddr4' });
});

test('A RAM kit of another size is not used', async () => {
  const ld = (name, price) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name, offers: { '@type': 'Offer', price: String(price), priceCurrency: 'CZK', availability: 'https://schema.org/InStock' } })}</script><script type="application/ld+json">${JSON.stringify({ '@type': 'BreadcrumbList', itemListElement: ['PC doplňky', 'PC komponenty', 'Paměti RAM'].map((name, i) => ({ position: i + 1, item: { name } })) })}</script>`;
  const names = { 1: 'Kingston Fury Beast Black 32GB [2x16GB 5200MHz DDR5 CL40 DIMM]', 2: 'Kingston Fury Beast Black 16GB [2x8GB 3200MHz DDR4 CL16 DIMM]' };
  const search = `<div id="products-list">${Object.entries(names).map(([n, name]) => `<div class="product-entry2"><div class="pe2-head"><a href="/product/${n}/p${n}.html">${name}</a></div></div>`).join('')}</div>`;
  const getPage = async url => url.includes('k24.cz/search') ? { url, html: search } : url.includes('k24.cz/product') ? { url, html: ld(names[url.match(/product\/(\d)/)[1]], { 1: 1600, 2: 1100 }[url.match(/product\/(\d)/)[1]]) } : { url, html: '' };
  const r = await lookupK24({ title: 'Kingston Fury Beast 16GB (2x8GB) DDR4 3200MHz', specs: { kind: 'ram', capacityGb: 16, memType: 'ddr4' } }, null, { getPage });
  assert.equal(r.status, 'matched');
  assert.equal(r.reference.priceCzk, 1100);
  assert.equal(r.reference.match, 'configuration');
});

test('A desktop is priced as the sum of its new CPU and graphics card', async () => {
  const job = { plan: { category: 'desktops' }, filters: { priceLookupLimit: 10, targetProfit: 0 }, items: [
    { title: 'Herní PC Ryzen 5 5600 RTX 3060 16GB', priceCzk: 8000, specs: { cpu: 'RYZEN 5 5600', gpu: 'RTX 3060' } },
    { title: 'PC Ryzen 5 5600', priceCzk: 3000, specs: { cpu: 'RYZEN 5 5600', gpu: null } },
    { title: 'Kancelářské PC i5-8500 UHD 630', priceCzk: 2000, specs: { cpu: 'I5-8500', gpu: 'UHD 630' } },
  ] };
  const asked = [];
  const prices = { 'RYZEN 5 5600': 2500, 'RTX 3060': 7000 };
  await enrichK24Prices(job, new AbortController().signal, { lookupK24: async item => { asked.push(item.specs.model); return prices[item.specs.model] ? { status: 'matched', reference: { priceCzk: prices[item.specs.model], source: 'K24', sourceId: 'k24', title: item.specs.model, inStock: true } } : { status: 'not_found' }; } });
  assert.deepEqual(asked.sort(), ['I5-8500', 'RTX 3060', 'RYZEN 5 5600'], 'each part once, integrated graphics never');
  assert.equal(job.items[0].valuation.reference.priceCzk, 9500);
  assert.equal(job.items[0].valuation.calculation.grossProfit, 1500);
  assert.equal(job.items[0].valuation.reference.build, true);
  assert.equal(job.items[1].valuation.reference.priceCzk, 2500);
  assert.equal(job.items[2].valuation.status, 'not_found');
});
