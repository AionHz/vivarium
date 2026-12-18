// Measure a scenario's effect properly: one run is one sample, so repeat it over many seeds.
// For each seed the world runs to the scenario's start, then splits three ways:
//   treated  — the scenario runs
//   placebo  — nothing happens except one extra random draw (chance diverges, nothing else)
//   baseline — untouched
// The effect is treated − baseline. The placebo − baseline gap shows how big pure chance is.
// Usage: node --experimental-strip-types scripts/experiment.ts <example> [seeds=8] [hours=48] [people=1200]
import { createWorld, fork, step } from '../src/sim/world.ts';
import { EXAMPLES } from '../src/scenarios.ts';
import { rand } from '../src/sim/rng.ts';
import type { WorldState } from '../src/sim/types.ts';

const name = process.argv[2];
const list = EXAMPLES[name];
if (!list) { console.log(`examples: ${Object.keys(EXAMPLES).join(', ')}`); process.exit(1); }
const seeds = Number(process.argv[3] ?? 8), hours = Number(process.argv[4] ?? 48), people = Number(process.argv[5] ?? 1200);

if (!Number.isInteger(seeds) || seeds < 2 || !Number.isFinite(hours) || hours < 0.5) throw new Error('Use ≥2 seeds and ≥0.5 hours');
type Metrics = Record<string, number>;
interface Cohort { diner: number; customers: number; lost: number[]; family: number[] }
/** Averages over the hours after the change (samples every 30 min), plus end-of-run counts. */
function measure(w: WorldState, from: number, group: Cohort): Metrics {
  const s = w.samples.filter((x) => x.t > from);
  const avg = (k: 'mood' | 'stress' | 'lonely' | 'outside' | 'money' | 'sick') => s.reduce((a, x) => a + x[k], 0) / Math.max(1, s.length);
  const adults = w.people.filter((p) => p.alive && p.age >= 18 && p.age < 65);
  const specific: Metrics = {};
  if (name === 'blizzard') {
    // Use the same adult split as the observer, averaged over the post-storm window.
    // Membership can change over time, so this is descriptive, not a fixed cohort.
    for (const [i, label] of ['partnered', 'single'].entries()) {
      specific[`lonely ${label} %`] = 100 * s.reduce((sum, x) => sum + x.cohorts!.partner[i + 2], 0) / s.length;
    }
  }
  if (name === 'rumor') {
    const diner = w.places[group.diner];
    specific['diner visits'] = (diner.customers ?? 0) - group.customers;
    specific['diner reputation'] = diner.rep;
    const tp = w.topics.find(t => t.kind === 'rumor');
    specific['aware %'] = tp ? tp.aware.reduce((sum, n) => sum + n, 0) * 100 / w.people.length : 0;
  }
  if (name === 'layoffs') {
    for (const [label, ids] of [['worker mood', group.lost], ['family mood', group.family]] as const) {
      if (!ids.length) throw new Error(`Empty ${label} cohort. Increase population.`);
      specific[label] = ids.reduce((sum, id) => sum + w.people[id].mood, 0) / ids.length;
    }
  }
  return {
    ...specific,
    mood: avg('mood'), stress: avg('stress'), 'lonely %': avg('lonely') * 100, 'outside %': avg('outside') * 100,
    'adult money $': avg('money'), 'sick %': avg('sick') * 100,
    'jobless 18–64 %': (adults.filter((p) => !p.job).length / adults.length) * 100,
    people: w.people.filter((p) => p.alive).length,
  };
}

const rows: { t: Metrics; p: Metrics; b: Metrics }[] = [];
const started = performance.now();
for (let k = 0; k < seeds; k++) {
  const base = createWorld(1000 + k, people);
  const start = list[0].at;
  while (base.t < start) step(base);
  const treated = fork(base), placebo = fork(base);
  rand(placebo.rng);
  const end = start + hours * 60;
  for (const s of list) { while (treated.t < s.at) step(treated); s.run(treated); }
  const diner = base.places.find(pl => pl.kind === 'diner' && !pl.vacantLot)!;
  const lost = treated.people.filter(p => !p.job && base.people[p.id]?.job);
  const homes = new Set(lost.map(p => p.household));
  const group = { diner: diner.id, customers: diner.customers ?? 0, lost: lost.map(p => p.id),
    family: treated.people.filter(p => homes.has(p.household) && !lost.includes(p)).map(p => p.id) };
  for (const w of [base, treated, placebo]) while (w.t < end) step(w);
  rows.push({ t: measure(treated, start, group), p: measure(placebo, start, group), b: measure(base, start, group) });
  process.stdout.write(`seed ${k + 1}/${seeds}\r`);
}

const stat = (xs: number[]) => {
  const m = xs.reduce((a, x) => a + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
  // Two-sided paired Student t interval by seed. Use the next smaller tabulated df conservatively.
  const df = xs.length - 1;
  const critical = [0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228][df]
    ?? (df < 15 ? 2.228 : df < 20 ? 2.131 : df < 30 ? 2.086 : df < 60 ? 2.042 : 2.000);
  return { m, ci: (critical * sd) / Math.sqrt(xs.length) };
};
const fmt = (v: { m: number; ci: number }) => `${v.m >= 0 ? '+' : ''}${v.m.toFixed(3)} ± ${v.ci.toFixed(3)}`;
console.log(`\n${name}: ${seeds} seeds × ${people} people, ${hours} h after the change (${((performance.now() - started) / 1000).toFixed(0)} s)`);
console.log(`${'metric'.padEnd(18)}${'baseline'.padStart(10)}  ${'effect (treated − baseline)'.padEnd(28)}chance (placebo − baseline)   verdict`);
for (const key of Object.keys(rows[0].b)) {
  const eff = stat(rows.map((r) => r.t[key] - r.b[key])), noise = stat(rows.map((r) => r.p[key] - r.b[key]));
  const base = stat(rows.map((r) => r.b[key]));
  const real = Math.abs(eff.m) > eff.ci && Math.abs(eff.m) > Math.abs(noise.m) + noise.ci;
  console.log(`${key.padEnd(18)}${base.m.toFixed(2).padStart(10)}  ${fmt(eff).padEnd(28)}${fmt(noise).padEnd(30)}${real ? 'effect' : '—'}`);
}
console.log('"effect": paired 95% interval excludes zero and the gap exceeds the matched placebo bound. Exploratory, unadjusted for multiple metrics.');
