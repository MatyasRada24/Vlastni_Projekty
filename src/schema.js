import { z } from 'zod';

export const categories = {
  laptops: { label: 'Notebooky', bazos: 'https://pc.bazos.cz/notebook/', aukro: 'https://aukro.cz/notebooky-netbooky', ebay: '175672' },
  desktops: { label: 'Stolní PC', bazos: 'https://pc.bazos.cz/pc/', aukro: 'https://aukro.cz/stolni-pocitace', ebay: '179' },
  // Mini PCs share the desktop sections everywhere, so the listing must say it is a mini PC.
  minipc: { label: 'Mini PC', strict: true, bazos: 'https://pc.bazos.cz/pc/', aukro: 'https://aukro.cz/stolni-pocitace', ebay: '179' },
  // Components are one category in the form; each kind has its own marketplace sections.
  // "strict": the section mixes kinds (Bazoš disks with HDDs, PSUs with cases), so the listing must name the kind.
  ram: { label: 'RAM', group: 'components', bazos: 'https://pc.bazos.cz/pamet/', aukro: 'https://aukro.cz/pc-pameti', ebay: '170083' },
  cpu: { label: 'CPU', group: 'components', bazos: 'https://pc.bazos.cz/procesor/', aukro: 'https://aukro.cz/procesory', ebay: '164' },
  gpu: { label: 'GPU', group: 'components', bazos: 'https://pc.bazos.cz/graficka/', aukro: 'https://aukro.cz/pc-graficke-karty', ebay: '27386' },
  ssd: { label: 'SSD', group: 'components', strict: true, bazos: 'https://pc.bazos.cz/hdd/', aukro: 'https://aukro.cz/pc-interni-disky', ebay: '175669' },
  psu: { label: 'PSU', group: 'components', strict: true, bazos: 'https://pc.bazos.cz/case/', aukro: 'https://aukro.cz/zdroje-k-pc', ebay: '42017' },
  mb: { label: 'MB', group: 'components', bazos: 'https://pc.bazos.cz/motherboard/', aukro: 'https://aukro.cz/zakladni-desky', ebay: '1244' },
  case: { label: 'PC skříň', group: 'components', strict: true, bazos: 'https://pc.bazos.cz/case/', aukro: 'https://aukro.cz/pc-skrine', ebay: '42014' },
  cooling: { label: 'Chlazení', group: 'components', bazos: 'https://pc.bazos.cz/chladic/', aukro: 'https://aukro.cz/pc-chlazeni', ebay: '131486' },
  phones: { label: 'Telefony', bazos: 'https://mobil.bazos.cz/', bazosBrands: { apple:['apple','iphone'], google:['google','pixel'], huawei:['huawei','honor'], motorola:['motorola','moto g'], nokia:['nokia'], realme:['realme'], samsung:['samsung','galaxy'], ericsson:['sony','xperia'], xiaomi:['xiaomi','redmi','poco'], mobily:['oneplus','oppo','vivo','nothing phone','fairphone'] }, aukro: 'https://aukro.cz/mobilni-telefony', ebay: '9355' },
};
// Searches saved before the category rework used auto, all, graphics or consoles.
const categoryOf = value => Object.hasOwn(categories, value) ? value : value === 'graphics' ? 'gpu' : 'laptops';

const words = z.array(z.string().trim().min(1).max(80)).max(20);
const minimum = max => z.number().int().min(1).max(max).nullable().default(null);
// A graphics class ("60" = xx60) or, with a series chosen, one card of it: "RX 7600 XT" is not "RX 7600".
const gpuClass = z.string().trim().regex(/^(?:|50|60|70|80|90|(?:RTX|GTX|RX) \d{3,4}(?: (?:XT|XTX|GRE|Ti|Super|Ti Super))?)$/).default('');
// Component parameters; each kind checks only its own (see parts.js).
const partSchema = z.object({
  interface: z.enum(['', 'sata', 'nvme', 'm2sata', 'm2']).default(''),
  minCapacityGb: minimum(32000), minReadMbs: minimum(20000), minTbw: minimum(100000), minHealth: minimum(100),
  chip: z.enum(['', 'nvidia', 'amd', 'intel']).default(''), minVramGb: minimum(48),
  socket: z.enum(['', 'AM3','AM4','AM5','FM2','LGA775','LGA1150','LGA1151','LGA1155','LGA1156','LGA1200','LGA1700','LGA1851','LGA2011','LGA2066','TR4','STRX4']).default(''), minCores: minimum(128),
  memType: z.enum(['', 'ddr2', 'ddr3', 'ddr4', 'ddr5']).default(''), ramForm: z.enum(['', 'dimm', 'sodimm']).default(''), minMhz: minimum(12000),
  minWatts: minimum(3000), efficiency: z.enum(['', 'white', 'bronze', 'silver', 'gold', 'platinum', 'titanium']).default(''), modular: z.enum(['', 'semi', 'full']).default(''),
  boardForm: z.enum(['', 'eatx', 'atx', 'matx', 'itx']).default(''),
  brand: z.string().trim().max(40).default(''), minM2Slots: minimum(8), pcie: z.enum(['', '4', '5']).default(''), cooling: z.enum(['', 'air', 'liquid']).default(''),
  series: z.string().trim().max(20).default(''), model: z.string().trim().max(40).default(''), tier: gpuClass,
}).default({});
export const searchSchema = z.object({
  // The optional model; empty browses the whole category.
  prompt: z.string().trim().max(600).default(''),
  sources: z.array(z.enum(['bazos', 'aukro', 'ebay'])).min(1).max(3).transform(v => [...new Set(v)]),
  category: z.preprocess(categoryOf, z.enum(Object.keys(categories))),
  condition: z.enum(['auto', 'damaged', 'any']).default('auto'),
  minPrice: z.number().min(0).max(10000000).nullable().default(null),
  maxPrice: z.number().min(0).max(10000000).nullable().default(null),
  includeTerms: words.default([]),
  excludeTerms: words.default([]),
  location: z.string().trim().max(100).default(''),
  region: z.enum(['', 'praha','stredocesky','jihocesky','plzensky','karlovarsky','ustecky','liberecky','kralovehradecky','pardubicky','vysocina','jihomoravsky','olomoucky','zlinsky','moravskoslezsky']).default(''),
  brand: z.string().trim().max(40).default(''),
  // Computers: chip makers, memory and disk. Phones: brand, system, chip family, memory and storage.
  cpuVendor: z.enum(['', 'intel', 'amd', 'apple', 'qualcomm']).default(''),
  gpuVendor: z.enum(['', 'nvidia', 'amd', 'intel']).default(''),
  // Series ids come from hardware.js (i5, ultra7, r9, aimax, rtx40, rx7000, …).
  cpuSeries: z.string().trim().max(20).default(''),
  gpuSeries: z.string().trim().max(20).default(''),
  // An exact chip: "i5-10400", "RX 6800".
  gpuTier: gpuClass,
  cpuModel: z.string().trim().max(40).default(''),
  gpuModel: z.string().trim().max(40).default(''),
  ramType: z.enum(['', 'ddr2', 'ddr3', 'ddr4', 'ddr5']).default(''),
  diskType: z.enum(['', 'hdd', 'sata', 'm2']).default(''),
  phoneOs: z.enum(['', 'android', 'ios']).default(''),
  phoneChip: z.enum(['', 'apple', 'tensor', 'snapdragon', 'exynos', 'dimensity', 'helio', 'kirin', 'unisoc']).default(''),
  minRamGb: z.number().int().min(1).max(256).nullable().default(null),
  minStorageGb: z.number().int().min(1).max(32000).nullable().default(null),
  part: partSchema,
  includeUnknownSpecs: z.boolean().default(false),
  lookupNewPrices: z.boolean().default(true),
  priceSources: z.array(z.enum(['mironet','k24'])).min(1).max(2).transform(v => [...new Set(v)]).default(['mironet','k24']),
  priceLookupLimit: z.number().int().min(1).max(200).default(30),
  targetProfit: z.number().min(0).max(10000000).default(0),
  pages: z.number().int().min(1).max(100).default(20),
  detailLimit: z.number().int().min(0).max(500).default(60),
  includeAuctions: z.boolean().default(true),
  includeUnknownPrice: z.boolean().default(false),
  usdRate: z.number().min(1).max(1000).default(23),
  eurRate: z.number().min(1).max(1000).default(25),
  gbpRate: z.number().min(1).max(1000).default(30),
}).refine(v => v.minPrice === null || v.maxPrice === null || v.minPrice <= v.maxPrice, { message: 'Cena od nesmí být vyšší než cena do.' });

// The same listing texts are normalized many times per run (each search term, filter and detector),
// so pure text functions keep a bounded cache keyed by the input string.
export function memo(fn, max = 20000) {
  const cache = new Map();
  return key => {
    let value = cache.get(key);
    if (value === undefined) {
      if (cache.size >= max) cache.clear();
      value = fn(key);
      cache.set(key, value);
    }
    return value;
  };
}

const normalizeText = memo(text => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim());
export const normalize = value => normalizeText(String(value ?? ''));
export const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function safeUrl(value, base, hosts) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (hosts && !hosts.some(h => url.hostname === h || url.hostname.endsWith(`.${h}`))) return null;
    return url.href;
  } catch { return null; }
}

export function parsePrice(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  const match = clean(value).match(/\d[\d\s.,]*/);
  if (!match) return null;
  let digits = match[0].replace(/\s/g, '').replace(/,$/, '');
  if (/[,\.]\d{1,2}$/.test(digits)) {
    const split = Math.max(digits.lastIndexOf(','), digits.lastIndexOf('.'));
    digits = digits.slice(0, split).replace(/[.,]/g, '') + '.' + digits.slice(split + 1);
  } else digits = digits.replace(/[.,]/g, '');
  const price = Number(digits);
  return Number.isFinite(price) && price >= 0 ? price : null;
}
