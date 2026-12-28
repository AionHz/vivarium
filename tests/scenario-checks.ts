// The scenario examples are the slowest tests, and Node runs test files in parallel, so
// scenarios-1..3.test.ts each take every third example. New examples are picked up on their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, fork, step } from '../src/sim/world.ts';
import { DAY } from '../src/sim/calendar.ts';
import { EXAMPLES } from '../src/scenarios.ts';
import type { WorldState } from '../src/sim/types.ts';

const N = 800; // same small city as sim.test.ts
const run = (w: WorldState, minutes: number) => { for (let i = 0; i < minutes; i++) step(w); };

// Each example must move the thing it is about, not just "change something" (any extra random draw does that).
export const jobless = (w: WorldState) => w.people.filter((p) => p.alive && p.age >= 18 && p.age < 65 && !p.job).length;
const outside = (w: WorldState) => w.people.filter((p) => p.alive && !(p.mode === 'at' && (w.places[p.placeId].kind === 'house' || w.places[p.placeId].kind === 'apartment'))).length;
const checks: Record<string, (w: WorldState, base: WorldState, before: WorldState) => void> = {
  layoffs: (w, base) => assert.ok(jobless(w) >= jobless(base) + 5, `jobless ${jobless(w)} vs baseline ${jobless(base)} a day later`),
  rumor: (w) => {
    const tp = w.topics.find((t) => t.kind === 'rumor')!;
    let aware = 0, att = 0;
    for (const p of w.people) if (tp.aware[p.id]) { aware++; att += tp.att[p.id]; }
    assert.ok(aware > 5 && att / aware < 0, `rumour reached ${aware}, mean attitude ${(att / Math.max(1, aware)).toFixed(2)}`);
  },
  newcomers: (w, _b, before) => assert.ok(w.people.length >= before.people.length + 60, `${before.people.length} → ${w.people.length} people`),
  product: (w) => { const tp = w.topics.find((t) => t.kind === 'product')!; assert.ok(tp.aware.some((x) => x > 0), 'nobody heard of the product'); },
  blizzard: () => {},
};

export function scenarioTests(shard: number, shards: number) {
  for (const [i, [name, list]] of Object.entries(EXAMPLES).entries()) if (i % shards === shard) test(`example scenario "${name}" does what it says`, () => {
    // Exercise the same small-town calibration as the default paired experiment.
    const w = createWorld(13, name === 'layoffs' ? 1200 : N);
    const base = fork(w);
    let before = w;
    for (const s of list) { while (w.t < s.at) { step(w); step(base); } before = fork(w); s.run(w); }
    if (name === 'blizzard') {
      // during the storm's daytime hours fewer people are out than on the same afternoon without it
      run(w, 10 * 60); run(base, 10 * 60);
      let a = 0, b = 0;
      for (let i = 0; i < 6 * 60; i++) { step(w); step(base); if (i % 30 === 0) { a += outside(w); b += outside(base); } }
      assert.ok(a < b * 0.85, `outside during blizzard ${a} vs ${b}`);
    } else { const h = name === 'layoffs' ? DAY : 2 * DAY; run(w, h); run(base, h); }
    for (const p of w.people) assert.ok(Number.isFinite(p.x + p.z + p.money + p.mood), `${name}: ${p.first} non-finite`);
    checks[name](w, base, before);
  });
}
