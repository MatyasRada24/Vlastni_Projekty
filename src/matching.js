import { normalize, memo, categories } from './schema.js';
import { hasTerm, groupMatches, productGroups } from './vocabulary.js';
import { specsFor as deviceSpecs, hardwareMatches as deviceMatches, extractHardware } from './hardware.js';
import { extractPart, partMatches } from './parts.js';
import { classifyListing } from './defects.js';
import { regionOf } from './regions.js';

const defectTerms = ['nefunkcni','nefunkcnost','nezapina','nejde zapnout','nenabiha','nejde obraz','bez obrazu','rozbity','rozbita','rozbite','poskozeny','poskozena','poskozene','vadny','vadna','vadne','na opravu','na dily','nefunkc','broken','faulty','not working','for parts','spares or repair','does not power','cracked screen','praskly displej','praskla obrazovka','netestovan','untested'];

const textEvidence = memo(raw => {
  const text = normalize(raw);
  // Negated phrases must not turn healthy listings into damaged ones.
  const withoutNegations = text.replace(/(?:neni|nejsou|nebyl|not|never)\s+(?:nijak\s+)?(?:poskozen\w*|rozbit\w*|vadn\w*|nefunkcn\w*|broken|faulty|damaged|defective)/g, '').replace(/bez\s+(?:vad\w*|poskozeni|zavad\w*|poruch\w*)/g, '').replace(/\bne(?:poskozen|rozbit|vadn|poskraban)\w*/g, '');
  const hits = defectTerms.filter(term => withoutNegations.includes(term));
  const patterns = [
    [/\b(?:nefunguje|nefunkcnost|nebezi|nezapne|nezapina|nenabehne|nenabiji|nenabijí)\b/, 'nefunguje / nespouští se'],
    [/\b(?:zavada|zavady|porucha|poruchou|defekt|defektni)\b/, 'zmínka o závadě'],
    [/\b(?:praskl\w*|rozbit\w*|poskozen\w*)\b/, 'poškození / prasklina'],
    [/\b(?:polity|polita|polite|zality|zalita|po polit[ií]|water damaged|liquid damage)\b/, 'polití / kapalina'],
    [/\b(?:spares|defective|does not work|wont turn on|won't turn on|no power|dead motherboard|black screen)\b/, 'nefunkční / díly'],
  ];
  for (const [pattern, label] of patterns) if (pattern.test(withoutNegations)) hits.push(label);
  return hits;
}, 10000);

export function damageEvidence(item) {
  const hits = [...textEvidence(`${item.title}. ${item.description}. ${item.condition}`)];
  if (String(item.conditionId) === '7000') hits.push('eBay: stav na díly / nefunkční');
  return [...new Set(hits)];
}

// Accessories and spare parts name the device only as compatibility ("Kryt na iPhone 13", "Ovladač PS5").
const accessoryStart = '^(?:originalni |original |nova |novy |nove |nahradni |oem |pouzita |pouzity |sada |2x |\\d+x )*';
const accessories = {
  laptops: /(?:nabijeck|adapter|bateri|klavesnic|displej|panty|kryt|obal|pouzdro|dock|charger|keyboard|battery|lcd|screen|motherboard|zakladni desk)/,
  // Polish, German, French and Spanish eBay sellers: "Nakładka … do Samsung", "Etui", "Hülle", "Coque", "Funda".
  phones: /(?:kryt|obal|pouzdr|tvrzen|ochrann|sklo|folie|nabijeck|nabijec|adapter|kabel|drzak|bateri|displej|lcd|sluchatk|case|cover|charger|screen protector|powerbank|stojan|reproduktor|nakladk|etui|szkl|obudow|futeral|ladowark|folia|hulle|huelle|schutzh|panzerglas|coque|funda|protector|tpu|silikon|magsafe|glass)/,
  desktops: /(?:klavesnic|mys |mysi|monitor|reproduktor|kabel|webkamer|sluchatk|repro)/,
  minipc: /(?:klavesnic|mys |mysi|monitor|reproduktor|kabel|webkamer|sluchatk|repro|nabijeck|adapter|drzak|vesa)/,
  gpu: /(?:chladic|ventilator|backplate|riser|drzak|kabel|redukce|vodni blok|waterblock|bracket|zdroj)/,
  cpu: /(?:chladic|ventilator|pasta|cooler)/,
};
// eBay part listings name the card first and the part later: "RTX 4080 Ultra W OC GPU Heatsink 7 Heatpipe".
const partsAnywhere = {
  gpu: /\b(?:heatsink|heat sink|heatpipe|cooler|cooling fan|fans? for|power cable|cable|connector|adapter|backplate|bracket|shroud|riser|thermal pads?|water ?block|chladic\w*|ventilator\w*)\b/,
  cpu: /\b(?:cooler|heatsink|heat sink|chladic\w*|delid\w*|socket protector)\b/,
};
function isAccessory(item, plan) {
  const pattern = accessories[plan.category];
  if (!pattern) return false;
  const title = normalize(item.title);
  if (partsAnywhere[plan.category]?.test(title)) return true;
  if (new RegExp(accessoryStart + pattern.source).test(title)) return true;
  // "Průhledné pouzdro 3mk pro Google Pixel 10A": the accessory word precedes every product name and is "for" something.
  // "Prasklý displej Samsung Galaxy" (no "pro") or "Lenovo Legion, nová baterie, pro hráče" stay devices.
  const match = new RegExp(pattern.source + String.raw`\w*\b.*?\b(?:pro|for|do(?! \d| opravy| servisu)|fur|pour|para|per|kompatibiln\w*|na(?! dily| opravu))\b`).exec(title);
  return Boolean(match) && ![...(productGroups[plan.category] ?? []), ...brands].some(term => hasTerm(title.slice(0, match.index), term));
}
const brands = ['hp','dell','lenovo','asus','acer','msi','apple','toshiba','fujitsu','samsung','huawei','xiaomi','razer','xps','sony','google','microsoft','nvidia','amd','gigabyte','zotac','palit','sapphire','evga','pny','inno3d','gainward','asrock','powercolor'];

// Aukro's text search leaves the category, so "RTX 4080" among graphics cards also brings notebooks and PCs.
// A component listing never names a whole computer, nor lists processor, memory and disk together.
const wholeDevice = /\b(?:notebook\w*|laptop\w*|ultrabook|macbook|herni pc|pc sestav\w*|sestava|pocitac\w*|desktop|all in one|mini pc)\b/;
export function isWholeDevice(item, plan) {
  if (categories[plan.category]?.group !== 'components') return false;
  const title = normalize(item.title);
  if (wholeDevice.test(title)) return true;
  const specs = extractHardware({ title: item.title, description: '' });
  return Boolean(specs.cpu && specs.ramGb && specs.storageGb);
}

// Devices (notebooks, PCs, phones) and components each read and check their own parameters.
const specsFor = (item, category) => extractPart(item, category) ?? deviceSpecs(item, category);
const hardwareMatches = (specs, filters, category) => specs?.kind && specs.kind !== 'phone' ? partMatches(specs, filters.part, category, filters.includeUnknownSpecs) : deviceMatches(specs, filters, category);

// "Koupím iPhone na díly" is a buyer's request, not an offer.
const wantedAd = /^(?:koupim|vykoupim|vykup|shanim|hledam|poptavam|poptavka|wanted|buying)\b/;

export function productMatches(item, plan, filters) {
  if (wantedAd.test(normalize(item.title))) return false;
  const text = `${item.title} ${item.description} ${item.condition}`;
  // A listing taken from the category itself (phone category page, eBay category) needs no generic
  // "telefon / phone" word; only the more specific groups such as a brand or model still apply.
  const generic = new Set(productGroups[plan.category] ?? []);
  // Sections mixing kinds (Bazoš "Hard disky, SSD", "Skříně, zdroje") still need the listing to name the kind.
  const fromCategory = item.category === plan.category && !categories[plan.category]?.strict;
  if (!plan.termGroups.every(group => (fromCategory && group.every(term => generic.has(term))) || groupMatches(item, group, plan.category))) return false;
  if (!filters.includeTerms.every(term => hasTerm(text, term))) return false;
  if (plan.excludeTerms.some(term => hasTerm(text, term))) return false;
  if (isAccessory(item, plan) || isWholeDevice(item, plan)) return false;
  return true;
}

// A truncated snippet is not evidence that a required model/feature is absent.
// Known price/location/type exclusions remain hard filters; detail reads cannot change those fields.
export function detailCandidate(item, plan, filters) {
  if (item.detailRead || !passesFilters(item, filters) || isAccessory(item, plan)) return false;
  const text = `${item.title} ${item.description} ${item.condition}`;
  if (plan.excludeTerms.some(term => hasTerm(text, term))) return false;
  const categoryMatch = item.category === plan.category || (productGroups[plan.category] ?? []).some(term => hasTerm(text, term));
  if (!categoryMatch && !plan.termGroups.some(group => groupMatches(item, group, plan.category))) return false;
  // Spend reads on unconfirmed candidates first, instead of repeatedly inspecting already confirmed matches.
  const specs = specsFor(item, plan.category) ?? {};
  // A filtered parameter is still unknown when the listing passes only with unknown values allowed.
  const needsSpecs = !hardwareMatches(specs, { ...filters, includeUnknownSpecs:false }, plan.category) && hardwareMatches(specs, { ...filters, includeUnknownSpecs:true }, plan.category);
  const needsValuation = plan.category === 'laptops' && filters.lookupNewPrices && !specs.sku && ['model','cpu','gpu','ramGb','storageGb'].some(key => specs[key] == null && !(key === 'gpu' && specs.brand === 'APPLE'));
  return !!needsSpecs || !!needsValuation || !productMatches(item, plan, filters) || (plan.damaged && !damageEvidence(item).length);
}

function passesFilters(item, filters) {
  if (!filters.includeAuctions && (item.saleType === 'auction' || item.saleType === 'unknown')) return false;
  if (filters.location && !normalize(item.location).includes(normalize(filters.location))) return false;
  if (filters.region && regionOf(item.location) !== filters.region) return false;
  const rates = { CZK: 1, USD: filters.usdRate, EUR: filters.eurRate, GBP: filters.gbpRate };
  const value = item.price !== null && rates[item.currency] ? Math.round(item.price * rates[item.currency]) : null;
  if (value === null && !filters.includeUnknownPrice) return false;
  if (value !== null && ((filters.minPrice !== null && value < filters.minPrice) || (filters.maxPrice !== null && value > filters.maxPrice))) return false;
  return true;
}

// Why a listing did not make it, in the order evaluate() checks. Shown when a search ends empty,
// because filters remembered from an earlier search (a required term, a price cap) are easy to miss.
export function rejectionReason(item, plan, filters) {
  const text = `${item.title} ${item.description} ${item.condition}`;
  if (wantedAd.test(normalize(item.title))) return 'Poptávka „koupím“';
  const missingInclude = filters.includeTerms.find(term => !hasTerm(text, term));
  if (missingInclude) return `Chybí povinný výraz „${missingInclude}“`;
  if (plan.excludeTerms.some(term => hasTerm(text, term))) return 'Obsahuje vyloučený výraz';
  if (isAccessory(item, plan)) return 'Příslušenství nebo náhradní díl';
  if (isWholeDevice(item, plan)) return 'Celý počítač nebo notebook, ne komponenta';
  if (!productMatches(item, plan, filters)) return 'Neodpovídá hledanému zboží nebo modelu';
  if (!hardwareMatches(specsFor(item, plan.category), filters, plan.category)) return 'Nesplňuje zadané parametry';
  if (plan.damaged && !damageEvidence(item).length) return 'Bez zmínky o závadě (hledáš kusy na opravu)';
  if (!filters.includeAuctions && (item.saleType === 'auction' || item.saleType === 'unknown')) return 'Aukce (vypnuté v nastavení)';
  if ((filters.location && !normalize(item.location).includes(normalize(filters.location))) || (filters.region && regionOf(item.location) !== filters.region)) return 'Mimo zvolenou lokalitu';
  const rate = { CZK: 1, USD: filters.usdRate, EUR: filters.eurRate, GBP: filters.gbpRate }[item.currency];
  const priceCzk = item.price !== null && rate ? Math.round(item.price * rate) : null;
  if (priceCzk === null) return 'Neznámá cena';
  if (filters.maxPrice !== null && priceCzk > filters.maxPrice) return `Dražší než limit ${filters.maxPrice.toLocaleString('cs-CZ')} Kč`;
  if (filters.minPrice !== null && priceCzk < filters.minPrice) return `Levnější než ${filters.minPrice.toLocaleString('cs-CZ')} Kč`;
  return null;
}

export function evaluate(item, plan, filters) {
  if (!productMatches(item, plan, filters)) return null;
  // Each category checks only its own parameters; values remembered from another category are ignored.
  const specs = specsFor(item, plan.category);
  if (!hardwareMatches(specs, filters, plan.category)) return null;
  const evidence = damageEvidence(item);
  if (plan.damaged && !evidence.length) return null;
  if (!filters.includeAuctions && (item.saleType === 'auction' || item.saleType === 'unknown')) return null;
  if (filters.location && !normalize(item.location).includes(normalize(filters.location))) return null;
  if (filters.region && regionOf(item.location) !== filters.region) return null;
  const rates = { CZK: 1, USD: filters.usdRate, EUR: filters.eurRate, GBP: filters.gbpRate };
  const rate = rates[item.currency];
  const priceCzk = item.price !== null && rate ? Math.round(item.price * rate) : null;
  if (priceCzk === null && !filters.includeUnknownPrice) return null;
  if (priceCzk !== null && ((filters.minPrice !== null && priceCzk < filters.minPrice) || (filters.maxPrice !== null && priceCzk > filters.maxPrice))) return null;
  const warnings = [];
  if (item.saleType === 'auction') warnings.push('Aktuální příhoz; konečná cena může vzrůst.');
  if (item.saleType === 'unknown') warnings.push('Typ prodeje se nepodařilo ověřit.');
  if (item.shipping === null) warnings.push('Cena dopravy není známá.');
  if (item.currency !== 'CZK') warnings.push('Přepočet používá kurz z nastavení (ČNB nebo ruční); dovozní DPH a proclení jsou jen odhad.');
  if (!item.detailRead) warnings.push('Shoda vychází z názvu a dostupného výpisu, ne z celého popisu.');
  if (evidence.some(x => /netest|untested/.test(x))) warnings.push('Netestované není potvrzení konkrétní závady.');
  if (evidence.length) warnings.push('Projev závady je tvrzení inzerátu, nikoli diagnóza.');
  const { defects, risks } = classifyListing(item);
  if (evidence.length && !defects.length) defects.push({ id:'unknown', label:'Závada neuvedena' });
  if (risks.some(r => r.level === 'block')) warnings.unshift('Možný zámek nebo blokace: kus může být použitelný jen na díly. Ověř u prodejce.');
  const reasons = ['Odpovídá hledaným výrazům'];
  if (evidence.length) reasons.push(`Zmínka o stavu: ${evidence.slice(0,3).join(', ')}`);
  if (filters.maxPrice !== null && priceCzk !== null) reasons.push('V nastaveném cenovém limitu (bez dopravy)');
  // Ranking is text relevance, never profitability or diagnostic confidence.
  const titleHits = plan.termGroups.filter(g => groupMatches({title:item.title},g,plan.category)).length;
  const score = Math.min(100, 50 + titleHits * 10 + Math.min(evidence.length,2) * 10 + (item.detailRead ? 5 : 0));
  return { ...item, specs, priceCzk, shippingCzk: item.shipping !== null && rate ? Math.round(item.shipping * rate) : null, score, evidence, defects, risks, reasons, warnings };
}
