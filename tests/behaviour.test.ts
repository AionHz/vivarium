import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, fork, step } from '../src/sim/world.ts';
import { DAY, updateWeather } from '../src/sim/calendar.ts';
import { decide, householdExpense, householdOf } from '../src/sim/brain.ts';
import { finishExperience } from '../src/sim/experience.ts';
import { link } from '../src/sim/population.ts';
import { fadeTies, finishAppt, interact } from '../src/sim/social.ts';
import { openings, startEvent } from '../src/sim/interventions.ts';
import { makeRng, rand } from '../src/sim/rng.ts';

test('same draws, low mood chooses a personally restorative activity more often', () => {
  const w = createWorld(42, 300);
  w.t = DAY + 12 * 60;
  const p = w.people.find(q => !q.job && q.age >= 21 && q.age < 60 && householdOf(w, q.household).length === 1)!;
  p.rels.clear();
  p.needs.energy = 0.9; p.needs.hunger = 0.9;
  p.traits.C = 0.9; p.money = 500;
  const gym = w.places.find(pl => pl.kind === 'gym')!;
  for (let i = 0; i < 4; i++) {
    p.experience = { t: w.t - 60, mood: -0.4, act: 'exercise', place: gym.id };
    p.mood = -0.1;
    finishExperience(p, w.t);
  }
  assert.ok(p.learned.places.get(gym.id)! > 0);
  const choose = (seed: number, mood: number) => {
    w.rng = makeRng(seed);
    const q = { ...p, mood };
    decide(w, q);
    return Number(q.activity === 'exercise');
  };
  let difference = 0;
  for (let i = 1; i <= 100; i++) difference += choose(i, -0.8) - choose(i, 0.8);
  assert.ok(difference > 0, 'mood flip did not change activity choices toward exercise');
});

test('equal contact with strangers leaves unmet belonging, close companions relieve it', () => {
  const w = createWorld(9, 200);
  const p = w.people[0];
  p.needs.social = 0.1;
  const friends = fork(w);
  for (const q of w.people.filter(q => q !== p && !p.rels.has(q.id)).slice(0, 10)) {
    link(friends, p.id, q.id, { fam: 0.95, aff: 0.9 });
    interact(w, p, q);
    interact(friends, friends.people[p.id], friends.people[q.id]);
  }
  assert.ok(p.needs.social < 0.25);
  assert.ok(friends.people[p.id].needs.social > 0.5);
});

test('empty cafés and bars cannot provide belonging', () => {
  for (const kind of ['cafe', 'bar']) {
    const w = createWorld(22, 100);
    const p = w.people.find(q => q.age > 20)!;
    p.activity = 'socialize'; p.placeId = w.places.find(pl => pl.kind === kind)!.id; p.until = w.t + 60;
    p.needs.social = 0.2;
    for (let m = 0; m < 8; m++) step(w);
    assert.ok(p.needs.social < 0.2);
  }
});

test('unmaintained friendship fades, recent contact and kin are preserved', () => {
  const w = createWorld(3, 100);
  const [a, b, c, d] = w.people;
  link(w, a.id, b.id, { fam: 0.8, aff: 0.7 });
  link(w, a.id, c.id, { fam: 0.8, aff: 0.7, kin: 'sibling' });
  for (let day = 0; day < 21; day++) {
    w.t += DAY;
    link(w, a.id, d.id, { fam: 0.8, aff: 0.7 });
    fadeTies(w);
  }
  assert.ok(a.rels.get(b.id)!.fam < 0.7 && b.rels.get(a.id)!.aff < 0.6);
  assert.equal(a.rels.get(c.id)!.fam, 0.8);
  assert.equal(a.rels.get(d.id)!.fam, 0.8);
});

test('a factory cut retires positions, and a displaced worker finds a real opening within four weeks', () => {
  const w = createWorld(17, 800);
  const before = openings(w).length;
  startEvent(w, 'layoff', { mag: 1.5 });
  const lost = w.people.filter(p => p.unemployedSince === w.t);
  assert.ok(lost.length > 0);
  assert.ok(openings(w).length <= before);
  const deadline = w.t + 28 * DAY;
  while (w.t < deadline && !lost.some(p => p.job)) step(w);
  assert.ok(lost.some(p => p.job && p.unemployedSince === -1));
  assert.ok(w.counters.expansions + w.counters.quits > 0);
});

test('people drawing randomness cannot move the weather in a fork', () => {
  const a = createWorld(51, 50), b = fork(a);
  for (let i = 0; i < 10; i++) {
    a.t += DAY; b.t += DAY; rand(b.rng);
    updateWeather(a); updateWeather(b);
  }
  assert.deepEqual(a.weatherPlan, b.weatherPlan);
  assert.deepEqual(a.weather, b.weather);
});

test('a failed date ends dating for both partners', () => {
  const w = createWorld(53, 50);
  const [a, b] = w.people.filter(p => p.age > 20);
  link(w, a.id, b.id, { dating: true, dates: 3, aff: -1, fam: 1, rom: 0.9 });
  a.placeId = b.placeId = w.places.find(pl => pl.kind === 'restaurant')!.id; a.mode = b.mode = 'at';
  w.appts.push({ id: 1, t: w.t - 60, dur: 60, done: false, people: [a.id, b.id], kind: 'date', placeId: a.placeId });
  finishAppt(w, 1);
  assert.equal(a.rels.get(b.id)!.dating, false);
  assert.equal(b.rels.get(a.id)!.dating, false);
});

test('shared expenses conserve money and use adult balances before taking on debt', () => {
  const w = createWorld(18, 100);
  const a = w.people.find(p => p.age >= 18 && householdOf(w, p.household).filter(q => q.age >= 18).length === 2)!;
  const b = householdOf(w, a.household).find(p => p !== a && p.age >= 18)!;
  a.money = 10; b.money = 120;
  householdExpense(w, a, 80);
  assert.deepEqual([a.money, b.money], [0, 50]);
  householdExpense(w, a, 60);
  assert.deepEqual([a.money, b.money], [-10, 0]);
});
