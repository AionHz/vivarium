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

type Metrics = Record<string, number>;
/** Averages over the hours after the change (samples every 30 min), plus end-of-run counts. */
function measure(w: WorldState, from: number): Metrics {
  const s = w.samples.filter((x) => x.t > from);
  const avg = (k: 'mood' | 'stress' | 'lonely' | 'outside' | 'money' | 'sick') => s.reduce((a, x) => a + x[k], 0) / Math.max(1, s.length);
  const adults = w.people.filter((p) => p.alive && p.age >= 18 && p.age < 65);
  return {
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
  for (const w of [base, treated, placebo]) while (w.t < end) step(w);
  rows.push({ t: measure(treated, start), p: measure(placebo, start), b: measure(base, start) });
  process.stdout.write(`seed ${k + 1}/${seeds}\r`);
}

const stat = (xs: number[]) => {
  const m = xs.reduce((a, x) => a + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
  return { m, ci: (1.96 * sd) / Math.sqrt(xs.length) };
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
console.log('"effect": the 95% interval excludes zero and the gap is larger than chance alone produces.');
