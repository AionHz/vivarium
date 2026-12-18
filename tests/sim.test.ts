// Headless checks of the simulation: determinism, invariants, routing and the scenario examples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, fork, step } from '../src/sim/world.ts';
import { nextHop, nodeDist, travelDist } from '../src/sim/town.ts';
import { growthTick } from '../src/sim/growth.ts';
import { DAY, minuteOfDay } from '../src/sim/calendar.ts';
import { isOpen } from '../src/sim/brain.ts';
import { rand } from '../src/sim/rng.ts';
import { at, EXAMPLES, SCENARIOS } from '../src/scenarios.ts';
import { progressTick, sampleFriction } from '../src/sim/progress.ts';
import { escalate } from '../src/sim/conflict.ts';
import { careersDaily } from '../src/sim/careers.ts';
import type { WorldState } from '../src/sim/types.ts';

const N = 800; // small city keeps the suite fast; the generator and rules are the same
const run = (w: WorldState, minutes: number) => { for (let i = 0; i < minutes; i++) step(w); };
const fingerprint = (w: WorldState) => w.people.map((p) => `${p.activity}:${p.x.toFixed(2)},${p.z.toFixed(2)}:${p.money.toFixed(2)}:${p.mood.toFixed(4)}`).join('|');

test('same seed gives the same city and the same day', () => {
  const a = createWorld(7, N), b = createWorld(7, N);
  run(a, 600); run(b, 600);
  assert.equal(fingerprint(a), fingerprint(b));
});

test('a fork evolves exactly like the original', () => {
  const a = createWorld(11, N);
  run(a, 120);
  const b = fork(a);
  run(a, 300); run(b, 300);
  assert.equal(fingerprint(a), fingerprint(b));
});

test('every place can be reached from every home by road', () => {
  const w = createWorld(3, N);
  const homes = new Set(w.people.map((p) => p.home));
  const places = w.places.filter((p) => !p.vacantLot);
  for (const h of homes) for (const pl of places) {
    const d = travelDist(w, w.places[h], pl);
    assert.ok(Number.isFinite(d) && d >= 0, `${w.places[h].name} → ${pl.name}: ${d}`);
  }
});

test('everyone has a home, and school kids have a school', () => {
  const w = createWorld(5, N);
  for (const p of w.people) {
    assert.ok(w.places[p.home] && !w.places[p.home].vacantLot, `${p.first} has no home`);
    if (p.school) assert.ok(w.places[p.schoolId]?.kind === 'school', `${p.first} has no school`);
  }
});

test('a full day keeps invariants and people sleep at night', () => {
  const w = createWorld(9, N);
  run(w, DAY);
  for (const p of w.people) {
    assert.ok(Number.isFinite(p.x + p.z + p.money + p.mood + p.stress), `${p.first} has a non-finite value`);
    assert.ok(p.mood >= -1 && p.mood <= 1, `${p.first} mood ${p.mood}`);
    for (const k of Object.keys(p.needs) as (keyof typeof p.needs)[]) assert.ok(p.needs[k] >= 0 && p.needs[k] <= 1, `${p.first} need ${k}=${p.needs[k]}`);
  }
  // 06:00 start + 1 day = 06:00; run on to 03:00 next night
  run(w, 21 * 60);
  const asleep = w.people.filter((p) => p.activity === 'sleep').length / w.people.length;
  assert.ok(asleep > 0.9, `only ${(asleep * 100).toFixed(0)}% asleep at 3 am`);
});

test('the shipped scenario list is the untouched baseline', () => {
  assert.equal(SCENARIOS.length, 0);
});

// Each example must move the thing it is about, not just "change something" (any extra random draw does that).
const jobless = (w: WorldState) => w.people.filter((p) => p.alive && p.age >= 18 && p.age < 65 && !p.job).length;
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

for (const [name, list] of Object.entries(EXAMPLES)) {
  test(`example scenario "${name}" does what it says`, () => {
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

test('placebo: one extra random draw diverges the run but moves no aggregate much', () => {
  const a = createWorld(17, N);
  run(a, 60);
  const b = fork(a);
  rand(b.rng);
  run(a, DAY); run(b, DAY);
  assert.notEqual(fingerprint(a), fingerprint(b));
  assert.ok(Math.abs(jobless(a) - jobless(b)) <= 2, 'jobless moved without a cause');
});

test('holiday hours: shops shut on Christmas Day, bars shut early on Christmas Eve, open past midnight on New Year\'s Eve', () => {
  const w = createWorld(19, N);
  const of = (k: string) => w.places.find((p) => p.kind === k && !p.vacantLot)!;
  assert.equal(isOpen(w, of('grocery'), at(7, 12)), false, 'grocery open at noon on 25 Dec');
  assert.equal(isOpen(w, of('grocery'), at(4, 12)), true, 'grocery shut at noon on Tue 22 Dec');
  assert.equal(isOpen(w, of('bar'), at(6, 22)), false, 'bar open at 22:00 on 24 Dec');
  assert.equal(isOpen(w, of('bar'), at(14, 0, 30)), isOpen(w, of('bar'), at(13, 0, 30)), 'NYE bar hours differ from an ordinary night');
  assert.equal(isOpen(w, of('gas'), at(7, 12)), true, 'gas station shut on Christmas');
});

test('supervision: pupils at school by 08:10 on Fri 18 Dec, no under-5s in bars, young children rarely alone', () => {
  const w = createWorld(21, N);
  const pupils = w.people.filter((p) => p.school && p.schoolId >= 0 && p.age >= 5);
  while (w.t < at(0, 8, 10)) step(w);
  const there = pupils.filter((p) => p.mode === 'at' && p.placeId === p.schoolId).length;
  assert.ok(there / pupils.length > 0.9, `only ${there}/${pupils.length} pupils at school at 08:10`);
  // under-8s home with nobody 13+ and no sitter (a parent's quick dog walk counts, so not zero)
  const young = w.people.filter((p) => p.age >= 5 && p.age < 8);
  let alone = 0, checks = 0;
  while (w.t < at(2, 2)) {
    step(w);
    if (minuteOfDay(w.t) % 10) continue;
    checks++;
    for (const p of w.people) if (p.age < 5 && p.mode === 'at') assert.notEqual(w.places[p.placeId].kind, 'bar', `${p.first} (${p.age}) in a bar at ${w.t}`);
    for (const p of young) if (p.mode === 'at' && p.placeId === p.home && (w.sitter[p.household] ?? 0) <= w.t
      && !w.people.some((q) => q.household === p.household && q !== p && q.age >= 13 && q.mode === 'at' && q.placeId === q.home)) alone++;
  }
  assert.ok(alone / checks / young.length < 0.03, `${((alone / checks / young.length) * 100).toFixed(1)}% of 5–7-year-olds home alone on average`);
});

test('pets: apartment pets stay indoors between walks, so no doorstep has a crowd of animals', () => {
  const w = createWorld(5, N);
  while (w.t < at(0, 8)) step(w);
  const seen = new Map<string, number>();
  for (const a of w.animals) if (a.owner >= 0 && a.state !== 'inside' && a.state !== 'follow' && a.state !== 'gone') {
    const k = `${Math.round(a.home.x)},${Math.round(a.home.z)}`; seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  assert.ok(Math.max(0, ...seen.values()) <= 3, `${Math.max(...seen.values())} pets idle at one doorstep`);
});

test('growth: a year of building and moving in fills new homes without overfilling any', () => {
  const w = createWorld(5, 3000);
  const hh0 = new Set(w.people.map(p => p.household)).size, builds0 = w.counters.builds;
  assert.ok(w.places.some(p => p.site), 'builds already under way at the start');
  for (let d = 0; d < 365; d++) { w.t += DAY; growthTick(w); }
  const perHome = new Map<number, Set<number>>();
  for (const p of w.people) { if (!perHome.has(p.home)) perHome.set(p.home, new Set()); perHome.get(p.home)!.add(p.household); }
  for (const [id, hhs] of perHome) assert.ok(hhs.size <= Math.max(1, w.places[id].units), `${w.places[id].name} holds ${hhs.size} households`);
  const moved = new Set(w.people.map(p => p.household)).size - hh0;
  assert.equal(moved, w.counters.moveIns);
  assert.ok(moved > 15 && moved < 150, `net arrivals in a year: ${moved}`);
  assert.ok(w.counters.builds - builds0 > 20, 'sites finish');
  assert.ok(w.counters.starts > 0, 'builders start new homes');
});

// v6: inventions, fights, careers. These fast-forward the daily ticks with everyone at home in the evening, so
// they check the rules (and determinism) rather than calibrated rates; the rates are checked by full-day probes.
const eveningAtHome = (w: WorldState) => { for (const p of w.people) if (p.alive) { p.mode = 'at'; p.placeId = p.home; p.activity = 'home'; } };

test('inventions: people at home in the evenings try, some succeed, and the same seed invents the same things', () => {
  const go = () => {
    const w = createWorld(11, 3000);
    for (let d = 0; d < 730; d++) { w.t += DAY; eveningAtHome(w); for (let h = 0; h < 3; h++) sampleFriction(w); progressTick(w); }
    return w;
  };
  const a = go(), b = go(), s = a.progress!;
  assert.ok(s.tries > s.wins && s.wins > 0, `tries ${s.tries}, wins ${s.wins}`);
  assert.deepEqual(a.progress!.tech.map(t => t.name), b.progress!.tech.map(t => t.name));
  for (const t of s.tech.filter(t => t.gen > 0)) assert.ok(a.topics[t.topic], `${t.name} became something people can adopt`);
});

test('fights: no one under 14 fights, and adults only rarely turn an argument physical', () => {
  const w = createWorld(3, N);
  const kid = w.people.find(p => p.age >= 6 && p.age < 14)!, adults = w.people.filter(p => p.age >= 18 && p.age < 40);
  const bar = w.places.find(p => p.kind === 'bar')!;
  for (let i = 0; i < 2000; i++) assert.equal(escalate(w, kid, adults[i % adults.length], bar), false);
  let fights = 0;
  for (let i = 0; i < 4000; i++) if (escalate(w, adults[i % adults.length], adults[(i * 7 + 1) % adults.length], bar)) fights++;
  assert.ok(fights < 400, `${fights} of 4000 bar arguments became fights`);
  assert.equal(w.counters.fights, fights);
});

test('careers: pay rises on job anniversaries, never falls, and promotions are steps up', () => {
  const w = createWorld(9, 3000);
  const before = new Map(w.people.filter(p => p.job).map(p => [p.id, { wage: p.job!.wage, place: p.job!.placeId }]));
  for (let d = 0; d < 730; d++) { w.t += DAY; careersDaily(w); }
  assert.ok(w.counters.raises > before.size * 0.8, `raises: ${w.counters.raises}`);
  for (const p of w.people) {
    const b = before.get(p.id); if (!b || !p.job) continue;
    assert.ok(p.job.wage >= b.wage, `${p.first} went from ${b.wage} to ${p.job.wage}`);
  }
  assert.ok(w.counters.promotions <= w.counters.raises);
});

test('on-demand shortest paths (real maps) reach every connected intersection', () => {
  // diagonal lengths aren't exact in float32: the heap must not mistake a stored, rounded distance for a stale entry
  const w = { dist: [], next: [], nodes: [{ x: 1.3, z: 2.9 }, { x: 0.1, z: 0.7 }, { x: 0, z: 0 }],
    roads: [{ a: 0, b: 1 }, { a: 1, b: 2 }] } as unknown as Parameters<typeof nodeDist>[0];
  assert.ok(Number.isFinite(nodeDist(w, 0, 2)));
  assert.equal(nextHop(w, 0, 2), 1);
  assert.equal(nextHop(w, 1, 2), 2);
});
