import test from 'node:test';
import assert from 'node:assert/strict';
import { extractHardware, hardwareMatches } from '../src/hardware.js';
import { extractPart, partMatches } from '../src/parts.js';
import { searchSchema } from '../src/schema.js';
import { mergeDuplicates } from '../src/duplicates.js';
import { alertText } from '../src/watch.js';

const pc = title => extractHardware({ title, description: '' });

test('Graphics class and "this series or newer"', () => {
  assert.deepEqual(['RTX 4060', 'GTX 1660 Super', 'RX 6700 XT', 'RX 9070 XT', 'RX 7900 XTX', 'RTX 2080 Ti', 'RX 580'].map(g => pc(`PC ${g}`).gpuTier), [60, 60, 70, 70, 90, 80, null]);
  const f = searchSchema.parse({ sources: ['bazos'], category: 'desktops', gpuVendor: 'nvidia', gpuSeries: 'rtx30+', gpuTier: '70' });
  assert.ok(hardwareMatches(pc('Herní PC RTX 4070 Ryzen 7'), f, 'desktops'));
  assert.ok(hardwareMatches(pc('Herní PC RTX 3070 Ryzen 7'), f, 'desktops'));
  assert.equal(hardwareMatches(pc('Herní PC RTX 2070 Ryzen 7'), f, 'desktops'), false, 'older than RTX 30');
  assert.equal(hardwareMatches(pc('Herní PC RTX 4060 Ryzen 7'), f, 'desktops'), false, 'another class');
  assert.equal(hardwareMatches(pc('Herní PC RTX 4070 Ryzen 7'), { ...f, gpuSeries: 'rtx30' }, 'desktops'), false, 'without "+" only that series');
  const card = extractPart({ title: 'Sapphire RX 6700 XT 12GB', description: '' }, 'gpu');
  assert.equal(card.tier, 70);
  assert.ok(partMatches(card, { series: 'rx6000+', tier: '70' }, 'gpu', false));
  assert.equal(partMatches(card, { series: 'rx7000+' }, 'gpu', false), false);
});

const listing = (id, source, title, priceCzk, specs = {}) => ({ id, source, title, priceCzk, url: `https://example.test/${id}`, score: 80, specs });

test('The same piece on Bazoš and Aukro becomes one card with the cheaper offer', () => {
  const items = mergeDuplicates([
    listing('b1', 'bazos', 'Herní PC Ryzen 5 5600 / RX 6700 XT 12GB / 16GB RAM / 1TB', 9000, { gpu: 'RADEON RX 6700XT' }),
    listing('a1', 'aukro', 'Herní PC Ryzen 5 5600, RX 6700 XT 12GB, 16GB RAM, 1TB', 8500, { gpu: 'RADEON RX 6700XT' }),
    listing('b2', 'bazos', 'Herní PC Ryzen 5 5600 / RTX 3060 12GB / 16GB RAM / 1TB', 8800, { gpu: 'RTX 3060' }),
    listing('a2', 'aukro', 'Notebook Lenovo ThinkPad T480 na díly', 1500),
  ]);
  assert.equal(items.length, 3);
  const merged = items.find(i => i.alsoOn);
  assert.equal(merged.id, 'a1', 'the cheaper offer leads');
  assert.deepEqual(merged.alsoOn.map(o => [o.id, o.priceCzk]), [['b1', 9000]]);
  assert.ok(items.some(i => i.id === 'b2' && !i.alsoOn), 'another GPU is another piece');
});

test('Different prices, same site or few shared words keep listings apart', () => {
  assert.equal(mergeDuplicates([listing('b1', 'bazos', 'Herní PC Ryzen 5 RX 6700 XT 16GB', 9000), listing('a1', 'aukro', 'Herní PC Ryzen 5 RX 6700 XT 16GB', 15000)]).length, 2);
  assert.equal(mergeDuplicates([listing('b1', 'bazos', 'Herní PC Ryzen 5 RX 6700 XT 16GB', 9000), listing('b2', 'bazos', 'Herní PC Ryzen 5 RX 6700 XT 16GB', 9000)]).length, 2);
  assert.equal(mergeDuplicates([listing('b1', 'bazos', 'RTX 3060 Ventus', 5000), listing('a1', 'aukro', 'RTX 3060 Gaming X', 5100)]).length, 2);
});

test('Watch alerts say why they came', () => {
  const filters = searchSchema.parse({ sources: ['bazos'], category: 'gpu', maxPrice: 5000 });
  const card = { specs: { kind: 'gpu', model: 'RADEON RX 6700XT' }, priceCzk: 4500 };
  assert.equal(alertText({ ...card, history: { isNew: true } }, filters), 'Nové RADEON RX 6700XT pod 5 000 Kč');
  assert.equal(alertText({ ...card, history: { isNew: false, previousPrice: 4900 } }, filters), 'Zlevněné RADEON RX 6700XT z 4 900 na 4 500 Kč');
  assert.equal(alertText({ specs: {}, priceCzk: 3000, history: { isNew: true } }, { ...filters, category: 'minipc', maxPrice: null }), 'Nové Mini PC za 3 000 Kč');
  const watched = searchSchema.parse({ sources: ['bazos'], category: 'minipc', cpuSeries: 'i5', gpuSeries: 'rtx30+', gpuTier: '70', cpuModel: 'i5-10400' });
  assert.deepEqual([watched.category, watched.cpuSeries, watched.gpuSeries, watched.gpuTier, watched.cpuModel], ['minipc', 'i5', 'rtx30+', '70', 'i5-10400'], 'a watched search keeps the new filters');
});

test('A card chosen within a series keeps the XT apart from the base card', () => {
  const f = searchSchema.parse({ sources: ['bazos'], category: 'desktops', gpuVendor: 'amd', gpuSeries: 'rx7000', gpuTier: 'RX 7600 XT' });
  const pc = gpu => extractHardware({ title: `Herní PC Ryzen 5 5600 ${gpu} 16GB` });
  assert.equal(hardwareMatches(pc('RX 7600 XT'), f, 'desktops'), true);
  assert.equal(hardwareMatches(pc('RX 7600'), f, 'desktops'), false);
  const gre = searchSchema.parse({ sources: ['bazos'], category: 'desktops', gpuVendor: 'amd', gpuTier: 'RX 7900 GRE' });
  assert.equal(hardwareMatches(pc('RX 7900 GRE'), gre, 'desktops'), true);
  assert.equal(hardwareMatches(pc('RX 7900 XTX'), gre, 'desktops'), false);
  assert.throws(() => searchSchema.parse({ sources: ['bazos'], gpuTier: 'cokoliv' }));
});
