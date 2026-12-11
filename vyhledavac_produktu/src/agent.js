import { createPlan } from './planner.js';
import { collectSource } from './sources.js';
import { evaluate, rejectionReason } from './matching.js';
import { enrichValuations } from './valuation.js';
import { createK24Pricer } from './k24.js';
import { createPartPricer } from './repairParts.js';
import { createLaptopPartPricer } from './laptopParts.js';
import { store } from './store.js';
import { mergeDuplicates } from './duplicates.js';

export async function runAgent(job, dependencies = {}) {
  const signal = job.controller.signal;
  try {
    job.phase = 'Sestavuji vyhledávací plán';
    job.plan = await (dependencies.createPlan ?? createPlan)(job.filters, { signal });
    signal.throwIfAborted();
    job.phase = 'Procházím vybrané zdroje';
    const bySource = new Map();
    const priceCache = dependencies.store === null ? null : (dependencies.store ?? store);
    // Phones, graphics cards and processors get their K24 new price while the scan is still running.
    const pricer = job.filters.lookupNewPrices && job.plan.category !== 'laptops' ? createK24Pricer(job, signal, { ...dependencies, priceCache }) : null;
    // Spare-part prices for each repair: phones from Mobilní díly, laptops from Notebook díly, BatteryShop and
    // (MacBooks) Mobilní díly.
    const partPricer = !job.filters.lookupNewPrices ? null : job.plan.category === 'phones' ? createPartPricer(job, signal, { ...dependencies, priceCache })
      : job.plan.category === 'laptops' ? createLaptopPartPricer(job, signal, { ...dependencies, priceCache }) : null;
    const evaluated = new Map();
    const updateResults = () => {
      const unique = new Map([...bySource.values()].flat().map(item => [item.id,item]));
      job.items = [...unique.values()].map(item => {
        // Previously scanned records are immutable except for detail enrichment. Avoid re-matching thousands on every tick.
        const cached = evaluated.get(item.id);
        if (cached?.item === item && cached.description === item.description && cached.detailRead === item.detailRead) return cached.result;
        const result = evaluate(item,job.plan,job.filters);
        evaluated.set(item.id,{item,description:item.description,detailRead:item.detailRead,result});
        return result;
      }).filter(Boolean).sort((a,b) => b.score - a.score || (a.priceCzk ?? Infinity) - (b.priceCzk ?? Infinity));
      job.items = mergeDuplicates(job.items);
      pricer?.apply(job.items);
      partPricer?.apply(job.items);
      job.scanned = unique.size;
    };
    const sourceResults = await Promise.all(job.filters.sources.map(source =>
      (dependencies.collectSource ?? collectSource)(source, job.plan, job.filters, (report, items) => {
        job.sources[source] = report;
        if (items) { bySource.set(source,items); updateResults(); }
      }, signal)
    ));
    const unique = new Map(sourceResults.flatMap(x => x.items).map(item => [item.id, item]));
    job.items = mergeDuplicates([...unique.values()].map(item => evaluate(item, job.plan, job.filters)).filter(Boolean).sort((a,b) => b.score - a.score || (a.priceCzk ?? Infinity) - (b.priceCzk ?? Infinity)));
    job.scanned = unique.size;
    if (!job.items.length) {
      const counts = {};
      for (const item of unique.values()) { const reason = rejectionReason(item, job.plan, job.filters); if (reason) counts[reason] = (counts[reason] ?? 0) + 1; }
      job.rejections = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([reason, count]) => ({ reason, count }));
    }
    if (!signal.aborted && job.filters.lookupNewPrices && job.plan.category === 'laptops') await Promise.all([enrichValuations(job,signal,{...dependencies,marketListings:[...unique.values()],priceCache}), partPricer?.finish(job.items)]);
    else if (!signal.aborted && pricer) await Promise.all([pricer.finish(job.items), partPricer?.finish(job.items)]);
    if (dependencies.store !== null) await (dependencies.store ?? store).annotate(job.items).catch(() => {});
    job.status = signal.aborted ? 'cancelled' : 'done';
    job.phase = signal.aborted ? 'Zastaveno — dostupné výsledky zachovány' : 'Vyhledávání dokončeno';
  } catch (error) {
    job.status = signal.aborted ? 'cancelled' : 'error';
    job.phase = signal.aborted ? 'Vyhledávání zastaveno' : 'Vyhledávání se nepodařilo dokončit';
  } finally {
    for (const item of job.items ?? []) if (item.valuation?.status === 'pending') item.valuation = {status:'cancelled',message:'Ověření ceny nebylo dokončeno.'};
    job.finishedAt = new Date().toISOString();
  }
}
