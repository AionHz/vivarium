// Building blocks for code-only scenarios (src/scenarios.ts): products, events, buildings, groups of people.
import { DAY } from './calendar.ts';
import { JOBS, VENUES, type JobSpec } from './data.ts';
import { growTopics, makeAware, newTopic, post, remember } from './mind.ts';
import { link, makeHousehold, makeJob, slotsFor, type PersonOpts } from './population.ts';
import { chance, clamp, gauss, int, pick, range, shuffle, weighted } from './rng.ts';
import { buildOnLot } from './town.ts';
import type { EventKind, Group, Person, Place, PlaceKind, ProductEffect, Topic, TownEvent, WorldState } from './types.ts';

// ---------- products ----------
export interface ProductOpts { name: string; icon: string; price: number; appeal: number; quality: number; effect: ProductEffect; media: number; placeId: number }

export function addProduct(w: WorldState, o: ProductOpts): Topic {
  const tp = newTopic(w, {
    kind: 'product', name: o.name || 'Gadget', icon: o.icon || '📦', appeal: clamp(o.appeal, -1, 1), quality: clamp(o.quality, -1, 1),
    price: Math.max(0, o.price), virality: clamp(0.18 + Math.max(0, o.appeal) * 0.25 + (o.effect === 'status' || o.effect === 'social' ? 0.1 : 0), 0, 1),
    media: clamp(o.media, 0, 1), effect: o.effect, placeId: o.placeId,
  });
  post(w, tp.icon, `${tp.name} launched`, 0);
  return tp;
}

// ---------- events ----------
export const EVENT_INFO: Partial<Record<EventKind, { icon: string; label: string; place: 'none' | 'any' | PlaceKind; dur: number }>> = {
  festival: { icon: '🎪', label: 'Festival', place: 'any', dur: 240 },
  celebrity: { icon: '⭐', label: 'Celebrity visit', place: 'any', dur: 120 },
  meeting: { icon: '🗳️', label: 'Town vote', place: 'townhall', dur: 120 },
  snowstorm: { icon: '🌨️', label: 'Blizzard', place: 'none', dur: 14 * 60 },
  outage: { icon: '🔌', label: 'Power outage', place: 'none', dur: 6 * 60 },
  outbreak: { icon: '🦠', label: 'Flu outbreak', place: 'none', dur: 10 * DAY },
  rumor: { icon: '🗣️', label: 'Rumor', place: 'any', dur: 7 * DAY },
  crime: { icon: '🚨', label: 'Break-in', place: 'none', dur: 3 * DAY },
  layoff: { icon: '📉', label: 'Layoffs', place: 'none', dur: 1 }, // no placeId = every factory
  windfall: { icon: '💸', label: 'Stimulus check', place: 'none', dur: 1 },
};

const adults = (w: WorldState) => w.people.filter((p) => p.alive && p.age >= 18);
const alive = (w: WorldState) => w.people.filter((p) => p.alive);

function seedAware(w: WorldState, tp: Topic, share: number, who = alive(w), att?: (p: Person) => number) {
  for (const p of who) if (chance(w.rng, share)) { makeAware(w, p, tp); if (att) tp.att[p.id] = clamp(att(p), -1, 1); }
}

export interface EventOpts { placeId?: number; mag?: number; durMin?: number; label?: string }

export function startEvent(w: WorldState, kind: EventKind, o: EventOpts = {}): TownEvent {
  const info = EVENT_INFO[kind] ?? { icon: '❔', label: kind, place: 'none' as const, dur: 120 };
  const mag = clamp(o.mag ?? 1, 0.2, 3);
  const dur = o.durMin ?? info.dur;
  const findKind = (k: PlaceKind) => w.places.find((p) => p.kind === k)?.id ?? -1;
  let placeId = o.placeId ?? (info.place === 'none' ? -1 : info.place === 'any' ? findKind('park') : findKind(info.place));
  if (placeId >= 0 && w.places[placeId]?.vacantLot) placeId = findKind('park');
  const pl = placeId >= 0 ? w.places[placeId] : null;
  // gatherings are announced: they start in a couple of hours
  const lead = kind === 'festival' || kind === 'celebrity' || kind === 'meeting' ? 120 : 0;
  const ev: TownEvent = { id: w.counters.events++, kind, t0: w.t + lead, t1: w.t + lead + dur, placeId, topic: -1, mag, label: o.label || info.label, icon: info.icon };
  w.events.push(ev);
  const where = pl ? ` · ${pl.name}` : '';

  switch (kind) {
    case 'festival': case 'celebrity': {
      const tp = newTopic(w, { kind: 'event', name: ev.label, icon: ev.icon, appeal: kind === 'celebrity' ? 0.8 : 0.6, virality: 0.7, media: 0.6, placeId });
      ev.topic = tp.id; seedAware(w, tp, 0.35 * Math.min(1.5, mag));
      post(w, ev.icon, `${ev.label} today${where}`, 1, undefined, placeId);
      break;
    }
    case 'meeting': {
      const tp = newTopic(w, { kind: 'event', name: `Vote: ${o.label || 'Highway bypass'}`, icon: '🗳️', virality: 0.6, media: 0.3, placeId });
      ev.topic = tp.id; ev.label = tp.name;
      seedAware(w, tp, 0.5, adults(w), (p) => -p.ideology * 0.8 + gauss(w.rng) * 0.2);
      post(w, '🗳️', `${tp.name} — town meeting at 2 hrs`, 0, undefined, placeId);
      break;
    }
    case 'snowstorm': {
      const tp = newTopic(w, { kind: 'alert', name: 'Blizzard warning', icon: '🌨️', virality: 0.8, media: 0.8, appeal: -0.5 });
      ev.topic = tp.id; seedAware(w, tp, 0.7);
            post(w, '🌨️', 'Blizzard warning', -1);
      break;
    }
    case 'outage': w.outage = true; post(w, '🔌', 'Power is out', -1); break;
    case 'outbreak': {
      const tp = newTopic(w, { kind: 'alert', name: 'Flu going around', icon: '🦠', virality: 0.5, media: 0.15, appeal: -0.4 });
      ev.topic = tp.id;
      for (const p of shuffle(w.rng, alive(w)).slice(0, Math.round(4 * mag))) { p.infected = Math.max(0, w.t - 600); p.sickUntil = w.t + range(w.rng, 3, 5) * DAY; }
      post(w, '🦠', 'Flu cases reported', -1);
      break;
    }
    case 'rumor': {
      const target = pl && pl.kind !== 'park' ? pl : pick(w.rng, w.places.filter((p) => !p.vacantLot && VENUES[p.kind].cost > 0));
      ev.placeId = target.id;
      const tp = newTopic(w, { kind: 'rumor', name: o.label || `${target.name} rumor`, icon: '🗣️', appeal: -0.7 * Math.min(1, mag), virality: 0.55, placeId: target.id });
      ev.topic = tp.id;
      const gossips = alive(w).filter((p) => p.age >= 14).sort((a, b) => (b.traits.E + b.traits.N) - (a.traits.E + a.traits.N)).slice(0, 3);
      for (const p of gossips) { makeAware(w, p, tp); tp.att[p.id] = -0.85; }
      post(w, '🗣️', `Rumor about ${target.name}`, -1, undefined, target.id);
      break;
    }
    case 'crime': {
      const occupied = new Set(alive(w).map((p) => p.home));
      const h = pick(w.rng, w.places.filter((p) => p.kind === 'house' && occupied.has(p.id))); ev.placeId = h.id;
      const tp = newTopic(w, { kind: 'alert', name: 'Break-in', icon: '🚨', virality: 0.7, appeal: -0.6, placeId: h.id });
      ev.topic = tp.id;
      for (const p of alive(w)) {
        if (p.home === h.id) {
          makeAware(w, p, tp); p.fear = clamp(p.fear + 0.4); p.stress = clamp(p.stress + 0.25); p.money -= Math.min(Math.max(0, p.money), 400); // thieves take what's there; debts stay
          remember(w, p, '🚨', 'our home was broken into', -0.8, 6 * DAY);
        } else if (w.places[p.home].seg === h.seg && chance(w.rng, 0.8)) { makeAware(w, p, tp); p.fear = clamp(p.fear + 0.15 * (0.5 + p.traits.N)); }
      }
      post(w, '🚨', `Break-in on ${h.name}`, -1, undefined, h.id);
      break;
    }
    case 'layoff': {
      // a named plant, or (default) a downturn across every factory in town
      const plants = pl ? [pl] : w.places.filter((p) => p.kind === 'factory' && !p.vacantLot);
      let total = 0;
      for (const fac of plants) {
        // Cut from actual payroll across roles, then retire the lost slots. Rounding each
        // role separately used to exempt every one-person department in small runs.
        const holders = shuffle(w.rng, w.people.filter(p => p.alive && p.job?.placeId === fac.id && !p.job.remote));
        const cut = Math.round(holders.length * 0.4 * Math.min(2, mag));
        fac.positions = {};
        for (const p of holders.slice(cut)) {
          const role = p.job!.role;
          fac.positions[role] = (fac.positions[role] ?? 0) + 1;
        }
        for (const p of holders.slice(0, cut)) fire(w, p);
        total += cut;
      }
      post(w, '📉', pl ? `${pl.name} lays off ${total}` : `Factories lay off ${total}`, -1, undefined, pl ? pl.id : undefined);
      break;
    }
    case 'windfall': {
      const amt = Math.round(1200 * mag);
      for (const p of adults(w)) { p.money += amt; remember(w, p, '💸', `got $${amt}`, 0.35 + (p.money < 1000 ? 0.3 : 0), 2 * DAY); }
      post(w, '💸', `Everyone gets $${amt}`, 1);
      break;
    }
    default: break;
  }
  return ev;
}

export function fire(w: WorldState, p: Person) {
  if (!p.job) return;
  const pl = w.places[p.job.placeId];
  p.job = null; p.unemployedSince = w.t;
  if (p.activity === 'work') p.until = w.t; // sent home now
  p.stress = clamp(p.stress + 0.3 + p.traits.N * 0.2);
  remember(w, p, '📉', `lost my job at ${pl.name}`, -0.9, 14 * DAY);
}

// ---------- jobs ----------
/** Open positions: spec headcount minus current employees, per place & role. */
export function openings(w: WorldState): { place: Place; spec: JobSpec }[] {
  const have = new Map<string, number>();
  for (const p of w.people) if (p.alive && p.job && !p.job.remote) { const k = `${p.job.placeId}|${p.job.role}`; have.set(k, (have.get(k) ?? 0) + 1); }
  const out: { place: Place; spec: JobSpec }[] = [];
  for (const pl of w.places) {
    if (pl.vacantLot) continue;
    for (const s of JOBS[pl.kind] ?? []) {
      const free = positions(pl, s) - (have.get(`${pl.id}|${s.role}`) ?? 0);
      for (let i = 0; i < free; i++) out.push({ place: pl, spec: s });
    }
  }
  return out;
}

function positions(pl: Place, spec: JobSpec) {
  return pl.positions ? pl.positions[spec.role] ?? 0 : slotsFor(spec, pl.staff);
}

// BLS JOLTS (2025): openings, quits and hires are distinct flows. The monthly quit
// scale is approximate. Stress weighting and vacancy growth are simulation estimates.
export function labourMarket(w: WorldState) {
  const workers: Person[] = [];
  let seekers = 0;
  for (const p of w.people) {
    if (!p.alive) continue;
    if (!p.job) {
      if (p.unemployedSince === -1000 || p.unemployedSince >= 0) seekers++;
      continue;
    }
    if (p.job.remote) continue;
    if (p.activity !== 'work' && p.age < 65 && chance(w.rng, (0.01 + p.job.stress * 0.02 + p.stress * 0.02) / 30)) {
      // A quit leaves the position open for a replacement, unlike a layoff.
      remember(w, p, '🚪', `quit my job at ${w.places[p.job.placeId].name}`, -0.1, 3 * DAY);
      post(w, '🚪', `${p.first} ${p.last} quit at ${w.places[p.job.placeId].name}`, 0, p.id, p.job.placeId);
      p.job = null; p.unemployedSince = p.quitAt = w.t; w.counters.quits++; seekers++;
    } else workers.push(p);
  }
  // Expand toward unmet demand gradually, including after a plant downsizes.
  const gap = seekers - openings(w).length;
  if (!workers.length || gap <= 0) return;
  const growth = gap / 90;
  const n = Math.floor(growth) + Number(chance(w.rng, growth % 1));
  for (let i = 0; i < n; i++) {
    const job = pick(w.rng, workers).job!;
    const pl = w.places[job.placeId], specs = JOBS[pl.kind]!;
    if (!pl.positions) pl.positions = Object.fromEntries(specs.map(s => [s.role, slotsFor(s, pl.staff)]));
    pl.positions[job.role]++;
    w.counters.expansions++;
  }
}

export function tryHire(w: WorldState, p: Person): boolean {
  if (p.job || !p.alive || p.age < 18 || (p.unemployedSince < 0 && p.unemployedSince !== -1000)) return false;
  // Rajkumar et al. (2022): moderately weak ties can transmit job leads.
  // A referral needs an actual vacancy at the contact's employer. Odds are estimates.
  const leads = new Map<number, number>();
  for (const [id, r] of p.rels) {
    const q = w.people[id];
    if (q.alive && q.job && !q.job.remote && !r.kin && r.aff > 0 && r.fam >= 0.15 && r.fam < 0.75) leads.set(q.job.placeId, id);
  }
  const ops = openings(w).filter(o => p.age >= (o.spec.minAge ?? 18));
  if (!ops.length) return false;
  const referred = ops.filter(o => leads.has(o.place.id));
  const referral = referred.length > 0 && chance(w.rng, 0.06);
  if (!referral && !chance(w.rng, 0.025 + p.traits.C * 0.03)) return false;
  const o = pick(w.rng, referral ? referred : ops);
  p.referredBy = referral ? leads.get(o.place.id) : undefined;
  if (referral) w.counters.referrals++;
  w.counters.hires++;
  p.job = makeJob(o.place, o.spec, w.rng);
  p.unemployedSince = -1;
  p.stress = clamp(p.stress - 0.2);
  const via = p.referredBy === undefined ? '' : ` through ${w.people[p.referredBy].first}`;
  remember(w, p, '🎉', `hired at ${o.place.name}${via}`, 0.8, 7 * DAY);
  post(w, '🤝', `${p.first} ${p.last} hired at ${o.place.name}`, 1, p.id, o.place.id);
  return true;
}

// ---------- buildings ----------
export const BUILDABLE: PlaceKind[] = ['cafe', 'restaurant', 'bar', 'shop', 'gym', 'cinema', 'library', 'church', 'clinic', 'grocery', 'office', 'factory', 'apartment', 'house', 'daycare', 'park'];

export function buildPlace(w: WorldState, lotId: number, kind: PlaceKind, name?: string): Place {
  const lot = w.places[lotId];
  if (!lot || !lot.vacantLot) throw new Error('not a vacant lot');
  const pl = buildOnLot(w, lot, kind, name);
  if (kind !== 'house' && kind !== 'apartment') {
    const tp = newTopic(w, { kind: 'place', name: `New ${VENUES[kind].label.toLowerCase()}: ${pl.name}`, icon: VENUES[kind].icon, virality: 0.5, media: 0.35, placeId: pl.id });
    seedAware(w, tp, 0.15);
  }
  const jobs = (JOBS[kind] ?? []).reduce((s, j) => s + Math.max(1, Math.round(j.n * pl.staff)), 0);
  post(w, '🏗️', `${pl.name} opened${jobs ? ` · ${jobs} jobs` : ''}`, 1, undefined, pl.id);
  return pl;
}

// ---------- groups ----------
export interface GroupPreset {
  key: string; name: string; icon: string; color: number; desc: string;
  shift: Partial<PersonOpts>; types: number[]; money: [number, number]; remote: number;
}
export const GROUP_PRESETS: GroupPreset[] = [
  { key: 'newcomers', name: 'Newcomer families', icon: '🧳', color: 0xf59e0b, desc: 'families arriving with limited savings',
    shift: {}, types: [0, 5, 60, 10, 5, 20], money: [100, 1500], remote: 0 },
  { key: 'remote', name: 'Remote workers', icon: '💻', color: 0x22d3ee, desc: 'mostly employed remotely',
    shift: {}, types: [45, 30, 10, 0, 15, 0], money: [8000, 30000], remote: 0.9 },
  { key: 'retirees', name: 'Retirees', icon: '🧓', color: 0xa78bfa, desc: 'older singles and couples',
    shift: {}, types: [30, 70, 0, 0, 0, 0], money: [20000, 80000], remote: 0 },
  { key: 'faith', name: 'Faith community', icon: '🕊️', color: 0xfde68a, desc: 'families sharing religious practice',
    shift: { religShift: 0.6 }, types: [5, 15, 70, 5, 0, 5], money: [500, 5000], remote: 0.1 },
  { key: 'students', name: 'Students', icon: '🎓', color: 0x34d399, desc: 'young adults with limited savings',
    shift: {}, types: [40, 5, 0, 0, 55, 0], money: [50, 900], remote: 0 },
];

export function freeDwellings(w: WorldState): Place[] {
  const used = new Map<number, number>();
  const seen = new Set<number>();
  for (const p of w.people) {
    if (!p.alive || seen.has(p.household)) continue;
    seen.add(p.household); used.set(p.home, (used.get(p.home) ?? 0) + 1);
  }
  const out: Place[] = [];
  for (const pl of w.places) for (let u = used.get(pl.id) ?? 0; u < pl.units; u++) out.push(pl);
  return out;
}

export function addGroup(w: WorldState, key: string, households: number): Group {
  const pre = GROUP_PRESETS.find((g) => g.key === key) ?? GROUP_PRESETS[0];
  const g: Group = { id: w.groups.length, name: pre.name, color: pre.color, icon: pre.icon };
  w.groups.push(g);
  let homes = freeDwellings(w);
  // build an apartment block on a vacant lot when the town is full
  while (homes.length < households) {
    // housing goes on residential/downtown lots, never between factories
    const lot = w.places.find((p) => p.vacantLot && !p.site && p.zone !== 'I') ?? w.places.find((p) => p.vacantLot && !p.site);
    if (!lot) break;
    buildOnLot(w, lot, 'apartment', `${pre.name.split(' ')[0]} Commons`);
    homes = freeDwellings(w);
  }
  homes = shuffle(w.rng, homes);
  let hh = Math.max(0, ...w.people.map((p) => p.household)) + 1;
  const members: Person[] = [];
  for (let i = 0; i < households; i++) {
    const home = homes[i] ?? homes[i % Math.max(1, homes.length)] ?? w.places.find((p) => p.kind === 'apartment')!;
    const type = weighted(w.rng, pre.types);
    const ps = makeHousehold(w, w.rng, type < 0 ? 0 : type, home, hh++, { ...pre.shift, group: g.id });
    for (const p of ps) {
      if (key === 'retirees' && p.age < 60 && p.age >= 18) p.age = int(w.rng, 64, 84);
      if (key === 'students' && p.age >= 18) p.age = int(w.rng, 19, 24);
      if (p.age >= 18) p.money = range(w.rng, pre.money[0], pre.money[1]);
      p.mode = 'at'; p.activity = 'home'; p.until = w.t + int(w.rng, 5, 60); p.placeId = p.home;
      if (p.age >= 18 && p.age < 66 && p.unemployedSince !== -2 && key !== 'retirees') {
        if (chance(w.rng, pre.remote)) p.job = { placeId: p.home, role: 'Remote worker', start: 9 * 60, end: 17 * 60, days: 0b0111110, wage: range(w.rng, 35, 70), stress: 0.4, remote: true };
        else p.unemployedSince = w.t; // will look for work
      }
      members.push(p);
    }
  }
  // in-group ties: they know each other
  for (const a of members) for (let k = 0; k < 3; k++) {
    const b = pick(w.rng, members);
    if (b.household !== a.household && !a.rels.has(b.id) && Math.abs(a.age - b.age) < 25) link(w, a.id, b.id, { fam: range(w.rng, 0.4, 0.8), aff: range(w.rng, 0.3, 0.8) });
  }
  growTopics(w);
  const tp = newTopic(w, { kind: 'group', name: `${pre.name} moved in`, icon: pre.icon, virality: 0.45, media: 0.3 });
  seedAware(w, tp, 0.2);
  for (const p of members) { tp.aware[p.id] = 1; tp.att[p.id] = 0.8; }
  post(w, pre.icon, `${members.length} ${pre.name.toLowerCase()} moved in`, 0);
  return g;
}
