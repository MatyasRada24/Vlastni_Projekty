import test from 'node:test';
import assert from 'node:assert/strict';
import { extractHardware, hardwareMatches } from '../src/hardware.js';
import { extractPart, partMatches } from '../src/parts.js';
import { searchSchema } from '../src/schema.js';

const series = title => { const h = extractHardware({ title, description: '' }); return [h.cpuSeries, h.gpuSeries]; };

test('CPU series from the chip or from the series alone', () => {
  assert.deepEqual(series('Lenovo ThinkPad T480 i5-8350U 16GB'), ['i5', null]);
  assert.deepEqual(series('Asus Vivobook Intel i7, 8GB RAM, 512GB SSD'), ['i7', null], 'the series without a model number');
  assert.deepEqual(series('HP Core Ultra 7 155H 32GB'), ['ultra7', null]);
  assert.deepEqual(series('Asus ROG Flow Z13 Ryzen AI Max+ 395 128GB'), ['aimax', null]);
  assert.deepEqual(series('Asus Zenbook S16 Ryzen AI 9 HX 370'), ['ai9', null]);
  assert.deepEqual(series('Dell Latitude Core 5 120U'), ['i5', null], 'Core 5 is the i5 tier');
  assert.deepEqual(series('MacBook Air M2 8GB 256GB'), ['m2', null]);
  assert.deepEqual(series('Surface Laptop Snapdragon X Elite X1E-78-100'), ['xelite', null]);
  assert.deepEqual(series('Mini PC Intel i5 nebo i7'), [null, null], 'two series leave it unknown');
});

test('GPU series by generation, with integrated graphics apart', () => {
  assert.deepEqual(series('Herní PC Ryzen 7 5800X RTX 3070'), ['r7', 'rtx30']);
  assert.deepEqual(series('PC Ryzen 5, RX 580 8GB'), ['r5', 'rx500']);
  assert.deepEqual(series('PC Xeon E5-2680, GTX 1060 6GB'), ['xeon', 'gtx10']);
  assert.deepEqual(series('Radeon 780M Ryzen 7 7840HS'), ['r7', 'amdigpu']);
  assert.deepEqual(series('Notebook Intel Iris Xe i5-1235U'), ['i5', 'iris']);
  assert.equal(series('MSI RX 7800 XT')[1], 'rx7000');
  assert.equal(series('Arc B580 PC')[1], 'arcb');
  assert.equal(series('PC GTX 960')[1], 'gtxold');
  assert.equal(series('Dell Precision RTX A2000')[1], 'nvpro');
});

test('Series filters for computers and components', () => {
  const f = searchSchema.parse({ sources: ['bazos'], category: 'laptops', cpuSeries: 'i7', gpuSeries: 'rtx40' });
  const legion = extractHardware({ title: 'Legion RTX 4060 i7-13700HX', description: '' });
  assert.ok(hardwareMatches(legion, f, 'laptops'));
  assert.equal(hardwareMatches(legion, { ...f, cpuSeries: 'i5' }, 'laptops'), false);
  assert.equal(hardwareMatches(extractHardware({ title: 'Legion RTX 4060', description: '' }), f, 'laptops'), false);
  const cpu = extractPart({ title: 'AMD Ryzen 9 7950X', description: '' }, 'cpu');
  assert.equal(cpu.series, 'r9');
  assert.ok(partMatches(cpu, { series: 'r9' }, 'cpu', false));
  assert.equal(partMatches(extractPart({ title: 'MSI GeForce RTX 3060 12GB', description: '' }, 'gpu'), { series: 'rtx40' }, 'gpu', true), false);
});

test('An exact CPU or GPU model, typed as people write it', () => {
  const pc = title => extractHardware({ title, description: '' });
  const f = searchSchema.parse({ sources: ['bazos'], category: 'desktops', cpuModel: 'i5 - 10400', gpuModel: 'RX 6800' });
  assert.ok(hardwareMatches(pc('PC Intel i5-10400F, RX 6800 16GB'), f, 'desktops'), 'the F suffix is the same chip');
  assert.equal(hardwareMatches(pc('PC Intel i5-10500, RX 6800 16GB'), f, 'desktops'), false);
  assert.equal(hardwareMatches(pc('PC Intel i5-10400, Radeon RX 6800 XT'), f, 'desktops'), false, 'the XT is another card');
  assert.ok(partMatches(extractPart({ title: 'GeForce RTX 3060 Ti 8GB', description: '' }, 'gpu'), { model: 'rtx 3060 ti' }, 'gpu', false));
  assert.equal(partMatches(extractPart({ title: 'GeForce RTX 3060 Ti 8GB', description: '' }, 'gpu'), { model: 'RTX 3060' }, 'gpu', false), false);
  assert.ok(partMatches(extractPart({ title: 'AMD Ryzen 5 5600X', description: '' }, 'cpu'), { model: 'Ryzen 5 5600' }, 'cpu', false));
});

test('Mac mini, iMac and Mac Studio are Apple computers with M chips up to M6', () => {
  assert.deepEqual(series('Mac mini M6 16GB 512GB'), ['m6', null]);
  assert.deepEqual(series('iMac 24 M3'), ['m3', null]);
  assert.deepEqual(series('Lenovo M2 SSD i5'), ['i5', null], 'an M.2 disk is no Apple chip');
});
