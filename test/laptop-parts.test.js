import test from 'node:test';
import assert from 'node:assert/strict';
import { laptopModel, namesLaptop, needLaptopParts, parseNotebookDilyProduct, parseBatteryShop, lookupLaptopParts, pickLaptopPart, createLaptopPartPricer } from '../src/laptopParts.js';
import { extractHardware } from '../src/hardware.js';
import { calculateNet } from '../public/pricing.js';

const laptop = title => ({ title, specs: extractHardware({ title }) });

test('The laptop model is read from the listing', () => {
  assert.deepEqual(laptopModel(laptop('Lenovo ThinkPad T480 i5-8350U 16GB rozbitý displej')).core, ['t480']);
  assert.deepEqual(laptopModel(laptop('HP ProBook 450 G5 i5 nefunkční klávesnice')).core, ['450', 'g5']);
  assert.equal(laptopModel(laptop('Lenovo IdeaPad 700-15ISK')).query, 'IdeaPad 700-15ISK');
  assert.deepEqual(laptopModel(laptop('Apple MacBook Air M1 13 2020')).aNumbers, ['a2337']);
  assert.deepEqual(laptopModel(laptop('MacBook Air 15 M2 8GB')).aNumbers, ['a2941']);
  assert.deepEqual(laptopModel(laptop('MacBook Pro 13 2017 A1708')).aNumbers, ['a1708']);
  assert.equal(laptopModel(laptop('Notebook Dell na díly')), null, 'no model, no lookup');
});

test('A part fits when its name holds the model in a row', () => {
  const t480 = laptopModel(laptop('Lenovo ThinkPad T480'));
  assert.equal(namesLaptop('Klávesnice pro LENOVO T470 T480 PL', t480), true);
  assert.equal(namesLaptop('Klávesnice pro LENOVO T480s', t480), false);
  const probook = laptopModel(laptop('HP ProBook 450 G5'));
  assert.equal(namesLaptop('Klávesnice pro HP ProBook 450 G5 455 G5', probook), true);
  assert.equal(namesLaptop('Klávesnice pro HP ProBook 450 G6', probook), false);
  assert.equal(namesLaptop('Baterie A2389 pro MacBook Air A2337 (M1, 2020)', laptopModel(laptop('MacBook Air M1'))), true);
});

const ld = (name, price) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name, offers: { price, priceCurrency: 'CZK', availability: 'InStock' } })}</script>`;

test('Notebook díly: the product price, not a recommended product below it', () => {
  const html = `${ld('Klávesnice pro LENOVO IDEAPAD 700-15ISK 700-17ISK LED', 846)}<h1>Klávesnice</h1><ul><li><h2>Cena: <span class="old-prices">846Kč</span></h2></li></ul><div class="product-thumb"><p class="price">600Kč</p></div>`;
  const p = parseNotebookDilyProduct(html, 'https://www.notebookdily.cz/k');
  assert.equal(p.priceCzk, 846);
  assert.equal(p.inStock, true);
  const sale = parseNotebookDilyProduct(html.replace('<span class="old-prices">846Kč</span>', '<span class="price-old">846Kč</span><span class="price-new">799Kč</span>'), 'https://www.notebookdily.cz/k');
  assert.equal(sale.priceCzk, 799, 'a sale price is shown in the product block');
});

test('BatteryShop: only laptop batteries, price with VAT, marked as compatible', () => {
  const item = (name, category, price) => `<div><a href="/produkt/${encodeURIComponent(name)}/">${name}</a><form><input name="NameItem" value="${name}"><input name="Category" value="${category}"><input name="PriceWDph" value="${price}"></form></div>`;
  const products = parseBatteryShop(item('Baterie T6 Power 01AV419', 'Baterie do NOTEBOOKU/Lenovo', '1216.05') + item('T6 Power adaptér 65W', 'Napájecí adaptéry, kabely/pro notebooky', '709'), 'https://www.batteryshop.cz/search.asp');
  assert.equal(products.length, 1);
  assert.equal(products[0].priceCzk, 1216);
  assert.equal(products[0].quality.label, 'kompatibilní');
});

test('Laptop parts are looked up once per model and land in the repair costs', async () => {
  const map = '<a href="https://www.notebookdily.cz/k1">Klávesnice pro LENOVO T470 T480 PL</a><a href="https://www.notebookdily.cz/k2">Klávesnice pro LENOVO T490</a><a href="https://www.notebookdily.cz/p1">Panty pro LENOVO T480</a>';
  const pages = {
    'https://www.notebookdily.cz/mapa-stranky': map,
    'https://www.notebookdily.cz/k1': ld('Klávesnice pro LENOVO T470 T480 PL', 990),
    'https://www.notebookdily.cz/p1': ld('Panty pro LENOVO T480', 450),
  };
  const asked = [];
  const battery = (name, price) => `<div><a href="/produkt/${price}/">${name}</a><form><input name="NameItem" value="${name}"><input name="Category" value="Baterie do NOTEBOOKU/Lenovo"><input name="PriceWDph" value="${price}"></form></div>`;
  pages['https://www.batteryshop.cz/search.asp?EXPS=ThinkPad%20T480&SearchType=all'] = battery('Baterie T6 Power 01AV478', 1427) + battery('Baterie T6 Power 01AV419', 1216) + battery('Baterie T6 Power L18C3PD1', 999);
  pages['https://www.batteryshop.cz/produkt/1216/'] = 'KOMPATIBILITA Lenovo ThinkPad T470 T480 A475';
  pages['https://www.batteryshop.cz/produkt/1427/'] = 'KOMPATIBILITA Lenovo ThinkPad T480s';
  pages['https://www.batteryshop.cz/produkt/999/'] = 'KOMPATIBILITA Lenovo ThinkPad T490s';
  const getPage = async url => { asked.push(url); return { url, html: pages[url] ?? '' }; };
  const need = needLaptopParts(laptop('Lenovo ThinkPad T480 i5'));
  const result = await lookupLaptopParts(need, null, { getPage });
  assert.equal(result.status, 'matched');
  assert.equal(pickLaptopPart(result.products, 'keyboard').priceCzk, 990);
  assert.equal(pickLaptopPart(result.products, 'chassis').priceCzk, 450);
  assert.equal(pickLaptopPart(result.products, 'battery').priceCzk, 1216, 'the cheaper T490s battery does not fit a T480');
  assert.equal(asked.includes('https://www.notebookdily.cz/k2'), false, 'another model is never opened');

  let calls = 0;
  const job = { filters: { priceLookupLimit: 5 }, items: [
    { ...laptop('Lenovo ThinkPad T480 nefunkční klávesnice'), defects: [{ id: 'keyboard', label: 'Klávesnice' }], priceCzk: 3000 },
    { ...laptop('Lenovo ThinkPad T480 16GB'), defects: [], priceCzk: 4000 },
  ] };
  const pricer = createLaptopPartPricer(job, new AbortController().signal, { lookupLaptopParts: async n => { calls++; return lookupLaptopParts(n, null, { getPage }); } });
  await pricer.finish(job.items);
  assert.equal(calls, 1);
  assert.equal(job.items[0].partPrices.keyboard.priceCzk, 990);
  const net = calculateNet(10000, job.items[0]);
  assert.ok(net.repairLines.some(l => l.czk === 990 && /díl/.test(l.label)), 'the keyboard part replaces the flat estimate');
});
