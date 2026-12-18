// Households, people, jobs, starting relationships, pets and wildlife.
import { CAT_NAMES, DOG_NAMES, FIRST_F, FIRST_M, JOBS, LAST, SHIRTS, SKINS, VENUES, type JobSpec } from './data.ts';
import { chance, clamp, gauss, int, pick, rand, range, shuffle, weighted, type Rng } from './rng.ts';
import type { Animal, AnimalKind, Big5, Job, Person, Place, Rel, WorldState } from './types.ts';
import { nearestOf, venuesOf } from './town.ts';

const pct = (z: number) => clamp(0.5 * (1 + Math.tanh(z * 0.85)), 0.01, 0.99);
export function randomTraits(rng: Rng, shift: Partial<Big5> = {}): Big5 {
  return {
    O: pct(gauss(rng) + (shift.O ?? 0)), C: pct(gauss(rng) + (shift.C ?? 0)), E: pct(gauss(rng) + (shift.E ?? 0)),
    A: pct(gauss(rng) + (shift.A ?? 0)), N: pct(gauss(rng) + (shift.N ?? 0)),
  };
}

export interface PersonOpts { age: number; sex?: 'F' | 'M'; last: string; household: number; home: number; group?: number; traitShift?: Partial<Big5>; religShift?: number; ideoShift?: number }

export function makePerson(w: WorldState, rng: Rng, o: PersonOpts): Person {
  const sex = o.sex ?? (chance(rng, 0.5) ? 'F' : 'M');
  const orient = rand(rng); // ~90% straight, ~4% gay/lesbian, ~6% bi (tuning)
  const likesOpp = orient < 0.96, likesSame = orient >= 0.9;
  const traits = randomTraits(rng, o.traitShift);
  const age = o.age;
  // ~3 in 10 US adults attend religious services weekly-ish; older → higher
  const relig = clamp(rand(rng) * 0.8 + (age > 60 ? 0.2 : 0) + (o.religShift ?? 0) + gauss(rng) * 0.1);
  const ideology = clamp(gauss(rng) * 0.45 + (relig - 0.4) * 0.5 + (age - 45) / 150 + (traits.O - 0.5) * -0.6 + (o.ideoShift ?? 0), -1, 1);
  const bed = age < 13 ? 20.5 * 60 + age * 6 : age < 19 ? 22.5 * 60 : age > 65 ? 21.75 * 60 : 22.75 * 60;
  const p: Person = {
    id: w.people.length,
    first: pick(rng, sex === 'F' ? FIRST_F : FIRST_M), last: o.last, age, sex,
    likesF: sex === 'M' ? likesOpp : likesSame, likesM: sex === 'F' ? likesOpp : likesSame,
    household: o.household, home: o.home, job: null, school: age >= 5 && age <= 17, caregiver: -1,
    traits, religiosity: relig, ideology, group: o.group ?? 0,
    chronotype: Math.round(bed + gauss(rng) * 35 + (traits.C - 0.5) * -30),
    needs: { energy: range(rng, 0.25, 0.5), hunger: range(rng, 0.45, 0.7), social: range(rng, 0.5, 0.9), fun: range(rng, 0.5, 0.9), hygiene: range(rng, 0.5, 0.8) },
    stress: range(rng, 0.05, 0.3), mood: range(rng, 0, 0.35), fear: 0,
    money: 0, hasCar: age >= 17 && chance(rng, w.region === 'manhattan' ? 0.22 : 0.9), // Manhattan: roughly 1 household in 5 has a car (ACS, approx.)
    shirt: pick(rng, SHIRTS), skin: pick(rng, SKINS),
    // Stable shape for the per-minute hot loop, even after learning or joining an outing.
    lastExercise: undefined, exerciseTime: undefined, lastSearch: undefined, referredBy: undefined,
    experience: undefined, outing: undefined, regulars: undefined, why: undefined, hist: undefined,
    rels: new Map(), memories: [], learned: { activities: {}, places: new Map() },
    mode: 'at', activity: 'sleep', placeId: o.home, until: 0,
    path: [], pathLen: 0, pathPos: 0, speed: 0, driving: false, x: 0, z: 0, heading: 0,
    schoolId: -1, apptId: -1, hostHh: -1, sickUntil: -1, infected: -1, immuneUntil: -1, lateCount: 0, lastMeal: 0, lastErrand: -(w.people.length % 4) * 1440, exerciseHabit: 0, unemployedSince: -1,
    thought: '', alive: true, pause: 0, gifts: age >= 16 ? int(rng, 2, 7) : age >= 8 ? int(rng, 0, 2) : 0, dog: -1, lastWalk: -1e9, adopted: [],
  };
  const home = w.places[o.home];
  p.x = home.x + range(rng, -3, 3); p.z = home.z + range(rng, -3, 3);
  if (p.school) p.schoolId = nearestOf(w, 'school', home.x, home.z)?.id ?? -1; // public-school catchment = nearest
  w.people.push(p);
  return p;
}

export function link(w: WorldState, a: number, b: number, r: Partial<Rel>, rb?: Partial<Rel>) {
  if (a === b) return;
  const base: Rel = { fam: 0, aff: 0, rom: 0, last: w.t, reward: 0 };
  w.people[a].rels.set(b, { ...base, ...r });
  w.people[b].rels.set(a, { ...base, ...r, ...(rb ?? {}) });
}

const ageAdult = (rng: Rng, a: number, b: number) => Math.round(range(rng, a, b));

export function populate(w: WorldState, rng: Rng, targetPeople = 4000) {
  const dwellings: Place[] = [];
  for (const pl of w.places) if (!pl.vacantLot) for (let u = 0; u < pl.units; u++) dwellings.push(pl);
  shuffle(rng, dwellings);
  // Leave ~5% of homes empty for people moving to town. Programmed between Census HVS homeowner
  // (~1%) and rental (~7%) vacancy rates; the growth model (growth.ts) works from this gap.
  dwellings.length = Math.round(dwellings.length * 0.95);
  let hh = 0;
  for (const home of dwellings) {
    if (w.people.length >= targetPeople) break;
    const apt = home.kind === 'apartment';
    // household types (ACS: 28.8% alone, 46.9% married-couple, avg 2.53) — apartments skew single/young
    const type = weighted(rng, apt ? [44, 18, 8, 10, 18, 2] : [24, 27, 30, 8, 3, 8]);
    makeHousehold(w, rng, type, home, hh++);
  }
  extendedFamily(w, rng);
  assignJobs(w, rng);
  seedRelationships(w, rng);
  seedAnimals(w, rng);
}

/**
 * Grown children live in their own homes, often near their parents: the median American adult lives
 * ~18 miles from their mother (Compton & Pollak 2015). The share whose parents live in this same town
 * is a programmed estimate (~half of older households), not a measured value.
 */
function extendedFamily(w: WorldState, rng: Rng) {
  const byHh = new Map<number, Person[]>();
  for (const p of w.people) { if (!byHh.has(p.household)) byHh.set(p.household, []); byHh.get(p.household)!.push(p); }
  const hasParents = (p: Person) => { for (const r of p.rels.values()) if (r.kin === 'parent') return true; return false; };
  // adults heading their own household (not roommates' kids, not the live-in grandparent)
  const grown = w.people.filter((p) => p.age >= 24 && p.age <= 62 && !hasParents(p));
  shuffle(rng, grown);
  const taken = new Set<number>();
  for (const elders of byHh.values()) {
    if (!elders.every((e) => e.age >= 55) || !chance(rng, 0.55)) continue;
    const youngest = Math.min(...elders.map((e) => e.age));
    const n = int(rng, 1, 3);
    const kids: Person[] = [];
    for (const c of grown) {
      if (kids.length >= n) break;
      const gap = youngest - c.age;
      if (taken.has(c.id) || gap < 20 || gap > 40 || c.household === elders[0].household || kids.some((k) => k.household === c.household)) continue;
      taken.add(c.id); kids.push(c);
    }
    for (const c of kids) {
      for (const e of elders) link(w, e.id, c.id, { fam: 1, aff: range(rng, 0.3, 0.85), kin: 'child' }, { kin: 'parent' });
      for (const q of byHh.get(c.household)!) {
        if (q === c) continue;
        const r = c.rels.get(q.id);
        if (r?.kin === 'child') for (const e of elders) link(w, e.id, q.id, { fam: 1, aff: range(rng, 0.45, 0.9), kin: 'grandchild' }, { kin: 'grandparent' });
        else if (r?.kin === 'spouse' || r?.kin === 'partner') for (const e of elders) link(w, e.id, q.id, { fam: 0.8, aff: range(rng, 0, 0.6), kin: 'in-law' }, { kin: 'in-law' });
      }
    }
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) link(w, kids[i].id, kids[j].id, { fam: 1, aff: range(rng, 0.1, 0.75), kin: 'sibling' });
  }
}

/** 0 single · 1 couple · 2 couple+kids · 3 single parent · 4 roommates · 5 couple + elder parent */
export function makeHousehold(w: WorldState, rng: Rng, type: number, home: Place, hh: number, extra: Partial<PersonOpts> = {}): Person[] {
  const last = pick(rng, LAST);
  w.pantry[hh] = range(rng, 0.35, 0.95);
  const mk = (age: number, sex?: 'F' | 'M', lastName = last) => makePerson(w, rng, { age, sex, last: lastName, household: hh, home: home.id, ...extra });
  const out: Person[] = [];
  const couple = (lo: number, hi: number) => {
    const a = mk(ageAdult(rng, lo, hi));
    const same = chance(rng, 0.04);
    const b = mk(clamp(a.age + Math.round(gauss(rng) * 3), 19, 95), same ? a.sex : a.sex === 'F' ? 'M' : 'F');
    a.likesF = a.likesF || b.sex === 'F'; a.likesM = a.likesM || b.sex === 'M';
    b.likesF = b.likesF || a.sex === 'F'; b.likesM = b.likesM || a.sex === 'M';
    const aff = range(rng, 0.35, 0.9);
    link(w, a.id, b.id, { fam: 1, aff, rom: clamp(aff + gauss(rng) * 0.1), kin: 'spouse' });
    out.push(a, b); return [a, b];
  };
  const kids = (parents: Person[], n: number) => {
    const pa = Math.min(...parents.map((p) => p.age));
    const ks: Person[] = [];
    for (let i = 0; i < n; i++) {
      const age = clamp(Math.round(range(rng, 0, Math.min(17, pa - 20))), 0, 17);
      const k = mk(age); ks.push(k); out.push(k);
      for (const p of parents) link(w, p.id, k.id, { fam: 1, aff: range(rng, 0.6, 0.9), kin: 'child' }, { kin: 'parent' });
    }
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) link(w, ks[i].id, ks[j].id, { fam: 1, aff: range(rng, 0.2, 0.8), kin: 'sibling' });
  };
  if (type === 0) {
    out.push(mk(rand(rng) < 0.45 ? ageAdult(rng, 65, 92) : ageAdult(rng, 21, 64)));
  } else if (type === 1) {
    couple(rand(rng) < 0.5 ? 55 : 24, rand(rng) < 0.5 ? 85 : 60);
  } else if (type === 2) {
    const ps = couple(26, 50); kids(ps, int(rng, 1, 3));
  } else if (type === 3) {
    const p = mk(ageAdult(rng, 24, 50), chance(rng, 0.78) ? 'F' : 'M'); out.push(p); kids([p], int(rng, 1, 2));
  } else if (type === 4) {
    const a = mk(ageAdult(rng, 21, 34)); const b = mk(ageAdult(rng, 21, 34), undefined, pick(rng, LAST));
    out.push(a, b); link(w, a.id, b.id, { fam: 0.8, aff: range(rng, 0.1, 0.7) });
  } else {
    const ps = couple(40, 58); const n = out.length; if (chance(rng, 0.5)) kids(ps, int(rng, 1, 2));
    // an elderly parent of ONE spouse moves in: their child, an in-law, and grandchildren under the same roof
    const own = ps[Math.floor(rand(rng) * ps.length)];
    const g = mk(Math.min(98, Math.max(ageAdult(rng, 72, 92), own.age + int(rng, 20, 36))), undefined, own === ps[0] || chance(rng, 0.5) ? own.last : pick(rng, LAST));
    out.push(g);
    link(w, own.id, g.id, { fam: 1, aff: range(rng, 0.3, 0.8), kin: 'parent' }, { kin: 'child' });
    for (const p of ps) if (p !== own) link(w, p.id, g.id, { fam: 0.9, aff: range(rng, 0, 0.6), kin: 'in-law' }, { kin: 'in-law' });
    for (const k of out.slice(n)) if (k !== g) link(w, k.id, g.id, { fam: 1, aff: range(rng, 0.4, 0.9), kin: 'grandparent' }, { kin: 'grandchild' });
  }
  // money: savings + caregivers for toddlers
  for (const p of out) p.money = p.age < 18 ? range(rng, 5, 80) : range(rng, 300, 6000) * (p.age > 45 ? 2 : 1);
  const adults = out.filter((p) => p.age >= 18);
  const toddlers = out.filter((p) => p.age < 5);
  if (toddlers.length && adults.length) {
    const cg = adults.reduce((b, p) => (p.sex === 'F' && b.sex !== 'F' ? p : b), adults[0]);
    cg.unemployedSince = -2; // marker: stays home with the little ones
    for (const t of toddlers) t.caregiver = cg.id;
  }
  return out;
}

const bitCount = (d: number) => { let n = 0; for (let i = 0; i < 7; i++) n += (d >> i) & 1; return n; };
/** Days a week one person works this role: about 40 h (12-hour police shifts → 3 days, 10-hour bar shifts → 4). */
export const workDays = (s: JobSpec) => Math.min(bitCount(s.days), Math.max(3, Math.round(40 / ((s.end - s.start) / 60))));
/** Headcount for a role: enough people on rotating schedules to cover every opening day. */
export const slotsFor = (s: JobSpec, staff: number) => Math.max(1, Math.round(s.n * staff * bitCount(s.days) / workDays(s)));
/** A personal rota inside the venue's opening days, with consecutive days off. */
// staff at one venue take turns: each new hire's days off start two days after the last one's,
// so a two-clerk shop isn't left with nobody on the day both happened to pick
const rota = new WeakMap<Place, number>();
function personalDays(s: JobSpec, rng: Rng, place: Place): number {
  let d = s.days;
  const want = workDays(s);
  const open = [0, 1, 2, 3, 4, 5, 6].filter((k) => (d >> k) & 1);
  const n = rota.get(place);
  rota.set(place, (n ?? Math.floor(rand(rng) * 7)) + 2);
  let i = open[(n ?? Math.floor(rand(rng) * 7)) % open.length];
  while (bitCount(d) > want) { if ((d >> i) & 1) d &= ~(1 << i); i = (i + 1) % 7; }
  return d;
}

export function makeJob(place: Place, s: JobSpec, rng: Rng): Job {
  return { placeId: place.id, role: s.role, start: s.start, end: s.end, days: personalDays(s, rng, place), wage: s.wage * range(rng, 0.9, 1.15), stress: s.stress };
}

function assignJobs(w: WorldState, rng: Rng) {
  const adults = shuffle(rng, w.people.filter((p) => p.age >= 18 && p.unemployedSince !== -2));
  const seekers = adults.filter((p) => {
    const a = p.age; const pr = a < 25 ? 0.62 : a < 55 ? 0.82 : a < 65 ? 0.6 : a < 75 ? 0.14 : a < 80 ? 0.03 : 0; // BLS: few past 80 still work
    return chance(rng, pr);
  });
  // Size the city's basic employers (offices, plants, hospital) to its labour force: ~96% of seekers get a local job
  // or work remotely (US unemployment ~4%). Shops, schools, cafés keep their real headcounts.
  const remoteShare = 0.08;
  const headcount = () => w.places.reduce((n, pl) => n + (pl.vacantLot ? 0 : (JOBS[pl.kind] ?? []).reduce((m, s) => m + slotsFor(s, pl.staff), 0)), 0);
  const basic = w.places.filter((pl) => !pl.vacantLot && (pl.kind === 'office' || pl.kind === 'factory' || pl.kind === 'clinic'));
  for (let it = 0; it < 6; it++) {
    const gap = seekers.length * (0.96 - remoteShare) - headcount();
    const basicN = basic.reduce((n, pl) => n + (JOBS[pl.kind] ?? []).reduce((m, s) => m + s.n * pl.staff, 0), 0);
    if (Math.abs(gap) < seekers.length * 0.01 || basicN <= 0) break;
    const f = Math.max(0.3, 1 + gap / basicN);
    for (const pl of basic) { pl.staff *= f; pl.capacity = Math.round(VENUES[pl.kind].cap * Math.max(1, pl.staff)); }
  }
  const slots: { place: Place; s: JobSpec }[] = [];
  for (const pl of w.places) if (!pl.vacantLot) for (const s of JOBS[pl.kind] ?? []) for (let i = 0; i < slotsFor(s, pl.staff); i++) slots.push({ place: pl, s });
  shuffle(rng, slots);
  // Small experiments still use the full map. Sample the labour force's share of local
  // positions before sorting by skill, so single-worker roles don't overwhelm the town.
  const target = Math.round(seekers.length * (0.96 - remoteShare));
  if (slots.length > target) {
    slots.length = target;
    for (const pl of w.places) if (JOBS[pl.kind]) pl.positions = {};
    for (const { place, s } of slots) place.positions![s.role] = (place.positions![s.role] ?? 0) + 1;
  }
  // high-skill roles prefer older + conscientious candidates
  const skilled = new Set(['Doctor', 'Principal', 'Plant manager', 'Mayor', 'Accountant', 'Software dev', 'Store manager', 'Teacher', 'Nurse', 'Pastor']);
  slots.sort((a, b) => Number(skilled.has(b.s.role)) - Number(skilled.has(a.s.role)));
  const pool = seekers.slice().sort((a, b) => b.traits.C + Math.min(b.age, 60) / 100 - (a.traits.C + Math.min(a.age, 60) / 100)); // experience counts up to ~60, not past it
  for (const sl of slots) {
    if (!pool.length) break;
    const idx = skilled.has(sl.s.role) ? pool.findIndex((p) => p.age >= 26) : pool.length - 1 - Math.floor(rand(rng) * Math.min(pool.length, 30));
    if (idx < 0) continue;
    const p = pool.splice(idx, 1)[0];
    p.job = makeJob(sl.place, sl.s, rng);
  }
  // leftover seekers: ~1 in 3 work remotely, the rest are unemployed / between jobs
  for (const p of pool) {
    if (chance(rng, 0.66)) p.job = { placeId: p.home, role: pick(rng, ['Remote analyst', 'Remote designer', 'Remote support', 'Freelance writer']), start: 9 * 60, end: 17 * 60, days: 0b0111110, wage: range(rng, 22, 48), stress: 0.4, remote: true };
    else p.unemployedSince = -1000;
  }
  for (const p of w.people) if (p.job) p.money += p.job.wage * range(rng, 20, 120);
}

function seedRelationships(w: WorldState, rng: Rng) {
  const P = w.people;
  // neighbours: people know a handful of households on their street / in their building, not everyone
  const bySeg = new Map<number, Person[]>();
  for (const p of P) { const s = w.places[p.home].seg; if (!bySeg.has(s)) bySeg.set(s, []); bySeg.get(s)!.push(p); }
  const tieUp = (list: Person[], per: () => number, ok: (a: Person, b: Person) => boolean, rel: () => Partial<Rel>) => {
    if (list.length < 2) return;
    for (const a of list) {
      const n = per();
      for (let k = 0, tries = 0; k < n && tries < n * 4; tries++) {
        const b = list[Math.floor(rand(rng) * list.length)];
        if (b === a || a.rels.has(b.id) || !ok(a, b)) continue;
        link(w, a.id, b.id, rel()); k++;
      }
    }
  };
  for (const list of bySeg.values()) tieUp(list, () => int(rng, 1, 4), (a, b) => a.household !== b.household && (a.age >= 12 || b.age >= 12 || Math.abs(a.age - b.age) <= 3),
    () => ({ fam: range(rng, 0.2, 0.6), aff: clamp(gauss(rng) * 0.2 + 0.12, -1, 1) }));
  // coworkers
  const byJob = new Map<number, Person[]>();
  for (const p of P) if (p.job && !p.job.remote) { if (!byJob.has(p.job.placeId)) byJob.set(p.job.placeId, []); byJob.get(p.job.placeId)!.push(p); }
  // coworkers: the team you actually work with (~3–8), not the whole plant
  for (const list of byJob.values()) tieUp(list, () => int(rng, 2, 5), () => true, () => ({ fam: range(rng, 0.3, 0.7), aff: clamp(gauss(rng) * 0.25 + 0.1, -1, 1) }));
  // classmates: same school, same age band
  const bySchool = new Map<string, Person[]>();
  for (const p of P) if (p.school) { const k = `${p.schoolId}:${Math.floor(p.age / 2)}`; if (!bySchool.has(k)) bySchool.set(k, []); bySchool.get(k)!.push(p); }
  for (const list of bySchool.values()) tieUp(list, () => int(rng, 2, 6), () => true, () => ({ fam: range(rng, 0.3, 0.7), aff: clamp(gauss(rng) * 0.3 + 0.15, -1, 1) }));
  // long-standing friends: homophily by age (US: ~12% report no close friends)
  const adults = P.filter((p) => p.age >= 16);
  for (const a of adults) {
    if (chance(rng, 0.12)) continue;
    const want = Math.round(1 + a.traits.E * 4 + rand(rng) * 2);
    let have = [...a.rels.values()].filter((r) => r.aff > 0.45 && !r.kin).length;
    let tries = 0;
    while (have < want && tries++ < 40) {
      const b = pick(rng, adults);
      if (b.id === a.id || b.household === a.household) continue;
      const ageGap = Math.abs(a.age - b.age);
      if (rand(rng) > Math.exp(-ageGap / 9)) continue;
      const r = a.rels.get(b.id);
      if (r?.kin) continue;
      link(w, a.id, b.id, { fam: range(rng, 0.55, 0.95), aff: range(rng, 0.45, 0.85) });
      have++;
    }
  }
}

export function addAnimal(w: WorldState, rng: Rng, kind: AnimalKind, x: number, z: number, owner = -1, name = ''): Animal {
  const wild = owner < 0 && kind !== 'horse' && kind !== 'cow';
  const a: Animal = {
    id: w.counters.animals++, kind, name, owner, home: { x, z }, x: x + range(rng, -4, 4), z: z + range(rng, -4, 4), heading: rand(rng) * 6.28,
    tx: x, tz: z, speed: 0, state: 'idle', wild, danger: kind === 'bear' ? 0.9 : 0, until: 0,
  };
  w.animals.push(a); return a;
}

function seedAnimals(w: WorldState, rng: Rng) {
  const homes = new Map<number, Person[]>();
  for (const p of w.people) { if (!homes.has(p.household)) homes.set(p.household, []); homes.get(p.household)!.push(p); }
  for (const members of homes.values()) {
    const adult = members.find((p) => p.age >= 14) ?? members[0];
    const home = w.places[adult.home];
    const yard = { x: home.x - Math.sin(home.rot) * (home.d / 2 + 3), z: home.z - Math.cos(home.rot) * (home.d / 2 + 3) }; // the back garden, not the kerb by the street
    const flat = home.kind === 'apartment';
    if (chance(rng, flat ? 0.15 : 0.4)) { const d = addAnimal(w, rng, 'dog', yard.x, yard.z, adult.id, pick(rng, DOG_NAMES)); d.indoor = flat; adult.dog = d.id; }
    // most US pet cats are kept indoors (AVMA: roughly a third go outside); flats' cats never do
    if (chance(rng, 0.28)) { const c = addAnimal(w, rng, 'cat', yard.x, yard.z, adult.id, pick(rng, CAT_NAMES)); c.indoor = flat || c.id % 3 !== 0; }
  }
  const wd = w.woods, rural = w.region !== 'manhattan';   // no deer, horses or cows in Manhattan's parks
  if (rural) for (let i = 0; i < 7; i++) addAnimal(w, rng, 'deer', wd.x + range(rng, -wd.w / 3, wd.w / 3), wd.z + range(rng, -wd.d / 3, wd.d / 4));
  for (const park of venuesOf(w, 'park')) for (let i = 0; i < 4; i++) addAnimal(w, rng, 'squirrel', park.x + range(rng, -35, 35), park.z + range(rng, -35, 35));
  for (let i = 0; i < 16; i++) addAnimal(w, rng, 'bird', range(rng, w.bounds.minX + 200, w.bounds.maxX - 300), range(rng, w.bounds.minZ + 200, w.bounds.maxZ - 200));
  const f = w.fields;
  if (rural) for (let i = 0; i < 3; i++) addAnimal(w, rng, 'horse', f.x + range(rng, 20, 80), f.z + range(rng, 40, 120));
  if (rural) for (let i = 0; i < 7; i++) addAnimal(w, rng, 'cow', f.x + range(rng, -80, 0), f.z + range(rng, 40, 130));
}
