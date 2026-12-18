// Town growth: builders start homes when housing gets tight, sites take months to finish, households
// move in from out of town, and new shops open as the population outgrows the ones it has.
//
// Sourced: single-family homes take ~7.6 months from start to completion (Census Survey of Construction,
// 2024 via NAHB). Programmed estimates (not measured): the town's net in-migration (~3% of households a
// year, a growing exurb; US housing stock grows ~1%/yr), apartment build time (~15 months), shop fit-out
// (~4 months), the vacancy thresholds builders react to, the 8% demand gap before a new shop opens, and the share of newcomers arriving with a job.
// Move-outs are not modelled yet; arrivals are net of people leaving.
import { DAY } from './calendar.ts';
import { VENUES } from './data.ts';
import { buildPlace, freeDwellings, openings } from './interventions.ts';
import { post, remember } from './mind.ts';
import { makeHousehold, makeJob } from './population.ts';
import { chance, int, range, rand, weighted, type Rng } from './rng.ts';
import { founderStarts } from './progress.ts';
import { buildOnLot } from './town.ts';
import type { Place, PlaceKind, WorldState } from './types.ts';

const MONTH = 30.4 * DAY;
const NET_MIGRATION = 0.03;          // households a year, net of leavers (programmed)
const BUILD: Partial<Record<PlaceKind, number>> = { house: 7.6 * MONTH, apartment: 15 * MONTH }; // fit-out otherwise
const FIT_OUT = 4 * MONTH;
/** Neighbourhood businesses that open when residents per venue drift above the seeded ratio. */
const SERVICES: PlaceKind[] = ['cafe', 'diner', 'restaurant', 'bar', 'shop', 'salon', 'gym', 'grocery', 'daycare', 'hardware'];
export const SITE_STAGES = ['Site work', 'Framing', 'Closing in'] as const;
export const siteStage = (pl: Place, t: number) => {
  const s = pl.site!; const f = (t - s.t0) / (s.t1 - s.t0);
  return f < 0.15 ? 0 : f < 0.55 ? 1 : 2;
};

/** Where the finished building will stand (same placement as buildOnLot), for drawing and picking a site. */
export function siteFootprint(lot: Place) {
  const s = lot.site!, house = s.kind === 'house';
  const dir = lot.rot === Math.PI ? 1 : -1, w = house ? 12 : Math.max(10, lot.w - 1), d = house ? 11 : 22;
  const floors = s.floors ?? 1;
  return { x: lot.x, z: lot.door.z + dir * (1 + (house ? 9 : 3) + d / 2), w, d, floors, h: floors * 3 + 0.6 };
}
const poisson = (rng: Rng, lambda: number) => { let n = 0, p = Math.exp(-lambda), s = p; const u = rand(rng); while (u > s && n < 50) { n++; p *= lambda / n; s += p; } return n; };
const residents = (w: WorldState) => { let n = 0; for (const p of w.people) if (p.alive) n++; return n; };
const households = (w: WorldState) => { const s = new Set<number>(); for (const p of w.people) if (p.alive) s.add(p.household); return s.size; };
const dwellings = (w: WorldState) => w.places.reduce((n, p) => n + (p.vacantLot ? 0 : p.units), 0);
const isHomeLot = (w: WorldState, p: Place) => !!p.vacantLot && !p.site && (p.zone === 'S' || p.zone === 'U') && w.roads[p.seg].name !== 'Main St';
/** Side streets first; arterial frontage is held for shops and apartments until the side streets are full. */
const houseLot = (w: WorldState) => pickLot(w, (p) => isHomeLot(w, p) && !w.roads[p.seg].arterial) ?? pickLot(w, (p) => isHomeLot(w, p));
const isShopLot = (w: WorldState, p: Place): boolean => !!p.vacantLot && !p.site && p.zone !== 'I' && p.zone !== 'R' && (p.zone === 'D' || w.roads[p.seg].arterial);

/** Builders favour lots next to finished streets: the town fills in from the inside out (with some noise). */
function pickLot(w: WorldState, ok: (p: Place) => boolean): Place | undefined {
  let best: Place | undefined, bs = Infinity;
  for (const p of w.places) {
    if (!ok(p)) continue;
    const s = Math.hypot(p.x, p.z) + range(w.rng, 0, 400);
    if (s < bs) { bs = s; best = p; }
  }
  return best;
}

/** `done` backdates the start so a seeded site is that fraction of the way through its own build time. */
export function startSite(w: WorldState, lot: Place, kind: PlaceKind, done = 0, announce = true, name?: string, founder?: number) {
  const dur = (BUILD[kind] ?? FIT_OUT) * range(w.rng, 0.8, 1.25), t0 = w.t - done * dur;
  lot.site = { kind, t0, t1: t0 + dur, floors: kind === 'apartment' ? int(w.rng, 3, 4) : kind === 'house' ? int(w.rng, 1, 2) : undefined, name, founder };
  w.counters.sites++; w.counters.starts++;
  const what = kind === 'house' ? 'a new house' : kind === 'apartment' ? 'an apartment building' : `a new ${VENUES[kind].label.toLowerCase()}`;
  if (announce) post(w, '🏗️', `Work starts on ${what} · ${lot.name.replace('Lot · ', '')}`, 0, undefined, lot.id);
}

/** At world creation: the builds already under way (rate × build time), at random stages; per-capita baselines. */
export function seedGrowth(w: WorldState) {
  const pop = residents(w);
  w.growthBase = {};
  for (const k of SERVICES) { const n = w.places.filter((p) => p.kind === k && !p.vacantLot).length; if (n) w.growthBase[k] = pop / n; }
  const starts = dwellings(w) * NET_MIGRATION / 365;
  const n = Math.round(starts * (BUILD.house! / DAY));
  for (let i = 0; i < n; i++) {
    const lot = houseLot(w); if (!lot) break;
    startSite(w, lot, 'house', rand(w.rng), false);
  }
  // the new subdivisions are where the next shops are being fitted out
  for (const k of ['cafe', 'shop'] as PlaceKind[]) {
    const lot = pickLot(w, (p) => isShopLot(w, p) && p.zone === 'S'); if (lot) startSite(w, lot, k, rand(w.rng), false);
  }
  w.counters.starts = 0;
}

/** Daily at 10:00: finish sites, start new ones, and bring in the day's new households. */
export function growthTick(w: WorldState) {
  // 1. finished sites become buildings
  let changed = false;
  for (const lot of w.places) {
    const s = lot.site; if (!s) continue;
    if (w.t >= s.t1) {
      const kind = s.kind, floors = s.floors;
      if (kind === 'house' || kind === 'apartment') {
        buildOnLot(w, lot, kind, kind === 'house' ? lot.name.replace('Lot · ', '') : `${w.roads[lot.seg].name.split(' ')[0]} Flats`, floors);
        post(w, '🏠', kind === 'house' ? `New house finished: ${lot.name} (for sale)` : `${lot.name} finished: ${lot.units} apartments to rent`, 1, undefined, lot.id);
      } else { const pl = buildPlace(w, lot.id, kind, s.name); if (s.founder !== undefined) founderStarts(w, pl, s.founder); }
      changed = true;
    } else changed ||= siteStage(lot, w.t) !== siteStage(lot, w.t - DAY);
  }
  if (changed) w.counters.sites++;

  // 2. builders react to how tight housing is (empty homes + homes already on the way)
  const D = dwellings(w), free = freeDwellings(w).length;
  const coming = w.places.reduce((n, p) => n + (p.site?.kind === 'house' ? 1 : p.site?.kind === 'apartment' ? 20 : 0), 0);
  const slack = (free + coming) / Math.max(1, D);
  const pace = slack < 0.04 ? 2 : slack < 0.07 ? 1 : slack < 0.1 ? 0.4 : 0.1;
  for (let i = poisson(w.rng, D * NET_MIGRATION / 365 * pace); i > 0; i--) {
    const lot = houseLot(w); if (lot) startSite(w, lot, 'house');
  }
  // when the subdivisions are nearly built out, growth goes up instead of out
  const lotsLeft = w.places.reduce((n, p) => n + (isHomeLot(w, p) ? 1 : 0), 0);
  if ((slack < 0.07 || lotsLeft < 30) && chance(w.rng, lotsLeft < 30 ? 1 / 90 : 1 / 240)) {
    const lot = pickLot(w, (p) => isShopLot(w, p) || (isHomeLot(w, p) && p.zone === 'U'));
    if (lot) startSite(w, lot, 'apartment');
  }

  // 3. shops follow people: open when residents per venue drift 8% above where the town started
  const pop = residents(w);
  for (const k of SERVICES) {
    const base = w.growthBase?.[k]; if (!base) continue;
    const n = w.places.filter((p) => (p.kind === k && !p.vacantLot) || p.site?.kind === k).length;
    if (pop / Math.max(1, n) > base * 1.08 && chance(w.rng, 1 / 30)) {
      const lot = pickLot(w, (p) => isShopLot(w, p)); if (lot) startSite(w, lot, k);
    }
  }

  // 4. new households arrive (net of leavers); they need an empty home to come to
  const arrivals = poisson(w.rng, households(w) * NET_MIGRATION / 365);
  if (!arrivals) return;
  const homes = freeDwellings(w);
  // new builds sell first; otherwise any empty home
  homes.sort((a, b) => b.builtT - a.builtT || a.id - b.id);
  let hh = 0; for (const p of w.people) if (p.household >= hh) hh = p.household + 1;
  for (let i = 0; i < arrivals && i < homes.length; i++) moveIn(w, homes[i], hh++);
}

function moveIn(w: WorldState, home: Place, hh: number) {
  // who moves: ACS movers skew young; apartments draw singles and roommates
  const type = weighted(w.rng, home.kind === 'apartment' ? [44, 18, 8, 10, 18, 2] : [14, 22, 46, 10, 2, 6]);
  const ps = makeHousehold(w, w.rng, type, home, hh);
  const jobs = openings(w).filter((o) => !o.spec.minAge || o.spec.minAge <= 30);
  for (const p of ps) {
    p.mode = 'at'; p.activity = 'home'; p.placeId = home.id; p.until = w.t + int(w.rng, 30, 120);
    p.x = home.door.x; p.z = home.door.z;
    if (p.age >= 18) {
      p.money = range(w.rng, 1500, 12000);
      remember(w, p, '📦', `moved to ${w.cityName}`, 0.3, 21 * DAY);
      p.stress = Math.min(1, p.stress + 0.15); // moving is stressful
    }
    if (p.age >= 18 && p.age < 65 && p.unemployedSince !== -2) {
      if (chance(w.rng, 0.13)) p.job = { placeId: home.id, role: 'Remote worker', start: 9 * 60, end: 17 * 60, days: 0b0111110, wage: range(w.rng, 30, 65), stress: 0.4, remote: true };
      else if (jobs.length && chance(w.rng, 0.6)) { // came for a job here
        const o = jobs.splice(Math.floor(rand(w.rng) * jobs.length), 1)[0];
        p.job = makeJob(o.place, o.spec, w.rng); p.unemployedSince = -1; w.counters.hires++;
      } else p.unemployedSince = w.t;
    }
  }
  w.counters.moveIns++;
  const head = ps.find((p) => p.age >= 18) ?? ps[0];
  const who = ps.length === 1 ? `${head.first} ${head.last}` : `The ${head.last} family (${ps.length})`;
  const work = head.job && !head.job.remote ? ` · starts at ${w.places[head.job.placeId].name}` : '';
  post(w, '🚚', `${who} moved to ${home.name}${work}`, 1, head.id, home.id);
}
