import { normalize } from './schema.js';

// Sellers often list one piece on Bazoš and Aukro (or eBay) with the same title. Such listings become one card:
// the cheapest offer stays, the others are listed under it as "alsoOn".
const filler = new Set(['na', 'do', 'pro', 'od', 'za', 'se', 'si', 've', 'the', 'for', 'with', 'and', 'prodam', 'prodej', 'novy', 'nove', 'top', 'stav', 'zaruka', 'super', 'levne', 'kc']);
const tokensOf = title => new Set(normalize(title ?? '').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(t => t.length > 1 && !filler.has(t)));
// Known parameters that differ mean different pieces, however alike the titles are.
const specKeys = ['model', 'cpu', 'gpu', 'ramGb', 'storageGb', 'capacityGb', 'vramGb', 'watts', 'brand'];
const conflict = (a, b) => specKeys.some(key => a?.[key] != null && b?.[key] != null && String(a[key]).toLowerCase() !== String(b[key]).toLowerCase());
// A word shared by hundreds of listings ("ryzen", "rtx") says nothing about the piece.
const commonWord = 300;

export function sameListing(a, b, ta = tokensOf(a.title), tb = tokensOf(b.title)) {
  if (a.source === b.source) return false;
  if (a.priceCzk != null && b.priceCzk != null && Math.max(a.priceCzk, b.priceCzk) > Math.min(a.priceCzk, b.priceCzk) * 1.3) return false;
  if (conflict(a.specs, b.specs)) return false;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared >= 3 && shared / (ta.size + tb.size - shared) >= 0.7;
}

export function mergeDuplicates(items) {
  if (new Set(items.map(item => item.source)).size < 2) return items;
  const tokens = items.map(item => tokensOf(item.title));
  const byWord = new Map();
  tokens.forEach((set, i) => { for (const t of set) { if (!byWord.has(t)) byWord.set(t, []); byWord.get(t).push(i); } });
  const parent = items.map((_, i) => i);
  const root = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  items.forEach((item, i) => {
    const counts = new Map();
    for (const t of tokens[i]) {
      const list = byWord.get(t);
      if (list.length > commonWord) continue;
      for (const j of list) if (j > i && items[j].source !== item.source) counts.set(j, (counts.get(j) ?? 0) + 1);
    }
    for (const [j, shared] of counts) if (shared >= 3 && sameListing(item, items[j], tokens[i], tokens[j])) parent[root(j)] = root(i);
  });
  const groups = new Map();
  items.forEach((item, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(item); });
  const cheapest = (a, b) => (a.priceCzk ?? Infinity) - (b.priceCzk ?? Infinity) || b.score - a.score;
  const merged = [];
  const placed = new Set();
  // The card keeps the position of the group's best-ranked listing.
  items.forEach((item, i) => {
    const r = root(i);
    if (placed.has(r)) return;
    placed.add(r);
    const group = groups.get(r);
    if (group.length === 1) { merged.push(item); return; }
    const [primary, ...others] = [...group].sort(cheapest);
    merged.push({ ...primary, alsoOn: others.map(o => ({ id: o.id, source: o.source, url: o.url, title: o.title, priceCzk: o.priceCzk, location: o.location ?? '' })) });
  });
  return merged;
}
