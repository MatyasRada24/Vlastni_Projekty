import {appVersion, calculateProfit, calculateNet, importCost, mergeCosts, costLabels, validateManualPrice, withManualPrice} from './pricing.js';
const $ = selector => document.querySelector(selector);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, x => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[x]));
const money = value => new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 2 }).format(value);
const names = { bazos: 'Bazoš', aukro: 'Aukro', ebay: 'eBay' };
function readLocal(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function writeLocal(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { toast('Prohlížeč nedovolil uložení dat.'); return false; } }
let favorites = readLocal('lovec-favorites', []), searches = readLocal('lovec-searches', []);
if (!Array.isArray(favorites)) favorites = [];
if (!Array.isArray(searches)) searches = [];
let job = null, currentSource = 'all', savedView = false, config = {}, polling = null, toastTimer;
let sellersView = false, sellersState = null;
let manualPrices = readLocal('lovec-manual-prices', {});
if (!manualPrices || typeof manualPrices !== 'object' || Array.isArray(manualPrices)) manualPrices = {};
const editingPrices = new Set(), priceDrafts = new Map(), priceErrors = new Map();
let costs = mergeCosts(readLocal('lovec-costs', null));
// A price entered once applies to every listing with the same model, CPU and GPU.
const configKey = specs => specs?.model && specs?.cpu && specs?.gpu ? `cfg:${[specs.model,specs.cpu,specs.gpu].map(v => String(v).toLowerCase().replace(/[^a-z0-9]/g,'')).join('|')}` : null;
const manualFor = item => manualPrices[item.id] ?? (configKey(item.specs) ? manualPrices[configKey(item.specs)] : undefined);
const findItem = id => (job?.items ?? []).find(x => x.id === id) ?? favorites.find(x => x.id === id);
const effectiveItem = item => {
  const target = item.valuation?.calculation?.targetProfit ?? job?.filters?.targetProfit ?? 0;
  const priced = withManualPrice(item,manualFor(item),target);
  return {...priced, manualShared: !manualPrices[item.id] && Boolean(manualFor(item)), net: calculateNet(priced.valuation?.calculation?.resaleEstimate, priced, costs, target, importCost(priced, costs))};
};
const bestProfit = item => item.net?.netProfit ?? item.valuation?.calculation?.grossProfit;
const initialEmptyState = $('#results').innerHTML;
let displayedLimit = 100, lastResultsKey = '';
const moreButton = document.createElement('button');
moreButton.className = 'secondary'; moreButton.hidden = true;
$('#results').insertAdjacentElement('afterend', moreButton);
moreButton.addEventListener('click', () => { displayedLimit += 100; renderItems(); });

function toast(text) { $('#toast').textContent = text; $('#toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3500); }
function showError(text) { $('#error').textContent = text; $('#error').hidden = !text; }
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json' } });
  const data = await response.json();
  if (!response.ok) throw new Error([data.error, data.details].filter(Boolean).join(' '));
  return data;
}
const terms = id => $(id).value.split(',').map(x => x.trim()).filter(Boolean);
const price = id => $(id).value.trim() === '' ? null : Number($(id).value);
function filters() {
  return { prompt: $('#prompt').value.trim(), sources: [...document.querySelectorAll('[name=source]:checked')].map(x => x.value), category: searchCategory(), condition: $('#condition').value, minPrice: price('#min-price'), maxPrice: price('#max-price'), includeTerms: terms('#include'), excludeTerms: terms('#exclude'), location: $('#location').value.trim(), region: $('#region').value, pages: Number($('#pages').value), detailLimit: Number($('#detail-limit').value), includeAuctions: $('#auctions').checked, includeUnknownPrice: $('#unknown-price').checked, usdRate: Number($('#usd-rate').value), eurRate: Number($('#eur-rate').value), gbpRate: Number($('#gbp-rate').value), ...deviceFilters(), part:partFilters(), includeUnknownSpecs:$('#unknown-specs').checked, lookupNewPrices:$('#lookup-prices').checked, priceLookupLimit:Number($('#price-lookup-limit').value), targetProfit:Number($('#target-profit').value), priceSources:[...document.querySelectorAll('[name=price-source]:checked')].map(x => x.value) };
}
// Components are one choice in the form; the server searches each kind as its own category.
const componentKinds = ['cpu','gpu','ram','ssd','case','psu','cooling','mb'];
const phoneBrands = [['APPLE','Apple'],['SAMSUNG','Samsung'],['GOOGLE','Google'],['XIAOMI','Xiaomi'],['HONOR','Honor'],['VIVO','Vivo'],['REALME','Realme'],['HUAWEI','Huawei'],['MOTOROLA','Motorola'],['NOKIA','Nokia'],['ONEPLUS','OnePlus'],['OPPO','Oppo'],['SONY','Sony'],['NOTHING','Nothing'],['FAIRPHONE','Fairphone']];
// Each phone maker's own chips first ("Google – Tensor"), then every other family.
const phoneChips = [['apple','Apple A · Bionic'],['tensor','Google Tensor'],['snapdragon','Qualcomm Snapdragon'],['exynos','Samsung Exynos'],['dimensity','MediaTek Dimensity'],['helio','MediaTek Helio'],['kirin','HiSilicon Kirin'],['unisoc','Unisoc']];
const brandChips = { APPLE:['apple'], GOOGLE:['tensor'], SAMSUNG:['exynos','snapdragon'], XIAOMI:['snapdragon','dimensity','helio'], HONOR:['snapdragon','dimensity'], VIVO:['dimensity','snapdragon'], REALME:['dimensity','snapdragon','helio','unisoc'], HUAWEI:['kirin'], MOTOROLA:['snapdragon','dimensity','helio'], ONEPLUS:['snapdragon','dimensity'], OPPO:['dimensity','snapdragon'], NOKIA:['snapdragon','unisoc'], SONY:['snapdragon'], NOTHING:['snapdragon','dimensity'], FAIRPHONE:['snapdragon'] };
// Listings write 1 TB as 1000 GB, so the terabyte steps are decimal.
const memorySteps = { computer: { ram:[8,16,32,64,128], storage:[256,512,1000,2000,4000] }, phones: { ram:[4,6,8,12,16], storage:[64,128,256,512,1000] } };
const parameterTexts = {
  desktops: ['Parametry stolního PC', 'Procesor a grafika (výrobce, řada, model), RAM a disk'],
  minipc: ['Parametry mini PC', 'Procesor a grafika (výrobce, řada, model), RAM a disk'],
  laptops: ['Parametry notebooku', 'Procesor a grafika (výrobce, řada, model), RAM a disk'],
  phones: ['Parametry telefonu', 'Značka, OS, procesor, RAM a úložiště'],
  cpu: ['Parametry procesoru', 'Značka, řada, model, patice a počet jader'],
  gpu: ['Parametry grafické karty', 'Značka, řada, model, VRAM a PCIe'],
  ram: ['Parametry RAM', 'Značka, typ, provedení, kapacita a frekvence'],
  ssd: ['Parametry SSD', 'Značka, rozhraní, PCIe, kapacita, rychlost, výdrž a zdraví'],
  case: ['Parametry PC skříně', 'Značka'],
  psu: ['Parametry zdroje', 'Značka, výkon, certifikace a modularita'],
  cooling: ['Parametry chlazení', 'Značka a typ chlazení'],
  mb: ['Parametry základní desky', 'Značka, patice, paměť, formát, M.2 sloty a PCIe'],
};
// Parameters: [filter key, field id, number or select, label in the "Aktivní:" summary].
const deviceFields = [
  ['brand','brand','select','Značka'], ['phoneOs','phone-os','select','OS'], ['phoneChip','phone-chip','select','Procesor'], ['cpuVendor','cpu-vendor','select','Procesor'], ['cpuSeries','cpu-series','select',''], ['cpuModel','cpu-model','text','CPU {}'], ['gpuVendor','gpu-vendor','select','Grafika'], ['gpuSeries','gpu-series','select',''], ['gpuTier','gpu-tier','select','Třída'], ['gpuModel','gpu-model','text','GPU {}'],
  ['minRamGb','min-ram','number','RAM ≥ {}'], ['ramType','ram-type','select','RAM'], ['minStorageGb','min-storage','number','Disk ≥ {}'], ['diskType','disk-type','select','Disk'],
];
const partFields = [
  ['chip','part-chip','select','Značka'], ['series','part-series','select',''], ['tier','part-tier','select','Třída'], ['model','part-model','text','Model {}'], ['brand','part-brand','select','Značka'], ['interface','part-interface','select','Rozhraní'], ['minCapacityGb','part-capacity','number','Kapacita ≥ {} GB'], ['minReadMbs','part-read','number','Čtení ≥ {} MB/s'],
  ['minTbw','part-tbw','number','Výdrž ≥ {} TBW'], ['minHealth','part-health','number','Zdraví ≥ {} %'], ['minVramGb','part-vram','number','VRAM ≥ {} GB'],
  ['socket','part-socket','select','Patice'], ['minCores','part-cores','number','Jader ≥ {}'], ['memType','part-mem','select','Paměť'], ['ramForm','part-ram-form','select','Provedení'],
  ['minMhz','part-mhz','number','≥ {} MHz'], ['minWatts','part-watts','number','Výkon ≥ {} W'], ['efficiency','part-efficiency','select','Certifikace'], ['modular','part-modular','select','Modularita'],
  ['boardForm','part-board','select','Formát'], ['minM2Slots','part-m2','number','M.2 ≥ {}'], ['pcie','part-pcie','select',''], ['cooling','part-cooling','select','Chlazení'],
];
const readFields = list => Object.fromEntries(list.map(([key,id,type]) => [key, type === 'number' ? price(`#${id}`) : $(`#${id}`).value]));
const deviceFilters = () => readFields(deviceFields);
const partFilters = () => readFields(partFields);
const searchCategory = () => $('#category').value === 'components' ? $('#component').value : $('#category').value;
// Every search is a category plus an optional model; each category remembers its own model text.
const categoryLabel = id => componentKinds.includes(id) ? `Komponenty · ${$('#component').querySelector(`option[value="${id}"]`)?.textContent ?? id}` : $('#category').querySelector(`option[value="${id}"]`)?.textContent ?? id;
const searchName = f => `${categoryLabel(f.category)}${f.prompt ? ` · ${f.prompt}` : ''}`;
let promptCategory = null;
const promptMemory = {};
function applyPromptMode() {
  const category = searchCategory();
  if (promptCategory !== null && category !== promptCategory) { promptMemory[promptCategory] = $('#prompt').value; $('#prompt').value = promptMemory[category] ?? ''; }
  promptCategory = category;
}
// Replaces a select's options and keeps the chosen value when the new list still has it.
function fillSelect(id, placeholder, options, keep = $(id).value) {
  $(id).innerHTML = `<option value="">${placeholder}</option>${options.map(([value,label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join('')}`;
  $(id).value = options.some(([value]) => String(value) === String(keep)) ? keep : '';
}
function applyCategory() {
  applyPromptMode();
  const category = $('#category').value;
  const kind = category === 'components' ? $('#component').value : null;
  document.querySelectorAll('[data-for]').forEach(el => { el.hidden = !el.dataset.for.split(' ').includes(category); });
  $('.hardware-filters').classList.toggle('computer-grid', ['desktops','minipc','laptops'].includes(category));
  document.querySelectorAll('[data-kind]').forEach(el => { el.hidden = !el.dataset.kind.split(' ').includes(kind); });
  $('#parameters-title').textContent = (parameterTexts[kind ?? category] ?? parameterTexts.laptops)[0];
  const steps = memorySteps[category === 'phones' ? 'phones' : 'computer'], size = gb => gb >= 1000 ? `${gb / 1000} TB` : `${gb} GB`;
  $('#ram-label').textContent = 'Velikost RAM alespoň';
  $('#storage-label').textContent = category === 'phones' ? 'Úložiště alespoň' : 'Velikost disku alespoň';
  fillSelect('#min-ram', 'Jakákoli', steps.ram.map(gb => [gb, size(gb)]));
  fillSelect('#min-storage', 'Jakákoli', steps.storage.map(gb => [gb, size(gb)]));
  fillSelect('#brand', 'Všechny značky', phoneBrands);
  applyPhoneChips();
  applyMakers(category, kind);
  applySeries();
  $('#part-model').placeholder = kind === 'gpu' ? 'Např. RX 6800' : 'Např. i5-10400';
  fillSelect('#part-brand', 'Všechny', config.partBrands?.[kind] ?? []);
  showActiveFilters();
}
// A chosen phone maker lists its own chips first.
function applyPhoneChips() {
  const own = brandChips[$('#brand').value] ?? [];
  fillSelect('#phone-chip', 'Jakýkoli', [...own.map(id => phoneChips.find(([chip]) => chip === id)), ...phoneChips.filter(([id]) => !own.includes(id))]);
}
const seriesTargets = () => [['#cpu-series','#cpu-vendor',config.cpuSeries], ['#gpu-series','#gpu-vendor',config.gpuSeries],
  ['#part-series','#part-chip',{ cpu:config.cpuSeries, gpu:config.gpuSeries }[$('#component').value]]];
// Graphics classes of the chosen maker, and the cards of each series ("RX 7700", "RX 7700 XT");
// a series without classes (RX 400/500, Vega, integrated) offers none.
const tierExamples = {
  nvidia: {50:'xx50 · RTX 3050, RTX 4050',60:'xx60 · RTX 3060, RTX 4060',70:'xx70 · RTX 3070, RTX 4070',80:'xx80 · RTX 3080, RTX 4080',90:'xx90 · RTX 3090, RTX 4090'},
  amd: {50:'x500 · RX 6500 XT',60:'x600 · RX 6600, RX 7600',70:'x700 · RX 6700 XT, RX 7700 XT',80:'x800 · RX 6800, RX 7800 XT',90:'x900 · RX 6900 XT, RX 7900 XTX'},
  rtx50: {50:'RTX 5050',60:'RTX 5060, RTX 5060 Ti',70:'RTX 5070, RTX 5070 Ti',80:'RTX 5080',90:'RTX 5090'},
  rtx40: {50:'RTX 4050',60:'RTX 4060, RTX 4060 Ti',70:'RTX 4070, RTX 4070 Super, RTX 4070 Ti, RTX 4070 Ti Super',80:'RTX 4080, RTX 4080 Super',90:'RTX 4090'},
  rtx30: {50:'RTX 3050',60:'RTX 3060, RTX 3060 Ti',70:'RTX 3070, RTX 3070 Ti',80:'RTX 3080, RTX 3080 Ti',90:'RTX 3090, RTX 3090 Ti'},
  rtx20: {60:'RTX 2060, RTX 2060 Super',70:'RTX 2070, RTX 2070 Super',80:'RTX 2080, RTX 2080 Super, RTX 2080 Ti'},
  gtx16: {50:'GTX 1650, GTX 1650 Super',60:'GTX 1660, GTX 1660 Super, GTX 1660 Ti'},
  gtx10: {50:'GTX 1050, GTX 1050 Ti',60:'GTX 1060',70:'GTX 1070, GTX 1070 Ti',80:'GTX 1080, GTX 1080 Ti'},
  gtxold: {50:'GTX 950',60:'GTX 960',70:'GTX 970',80:'GTX 980, GTX 980 Ti'},
  rx9000: {60:'RX 9060 XT',70:'RX 9070, RX 9070 XT'},
  rx7000: {60:'RX 7600, RX 7600 XT',70:'RX 7700, RX 7700 XT',80:'RX 7800 XT',90:'RX 7900 GRE, RX 7900 XT, RX 7900 XTX'},
  rx6000: {50:'RX 6500 XT',60:'RX 6600, RX 6600 XT, RX 6650 XT',70:'RX 6700, RX 6700 XT, RX 6750 XT',80:'RX 6800, RX 6800 XT',90:'RX 6900 XT, RX 6950 XT'},
  rx5000: {50:'RX 5500 XT',60:'RX 5600 XT',70:'RX 5700, RX 5700 XT'},
};
// Without a series a choice is a class (xx60); within a series each card is its own choice, the XT apart from the base card.
const tierOptions = (maker, series) => series
  ? Object.values(tierExamples[series] ?? {}).flatMap(text => text.split(', ')).map(card => [card, card])
  : Object.entries(tierExamples[maker] ?? {}).map(([tier, text]) => [tier, text]);
// The series field appears only once a maker is chosen and lists that maker's series alone;
// it keeps its place in the grid so the processor and graphics rows stay aligned.
// Graphics also offer a class (xx60, xx70…) for NVIDIA and AMD cards.
function applySeries() {
  for (const [id, makerId, list = {}] of seriesTargets()) {
    const maker = $(makerId).value, exact = maker ? list[maker] ?? [] : [];
    // "RTX 30 a novější" from an older saved search becomes "RTX 30".
    fillSelect(id, 'Jakákoli', exact, $(id).value.replace(/\+$/, ''));
    $(id).closest('label').classList.toggle('needs-maker', !exact.length);
  }
  for (const [id, makerId, seriesId] of [['#gpu-tier','#gpu-vendor','#gpu-series'], ['#part-tier','#part-chip','#part-series']]) {
    const maker = $(makerId).value;
    const tiers = ['nvidia','amd'].includes(maker) ? tierOptions(maker, $(seriesId).value) : [];
    fillSelect(id, 'Jakákoli', tiers);
    $(id).closest('label').classList.toggle('needs-maker', !tiers.length);
  }
}
// Makers that do not exist for the chosen goods: Snapdragon desktops, NVIDIA processors.
function applyMakers(category, kind) {
  const absent = [['#cpu-vendor','qualcomm',category === 'desktops'], ['#part-chip','nvidia',kind === 'cpu']];
  for (const [id, value, hide] of absent) {
    const option = $(id).querySelector(`option[value="${value}"]`);
    option.hidden = option.disabled = hide;
    if (hide && $(id).value === value) $(id).value = '';
  }
}
// Sections list the values that currently narrow the search, e.g. "Aktivní: Procesor AMD · RAM ≥ 16 GB".
function showActiveFilters() {
  const shown = el => !el.closest('[hidden]');
  const value = id => shown($(id)) ? $(id).value.trim() : '';
  const describe = ([,id,type,label]) => value(`#${id}`) && (type === 'select' ? `${label} ${$(`#${id}`).selectedOptions[0].textContent.split(' · ')[0]}`.trim() : label.replace('{}', $(`#${id}`).tagName === 'SELECT' ? $(`#${id}`).selectedOptions[0].textContent.replace(/^Alespoň /, '') : value(`#${id}`)));
  const parameters = [...deviceFields, ...partFields].map(describe).filter(Boolean);
  const more = [
    value('#include') && `Musí obsahovat ${value('#include')}`, value('#exclude') && `Nesmí obsahovat ${value('#exclude')}`,
    value('#location') && `Lokalita ${value('#location')}`, value('#region') && `Kraj ${$('#region').selectedOptions[0].textContent}`,
  ].filter(Boolean);
  const hint = (id, active, fallback) => { $(id).textContent = active.length ? `Aktivní: ${active.join(' · ')}` : fallback; $(id).classList.toggle('active-filters', active.length > 0); };
  hint('#parameters-hint', parameters, (parameterTexts[searchCategory()] ?? parameterTexts.laptops)[1]);
  hint('#more-hint', more, 'Weby, lokalita, výrazy, aukce a uložená hledání');
}
function restoreFilters(data) {
  const fields = { prompt:'prompt', condition:'condition', minPrice:'min-price', maxPrice:'max-price', location:'location', region:'region', pages:'pages', detailLimit:'detail-limit', usdRate:'usd-rate', eurRate:'eur-rate', gbpRate:'gbp-rate' };
  // Searches saved before the category rework used auto, all, graphics or consoles.
  const category = data.category === 'graphics' ? 'gpu' : data.category;
  if (componentKinds.includes(category)) { $('#category').value = 'components'; $('#component').value = category; }
  else $('#category').value = ['laptops','desktops','minipc','phones'].includes(category) ? category : 'laptops';
  $('#brand').value = '';
  applyCategory();
  $('#detail-limit').value = data.detailLimit ?? 60;
  for (const [key,id,fallback] of [['targetProfit','target-profit',0],['priceLookupLimit','price-lookup-limit',30]]) $(`#${id}`).value = data[key] ?? fallback;
  for (const [key,id] of deviceFields) { $(`#${id}`).value = String(data[key] ?? '').replace(id.endsWith('-series') ? /\+$/ : /(?!)/, ''); if (id === 'brand') applyPhoneChips(); if (id.endsWith('-vendor') || id === 'gpu-series') applySeries(); }
  for (const [key,id] of partFields) { $(`#${id}`).value = String(data.part?.[key] ?? '').replace(id.endsWith('-series') ? /\+$/ : /(?!)/, ''); if (id === 'part-chip' || id === 'part-series') applySeries(); }
  $('#unknown-specs').checked = data.includeUnknownSpecs ?? false;
  $('#lookup-prices').checked = data.lookupNewPrices ?? true;
  document.querySelectorAll('[name=price-source]').forEach(input => {input.checked = (data.priceSources ?? ['mironet','k24']).includes(input.value);});
  for (const [key,id] of Object.entries(fields)) if (data[key] !== undefined) $(`#${id}`).value = data[key] ?? '';
  // "Podle zadání" no longer exists; older searches were almost always for pieces to repair.
  if (data.condition === 'auto' || data.condition === undefined) $('#condition').value = 'damaged';
  for (const [key,id] of Object.entries({ includeAuctions:'auctions', includeUnknownPrice:'unknown-price' })) if (typeof data[key] === 'boolean') $(`#${id}`).checked = data[key];
  $('#include').value = (data.includeTerms ?? []).join(', '); $('#exclude').value = (data.excludeTerms ?? []).join(', ');
  if (data.sources) document.querySelectorAll('[name=source]').forEach(x => { x.checked = data.sources.includes(x.value); });
  showActiveFilters();
}
function visibleItems() {
  const defect = $('#defect-filter').value, hideRisky = $('#hide-risky').checked, showHidden = $('#show-hidden').checked, onlyNew = $('#only-new').checked;
  const items = (savedView ? favorites : job?.items ?? []).filter(item => currentSource === 'all' || item.source === currentSource || item.alsoOn?.some(other => other.source === currentSource))
    .filter(item => savedView || showHidden || !hiddenListings[item.id])
    .filter(item => !onlyNew || item.history?.isNew || item.history?.priceChange < 0)
    .filter(item => !defect || (item.defects ?? []).some(d => d.id === defect))
    .filter(item => !hideRisky || !(item.risks ?? []).some(r => r.level === 'block'))
    .map(effectiveItem);
  const sort = $('#sort').value;
  const endTime = item => Date.parse(item.endAt) > Date.now() ? Date.parse(item.endAt) : Infinity;
  if (sort === 'ending') return [...items].sort((a,b) => endTime(a) - endTime(b) || b.score - a.score);
  return [...items].sort((a,b) => sort === 'profit' ? (bestProfit(b) ?? -Infinity) - (bestProfit(a) ?? -Infinity) : sort === 'price' ? (a.priceCzk ?? Infinity) - (b.priceCzk ?? Infinity) : sort === 'price-desc' ? (b.priceCzk ?? -Infinity) - (a.priceCzk ?? -Infinity) : b.score - a.score);
}

// Aukro and eBay report an end time; Bazoš classifieds run until the seller removes them.
function endState(endAt, now = Date.now()) {
  const left = Date.parse(endAt) - now;
  if (!Number.isFinite(left)) return null;
  if (left <= 0) return { text:'Skončeno', level:'over' };
  const minutes = Math.floor(left / 60000), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
  const text = days >= 1 ? `Končí za ${days} d ${hours % 24} h` : hours >= 1 ? `Končí za ${hours} h ${minutes % 60} min` : `Končí za ${Math.max(1, minutes)} min`;
  return { text, level: hours < 1 ? 'urgent' : hours < 24 ? 'soon' : 'later' };
}
function endHtml(endAt) {
  const state = endAt && endState(endAt);
  if (!state) return '';
  const date = new Date(endAt).toLocaleString('cs-CZ', { weekday:'short', day:'numeric', month:'numeric', hour:'2-digit', minute:'2-digit' });
  return `<span class="ends" data-end="${escapeHtml(endAt)}" data-level="${state.level}"><b>${escapeHtml(state.text)}</b><small>${escapeHtml(date)}</small></span>`;
}
setInterval(() => document.querySelectorAll('.ends[data-end]').forEach(el => {
  const state = endState(el.dataset.end);
  if (state) { el.dataset.level = state.level; el.querySelector('b').textContent = state.text; }
}), 30000);

let hiddenListings = {};
// The same piece listed on another site; the card shows the cheapest offer.
function alsoOnHtml(item) {
  if (!item.alsoOn?.length) return '';
  const links = item.alsoOn.map(o => `<a href="${escapeHtml(o.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(names[o.source] ?? o.source)} · ${o.priceCzk == null ? 'cena neuvedena' : `${money(o.priceCzk)} Kč`}</a>`).join('');
  return `<p class="also-on"><span>Stejný kus i na</span>${links}<small>Tady je nejlevnější</small></p>`;
}
function historyHtml(item) {
  const h = item.history;
  if (!h) return '';
  if (h.priceChange < 0) return `<span class="history-tag down" title="Dříve ${money(h.previousPrice)} Kč">Zlevněno o ${money(-h.priceChange)} Kč</span>`;
  if (h.priceChange > 0) return `<span class="history-tag" title="Dříve ${money(h.previousPrice)} Kč">Zdraženo o ${money(h.priceChange)} Kč</span>`;
  if (h.isNew) return '<span class="history-tag new">Nové</span>';
  return `<span title="Poprvé viděno">od ${escapeHtml(new Date(h.firstSeen).toLocaleDateString('cs-CZ'))}</span>`;
}

function issuesHtml(item) {
  const defects = item.defects ?? [], risks = item.risks ?? [];
  if (!defects.length && !risks.length) return '';
  return `<div class="issues">${risks.map(r => `<span class="risk" data-level="${escapeHtml(r.level)}">${r.level === 'block' ? '⛔' : '⚠'} ${escapeHtml(r.label)}</span>`).join('')}${defects.map(d => `<span class="defect">${escapeHtml(d.label)}</span>`).join('')}</div>`;
}

function hardwareHtml(item) {
  if (!item.specs) return '';
  const specs = item.specs, gb = value => value == null ? null : `${value} GB`;
  const unit = (value, suffix) => value == null ? null : `${value}${suffix}`, upper = value => value?.toUpperCase();
  const partNames = { apple:'Apple', qualcomm:'Snapdragon', sata:'SATA 2,5″', nvme:'M.2 NVMe', m2sata:'M.2 SATA', m2:'M.2', nvidia:'NVIDIA', amd:'AMD', intel:'Intel', dimm:'DIMM', sodimm:'SO-DIMM', white:'80 PLUS', bronze:'Bronze', silver:'Silver', gold:'Gold', platinum:'Platinum', titanium:'Titanium', full:'Plně', semi:'Polomodulární', modular:'Modulární', none:'Ne', eatx:'E-ATX', atx:'ATX', matx:'Micro-ATX', itx:'Mini-ITX' };
  const label = value => partNames[value] ?? value;
  const seriesName = (list, id) => Object.values(list ?? {}).flat().find(([value]) => value === id)?.[1];
  const chipName = (exact, list, series, vendor) => exact ?? seriesName(list, series) ?? label(vendor);
  const brand = config.partBrands?.[specs.kind]?.find(([id]) => id === specs.brand)?.[1] ?? null;
  const pcie = unit(specs.pcie, '.0');
  const memory = specs.ramGb == null ? null : `${specs.ramGb} GB${specs.ramType ? ` ${specs.ramType.toUpperCase()}` : ''}`;
  const disk = specs.storageGb == null ? null : `${specs.storageGb} GB ${{ hdd:'HDD', sata:'SATA SSD', m2:'M.2 SSD' }[specs.diskType] ?? specs.storageType ?? ''}`.trim();
  const chips = { apple:'Apple A', tensor:'Tensor', snapdragon:'Snapdragon', exynos:'Exynos', dimensity:'Dimensity', helio:'Helio', kirin:'Kirin', unisoc:'Unisoc' };
  const parts = {
    ssd: [['Značka',brand],['Rozhraní',label(specs.interface)],['PCIe',pcie],['Kapacita',gb(specs.capacityGb)],['Čtení',unit(specs.readMbs,' MB/s')],['Výdrž',unit(specs.tbw,' TBW')],['Zdraví',unit(specs.healthPct,' %')]],
    gpu: [['Značka',label(specs.chip)],['Řada',seriesName(config.gpuSeries, specs.series)],['Třída',specs.tier ? `xx${specs.tier}` : null],['Model',specs.model],['VRAM',gb(specs.vramGb)],['PCIe',pcie]],
    cpu: [['Značka',label(specs.chip)],['Řada',seriesName(config.cpuSeries, specs.series)],['Model',specs.model],['Patice',specs.socket],['Jádra',specs.cores]],
    ram: [['Značka',brand],['Typ',upper(specs.memType)],['Provedení',label(specs.form)],['Kapacita',gb(specs.capacityGb)],['Frekvence',unit(specs.mhz,' MHz')]],
    psu: [['Značka',brand],['Výkon',unit(specs.watts,' W')],['Certifikace',label(specs.efficiency)],['Modulární',label(specs.modular)]],
    mb: [['Značka',brand],['Patice',specs.socket],['Paměť',upper(specs.memType)],['Formát',label(specs.form)],['M.2 sloty',specs.m2Slots],['PCIe',pcie]],
    case: [['Značka',brand]],
    cooling: [['Značka',brand],['Typ',{ air:'Vzduchové', liquid:'Vodní · AIO' }[specs.type]]],
  };
  const rows = parts[specs.kind] ?? (specs.kind === 'phone' ? [['Značka',specs.brand],['OS',{ ios:'iOS', android:'Android' }[specs.os]],['Procesor',chips[specs.chip]],['RAM',gb(specs.ramGb)],['Úložiště',gb(specs.storageGb)]]
    : item.category === 'laptops' ? [['Model',specs.model || specs.sku],['CPU',chipName(specs.cpu, config.cpuSeries, specs.cpuSeries, specs.cpuVendor)],['GPU',chipName(specs.gpu, config.gpuSeries, specs.gpuSeries, specs.gpuVendor)],['RAM',memory],['Disk',disk]]
    : [['CPU',chipName(specs.cpu, config.cpuSeries, specs.cpuSeries, specs.cpuVendor)],['GPU',chipName(specs.gpu, config.gpuSeries, specs.gpuSeries, specs.gpuVendor)],['RAM',memory],['Disk',disk]]);
  return `<dl class="specs">${rows.map(([label,value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value ?? 'Neznámé')}</dd></div>`).join('')}</dl>${specs.ambiguous?.length ? '<p class="price-note">Některé údaje v popisu si odporují nebo uvádějí více variant; zůstávají neznámé.</p>' : ''}`;
}

function manualFormHtml(item) {
  if (!editingPrices.has(item.id)) return '';
  const draft = priceDrafts.get(item.id) ?? manualFor(item) ?? {};
  const shared = configKey(item.specs) ? `<label class="check-label"><input name="sharedConfig" type="checkbox" ${draft.shared !== false ? 'checked' : ''}> Použít pro všechny nabídky ${escapeHtml(item.specs.model)} · ${escapeHtml(item.specs.cpu)} · ${escapeHtml(item.specs.gpu)}</label>` : '';
  return `<form class="manual-form" data-manual-form="${escapeHtml(item.id)}"><h5>Vlastní cena nového kusu</h5><p>Zadej cenu s DPH a odkaz na stejnou konfiguraci. Odkaz slouží jako tvůj podklad; aplikace ho automaticky neověřuje.</p><div class="manual-fields"><label>Cena nového · Kč<input name="newPrice" type="number" min="0.01" max="10000000" step="0.01" required value="${escapeHtml(draft.priceCzk ?? '')}" placeholder="Např. 20000"></label><label>Odkaz na nový kus<input name="referenceUrl" type="url" required maxlength="2000" placeholder="https://obchod.cz/notebook" value="${escapeHtml(draft.url ?? '')}"></label><label>Poznámka k ceně <span class="muted">volitelné</span><input name="priceNote" maxlength="180" placeholder="Např. přesné označení modelu nebo datum nabídky" value="${escapeHtml(draft.note ?? '')}"></label></div>${shared}<label class="check-label"><input name="confirmedNew" type="checkbox" required ${draft.confirmed ? 'checked' : ''}> Ověřil/a jsem, že cena patří novému kusu se shodnou konfigurací.</label><output class="manual-preview" aria-live="polite">${Number(draft.priceCzk) > 0 && item.priceCzk != null ? `Hrubý rozdíl: ${money(calculateProfit(Number(draft.priceCzk),item.priceCzk).grossProfit)} Kč` : 'Po zadání ceny se zobrazí hrubý rozdíl.'}</output><p class="manual-error" role="alert">${escapeHtml(priceErrors.get(item.id) ?? '')}</p><div class="manual-buttons"><button type="submit" class="primary">Použít vlastní cenu</button><button type="button" class="quiet-button" data-manual-close="${escapeHtml(item.id)}">Zrušit</button></div></form>`;
}

const matchLabels = { sku:'Výrobní označení', configuration:'Konfigurace', partial:'Model, CPU a GPU' };
const matchNotes = { sku:'Shodné výrobní označení', configuration:'Shoda modelu, CPU, GPU, RAM a disku', partial:'Orientační: shoda modelu, CPU a GPU. RAM a disk se mohou lišit.' };
function comparisonHtml(value) {
  const offers = value?.offers ?? [], reports = value?.reports ?? [];
  if (!offers.length && !reports.length) return '';
  return `<details class="price-details"><summary>Porovnat cenové podklady · ${offers.length} ${offers.length === 1 ? 'nabídka' : 'nabídek'}</summary>${offers.length ? `<div class="price-table-wrap"><table class="price-table"><thead><tr><th scope="col">Obchod / podklad</th><th scope="col">Cena nového</th><th scope="col">Shoda</th></tr></thead><tbody>${offers.map(offer => `<tr class="${offer.url === value.reference?.url && value.status !== 'manual' ? 'chosen' : ''}"><td><a href="${escapeHtml(offer.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(offer.source)} ↗</a><br><span class="price-note">${escapeHtml(offer.title)}</span></td><td>${money(offer.priceCzk)} Kč${offer.url === value.reference?.url && value.status !== 'manual' ? '<br><span class="price-note">Použito ve výpočtu</span>' : ''}</td><td>${matchLabels[offer.match] ?? 'Konfigurace'}<br><span class="price-note">${escapeHtml(new Date(offer.checkedAt).toLocaleString('cs-CZ'))}</span></td></tr>`).join('')}</tbody></table></div>` : ''}<div class="retailer-reports">${reports.map(report => `<div class="retailer-report" data-status="${escapeHtml(report.status)}"><strong>${escapeHtml(report.name)} · ${{matched:'shoda nalezena',not_found:'bez potvrzené shody',unavailable:'nepodařilo se ověřit'}[report.status] ?? 'čeká'}</strong>${escapeHtml(report.message ?? '')}${report.checked != null ? ` · ${report.checked} ověřených stránek` : ''}</div>`).join('')}</div><p class="price-note">Přednost má výrobní označení. Ze stejně silných shod vybíráme nejnižší cenu. Ostatní výbavu a aktuální nabídku ověř na webu obchodu.</p></details>`;
}

// What each repair costs: "Displej 599 Kč · Baterie 459 Kč". Phones list the four parts from the shop with a link
// to each; other goods list the estimates for their defects. Repairs the listing names are marked as counted.
// What each repair costs: "Displej · originál 8 899 Kč". Phones list four parts, laptops five, each linking to the
// part with its quality; other goods list the estimates for their defects. Repairs the listing names are counted.
const repairNames = {
  phone: { display:'Displej', battery:'Baterie', charging:'Nabíjecí konektor', chassis:'Zadní kryt' },
  laptop: { display:'Displej', battery:'Baterie', keyboard:'Klávesnice', charging:'Napájecí konektor', chassis:'Panty' },
};
function repairsHtml(item) {
  const parts = Object.entries(item.partPrices ?? {});
  const counted = new Set((item.defects ?? []).map(d => d.id));
  const labels = repairNames[item.specs?.kind === 'phone' ? 'phone' : 'laptop'];
  let rows;
  if (parts.length) rows = parts.map(([id, p]) => {
    const name = escapeHtml(labels[id] ?? costLabels[id] ?? id), mark = counted.has(id) ? ' class="counted" title="Závada z inzerátu, započteno v nákladech"' : '';
    if (p.status === 'matched') return `<li${mark}><a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(p.title)} · ${escapeHtml(p.source)}${p.inStock ? '' : ' · není skladem'}">${name}</a>${p.quality ? `<small class="${p.quality === 'originál' ? 'original' : ''}">${escapeHtml(p.quality)}</small>` : ''}<b>${money(p.priceCzk)} Kč</b></li>`;
    return `<li${mark}><span>${name}</span><b class="muted">${p.status === 'pending' ? 'hledám…' : counted.has(id) && costs.repair[id] != null ? `${money(costs.repair[id])} Kč (odhad)` : '—'}</b></li>`;
  });
  else rows = (item.net?.repairLines ?? []).map(l => `<li class="counted"><span>${escapeHtml(l.label)}</span><b>${money(l.czk)} Kč</b></li>`);
  if (!rows.length) return '';
  const sources = [...new Set(parts.filter(([, p]) => p.status === 'matched').map(([, p]) => p.source))];
  return `<div class="repair-prices"><span class="price-note">Ceny oprav${sources.length ? ` · díly: ${escapeHtml(sources.join(', '))}` : ''}</span><ul>${rows.join('')}</ul></div>`;
}
function valuationHtml(item) {
  const value = item.valuation, reference = value?.reference, calc = value?.calculation;
  const manual = value?.status === 'manual';
  // Heureka and Alza block automated access, so they are only offered as links the user opens.
  const query = item.specs?.sku || [item.specs?.brand, item.specs?.model].filter(Boolean).join(' ');
  const links = [...(value?.searchLinks ?? (value?.searchUrl ? [{name:'Mironet',url:value.searchUrl}] : [])),
    ...(query ? [{name:'Heurece',url:`https://www.heureka.cz/?h%5Bfraze%5D=${encodeURIComponent(query)}`},{name:'Alze',url:`https://www.alza.cz/search.htm?exps=${encodeURIComponent(query)}`}] : [])];
  const linksHtml = links.length ? `<div class="retailer-links">${links.filter(link=>link.url).map(link=>`<a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">Hledat na ${escapeHtml(link.name)} ↗</a>`).join('')}</div>` : '';
  const actions = `<div class="valuation-actions"><button type="button" class="text-button" data-manual-open="${escapeHtml(item.id)}">${manual ? 'Upravit vlastní cenu' : '+ Zadat vlastní cenu nového'}</button>${manual ? `<button type="button" class="quiet-button" data-manual-remove="${escapeHtml(item.id)}">Odstranit vlastní cenu</button>` : ''}</div>`;
  const market = value?.market;
  const marketHtml = market ? `<details class="price-details"><summary>Bazarové nabídky funkčních kusů · ${market.count}</summary><div class="price-table-wrap"><table class="price-table"><thead><tr><th scope="col">Inzerát</th><th scope="col">Cena</th></tr></thead><tbody>${market.listings.map(l => `<tr><td><a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(names[l.source] ?? l.source)} ↗</a><br><span class="price-note">${escapeHtml(l.title)}</span></td><td>${money(l.priceCzk)} Kč</td></tr>`).join('')}</tbody></table></div><p class="price-note">Medián ${money(market.median)} Kč z inzerátů prohlédnutých v tomto hledání (${escapeHtml(market.label)}, bez zmínky o závadě, pevná cena v Kč). Odhad prodeje počítá s 90 % mediánu, protože inzerované ceny bývají vyšší než prodejní.</p></details>` : '';
  if (!calc) return `<div class="valuation"><div class="valuation-top"><div><span class="valuation-kicker">Cenový podklad</span><h4>Cena nového zatím není ověřená</h4></div><span class="valuation-unknown">— Kč</span></div><p class="price-note">${escapeHtml(value?.message ?? (job?.status === 'running' ? 'Cenové porovnání proběhne po dokončení sběru nabídek.' : 'Můžeš doplnit vlastní ověřenou cenu nového kusu.'))}</p>${repairsHtml(item)}${linksHtml}${comparisonHtml(value)}${actions}${manualFormHtml(item)}</div>`;
  const net = item.net, headline = net?.netProfit ?? calc.grossProfit;
  const costTotal = net ? net.repair + net.shipping + net.fee + net.importCzk + net.sellFee : 0;
  const usesMarket = !manual && market && calc.resaleLabel;
  const title = manual ? 'Výpočet podle tvého podkladu' : usesMarket ? 'Prodej podle bazarového trhu' : `${reference.build ? 'Nové díly' : 'Nový kus'} · ${escapeHtml(reference.source)}`;
  const note = manual ? (item.manualShared ? 'Tvoje cena pro všechny nabídky se stejným modelem, CPU a GPU' : 'Cena a shoda potvrzená tebou') : usesMarket ? `${market.label[0].toUpperCase()}${market.label.slice(1)} · ${market.count} funkčních nabídek` : reference.note ?? matchNotes[reference.match] ?? matchNotes.configuration;
  // Phones and components priced from K24 or Mironet lead with the new price itself; the profit math stays below it.
  const k24 = !manual && !usesMarket && (['k24', 'mironet'].includes(reference?.sourceId) || reference?.build);
  const provenance = k24 ? (reference.match === 'partial' ? ['manual',`${reference.source} · orientační`] : ['', `${reference.source} · ${reference.inStock ? 'skladem' : 'není skladem'}`]) : manual ? ['manual','Tvoje cena'] : usesMarket ? (market.level === 'gpu' ? ['manual','Bazarový trh · hrubý'] : ['','Bazarový trh']) : reference.match === 'partial' ? ['manual','Orientační cena'] : ['','Ověřeno v obchodě'];
  const referenceHtml = reference ? `<a href="${escapeHtml(reference.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(reference.source)} · ${escapeHtml(reference.title)} ↗</a><p class="price-note">${manual ? 'Zadáno tebou' : `Nový, dostupný · ${reference.match === 'partial' ? 'orientační shoda' : 'ověřeno'}`} ${escapeHtml(new Date(reference.checkedAt ?? reference.enteredAt).toLocaleString('cs-CZ'))}.</p>` : '';
  return `<div class="valuation"><div class="valuation-top"><div><span class="valuation-kicker">${k24 ? (reference.build ? 'Cena nových dílů' : 'Cena nového kusu') : net ? 'Čistý odhad po opravě' : 'Hrubý rozdíl před opravou'}</span><h4>${title}</h4><span class="price-note">${escapeHtml(note)}</span>${!manual && !usesMarket && value.range?.count > 1 && value.range.max > value.range.min ? `<span class="price-note">Rozpětí ${value.range.count} nabídek: ${money(value.range.min)} – ${money(value.range.max)} Kč</span>` : ''}</div><div class="valuation-total">${k24 ? `<b>${money(reference.priceCzk)} Kč</b>` : `<b class="${headline < 0 ? 'negative' : ''}">${headline == null ? '— Kč' : `${money(headline)} Kč`}</b>`}<br><span class="provenance ${provenance[0]}">${provenance[1]}</span></div></div><div class="valuation-math"><div><span>Cena nového</span><strong>${reference ? `${money(reference.priceCzk)} Kč` : '—'}</strong></div>${calc.resaleLabel ? `<div><span>${escapeHtml(calc.resaleLabel)}</span><strong>${money(calc.resaleEstimate)} Kč</strong></div>` : ''}<div><span>Náklady (oprava, doprava…)</span><strong>${money(costTotal)} Kč</strong></div><div><span>Hrubý rozdíl</span><strong>${calc.grossProfit == null ? '—' : `${money(calc.grossProfit)} Kč`}</strong></div><div><span>Max. nákup pro čistý zisk ${money(calc.targetProfit)} Kč</span><strong>${money(net?.maxPurchasePrice ?? calc.maxPurchasePrice)} Kč</strong></div></div>${repairsHtml(item)}${referenceHtml}<p class="price-note">Náklady na opravu jsou odhad podle typu závady, ne diagnóza.${item.saleType === 'auction' ? ' Počítáno z aktuálního příhozu.' : ''}</p>${marketHtml}${linksHtml}${comparisonHtml(value)}${actions}${manualFormHtml(item)}</div>`;
}
function renderItems() {
  const items = visibleItems();
  const priced = items.filter(item => bestProfit(item) != null);
  $('#stat-found').innerHTML = `${items.length} <small>nabídek</small>`;
  $('#stat-priced').innerHTML = `${priced.length} <small>oceněných</small>`;
  $('#stat-profit').textContent = priced.length ? `${money(Math.max(...priced.map(bestProfit)))} Kč` : '—';
  moreButton.hidden = items.length <= displayedLimit;
  moreButton.textContent = `Zobrazit dalších ${Math.min(100,Math.max(0,items.length-displayedLimit))} · nyní ${Math.min(items.length,displayedLimit)} z ${items.length}`;
  $('#results-title').innerHTML = `${savedView ? 'Uložené nabídky' : 'Nalezené nabídky'} <span class="count">${items.length}</span>`;
  $('#saved-count').textContent = favorites.length;
  $('#export').disabled = !items.length;
  $('#nav-search').classList.toggle('active', !savedView && !sellersView); $('#nav-saved').classList.toggle('active', savedView && !sellersView);
  if (!items.length) {
    lastResultsKey = '';
    if (!job && !savedView) { $('#results').innerHTML = initialEmptyState; return; }
    const title = savedView ? 'Zatím tu není žádná uložená nabídka.' : job?.status === 'running' ? 'Agent právě prochází nabídky.' : 'V prohlédnutém vzorku není shoda.';
    const description = savedView ? 'U nabídky klikni na „Uložit“. Oblíbené zůstanou v tomto prohlížeči.' : job?.status === 'running' ? 'Nalezené nabídky se zobrazují průběžně. Procházení můžeš kdykoliv zastavit.' : 'Zkontroluj stav zdrojů a vyhledávací plán. Zkus více stránek, obecnější zadání nebo volnější filtry.';
    const reasons = !savedView && job?.rejections?.length ? `<ul class="rejections"><li class="rejections-title">Nejčastější důvody vyřazení</li>${job.rejections.map(r => `<li><span>${escapeHtml(r.reason)}</span><b>${r.count}×</b></li>`).join('')}</ul>` : '';
    $('#results').innerHTML = `<div class="empty"><span class="empty-symbol">⌕</span><h3>${title}</h3><p>${description}</p>${reasons}</div>`;
    return;
  }
  const shown = items.slice(0,displayedLimit);
  const key = JSON.stringify([shown, favorites.map(x=>x.id),[...editingPrices],[...priceErrors],followedIds()]);
  if (key === lastResultsKey) return;
  lastResultsKey = key;
  patchResults(shown.map(item => {
    const saved = favorites.some(x => x.id === item.id);
    const saleType = { auction:'Aukce · aktuální příhoz', fixed:'Kup teď', classified:'Inzerát', unknown:'Typ prodeje neověřen' }[item.saleType];
    return `<article class="listing" data-id="${escapeHtml(item.id)}">
      ${item.image ? `<img class="listing-image" loading="lazy" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" referrerpolicy="no-referrer">` : '<div class="listing-image image-placeholder">Bez fotografie</div>'}
      <div><div class="listing-meta"><span class="source-tag">${escapeHtml(names[item.source])}</span>${historyHtml(item)}<span>·</span><span>${escapeHtml(item.location || 'Lokalita neuvedena')}</span><span>·</span><span>Textová shoda ${item.score}/100</span></div><h3><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a></h3>${alsoOnHtml(item)}<p class="listing-desc">${escapeHtml(item.description || 'Ve výpisu není podrobný popis.')}</p>${issuesHtml(item)}${hardwareHtml(item)}<div class="reasons">${item.reasons.map(r => `<span class="reason">${escapeHtml(r)}</span>`).join('')}</div><details><summary>Co ještě ověřit (${item.warnings.length})</summary><ul>${item.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>${item.endAt ? `<p>Konec: ${escapeHtml(new Date(item.endAt).toLocaleString('cs-CZ'))}</p>` : ''}</details></div>
      <div class="listing-price"><span class="price">${item.priceCzk === null ? 'Cena neznámá' : `${item.currency !== 'CZK' ? '≈ ' : ''}${money(item.priceCzk)} Kč`}</span>${item.currency !== 'CZK' && item.price !== null ? `<span class="original-price">${money(item.price)} ${escapeHtml(item.currency)}</span>` : ''}<span class="price-note">${escapeHtml(saleType)}</span>${endHtml(item.endAt)}<span class="price-note">${item.shippingCzk === null ? 'Doprava nezjištěna' : `Doprava od ${money(item.shippingCzk)} Kč`}</span><a class="primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Otevřít nabídku <span>↗</span></a><div class="card-actions"><button class="bookmark ${saved ? 'saved' : ''}" data-save="${escapeHtml(item.id)}">${saved ? '★ Uloženo' : '☆ Uložit'}</button><button class="bookmark" data-hide="${escapeHtml(item.id)}">${hiddenListings[item.id] ? 'Zrušit skrytí' : 'Skrýt'}</button>${followHtml(item)}</div></div>
      ${valuationHtml(item)}
    </article>`;
  }), shown.map(item => item.id));
}

// Only cards whose markup changed are rebuilt; unchanged cards keep their DOM, loaded photos and open sections.
const renderedCards = new Map();
function patchResults(htmls, ids) {
  const container = $('#results');
  [...container.children].forEach(el => { if (el.tagName !== 'ARTICLE') el.remove(); });
  const existing = new Map([...container.children].map(el => [el.dataset.id, el]));
  ids.forEach((id, index) => {
    let el = existing.get(id);
    if (!el || renderedCards.get(id) !== htmls[index]) {
      const template = document.createElement('template');
      template.innerHTML = htmls[index].trim();
      const fresh = template.content.firstElementChild;
      if (el) {
        const open = new Set([...el.querySelectorAll('details[open]')].map(d => d.className));
        fresh.querySelectorAll('details').forEach(d => { if (open.has(d.className)) d.open = true; });
        el.replaceWith(fresh);
      }
      el = fresh;
      renderedCards.set(id, htmls[index]);
    }
    if (container.children[index] !== el) container.insertBefore(el, container.children[index] ?? null);
    existing.delete(id);
  });
  existing.forEach((el, id) => { el.remove(); renderedCards.delete(id); });
}
function renderJob() {
  if (!job) return;
  let updatedFavorites = false;
  favorites = favorites.map(saved => {
    const current = job.items.find(item => item.id === saved.id);
    if (saved.valuation?.status === 'pending' && current?.valuation && current.valuation.status !== 'pending') {
      updatedFavorites = true;
      return {...current,savedAt:saved.savedAt};
    }
    return saved;
  });
  if (updatedFavorites) writeLocal('lovec-favorites',favorites);
  $('#activity').hidden = false;
  $('#phase').textContent = job.phase;
  const seconds = Math.round((new Date(job.finishedAt ?? Date.now()) - new Date(job.createdAt)) / 1000);
  $('#elapsed').textContent = `${seconds} s`;
  $('#source-status').innerHTML = job.filters.sources.map(source => {
    const state = job.sources[source];
    return `<div class="source-state" data-status="${escapeHtml(state?.status || 'waiting')}"><strong>${names[source]}${state?.status === 'done' ? ' · hotovo' : ''}</strong>${escapeHtml(state?.message || 'Čeká na plán…')}${state ? `<small>${state.scanned} nabídek · ${state.pages} stránek · ${state.details}/${state.detailCandidates ?? 0} popisů${state.discoveryPages ? ` · ${state.discoveryPages} širších stránek eBay` : ""}${state.cachedPages ? ` · ${state.cachedPages} stránek z mezipaměti` : ''}</small><small>${escapeHtml(state.warnings.join(' '))}</small><a href="${escapeHtml(state.url)}" target="_blank" rel="noopener noreferrer">Otevřít zdroj ↗</a>` : ''}</div>`;
  }).join('');
  $('#plan-box').hidden = !job.plan;
  if (job.plan) {
    const p = job.plan;
    $('#plan-content').innerHTML = `<strong>${escapeHtml(categoryLabel(p.category))}</strong><p>${escapeHtml(p.explanation)}</p><p>Česky: ${escapeHtml(p.queryCs)} · eBay: ${escapeHtml(p.queryEn)}<br>Stav: ${p.damaged ? 'Hledat zmínku o poškození / netestovaném stavu' : 'Jakýkoliv'}</p><p>Skupiny výrazů (v každé stačí jeden): ${p.termGroups.map(g => `[${g.map(escapeHtml).join(' / ')}]`).join(' + ')}<br>Vyloučeno: ${escapeHtml(p.excludeTerms.join(', ') || 'nic')}</p>${p.warning ? `<p class="notice">${escapeHtml(p.warning)}</p>` : ''}`;
  }
  const scanned = Object.values(job.sources).reduce((sum, x) => sum + x.scanned, 0);
  $('#scan-summary').textContent = `${scanned} prohlédnutých nabídek · ${new Date(job.createdAt).toLocaleTimeString('cs-CZ', { hour:'2-digit', minute:'2-digit' })}`;
  const running = job.status === 'running';
  $('#activity').dataset.running = String(running);
  $('#search-button').disabled = running; $('#cancel-button').hidden = !running;
  if (!running) clearTimeout(polling);
  renderItems();
}

async function poll() {
  try { job = await api(`/api/search/${job.id}`); renderJob(); if (job.status === 'running') polling = setTimeout(poll, 1200); }
  catch (error) { showError(`Nepodařilo se získat průběh: ${error.message}`); $('#search-button').disabled = false; }
}
$('#search-form').addEventListener('submit', async event => {
  event.preventDefault(); showError('');
  const data = filters(); displayedLimit = 100;
  if (!data.sources.length) return showError('Vyber alespoň jeden web.');
  if (data.lookupNewPrices && !data.priceSources.length) { $('#more-filters').open = true; return showError('Vyber alespoň jeden obchod pro cenu nového kusu.'); }
  if (!data.priceSources.length) data.priceSources = ['mironet','k24'];
  if (data.minPrice !== null && data.maxPrice !== null && data.minPrice > data.maxPrice) return showError('Cena od nesmí být vyšší než cena do.');
  $('#search-button').disabled = true; savedView = false; currentSource = 'all';
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x.dataset.source === 'all'));
  try { job = await api('/api/search', { method:'POST', body: JSON.stringify(data) }); writeLocal('lovec-active-job', job.id); writeLocal('lovec-last-filters', data); renderJob(); polling = setTimeout(poll, 800); }
  catch (error) { showError(error.message); $('#search-button').disabled = false; }
});
$('#cancel-button').addEventListener('click', async () => { if (!job) return; try { await api(`/api/search/${job.id}/cancel`, { method:'POST', body:'{}' }); toast('Zastavuji vyhledávání…'); } catch(e) { showError(e.message); } });
$('#source-tabs').addEventListener('click', event => { const tab = event.target.closest('[data-source]'); if (!tab) return; currentSource = tab.dataset.source; document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === tab)); renderItems(); });
$('#category').addEventListener('change', () => applyCategory());
$('#component').addEventListener('change', () => applyCategory());
$('#brand').addEventListener('change', applyPhoneChips);
for (const id of ['#cpu-vendor','#gpu-vendor','#part-chip','#gpu-series','#part-series']) $(id).addEventListener('change', applySeries);
$('#search-form').addEventListener('input', showActiveFilters);
$('#search-form').addEventListener('change', showActiveFilters);
$('#sort').addEventListener('change', renderItems);
$('#defect-filter').addEventListener('change', renderItems);
$('#show-hidden').addEventListener('change', renderItems);
$('#only-new').addEventListener('change', renderItems);
$('#hide-risky').addEventListener('change', renderItems);
$('#results').addEventListener('click', event => {
  const example = event.target.closest('[data-prompt]');
  if (example) {
    const kind = example.dataset.category;
    if (componentKinds.includes(kind)) { $('#category').value = 'components'; $('#component').value = kind; } else $('#category').value = kind;
    applyCategory(); $('#prompt').value = example.dataset.prompt; $('#condition').value = 'damaged'; $('#prompt').focus(); return;
  }
  const open = event.target.closest('[data-manual-open]');
  if (open) {
    const id=open.dataset.manualOpen;editingPrices.add(id);priceErrors.delete(id);
    if (!priceDrafts.has(id)) { const item = findItem(id); priceDrafts.set(id,{...(item ? manualFor(item) : manualPrices[id]), shared: item ? !manualPrices[id] : false}); }
    renderItems();document.querySelector(`[data-manual-form="${CSS.escape(id)}"] input`).focus();return;
  }
  const close = event.target.closest('[data-manual-close]');
  if (close) {editingPrices.delete(close.dataset.manualClose);priceDrafts.delete(close.dataset.manualClose);priceErrors.delete(close.dataset.manualClose);renderItems();return;}
  const remove = event.target.closest('[data-manual-remove]');
  if (remove) {
    const id=remove.dataset.manualRemove, next={...manualPrices}, key=configKey(findItem(id)?.specs);delete next[id];if (key) delete next[key];
    if (!writeLocal('lovec-manual-prices',next)) return;
    manualPrices=next;editingPrices.delete(id);priceDrafts.delete(id);priceErrors.delete(id);renderItems();toast('Vlastní cena odstraněna. Používá se dostupný automatický podklad.');return;
  }
  const hide = event.target.closest('[data-hide]');
  if (hide) {
    const id = hide.dataset.hide, item = job?.items.find(x => x.id === id) ?? favorites.find(x => x.id === id);
    api('/api/hidden', { method:'POST', body: JSON.stringify({ id, hidden: !hiddenListings[id], title: item?.title ?? '' }) })
      .then(map => { const wasHidden = Boolean(hiddenListings[id]); hiddenListings = map; lastResultsKey = ''; renderItems(); toast(wasHidden ? 'Nabídka je znovu vidět.' : 'Nabídka skryta. Najdeš ji přes „Zobrazit skryté“.'); })
      .catch(error => showError(error.message));
    return;
  }
  const follow = event.target.closest('[data-follow-seller]');
  if (follow) { void followSeller(follow.dataset.followSource, follow.dataset.followSeller, follow); return; }
  const button = event.target.closest('[data-save]'); if (!button) return;
  const id = button.dataset.save;
  if (favorites.some(x => x.id === id)) favorites = favorites.filter(x => x.id !== id);
  else { const item = job?.items.find(x => x.id === id); if (item) favorites.push({ ...item, savedAt: new Date().toISOString() }); }
  writeLocal('lovec-favorites', favorites); renderItems();
});
function readManualForm(form) {
  return {priceCzk:form.elements.newPrice.valueAsNumber,url:form.elements.referenceUrl.value.trim(),note:form.elements.priceNote.value.trim(),confirmed:form.elements.confirmedNew.checked,shared:Boolean(form.elements.sharedConfig?.checked)};
}
$('#results').addEventListener('input', event => {
  const form=event.target.closest('[data-manual-form]');if (!form) return;
  const id=form.dataset.manualForm, draft=readManualForm(form);priceDrafts.set(id,draft);
  const item=(savedView ? favorites : job?.items ?? []).find(item=>item.id===id);
  const calc=calculateProfit(draft.priceCzk,item?.priceCzk);
  form.querySelector('.manual-preview').textContent=calc?.grossProfit != null ? `Hrubý rozdíl: ${money(calc.grossProfit)} Kč` : 'Pro výpočet potřebujeme cenu nového i nákupní cenu.';
});
$('#results').addEventListener('submit', event => {
  const form=event.target.closest('[data-manual-form]');if (!form) return;event.preventDefault();
  const id=form.dataset.manualForm;
  try {
    const draft=readManualForm(form), entry=validateManualPrice(draft), key=draft.shared ? configKey(findItem(id)?.specs) : null;
    const next={...manualPrices};
    if (key) { next[key]=entry; delete next[id]; } else next[id]=entry;
    if (!writeLocal('lovec-manual-prices',next)) return;
    manualPrices=next;editingPrices.delete(id);priceDrafts.delete(id);priceErrors.delete(id);renderItems();toast('Tvoje cena je uložená. Výpočet, řazení i export ji používají.');
  } catch(error) {priceErrors.set(id,error.message);form.querySelector('.manual-error').textContent=error.message;}
});
$('#nav-search').addEventListener('click', () => { showSellers(false); savedView = false; renderItems(); });
$('#nav-saved').addEventListener('click', () => { showSellers(false); savedView = true; renderItems(); });

// Followed sellers: the server keeps their offers and checks them again when they are older than 30 minutes.
// Offers marked new when the view opened keep the mark until the view is left, although the server already counts them as seen.
const followedIds = () => (sellersState?.sellers ?? []).map(s => s.id);
const sellerId = (source, login) => `${source}:${String(login).toLowerCase()}`;
function followHtml(item) {
  if (!item.seller || !['aukro','ebay'].includes(item.source)) return '';
  return followedIds().includes(sellerId(item.source, item.seller)) ? `<button class="bookmark" disabled>✓ Sleduješ ${escapeHtml(item.seller)}</button>`
    : `<button class="bookmark" data-follow-source="${escapeHtml(item.source)}" data-follow-seller="${escapeHtml(item.seller)}" title="Prodejce ${escapeHtml(item.seller)}">+ Sledovat prodejce</button>`;
}
let sellerHighlights = new Set(), sellerLimit = 120, sellerPoll = null;
const rateFor = currency => currency === 'CZK' ? 1 : ({ USD:Number($('#usd-rate').value), EUR:Number($('#eur-rate').value), GBP:Number($('#gbp-rate').value) }[currency] || null);
const offerCzk = offer => offer.price == null || !rateFor(offer.currency) ? null : Math.round(offer.price * rateFor(offer.currency));
function renderSellers(state) {
  sellersState = state;
  const unseen = state.newCount;
  $('#sellers-count').hidden = !unseen; $('#sellers-count').textContent = unseen;
  if (!sellersView) { lastResultsKey = ''; renderItems(); return; }
  for (const offer of state.offers) if (offer.isNew || offer.isCheaper) sellerHighlights.add(offer.id);
  const filter = $('#seller-filter').value;
  $('#seller-filter').innerHTML = '<option value="">Všichni prodejci</option>' + state.sellers.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.login)} · ${escapeHtml(names[s.source])}</option>`).join('');
  $('#seller-filter').value = state.sellers.some(s => s.id === filter) ? filter : '';
  $('#seller-list').innerHTML = state.sellers.map(s => `<div class="seller-chip" data-error="${Boolean(s.error)}"><div><a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.login)} ↗</a><small>${escapeHtml(names[s.source])} · ${s.checkedAt ? `${s.count}${s.total > s.count ? ` z ${s.total}` : ''} nabídek · ${timeText(s.checkedAt)}` : 'načítám…'}${s.newCount ? ` · <b>${s.newCount} nových</b>` : ''}</small>${s.error ? `<small class="seller-error">${escapeHtml(s.error)}</small>` : ''}</div><button type="button" class="quiet-button" data-unfollow="${escapeHtml(s.id)}" aria-label="Přestat sledovat ${escapeHtml(s.login)}">✕</button></div>`).join('');
  const sort = $('#seller-sort').value, onlyNew = $('#seller-only-new').checked;
  const offers = state.offers.filter(o => (!filter || o.sellerId === filter) && (!onlyNew || sellerHighlights.has(o.id))).map(o => ({ ...o, czk:offerCzk(o), highlighted:sellerHighlights.has(o.id) }))
    .sort((a,b) => sort === 'price' ? (a.czk ?? Infinity) - (b.czk ?? Infinity) : sort === 'price-desc' ? (b.czk ?? -Infinity) - (a.czk ?? -Infinity)
      : sort === 'ending' ? (a.endAt ? Date.parse(a.endAt) : Infinity) - (b.endAt ? Date.parse(b.endAt) : Infinity)
      : Number(b.highlighted) - Number(a.highlighted) || b.firstSeen.localeCompare(a.firstSeen));
  $('#sellers-offer-count').textContent = offers.length;
  $('#sellers-status').textContent = state.refreshing ? 'Načítám nabídky prodejců…' : state.sellers.length ? `${state.offers.length} nabídek od ${state.sellers.length} prodejců` : '';
  $('#sellers-refresh').disabled = state.refreshing || !state.sellers.length;
  const saleTypes = { auction:'Aukce', fixed:'Kup teď', classified:'Inzerát', unknown:'' };
  $('#seller-offers').innerHTML = !state.sellers.length ? '<div class="empty"><h3>Zatím nesleduješ žádného prodejce.</h3><p>Vlož odkaz na prodejce, nebo u nalezené nabídky z Aukra či eBay klikni na „Sledovat prodejce“.</p></div>'
    : !offers.length ? `<div class="empty"><h3>${state.refreshing ? 'Načítám nabídky…' : 'Žádné nabídky k zobrazení.'}</h3></div>`
    : offers.slice(0, sellerLimit).map(o => `<article class="seller-offer">${o.image ? `<img loading="lazy" src="${escapeHtml(o.image)}" alt="" referrerpolicy="no-referrer">` : '<div class="image-placeholder">Bez fotografie</div>'}<div class="seller-offer-body"><div class="listing-meta"><span class="source-tag">${escapeHtml(names[o.source])}</span><span>${escapeHtml(o.seller)}</span>${o.highlighted ? (o.previousPrice != null && !o.isNew ? `<span class="history-tag down">Zlevněno z ${money(o.previousPrice)} ${escapeHtml(o.currency)}</span>` : '<span class="history-tag new">Nové</span>') : ''}</div><h3><a href="${escapeHtml(o.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(o.title)}</a></h3><div class="seller-offer-price"><strong>${o.czk == null ? 'Cena neznámá' : `${o.currency !== 'CZK' ? '≈ ' : ''}${money(o.czk)} Kč`}</strong>${o.currency !== 'CZK' && o.price != null ? `<span class="original-price">${money(o.price)} ${escapeHtml(o.currency)}</span>` : ''}<span class="price-note">${[saleTypes[o.saleType], o.endAt ? `do ${timeText(o.endAt)}` : ''].filter(Boolean).join(' · ')}</span></div></div></article>`).join('');
  $('#seller-more').hidden = offers.length <= sellerLimit;
  $('#seller-more').textContent = `Zobrazit další · nyní ${Math.min(offers.length, sellerLimit)} z ${offers.length}`;
  clearTimeout(sellerPoll);
  if (state.refreshing) sellerPoll = setTimeout(refreshSellers, 3000);
}
async function refreshSellers() { try { renderSellers(await api('/api/sellers')); } catch {} }
async function showSellers(open) {
  if (sellersView === open) return;
  sellersView = open; sellerHighlights = new Set(); sellerLimit = 120;
  $('#main').classList.toggle('sellers-mode', open); $('#sellers-view').hidden = !open; $('#nav-sellers').classList.toggle('active', open);
  if (!open) return;
  $('#nav-search').classList.remove('active'); $('#nav-saved').classList.remove('active');
  await refreshSellers();
  if (sellersState?.newCount) { try { const state = await api('/api/sellers/seen', { method:'POST', body:'{}' }); sellersState = state; $('#sellers-count').hidden = true; } catch {} }
}
async function followSeller(source, input, button) {
  if (button) button.disabled = true;
  if (sellersView) $('#sellers-status').textContent = 'Přidávám prodejce a načítám jeho nabídky…';
  try { renderSellers(await api('/api/sellers', { method:'POST', body:JSON.stringify(source ? { source, input } : { input }) })); toast('Prodejce sleduješ. Jeho nabídky najdeš v záložce Obchodníci.'); return true; }
  catch (error) { toast(error.message); if (button) button.disabled = false; return false; }
}
$('#nav-sellers').addEventListener('click', () => { void showSellers(true); });
$('#seller-form').addEventListener('submit', async event => {
  event.preventDefault();
  const input = $('#seller-input').value.trim(), submit = event.target.querySelector('[type=submit]');
  if (!input) return;
  submit.disabled = true;
  // A pasted link names its web itself; the select only applies to a bare name.
  if (await followSeller(/^(?:https?:\/\/|www\.)|\.(?:cz|com)\b/i.test(input) ? null : $('#seller-source').value, input)) $('#seller-input').value = '';
  submit.disabled = false;
});
$('#seller-list').addEventListener('click', async event => {
  const button = event.target.closest('[data-unfollow]'); if (!button) return;
  try { renderSellers(await api('/api/sellers/remove', { method:'POST', body:JSON.stringify({ id:button.dataset.unfollow }) })); toast('Prodejce už nesleduješ.'); } catch (error) { toast(error.message); }
});
$('#sellers-refresh').addEventListener('click', async () => { try { renderSellers(await api('/api/sellers/refresh', { method:'POST', body:'{}' })); } catch (error) { toast(error.message); } });
for (const id of ['#seller-filter','#seller-sort','#seller-only-new']) $(id).addEventListener('change', () => { sellerLimit = 120; if (sellersState) renderSellers(sellersState); });
$('#seller-more').addEventListener('click', () => { sellerLimit += 120; renderSellers(sellersState); });
async function applyCnbRates() {
  const manual = !$('#use-cnb').checked;
  document.querySelectorAll('.rate-grid input[id$=-rate]').forEach(input => { input.readOnly = !manual; });
  if (manual) { $('#cnb-note').textContent = 'Používáš vlastní kurzy. Daně, clo a poplatky v nich nejsou.'; return; }
  try {
    const cnb = await api('/api/rates');
    $('#usd-rate').value = cnb.rates.USD; $('#eur-rate').value = cnb.rates.EUR; $('#gbp-rate').value = cnb.rates.GBP;
    $('#cnb-note').textContent = `Kurz ČNB ze dne ${new Date(cnb.date).toLocaleDateString('cs-CZ')}. Použije se při dalším hledání.`;
  } catch { $('#cnb-note').textContent = 'Kurz ČNB se nepodařilo načíst, používají se uložené kurzy.'; }
}
$('#use-cnb').addEventListener('change', applyCnbRates);

function renderCosts(values) {
  $('#cost-grid').innerHTML = ['repair','risk'].flatMap(group => Object.entries(values[group]).map(([key,czk]) => `<label>${escapeHtml(costLabels[key] ?? key)}<input type="number" min="0" max="1000000" step="50" data-cost-group="${group}" data-cost-key="${key}" value="${czk}"></label>`)).join('');
  $('#cost-shipping').value = values.shipping; $('#cost-fee').value = values.feePercent; $('#cost-sell-fee').value = values.sellFeePercent;
  $('#cost-import-vat').value = values.importVatPercent; $('#cost-import-fee').value = values.importHandling;
}
function readCosts() {
  const saved = { repair:{}, risk:{}, shipping:Number($('#cost-shipping').value), feePercent:Number($('#cost-fee').value), sellFeePercent:Number($('#cost-sell-fee').value), importVatPercent:Number($('#cost-import-vat').value), importHandling:Number($('#cost-import-fee').value) };
  document.querySelectorAll('[data-cost-group]').forEach(input => { if (input.value !== '') saved[input.dataset.costGroup][input.dataset.costKey] = Number(input.value); });
  return mergeCosts(saved);
}
$('#reset-costs').addEventListener('click', () => renderCosts(mergeCosts(null)));
$('#help-button').addEventListener('click', () => $('#help').showModal());

let watchState = null, notifiedAlerts = new Set();
const timeText = iso => iso ? new Date(iso).toLocaleString('cs-CZ', { day:'numeric', month:'numeric', hour:'2-digit', minute:'2-digit' }) : '—';
// The watched search's parameters in short: " · do 5 000 Kč · NVIDIA · RTX 30 a novější · xx70".
function watchFilters(f) {
  const makers = { intel:'Intel', amd:'AMD', apple:'Apple', qualcomm:'Snapdragon', nvidia:'NVIDIA' };
  const series = (lists, id) => id ? (Object.values(lists ?? {}).flat().find(([value]) => value === id.replace(/\+$/, ''))?.[1] ?? id) + (id.endsWith('+') ? ' a novější' : '') : '';
  const part = f.part ?? {}, gpuKind = f.category === 'gpu';
  const list = [
    f.minPrice != null && `od ${money(f.minPrice)} Kč`, f.maxPrice != null && `do ${money(f.maxPrice)} Kč`,
    makers[f.cpuVendor], series(config.cpuSeries, f.cpuSeries), f.cpuModel, makers[f.gpuVendor], series(config.gpuSeries, f.gpuSeries), f.gpuTier && (/^\d+$/.test(f.gpuTier) ? `xx${f.gpuTier}` : f.gpuTier), f.gpuModel,
    f.minRamGb && `RAM ≥ ${f.minRamGb} GB`, f.minStorageGb && `disk ≥ ${f.minStorageGb} GB`,
    makers[part.chip], series(gpuKind ? config.gpuSeries : config.cpuSeries, part.series), part.tier && (/^\d+$/.test(part.tier) ? `xx${part.tier}` : part.tier), part.model,
  ].filter(Boolean);
  return list.length ? ` · ${list.join(' · ')}` : '';
}
function renderWatch(state) {
  watchState = state;
  const unseen = state.alerts.filter(a => !a.seen);
  $('#watch-count').hidden = !unseen.length; $('#watch-count').textContent = unseen.length;
  const c = state.config;
  $('#watch-status').textContent = !c?.enabled ? 'Hlídání je vypnuté.' : state.running ? `Právě hledám: „${searchName(c.filters)}“…` : `Hlídám „${searchName(c.filters)}“${watchFilters(c.filters)} · ${c.intervalMinutes >= 60 ? `každé ${c.intervalMinutes / 60} h` : `každých ${c.intervalMinutes} min`} · poslední běh ${timeText(state.lastRun)} · další ${timeText(state.nextRun)}${state.lastError ? ` · ${state.lastError}` : ''}`;
  if (c) { $('#watch-interval').value = c.intervalMinutes; $('#watch-min-profit').value = c.minProfit ?? ''; }
  $('#watch-stop').disabled = !c?.enabled;
  $('#watch-alerts').innerHTML = state.alerts.length ? state.alerts.map(a => `<div class="watch-alert" data-seen="${a.seen}"><a href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.title)} ↗</a><strong>${a.priceCzk == null ? '—' : `${money(a.priceCzk)} Kč`}</strong>${a.text ? `<span class="watch-reason">${escapeHtml(a.text)}</span>` : ''}<small>${escapeHtml(names[a.source] ?? a.source)}${a.alsoOn?.length ? ` (i ${a.alsoOn.map(s => names[s] ?? s).join(', ')})` : ''} · ${a.reason === 'new' ? 'nová nabídka' : `zlevněno z ${money(a.previousPrice)} Kč`}${a.grossProfit != null ? ` · hrubý rozdíl ${money(a.grossProfit)} Kč` : ''} · ${timeText(a.foundAt)}</small></div>`).join('') : '<p class="subtle">Zatím žádná upozornění.</p>';
  // Browser notifications only for alerts this page has not announced yet.
  const fresh = unseen.filter(a => !notifiedAlerts.has(`${a.id}:${a.priceCzk}`));
  fresh.forEach(a => notifiedAlerts.add(`${a.id}:${a.priceCzk}`));
  if (fresh.length && document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') {
    new Notification(`Lovec nabídek: ${fresh.length} ${fresh.length === 1 ? 'nová nabídka' : 'nových nabídek'}`, { body: fresh.slice(0,3).map(a => a.text ?? a.title).join('\n'), icon:'/favicon.svg' });
  }
}
async function refreshWatch() { try { renderWatch(await api('/api/watch')); } catch {} }
async function saveWatch(enabled) {
  const data = filters();
  if (enabled && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch {} }
  const minProfit = $('#watch-min-profit').value.trim() === '' ? null : Number($('#watch-min-profit').value);
  try {
    renderWatch(await api('/api/watch', { method:'POST', body: JSON.stringify({ enabled, intervalMinutes:Number($('#watch-interval').value), minProfit, filters: enabled ? data : (watchState?.config?.filters ?? data) }) }));
    toast(enabled ? 'Hlídání je zapnuté. První kontrola proběhne po uplynutí intervalu.' : 'Hlídání je vypnuté.');
  } catch (error) { $('#watch-status').textContent = error.message; }
}
$('#watch-button').addEventListener('click', async () => { await refreshWatch(); $('#watch').showModal(); if (watchState?.alerts.some(a => !a.seen)) { try { const state = await api('/api/watch/seen', { method:'POST', body:'{}' }); watchState = state; $('#watch-count').hidden = true; } catch {} } });
$('#watch-start').addEventListener('click', () => saveWatch(true));
$('#watch-stop').addEventListener('click', () => saveWatch(false));
$('#watch-clear').addEventListener('click', async () => { try { renderWatch(await api('/api/watch/clear', { method:'POST', body:'{}' })); } catch (error) { showError(error.message); } });
setInterval(refreshWatch, 60000);
setInterval(refreshSellers, 60000);
$('#save-settings').addEventListener('click', () => { { writeLocal('lovec-rates', { useCnb: $('#use-cnb').checked, usdRate: Number($('#usd-rate').value), eurRate: Number($('#eur-rate').value), gbpRate: Number($('#gbp-rate').value) }); costs = readCosts(); writeLocal('lovec-costs', costs); lastResultsKey = ''; renderItems(); toast('Náklady jsou přepočítané. Kurzy se použijí při příštím hledání.'); } });
function renderSearches() { $('#saved-searches').innerHTML = '<option value="">Vyber uložené…</option>' + searches.map((s,i) => `<option value="${i}">${escapeHtml(searchName(s))}</option>`).join(''); }
$('#save-search').addEventListener('click', () => { const data = filters(); searches = [data, ...searches.filter(s => JSON.stringify(s) !== JSON.stringify(data))].slice(0,20); writeLocal('lovec-searches', searches); renderSearches(); toast('Hledání uloženo v prohlížeči.'); });
$('#saved-searches').addEventListener('change', event => { if (event.target.value !== '') restoreFilters(searches[Number(event.target.value)]); });
$('#delete-search').addEventListener('click', () => { const index = $('#saved-searches').value; if (index === '') return; searches.splice(Number(index),1); writeLocal('lovec-searches', searches); renderSearches(); toast('Uložené hledání smazáno.'); });
$('#export').addEventListener('click', () => {
  const cell = value => { let s = String(value ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g,'""')}"`; };
  const rows = [['Zdroj','Název','Cena','Měna','Cena CZK orientační','Typ prodeje','Lokalita','Odkaz','Model','CPU','GPU','RAM GB','Disk GB','Cena nového CZK','Odhad prodeje CZK','Hrubý rozdíl CZK','Maximální nákup CZK','Zdroj ceny nového','Shoda ceny nového','Ověřeno nebo zadáno','Původ ceny','Všechny cenové podklady','Upozornění','Konec nabídky','Závady','Rizika','Náklady na opravu CZK','Čistý odhad CZK','Max. nákup pro čistý zisk CZK'], ...visibleItems().map(x => [names[x.source],x.title,x.price,x.currency,x.priceCzk,x.saleType,x.location,x.url,x.specs?.model,x.specs?.cpu,x.specs?.gpu,x.specs?.ramGb,x.specs?.storageGb,x.valuation?.reference?.priceCzk,x.valuation?.calculation?.resaleEstimate,x.valuation?.calculation?.grossProfit,x.valuation?.calculation?.maxPurchasePrice,x.valuation?.reference?.url,x.valuation?.reference?.match,x.valuation?.reference?.checkedAt ?? x.valuation?.reference?.enteredAt,x.valuation?.status === 'manual' ? 'Ručně zadaná' : 'Automatická',(x.valuation?.offers ?? []).map(o => `${o.source}: ${o.priceCzk} CZK (${o.url})`).join(' | '),x.warnings.join(' '),x.endAt ? new Date(x.endAt).toLocaleString('cs-CZ') : '',(x.defects ?? []).map(d => d.label).join(', '),(x.risks ?? []).map(r => r.label).join(', '),x.net?.repair,x.net?.netProfit,x.net?.maxPurchasePrice])];
  const blob = new Blob(['\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\r\n')], { type:'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = 'lovec-nabidek.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});

try {
  config = await api('/api/config');
  if (config.appVersion !== appVersion) { const text = 'Server běží ve starší verzi než stránka, takže některé filtry nefungují. Zavři okno serveru a spusť znovu spustit.cmd.'; showError(text); toast(text); }
  applyCategory();
  $('#ebay-hint').textContent = config.ebayConfigured ? '' : 'vyžaduje klíč';
  $('#connection-status').innerHTML = `Bazoš a Aukro: veřejné stránky<br>eBay: <strong>${config.ebayConfigured ? 'klíče nastaveny (přístup se ověří při hledání)' : 'chybí API klíče'}</strong>`;
  const previous = readLocal('lovec-last-filters', null); if (previous) restoreFilters(previous.detailLimit === undefined ? { ...previous, pages: Math.max(20,previous.pages || 0), detailLimit:60 } : previous);
  const rates = readLocal('lovec-rates', null); if (rates) for (const [key,id] of Object.entries({usdRate:'usd-rate',eurRate:'eur-rate',gbpRate:'gbp-rate'})) if (rates[key]) $(`#${id}`).value = rates[key];
  $('#use-cnb').checked = rates?.useCnb ?? true;
  try { hiddenListings = await api('/api/hidden'); } catch {}
  void refreshWatch();
  void refreshSellers();
  void applyCnbRates();
  renderSearches(); $('#saved-count').textContent = favorites.length;
  const activeId = readLocal('lovec-active-job', null);
  if (activeId) { try { job = await api(`/api/search/${activeId}`); renderJob(); if (job.status === 'running') poll(); } catch { localStorage.removeItem('lovec-active-job'); } }
} catch (error) { showError(`Server není dostupný: ${error.message}`); }
