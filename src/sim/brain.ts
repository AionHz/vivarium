// How a person decides what to do next: obligations → appointments → sleep → free-time utility choice.
// Utility AI in the spirit of The Sims' "advertising objects", with Big Five personality modulating each option.
import { finishExperience, preference } from './experience.ts';
import { DRIVE_MPM, LANE, SIDEWALK, TRANSIT_MPM, VENUES, WALK_MPM } from './data.ts';
import { DAY, dow, holiday, holidayClose, isDark, minuteOfDay, schoolDay } from './calendar.ts';
import { chance, clamp, gauss, rand, range, weighted } from './rng.ts';
import { loopRoute, nearestOf, route, travelDist, venuesOf } from './town.ts';
import type { Activity, Person, Place, PlaceKind, WorldState } from './types.ts';

export const isAdult = (p: Person) => p.age >= 18;

/** Household members (cached per world; households only change when people are added). */
const hhCache = new WeakMap<WorldState, { n: number; m: Map<number, Person[]> }>();
export function householdOf(w: WorldState, hh: number): Person[] {
  let c = hhCache.get(w);
  if (!c || c.n !== w.people.length) {
    const m = new Map<number, Person[]>();
    for (const p of w.people) { let a = m.get(p.household); if (!a) m.set(p.household, (a = [])); a.push(p); }
    hhCache.set(w, (c = { n: w.people.length, m }));
  }
  return c.m.get(hh) ?? [];
}

/** Shared essentials draw on other adults only when the payer runs short. Money is conserved. */
export function householdExpense(w: WorldState, p: Person, amount: number) {
  p.money -= amount;
  if (p.money >= 0) return;
  for (const q of householdOf(w, p.household)) {
    if (q === p || !q.alive || q.age < 18 || q.money <= 0) continue;
    const share = Math.min(q.money, -p.money);
    q.money -= share; p.money += share;
    if (p.money >= 0) break;
  }
}

/** True when p has to look after children: the only adult at home with a child under 12, or carrying a
 *  toddler away from home (a toddler goes wherever its caregiver goes and is handed over only at home). */
export function mindingKids(w: WorldState, p: Person): boolean {
  if (p.age < 18) return false;
  let kids = false, carrying = false, otherCarer = false;
  for (const q of householdOf(w, p.household)) {
    if (q === p || !q.alive) continue;
    // a toddler can only be handed over at home, so away from home the carrier is always minding
    if (q.caregiver === p.id) { if (p.mode !== 'at' || p.placeId !== p.home) return true; carrying = true; continue; }
    if (q.mode !== 'at' || q.placeId !== q.home) continue;
    if (q.age < 12) kids = true; else if (q.age >= 13) otherCarer = true; // teenagers mind younger siblings
  }
  if (otherCarer) return false;
  // a babysitter covers the children at home, but a toddler goes wherever its carrier goes
  return carrying || (kids && (w.sitter[p.household] ?? 0) <= w.t);
}
const SITTER_PER_HOUR = 20; // typical US babysitter rate

/** The last adult leaving children under 12 at home for work or a date books a babysitter until `until`. */
function bookSitter(w: WorldState, p: Person, until: number) {
  if (p.mode !== 'at' || p.placeId !== p.home || !mindingKids(w, p)) return;
  const from = Math.max(w.t, w.sitter[p.household] ?? 0);
  if (until <= from) return;
  householdExpense(w, p, (SITTER_PER_HOUR * (until - from)) / 60);
  w.sitter[p.household] = until;
}

/** Flu: infected people incubate ~1 day before symptoms (and before staying home). */
export const symptomatic = (p: Person, t: number) => p.sickUntil > t && (p.infected < 0 || t - p.infected >= DAY);

export function isOpen(_w: WorldState, pl: Place, t: number): boolean {
  if (pl.vacantLot) return false;
  if (pl.closedUntil > t) return false;
  const spec = VENUES[pl.kind];
  if (!spec.open) return true;
  const [a, b] = spec.open;
  let dayT = t, hm = minuteOfDay(t) / 60;
  if (b > 24 && hm < b - 24) { dayT = t - DAY; hm += 24; } // after midnight still belongs to last night's opening
  if (hm < a || hm >= b || ((spec.days >> dow(dayT)) & 1) === 0) return false;
  const close = holidayClose(pl.kind, dayT);
  return close === null || hm * 60 < close;
}

/** Minutes a place stays open from t (checked in 10-minute steps up to `max`). */
export function openFor(w: WorldState, pl: Place, t: number, max: number): number {
  if (!VENUES[pl.kind].open && pl.closedUntil <= t) return max;
  if (!isOpen(w, pl, t)) return 0;
  const end = VENUES[pl.kind].open?.[1];
  if (end === undefined) return max;
  let minute = minuteOfDay(t);
  if (end > 24 && minute < (end - 24) * 60) minute += DAY;
  const close = Math.min(end * 60, holidayClose(pl.kind, minute >= DAY ? t - DAY : t) ?? Infinity);
  return Math.max(0, Math.min(max, close - minute));
}

export function hasProduct(w: WorldState, p: Person, effect: string): boolean {
  for (const id of p.adopted) if (w.topics[id]?.effect === effect) return true;
  return false;
}

function walkSpeed(w: WorldState, p: Person) {
  let s = p.age < 8 ? 55 : p.age > 75 ? 55 : p.age > 65 ? 68 : WALK_MPM;
  if (hasProduct(w, p, 'mobility')) s *= 1.9;
  if (w.weather.snowDepth > 8) s *= 0.85;
  if (p.activity === 'flee') s *= 1.9;
  return s;
}

export function travelPlan(w: WorldState, p: Person, from: Place, to: Place) {
  const d = travelDist(w, from, to);
  const bad = w.weather.snow > 0.3 || w.weather.rain > 0.3 || w.weather.tempC < -7;
  const drive = p.hasCar && p.age >= 17 && !hasProduct(w, p, 'mobility') && (d > 700 || (d > 320 && (bad || p.age > 70)));
  // the subway: beyond ~1.2 km most New Yorkers ride rather than walk. Door to door, including the walk to the
  // station and the wait, it averages about 15 km/h (programmed; NYC subway trains average ~17 mph moving)
  const transit = !drive && w.transit && d > 1200 && p.age >= 6;
  const speed = drive ? DRIVE_MPM * (w.weather.storm ? 0.55 : w.weather.snowDepth > 5 ? 0.8 : 1) * (w.region === 'manhattan' ? 0.4 : 1) : transit ? TRANSIT_MPM : walkSpeed(w, p);
  return { d, drive, transit, speed, min: d / speed + (drive ? 2 : transit ? 4 : 0) };
}

/** Send p to place with an activity. `until` = absolute end time (minutes). */
export function go(w: WorldState, p: Person, dest: Place, act: Activity, until: number) {
  finishExperience(p, w.t); // also covers invitations interrupting a stay
  p.outing = undefined;
  p.activity = act;
  p.thought = '';
  const fromPlace = w.places[p.placeId];
  if (p.mode === 'at' && p.placeId === dest.id) { p.until = until; return; }
  const plan = travelPlan(w, p, fromPlace, dest);
  const from = p.mode === 'travel' ? { x: p.x, z: p.z } : undefined;
  const r = route(w, fromPlace, dest, plan.drive ? LANE : SIDEWALK, from);
  p.path = r.pts; p.pathLen = r.len; p.pathPos = 0; p.speed = plan.speed; p.driving = plan.drive; p.transit = plan.transit;
  w.places[p.placeId].load--; dest.load++;
  p.mode = 'travel'; p.placeId = dest.id;
  p.until = Math.max(until, w.t + Math.ceil(r.len / plan.speed) + 1);
}

/** Walk a loop around the block from home (dog walks, strolls, jogs). */
export function loop(w: WorldState, p: Person, act: Activity, laps: number) {
  const home = w.places[p.placeId];
  const r = loopRoute(w, home, SIDEWALK, laps);
  p.outing = undefined;
  p.experience = { t: w.t, mood: p.mood, act, place: -1 }; // the route, not the home, earns the reward
  p.activity = act; p.path = r.pts; p.pathLen = r.len; p.pathPos = 0; p.driving = false; p.transit = false;
  p.speed = act === 'exercise' ? 150 : walkSpeed(w, p) * 0.8;
  p.mode = 'travel';
  p.until = w.t + Math.ceil(r.len / p.speed) + 1;
}

// ---------- schedules ----------
export interface Shift { t0: number; t1: number; place: Place; act: Activity }

export function shiftOn(w: WorldState, p: Person, day: number): Shift | null {
  const j = p.job;
  const t0 = day * DAY;
  if (j) {
    const pl = w.places[j.placeId];
    // the pastor leads the Christmas Eve evening service whatever their usual days
    if (pl.kind === 'church' && j.role === 'Pastor' && holiday(t0) === 'Christmas Eve') return { t0: t0 + 15 * 60, t1: t0 + 21 * 60, place: pl, act: 'work' };
    if (((j.days >> dow(t0)) & 1) === 0) return null;
    if (pl.closedUntil > t0 + j.start) return null;
    if (pl.kind === 'school' && !schoolDay(t0)) return null; // teachers are off during school breaks too
    const close = holidayClose(j.remote ? 'office' : pl.kind, t0);
    const end = close === null ? t0 + j.end : Math.min(t0 + j.end, t0 + close);
    if (end <= t0 + j.start) return null;
    if (stormClosed(w, pl, t0 + j.start)) return null;
    return { t0: t0 + j.start, t1: end, place: pl, act: 'work' };
  }
  if (p.school && p.age < 18) {
    if (schoolDay(t0)) {
      const sch = w.places[p.schoolId];
      if (!sch) return null;
      if (sch.closedUntil > t0 + 480 || stormClosed(w, sch, t0 + 480)) return null;
      // under-12s with nobody home at 15:00 stay for the after-school program until 18:00
      let t1 = t0 + 15 * 60;
      if (p.age < 12) {
        const carers = householdOf(w, p.household).filter((q) => q !== p && q.alive && q.age >= 13);
        const free = carers.some((q) => { const s = q.age >= 18 ? shiftOn(w, q, day) : null; return !s || s.place.id === q.home || s.t1 <= t1 || s.t0 >= t1 + 60; });
        if (carers.length && !free) t1 = t0 + 18 * 60;
      }
      return { t0: t0 + 8 * 60, t1, place: sch, act: 'school' };
    }
    // weekday during a school break: under-12s whose parents all work go to day camp / daycare
    const wd = dow(t0);
    if (p.age < 12 && wd > 0 && wd < 6 && holidayClose('daycare', t0) === null) {
      const adults = householdOf(w, p.household).filter((q) => q.age >= 18 && q.alive);
      const free = adults.some((q) => !q.job || q.job.remote || !shiftOn(w, q, Math.floor(t0 / DAY))); // e.g. a teacher off for the break
      if (adults.length && !free) {
        // school-age children go to the holiday day camp at their own school; a 30-place daycare can't take them all
        const dc = p.school && p.schoolId >= 0 ? w.places[p.schoolId] : nearestOf(w, 'daycare', w.places[p.home].x, w.places[p.home].z);
        if (dc && !stormClosed(w, dc, t0 + 480)) return { t0: t0 + 8 * 60, t1: t0 + 17 * 60, place: dc, act: 'school' };
      }
    }
  }
  return null;
}

function stormClosed(w: WorldState, pl: Place, t: number) {
  if (!['school', 'daycare', 'library', 'office', 'townhall', 'shop', 'salon', 'cinema', 'gym'].includes(pl.kind)) return false;
  return w.events.some((e) => e.kind === 'snowstorm' && t >= e.t0 - 120 && t < e.t1);
}

/** When p must leave `from` to arrive for shift s on day d. Conscientiousness → punctuality (personal, day-stable jitter). */
function departure(w: WorldState, p: Person, s: Shift, d: number, from: Place): number {
  const lead = travelPlan(w, p, from, s.place).min + 4;
  const late = Math.max(0, (0.5 - p.traits.C) * 18 + ((p.id * 7 + d * 13) % 11) - 6);
  return s.t0 - lead + late;
}

/** The shift p should be heading to / at right now, if any. */
export function currentShift(w: WorldState, p: Person): Shift | null {
  const day = Math.floor(w.t / DAY);
  const from = w.places[p.placeId];
  for (const d of [day - 1, day]) {
    const s = shiftOn(w, p, d);
    if (s && w.t >= departure(w, p, s, d, from) && w.t < s.t1 - 10) return s;
  }
  return null;
}

/** Appointment departure: leave in time to arrive 5 minutes early. */
const apptDeparture = (w: WorldState, p: Person, a: { t: number; placeId: number }, from: Place) => a.t - travelPlan(w, p, from, w.places[a.placeId]).min - 5;

/** Latest time p can still be doing something at `from` before leaving for the next shift or appointment. */
function nextCommitment(w: WorldState, p: Person, from: Place): number {
  const day = Math.floor(w.t / DAY);
  let best = w.t + 600;
  for (const d of [day, day + 1]) {
    const s = shiftOn(w, p, d);
    if (s && s.t1 > w.t) { const dep = departure(w, p, s, d, from); if (dep < best) best = dep; }
  }
  for (const a of w.appts) if (!a.done && a.people.includes(p.id)) { const dep = apptDeparture(w, p, a, from); if (dep > w.t - 60 && dep < best) best = dep; }
  return Math.min(best, kidsHomeDeparture(w, p, from));
}

/** An adult with no shift at the time is home when the household's under-12s finish school: when to leave `from`. */
function kidsHomeDeparture(w: WorldState, p: Person, from: Place): number {
  if (p.age < 18) return Infinity;
  const day = Math.floor(w.t / DAY);
  const own = shiftOn(w, p, day);
  let out = Infinity;
  for (const k of householdOf(w, p.household)) {
    if (k.age >= 12 || !k.school || !k.alive) continue;
    const s = shiftOn(w, k, day);
    if (!s || s.act !== 'school' || (own && own.t0 < s.t1 && own.t1 > s.t1)) continue;
    if (s.t1 <= w.t && (s.t1 < w.t - 90 || (k.mode === 'at' && k.placeId === k.home))) continue; // already home (or long past)
    out = Math.min(out, s.t1 - travelPlan(w, p, from, w.places[p.home]).min - 5);
  }
  return Math.max(out, w.t);
}

/** Sleep: returns absolute wake time if p should be asleep now, else -1. */
export function sleepWindow(w: WorldState, p: Person): number {
  const t = w.t, m = minuteOfDay(t), day = Math.floor(t / DAY);
  const j = p.job;
  if (j && !j.remote && j.start >= 18 * 60) { // night shift sleeps in the day
    const s0 = (j.end % DAY) + 60, s1 = s0 + 450;
    if (m >= s0 && m < s1 && p.needs.energy < 0.9) return day * DAY + s1;
    return -1;
  }
  // need in minutes (ATUS: ~8.8h incl. time in bed); teens/kids more, elderly less
  const need = p.age < 13 ? 600 : p.age < 18 ? 560 : p.age >= 65 ? 545 : 525; // minutes in bed (ATUS sleep incl. time in bed)
  // night starting on day d: bedtime (later on Fri/Sat, NYE) → natural wake, capped by next morning's obligation
  const night = (d: number) => {
    const wd = dow(d * DAY);
    let bed = p.chronotype + (wd === 5 || wd === 6 ? 50 : 0);
    // New Year's Eve: teens and adults see midnight in; younger children get an extra hour, toddlers none
    if (holiday(d * DAY) === "New Year's Eve") bed = p.age >= 13 ? Math.max(bed, DAY + 20) : p.age >= 5 ? bed + 60 : bed;
    const bedT = d * DAY + bed;
    let wake = bedT + need + (wd === 5 || wd === 6 ? 75 : 0); // weekend lie-in (ATUS: +0.8 h)
    const s = shiftOn(w, p, Math.floor(wake / DAY));
    if (s && s.t0 < wake + 180) wake = Math.min(wake, s.t0 - travelPlan(w, p, w.places[p.home], s.place).min - 50 - p.traits.C * 15);
    return { bedT, wake: Math.max(wake, bedT + 240) };
  };
  for (const d of [day - 1, day]) {
    const n = night(d);
    if (t >= n.bedT && t < n.wake) return n.wake;
  }
  if (p.needs.energy < 0.08) { // exhausted: a nap by day, an early night in the evening
    const m = minuteOfDay(t);
    return m >= 20 * 60 ? Math.max(t + 120, night(day).wake) : m < 5 * 60 ? Math.max(t + 120, night(day - 1).wake) : t + 120;
  }
  return -1;
}

// ---------- the decision ----------
interface Opt { s: number; place: Place; act: Activity; dur: number; loop?: number; host?: number }

/** Places a parent takes young children along to; anywhere else a child stays home with someone. */
const KID_OK = new Set<Activity>(['shop', 'eat', 'eatout', 'visit', 'worship', 'event', 'leisure', 'stroll', 'play', 'clinic', 'home']);
const NO_KIDS = new Set<PlaceKind>(['gym', 'salon', 'townhall', 'bar']);
export function decide(w: WorldState, p: Person) {
  const t = w.t;
  const home = w.places[p.home];
  if (p.caregiver >= 0) return; // toddlers follow their caregiver (see world.step)

  // 1. illness
  if (symptomatic(p, t)) {
    const clinic = nearestOf(w, 'clinic', home.x, home.z)!;
    if (p.activity !== 'clinic' && p.activity !== 'sick' && isAdult(p) && isOpen(w, clinic, t + 15) && chance(w.rng, 0.35)) return go(w, p, clinic, 'clinic', t + 60);
    const wakeS = sleepWindow(w, p);
    if (wakeS > t) return go(w, p, home, 'sleep', wakeS);
    if (p.needs.hunger < 0.45) return go(w, p, home, 'eat', t + 30);
    return go(w, p, home, 'sick', Math.min(p.sickUntil, t + 120));
  }
  // 2. fear → shelter at home
  if (p.fear > 0.6) return go(w, p, home, 'home', t + 60);
  // 3. work / school
  const sh = currentShift(w, p);
  if (sh) {
    p.escort = undefined; // school or work comes first; the outing with a parent is over
    if (sh.place.id === p.home) { p.activity = 'work'; if (p.placeId !== p.home || p.mode !== 'at') return go(w, p, home, 'work', sh.t1); p.until = sh.t1; return; }
    if (p.activity !== sh.act && w.t > sh.t0 + 3 && p.mode === 'at') { p.lateCount++; }
    bookSitter(w, p, sh.t1 + travelPlan(w, p, sh.place, home).min);
    return go(w, p, sh.place, sh.act, sh.t1);
  }
  // 3b. a child out with a parent sticks with them instead of walking home alone
  if (p.escort !== undefined) {
    const e = w.people[p.escort];
    if (p.placeId === p.home || !e?.alive) p.escort = undefined;
    else if (e.mode === 'at' && e.placeId === p.placeId) { p.until = Math.max(e.until, t + 1); return; }
    else if (e.placeId === e.home) { p.escort = undefined; return go(w, p, home, 'home', t + 30); } // the parent headed home: so does the child
    else if (e.placeId === e.home || !KID_OK.has(e.activity)) { p.escort = undefined; return go(w, p, home, 'home', t + 30); }
    else return go(w, p, w.places[e.placeId], e.activity, e.until);
  }
  // 4. appointments (dates, hangouts)
  for (const a of w.appts) {
    if (a.done || !a.people.includes(p.id)) continue;
    if (t < apptDeparture(w, p, a, w.places[p.placeId]) || t >= a.t + a.dur) continue;
    // the venue may be closed by then (Sunday, holiday): move to the nearest open place of a fitting kind, or call it off
    let pl = w.places[a.placeId];
    if (openFor(w, pl, Math.max(t, a.t), a.dur) < a.dur) {
      const alt = (['restaurant', 'diner', 'cafe', 'bar'] as PlaceKind[]).flatMap((k) => venuesOf(w, k)).filter((x) => openFor(w, x, Math.max(t, a.t), a.dur) >= a.dur)
        .sort((x, y) => travelDist(w, w.places[p.placeId], x) - travelDist(w, w.places[p.placeId], y))[0];
      if (!alt) { a.t += DAY; continue; } // postpone a closure instead of orphaning a dating pair
      a.placeId = alt.id; pl = alt;
    }
    bookSitter(w, p, a.t + a.dur + travelPlan(w, p, pl, home).min);
    p.apptId = a.id; return go(w, p, pl, a.kind === 'date' ? 'date' : 'socialize', a.t + a.dur);
  }
  p.apptId = -1;
  // 4b. children under 12 are not left alone: if every adult is at work or on a date, a sitter comes
  if (p.age < 12 && (w.sitter[p.household] ?? 0) <= t) {
    const hh = householdOf(w, p.household).filter((q) => q !== p && q.alive);
    const adults = hh.filter((q) => q.age >= 18);
    const carerHome = hh.some((q) => q.age >= 13 && q.mode === 'at' && q.placeId === q.home);
    if (adults.length && !carerHome && adults.every((q) => q.activity === 'work' || q.activity === 'date')) {
      const back = Math.min(...adults.map((q) => q.until + travelPlan(w, q, w.places[q.placeId], w.places[q.home]).min));
      const from = t;
      if (back > from) { householdExpense(w, adults[0], (SITTER_PER_HOUR * (back - from)) / 60); w.sitter[p.household] = back; }
    }
  }
  // 5. sleep
  const wake = sleepWindow(w, p);
  if (wake > t) {
    // a daytime nap ends in time for the afternoon shift instead of sleeping through it
    const m = minuteOfDay(t), day = m >= 5 * 60 && m < 20 * 60;
    return go(w, p, home, 'sleep', day ? Math.min(wake, Math.max(t + 15, nextCommitment(w, p, home))) : wake);
  }
  // a parent who is out while young children are home alone (no teen, no sitter) heads home rather than on to the next thing
  if (p.age >= 18 && p.mode === 'at' && p.placeId !== p.home && (w.sitter[p.household] ?? 0) <= t) {
    const hh = householdOf(w, p.household), atHome = (q: Person) => q.alive && q.mode === 'at' && q.placeId === q.home;
    if (hh.some((k) => k.age < 12 && k.caregiver < 0 && atHome(k)) && !hh.some((q) => q.age >= 13 && atHome(q))) return go(w, p, home, 'home', t + 60);
  }

  // 6. free time
  const cap = nextCommitment(w, p, p.mode === 'at' ? w.places[p.placeId] : home);
  const avail = cap - t;
  if (avail < 25) {
    if (p.placeId !== p.home && kidsHomeDeparture(w, p, w.places[p.placeId]) <= t + 25) return go(w, p, home, 'home', t + 60); // home for the kids
    const here = w.places[p.placeId];
    if (p.mode === 'at' && p.placeId !== p.home && !isOpen(w, here, t)) return go(w, p, home, 'home', cap); // closing time
    return go(w, p, p.mode === 'at' ? here : home, p.placeId === p.home ? 'home' : p.activity, cap);
  }
  // Choose WHAT to do first (one entry per kind of activity, scored by its best venue), then WHERE.
  // Otherwise a city with 25 eateries would make eating out 25× likelier than eating at home.
  const cats = new Map<string, Opt[]>();
  for (const o of options(w, p, avail)) {
    const k = o.act + (o.place.id === p.home ? ':home' : o.act === 'shop' ? `:${o.place.kind === 'grocery' ? 'groceries' : 'other'}` : '');
    let l = cats.get(k); if (!l) cats.set(k, (l = [])); l.push(o);
  }
  const groups = [...cats.values()];
  const best = (l: Opt[]) => l.reduce((m, o) => Math.max(m, o.s), 0);
  const gw = groups.map((l) => Math.pow(best(l), 2.4));
  const gi = weighted(w.rng, gw);
  recordChoice(w, p, groups.map((l) => l.reduce((m, o) => (o.s > m.s ? o : m))), gw);
  const g = gi >= 0 ? groups[gi] : null;
  let o = g ? g[Math.max(0, weighted(w.rng, g.map((x) => Math.pow(x.s, 3))))] : { s: 1, place: home, act: 'home' as Activity, dur: 60 };
  // under-8s don't head out on their own (a parent's outing takes them along instead)
  if (p.age < 8 && (o.place !== home || o.loop)) o = { s: 1, place: home, act: 'home', dur: 45 };
  // the last adult at home doesn't leave young children behind: they come along, or (asleep) everyone stays in
  const minded = (o.place !== home || o.loop) && p.mode === 'at' && p.placeId === p.home && mindingKids(w, p)
    ? householdOf(w, p.household).filter((k) => k.alive && k.age < 12 && k.caregiver < 0 && k.mode === 'at' && k.placeId === k.home) : [];
  // children already out with this parent come along to the next stop too (or everyone heads home)
  if (p.mode === 'at' && p.placeId !== p.home) for (const k of householdOf(w, p.household)) if (k.escort === p.id && k.alive && k.mode === 'at' && k.placeId === p.placeId) minded.push(k);
  if (minded.some((k) => k.activity === 'sleep')) o = { s: 1, place: home, act: 'home', dur: 45 };
  if (o.loop && minded.length && (o.act !== 'walkdog' || minded.some((k) => k.age < 8))) o = { s: 1, place: home, act: 'home', dur: 45 }; // a quick dog walk is fine with an older child at home, a long stroll isn't
  // children come along to errands and meals, not to the gym, the salon or anywhere late at night (a carried toddler included)
  const carrying = householdOf(w, p.household).some((k) => k.alive && k.caregiver === p.id);
  if ((minded.length || carrying) && o.place !== home && (NO_KIDS.has(o.place.kind) || !KID_OK.has(o.act) || minuteOfDay(t) >= 20 * 60)) o = { s: 1, place: home, act: 'home', dur: 45 };
  if (p.why) { // the record shows what was picked even when it was a long shot
    p.why.act = o.act;
    if (p.why.kind === 'choice' && !p.why.options.some((x) => x.act === o.act)) {
      const gwSum = gw.reduce((x, y) => x + y, 0) || 1;
      p.why.options.push({ act: o.act, place: o.place.id, p: g ? gw[gi] / gwSum : 0 });
    }
  }
  if (o.loop) {
    if (p.placeId !== p.home || p.mode !== 'at') { if (p.why) p.why.act = 'home'; return go(w, p, home, 'home', t + 1); }
    return loop(w, p, o.act, o.loop);
  }
  const travel = travelPlan(w, p, w.places[p.placeId], o.place).min;
  // stay no later than the moment you must leave *from there* for the next commitment
  // children who come along must still make their own next commitment (school): the trip ends in time for it, or doesn't happen
  let end = Math.min(t + travel + o.dur, nextCommitment(w, p, o.place));
  if (o.place !== home) for (const k of minded) end = Math.min(end, nextCommitment(w, k, o.place));
  if (minded.length && o.place !== home && end < t + travel + 10) { if (p.why) p.why.act = 'home'; return go(w, p, home, 'home', t + 30); }
  go(w, p, o.place, o.act, Math.max(end, t + travel + 10));
  for (const k of minded) if (o.place !== home || k.placeId !== k.home) {
    go(w, k, o.place, o.act === 'work' ? 'home' : o.act, p.until); k.escort = p.id; if (o.act === 'visit') k.hostHh = o.host ?? -1;
    // the children ride in the car (or on the subway) instead of trailing a kilometre behind on foot
    if (p.mode === 'travel' && (p.driving || p.transit) && w.places[k.placeId] === o.place) { k.path = p.path; k.pathLen = p.pathLen; k.pathPos = 0; k.speed = p.speed; k.driving = p.driving; k.transit = p.transit; k.until = p.until; }
    if (k.why) k.why = { ...k.why, kind: 'duty', act: k.activity, t, options: [] }; // the record says why: they came along
  }
  if (o.act === 'visit' && o.host !== undefined) p.hostHh = o.host;
  if ((o.act === 'socialize' || o.act === 'eatout') && isAdult(p)) invite(w, p, o.place, o.act, end);
}

/** Keep the free-time decision for the person panel: the top options per kind and the chance each had. */
function recordChoice(w: WorldState, p: Person, bests: Opt[], weights: number[]) {
  const sum = weights.reduce((a, x) => a + x, 0) || 1;
  const options = bests.map((o, i) => ({ act: o.act, place: o.place.id, p: weights[i] / sum })).sort((a, b) => b.p - a.p).slice(0, 3);
  p.why = { mood: p.why?.mood ?? {}, t: w.t, kind: 'choice', act: options[0]?.act ?? 'home', options };
}

function options(w: WorldState, p: Person, avail: number): Opt[] {
  const t = w.t, m = minuteOfDay(t), N = p.needs, T = p.traits;
  const here = w.places[p.placeId];
  const home = w.places[p.home];
  const dark = isDark(t);
  const wx = w.weather;
  const kid = p.age < 13, teen = p.age >= 13 && p.age < 18, adult = isAdult(p);
  const outdoor = clamp(1 - wx.snow * 0.7 - wx.rain * 0.8 - Math.max(0, -wx.tempC - 4) * 0.05 - (wx.storm ? 0.9 : 0)) * (dark ? 0.3 : 1) * (1 - p.fear);
  const d = { energy: 1 - N.energy, hunger: 1 - N.hunger, social: 1 - N.social, fun: 1 - N.fun, hygiene: 1 - N.hygiene };
  // meals cluster at mealtimes, but someone running on empty eats whenever (a late supper, a snack)
  const meal = (m >= 390 && m <= 570) || (m >= 690 && m <= 810) || (m >= 1050 && m <= 1200) || N.hunger < 0.25 ? 1 : 0.35;
  const afford = (c: number) => (p.money > c * 4 ? 1 : p.money > c ? 0.4 : 0);
  const near = (pl: Place) => Math.exp(-travelPlan(w, p, here, pl).min / 22);
  const out: Opt[] = [];
  const full = (pl: Place) => (pl.id !== p.home && pl.kind !== 'house' && pl.kind !== 'apartment' && pl.capacity > 0 && pl.load >= pl.capacity ? 0 : 1); // a full venue (counting those on the way) takes no one else; a block of flats full of its own residents still takes a visitor
  const add = (s: number, place: Place, act: Activity, dur: number, loopN?: number, host?: number) => {
    // ATUS calibration estimates for discretionary visits, with longer weekend availability.
    if (act === 'visit' || act === 'socialize') s *= wdN === 0 || wdN === 6 ? 0.64 : 0.50;
    s *= full(place); if (s <= 0.01) return;
    dur = Math.min(dur, avail);
    if (place.id !== p.home && VENUES[place.kind].open) { // must stay open for the whole visit
      const arrive = t + travelPlan(w, p, here, place).min;
      const open = openFor(w, place, arrive, dur);
      if (open < Math.min(dur, 20)) return;
      dur = Math.min(dur, open);
    }
    s *= preference(p, act, place.id, act === 'visit' && friend ? p.rels.get(friend.id) : undefined);
    out.push({ s: s * (0.85 + rand(w.rng) * 0.3), place, act, dur, loop: loopN, host });
  };
  const minding = mindingKids(w, p); // sole adult at home with young children: no bar or late cinema
  const venues = (k: PlaceKind) => venuesOf(w, k).filter((x) => isOpen(w, x, t + 10));
  const attitude = (pl: Place) => placeAttitude(w, p, pl);
  const dayN = Math.floor(t / DAY);
  // social norm: Friday/Saturday evenings and weekend afternoons are for people, lonely or not
  const wdN = dow(t);
  const goingOut = ((wdN === 5 || wdN === 6) && m >= 1080) || ((wdN === 6 || wdN === 0) && m >= 690 && m < 1080) ? 0.16 + T.E * 0.25 : 0;

  // home: rest, TV, family time
  let homeS = 0.32 + d.fun * 0.3 + d.energy * 0.45 + (m > 1140 ? 0.35 : 0) + (1 - T.E) * 0.25 + (p.placeId === p.home ? 0.12 : 0);
  if (hasProduct(w, p, 'fun')) homeS += 0.3;
  if (hasProduct(w, p, 'social')) homeS += 0.22;
  if (w.outage) homeS *= 0.6;
  add(homeS, home, 'home', range(w.rng, 40, 120));
  // eat at home
  if (w.pantry[p.household] > 0.08 || p.age < 18) add(Math.pow(d.hunger, 1.4) * 2.2 * meal * (w.outage ? 0.6 : 1), home, 'eat', range(w.rng, 20, 35));
  // eat out
  if (adult || teen) for (const k of ['cafe', 'diner', 'restaurant'] as PlaceKind[]) for (const pl of venues(k)) {
    const c = VENUES[k].cost;
    const base = Math.pow(d.hunger, 1.4) * (k === 'restaurant' ? 1.1 : 1.3) * meal + d.social * 0.20 * T.E + d.fun * 0.15 + (k === 'restaurant' ? goingOut * 0.3 : 0);
    const evening = k === 'restaurant' ? (m > 1050 ? 1.2 : 0.5) : 1;
    add(base * afford(c) * evening * near(pl) * attitude(pl) * novelty(w, p, pl), pl, 'eatout', k === 'restaurant' ? range(w.rng, 50, 85) : range(w.rng, 25, 45));
  }
  // bar
  if (p.age >= 21 && !minding) for (const pl of venues('bar')) {
    const evening = m >= 1020 || m < 60 ? 1 : 0.25;
    add((d.social * 0.65 + d.fun * 0.45 + goingOut) * (0.25 + T.E) * (1.1 - T.C * 0.4) * evening * afford(22) * near(pl) * attitude(pl) * novelty(w, p, pl), pl, 'socialize', range(w.rng, 60, 170));
  }
  // café hangout (daytime)
  if (!kid) for (const pl of venues('cafe')) add((d.social * 0.48 + d.fun * 0.25) * (0.4 + T.E * 0.6) * afford(8) * near(pl) * attitude(pl) * novelty(w, p, pl), pl, 'socialize', range(w.rng, 40, 90));
  // visit a friend who is home and awake
  const friend = bestAvailableFriend(w, p);
  if (friend && (!kid || !dark)) {
    const fh = w.places[friend.home];
    const r = p.rels.get(friend.id)!;
    add((d.social * 0.95 + goingOut) * (0.45 + T.E * 0.55) * (0.4 + r.aff) * near(fh) * (w.outage ? 1.6 : 1) * (minding ? 0.3 : 1), fh, 'visit', range(w.rng, 50, 140), undefined, friend.household);
  }
  // park, play, stroll
  const park = nearestOf(w, 'park', here.x, here.z)!;
  if (!dark || adult) {
    const snowPlay = wx.snowDepth > 3 && p.age < 16 ? 2.8 : 1;
    const parkS = (d.fun * 0.5 + d.social * 0.3 + T.O * 0.15) * Math.max(outdoor, kid && wx.snowDepth > 3 && !dark ? 0.6 : 0) * snowPlay * (kid ? 1.4 : 1) * near(park);
    add(parkS, park, p.age < 16 ? 'play' : 'stroll', range(w.rng, 30, 90));
    if (adult) add((0.12 + T.O * 0.12 + d.fun * 0.15) * outdoor, home, 'stroll', 30, 1);
  }
  // exercise
  // Lally et al. (2010): repeating a behaviour in the same context builds a habit
  // with diminishing returns. The time window and exercise/errand weights are estimates.
  if (p.age >= 15 && p.age < 75 && t - (p.lastExercise ?? -DAY) > 8 * 60) {
    const cue = p.exerciseTime !== undefined && Math.abs(m - p.exerciseTime) <= 120;
    const habit = (wdN === 0 || wdN === 6 ? 1.5 : 1.35) * (cue ? 1 + p.exerciseHabit : 1) * (hasProduct(w, p, 'health') ? 1.15 : 1);
    for (const pl of venues('gym')) add((0.12 + T.C * 0.55 + d.fun * 0.15) * habit * (1 - d.energy) * afford(6) * near(pl) * novelty(w, p, pl) * 0.9, pl, 'exercise', range(w.rng, 45, 75));
    if (p.age < 60) add((0.05 + T.C * 0.35) * habit * outdoor * (1 - d.energy), home, 'exercise', 30, 2);
  }
  // groceries for the household
  const pantry = w.pantry[p.household];
  if (adult && pantry < 0.4) for (const pl of venues('grocery')) add((1 - pantry) * 1.5 * near(pl) * attitude(pl) * (w.outage ? 1.3 : 1), pl, 'shop', range(w.rng, 20, 45));
  // Routine errands accumulate between trips. People can postpone them until the weekend.
  if (adult && t - p.lastErrand > DAY && m >= 420 && m < 1140) {
    const due = Math.min(1, (t - p.lastErrand) / (3 * DAY));
    const weekend = wdN === 0 || wdN === 6;
    for (const kind of ['shop', 'hardware'] as const) {
      const pl = nearestOf(w, kind, here.x, here.z);
      if (pl && isOpen(w, pl, t + 10)) add(due * (weekend ? 1.15 : 0.85) * afford(VENUES[kind].cost) * near(pl) * attitude(pl), pl, 'shop', weekend ? range(w.rng, 55, 110) : range(w.rng, 35, 80));
    }
  }
  // Christmas gift shopping — urgency rises toward the 24th
  const date = new Date(2026, 11, 18 + dayN);
  const toXmas = date.getMonth() === 11 ? 24 - date.getDate() : -1;
  if (p.gifts > 0 && toXmas >= 0 && p.age >= 12) for (const k of ['shop', 'hardware', 'grocery'] as PlaceKind[]) for (const pl of venues(k)) {
    add((0.25 + 1.4 / (toXmas + 1)) * (k === 'shop' ? 1 : 0.45) * afford(30) * near(pl) * attitude(pl) * novelty(w, p, pl), pl, 'shop', range(w.rng, 25, 60));
  }
  // products sold at specific places (pull from aware & interested people)
  for (const tp of w.topics) {
    if (tp.kind !== 'product' || tp.placeId < 0 || !tp.aware[p.id] || tp.adopted[p.id]) continue;
    const pl = w.places[tp.placeId]; if (!isOpen(w, pl, t + 15)) continue;
    add(Math.max(0, tp.att[p.id]) * 1.1 * afford(tp.price) * near(pl), pl, 'shop', range(w.rng, 15, 35));
  }
  // church
  const church = nearestOf(w, 'church', home.x, home.z); // your parish/congregation = the one in your district
  if (church) {
    const wd = dow(t); const hol = holiday(t);
    let s = 0;
    if (wd === 0 && m >= 525 && m <= 600) s = Math.pow(p.religiosity, 1.4) * 3.5;
    if (hol === 'Christmas Eve' && m >= 1080 && m <= 1150) s = (p.religiosity * 2.5 + 0.55) * (1 + T.A * 0.3);
    if (hol === 'Christmas' && m >= 555 && m <= 620) s = Math.pow(p.religiosity, 3) * 2.2; // most went last night; the devout go again
    if (s) add(s * near(church), church, 'worship', 80);
  }
  // Christmas dinner: grown children and grandchildren converge on the parents' home around midday
  if (holiday(t) === 'Christmas' && m >= 660 && m <= 900 && !symptomatic(p, t)) {
    for (const [id, r] of p.rels) {
      if (r.kin !== 'parent' && r.kin !== 'grandparent') continue;
      const g = w.people[id];
      if (!g.alive || g.household === p.household || g.mode !== 'at' || g.placeId !== g.home || symptomatic(g, t)) continue;
      add((4 + r.aff * 2 + T.A) * Math.max(0.35, near(w.places[g.home])), w.places[g.home], 'visit', range(w.rng, 150, 240), undefined, g.household);
      break;
    }
  }
  // library, cinema, salon
  if (!kid || !dark) for (const pl of venues('library')) add((T.O * 0.55 + d.fun * 0.2) * (p.age < 13 ? 0.6 : 1) * near(pl) * novelty(w, p, pl) * 0.7, pl, 'leisure', range(w.rng, 40, 90));
  if ((adult || teen) && !minding) for (const pl of venues('cinema')) add(d.fun * 0.9 * (m > 1080 ? 1 : 0.4) * afford(14) * near(pl) * attitude(pl) * novelty(w, p, pl), pl, 'leisure', range(w.rng, 110, 150));
  if (adult) for (const pl of venues('salon')) add((0.05 + d.hygiene * 0.25) * afford(35) * near(pl) * attitude(pl), pl, 'shop', 50);
  // dog walk (morning & evening)
  if (p.dog >= 0 && t - p.lastWalk > 300 && ((m >= 380 && m <= 560) || (m >= 1000 && m <= 1260))) add((0.9 + T.C * 0.6) * (wx.storm ? 0.3 : 1), home, 'walkdog', 25, 1);
  // shovel snow
  if (adult && p.age < 78 && home.kind === 'house' && wx.snowDepth > 4 && home.shoveledDay < dayN && !dark && wx.snow < 0.4) add(1.1 + T.C, home, 'shovel', range(w.rng, 20, 40));
  // events
  for (const e of w.events) {
    if (e.placeId < 0 || t < e.t0 - 30 || t >= e.t1 - 20) continue;
    const pl = w.places[e.placeId];
    const tp = e.topic >= 0 ? w.topics[e.topic] : null;
    if (tp && !tp.aware[p.id]) continue;
    let s = 0;
    if (e.kind === 'festival') s = (0.35 + T.E * 0.9) * (0.6 + d.fun) * (pl.outdoor ? Math.max(0.35, outdoor) : 1) * (kid ? 1.3 : 1);
    if (e.kind === 'celebrity') s = (0.3 + T.E * 0.6 + T.O * 0.5) * 1.6;
    if (e.kind === 'meeting' && adult) s = (Math.abs(p.ideology) * 1.6 + T.C * 0.25) * (tp ? 0.5 + Math.abs(tp.att[p.id]) : 1);
    if (s) add(s * near(pl) * e.mag, pl, 'event', e.t1 - t);
  }
  // job hunting at the town hall job board
  if (adult && !p.job && Math.floor((p.lastSearch ?? -DAY) / DAY) < dayN && (p.unemployedSince === -1000 || p.unemployedSince >= 0) && p.age < 66 && dow(t) > 0 && dow(t) < 6) {
    const th = w.places.find((x) => x.kind === 'townhall')!;
    if (isOpen(w, th, t + 20)) add((0.4 + T.C * 0.6) * (1 + Math.min(1, (t - p.unemployedSince) / 4000)) * 0.7, th, 'work', 40);
  }
  return out;
}

/** Novelty: open people try new places / things first (diffusion of innovations). */
function novelty(w: WorldState, p: Person, pl: Place): number {
  const age = w.t - pl.builtT;
  if (age > 14 * DAY) return 1;
  const tp = w.topics.find((x) => x.kind === 'place' && x.placeId === pl.id);
  if (tp && !tp.aware[p.id]) return 0.15; // haven't heard of it yet
  return 1 + (p.traits.O - 0.35) * 2.2 * (1 - age / (14 * DAY));
}

/** Rumours and reputation shape where people go. */
export function placeAttitude(w: WorldState, p: Person, pl: Place): number {
  let f = 0.6 + pl.rep * 0.7;
  for (const tp of w.topics) {
    if ((tp.kind === 'rumor' || tp.kind === 'place') && tp.placeId === pl.id && tp.aware[p.id]) f *= clamp(1 + tp.att[p.id] * 0.9, 0.05, 2);
  }
  // outbreak: anxious people avoid crowds
  const flu = w.topics.find((x) => x.kind === 'alert' && x.name.startsWith('Flu'));
  if (flu && flu.aware[p.id] && !pl.outdoor && pl.kind !== 'house') f *= 1 - 0.5 * p.traits.N * Math.min(1, pl.occ / 15);
  return f;
}

function bestAvailableFriend(w: WorldState, p: Person): Person | null {
  let best: Person | null = null, bs = 0.25;
  for (const [id, r] of p.rels) {
    if (r.aff < 0.3) continue;
    const f = w.people[id];
    if (!f.alive || f.household === p.household || f.mode !== 'at' || f.placeId !== f.home) continue;
    if (f.activity !== 'home' && f.activity !== 'eat' && f.activity !== 'leisure') continue;
    if (Math.abs(f.age - p.age) > 25 && !r.kin && !r.dating) continue;
    const s = r.aff * (0.5 + r.fam) + (r.reward ?? 0) * (0.5 + Math.max(0, -p.mood)) + (r.dating ? 0.5 : 0) + rand(w.rng) * 0.2;
    if (s > bs) { bs = s; best = f; }
  }
  return best;
}

/** Invite a free friend (or partner) to join — creates visible clustering at venues. */
function invite(w: WorldState, p: Person, pl: Place, act: Activity, end: number) {
  if (!chance(w.rng, 0.25 + p.traits.E * 0.4)) return;
  const cands: Person[] = [], weights: number[] = [];
  for (const [id, r] of p.rels) {
    if (r.aff < 0.35 || r.kin === 'parent' || r.kin === 'child') continue;
    const f = w.people[id];
    if (!f.alive || f.age < 16 || f.caregiver >= 0 || f.mode !== 'at' || f.activity !== 'home' || symptomatic(f, w.t)) continue;
    if (sleepWindow(w, f) > 0 || currentShift(w, f) || mindingKids(w, f)) continue;
    // bars: 21+, and nobody brings a toddler along
    if (pl.kind === 'bar' && (f.age < 21 || householdOf(w, f.household).some((k) => k.caregiver === f.id))) continue;
    // the last other adult at home stays with the young children
    if (f.household === p.household && householdOf(w, f.household).some((k) => k.alive && k.age < 12 && (k.caregiver === p.id || (k.mode === 'at' && k.placeId === k.home)))) continue;
    if (travelPlan(w, f, w.places[f.placeId], pl).min + 10 > end - w.t) continue;
    cands.push(f);
    weights.push((r.aff + r.fam) * preference(p, act, pl.id, r) * (p.regulars?.includes(id) ? 4 : 1));
  }
  // Kossinets & Watts (2009): a mutual friend can introduce two strangers.
  // Try to reform a previous trio when schedules allow. Group size and odds are estimates.
  const outing = [p.id];
  const invites = chance(w.rng, 0.35) ? 2 : 1;
  for (let i = 0; i < invites && cands.length; i++) {
    const idx = weighted(w.rng, weights);
    const f = cands.splice(idx, 1)[0]; weights.splice(idx, 1);
    const r = f.rels.get(p.id);
    const yes = (r?.aff ?? 0) * 0.6 + (1 - f.needs.social) * 0.6 + f.traits.E * 0.3 + (r?.reward ?? 0) * 0.3 + gauss(w.rng) * 0.15;
    // the invitation has to fit around the friend's own next shift or appointment
    const fEnd = Math.min(end, nextCommitment(w, f, pl));
    if (yes > 0.55 && !mindingKids(w, f) && fEnd >= w.t + travelPlan(w, f, w.places[f.placeId], pl).min + 20) {
      go(w, f, pl, act, fEnd);
      if (f.why) f.why = { ...f.why, kind: 'duty', act, t: w.t, options: [] };
      f.thought = `${p.first} invited me 🙌`;
      outing.push(f.id);
      f.outing = p.outing = outing;
    }
  }
  if (outing.length === 3) {
    if (p.regulars && outing.every(id => p.regulars!.includes(id))) w.counters.reunions++;
    for (const id of outing) w.people[id].regulars = outing;
  }
}
