// The clock. One step = one simulated minute. Everything here is deterministic given the seed:
// all randomness comes from world-owned streams, so a forked copy (structuredClone) replays identically until a scenario diverges it.
import { DAY, dow, holiday, isClosedHoliday, minuteOfDay, updateWeather } from './calendar.ts';
import { finishExperience } from './experience.ts';
import { VENUES } from './data.ts';
import { decide, householdExpense, householdOf, openFor, sleepWindow, symptomatic } from './brain.ts';
import { animalsTick } from './animals.ts';
import { cohortSample, HIST_EVERY, recordHistory } from './insight.ts';
import { growTopics, makeAware, post, remember, updateMood } from './mind.ts';
import { fadeTies, finishAppt, friendShare, socialTick, streetTick } from './social.ts';
import { labourMarket, tryHire } from './interventions.ts';
import { populate } from './population.ts';
import { growthTick, seedGrowth } from './growth.ts';
import { DOMAINS, progressTick, sampleFriction, seedProgress } from './progress.ts';
import { mediaDaily, mediaHourly, seedMedia } from './media.ts';
import { careersDaily, seedCareers } from './careers.ts';
import { chance, clamp, makeRng, pairHash, rand, range } from './rng.ts';
import { buildTown, pointAt } from './town.ts';
import { buildCity, type MapData } from './city.ts';
import type { Activity, Need, Person, Place, Sample, WorldState } from './types.ts';

/** Need decay per hour while awake (sleep refills energy; food refills hunger). Tuned so a day has ~3 meals and ~8 h sleep. */
const DECAY: Record<Need, number> = { energy: 0.062, hunger: 0.105, social: 0.035, fun: 0.05, hygiene: 0.03 };
const SLEEP_GAIN = 0.135;  // energy/hour asleep → ~7.5 h from empty to full
const DAILY_COST = 62;     // $/adult/day: rent share, utilities, transport, insurance (US median-ish household spend ÷ adults)
const PENSION = 68, BENEFIT = 34; // $/day: Social Security (avg retired-worker benefit ≈ $2,070/mo in 2026), unemployment insurance
// $/day, rough: TANF + SNAP for a parent at home with toddlers and no earner in the house; SSDI-level income for
// working-age adults who live alone and aren't in the labour force (disability is the commonest reason) (unverified)
const CARER_AID = 33, DISABILITY = 45;
const PAID = new Set(['eatout', 'socialize', 'leisure', 'shop', 'exercise', 'clinic', 'date']);

/** Builds a world: the fictional small town, or a real place when its map data is passed (see src/sim/maps). */
export function createWorld(seed = 20261218, targetPeople = 6000, map?: MapData): WorldState {
  const rng = makeRng(seed);
  const w: WorldState = {
    seed, rng, ambientRng: makeRng(seed ^ 0x9e3779b9), weatherRng: makeRng(seed ^ 0x85ebca6b), pantry: [], sitter: [], t: 6 * 60 - 1, nodes: [], roads: [], dist: new Float32Array(0), next: new Int16Array(0),
    places: [], people: [], animals: [], appts: [], topics: [], events: [], groups: [{ id: 0, name: 'Townsfolk', color: 0x9ca3af, icon: '🏘️' }],
    weather: { tempC: -2, cloud: 0.5, snow: 0, rain: 0, snowDepth: 6, wind: 0.3, storm: false }, weatherPlan: [],
    feed: [], samples: [], hist: { n: 0, t: [] },
    counters: { appts: 0, topics: 0, events: 0, animals: 0, convos: 0, quits: 0, hires: 0, expansions: 0, referrals: 0, introductions: 0, reunions: 0, dates: 0, couples: 0, births: 0, builds: 0, sites: 0, moveIns: 0, starts: 0, args: 0, fights: 0, reported: 0, raises: 0, promotions: 0 },
    bounds: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }, woods: { x: 0, z: 0, w: 0, d: 0 }, river: { x: 0, w: 0, z0: 0, z1: 0 },
    cityName: '', region: 'millbrook', climate: { mean: 15, amp: 15.5 }, transit: false, fields: { x: 0, z: 0, w: 0, d: 0 }, outage: false, outgroupBias: 0.35,
  };
  if (map) buildCity(w, rng, map, targetPeople); else buildTown(w, rng);
  populate(w, rng, targetPeople);
  seedGrowth(w);
  seedProgress(w);
  seedMedia(w);
  seedCareers(w);
  for (const p of w.people) p.until = w.t + 1 + (p.id % 7); // stagger the first decisions
  step(w);
  return w;
}

/** Independent copy for "what if" comparisons. */
export const fork = (w: WorldState): WorldState => structuredClone(w);

export function step(w: WorldState) {
  w.t++;
  const t = w.t;
  updateWeather(w);
  endEvents(w);
  growTopics(w);
  for (const p of w.people) if (p.alive) person(w, p);
  for (const p of w.people) if (p.alive && p.caregiver >= 0) toddler(w, p);
  for (const ap of w.appts) if (!ap.done && t >= ap.t + ap.dur - 3) finishAppt(w, ap.id);
  if (t % 10 === 0) socialTick(w);
  if (t % 2 === 0) streetTick(w);
  animalsTick(w);
  if (t % 60 === 0) hourly(w);
  if (minuteOfDay(t) === 0) daily(w);
  if (minuteOfDay(t) === 10 * 60) growthTick(w);
  if (minuteOfDay(t) === 21 * 60) progressTick(w);
  if (minuteOfDay(t) === 19 * 60) mediaDaily(w);
  if (minuteOfDay(t) === 6 * 60) careersDaily(w);
  if (minuteOfDay(t) === 7 * 60) labourMarket(w); // quits are handed in at the start of a day, not at midnight
  if (minuteOfDay(t) === 14 * 60 + 30 && holiday(t) === 'Christmas') christmasTally(w);
  if (t % 30 === 0) sample(w);
  if (t % 5 === 0) occupancy(w);
}

/** Mid-afternoon on Christmas Day: who has family round, and who is spending it alone. */
function christmasTally(w: WorldState) {
  const hosts = new Set<number>();
  for (const p of w.people) {
    if (!p.alive || p.mode !== 'at' || p.activity !== 'visit' || p.hostHh < 0) continue;
    for (const [id, r] of p.rels) if (r.kin && w.people[id].household === p.hostHh) { hosts.add(p.hostHh); break; }
  }
  let alone = 0, elders = 0;
  for (const p of w.people) {
    if (!p.alive || p.age < 65 || householdOf(w, p.household).length !== 1) continue;
    elders++;
    if (!hosts.has(p.household) && !(p.mode === 'at' && p.activity === 'visit')) alone++;
  }
  post(w, '🎄', `Christmas dinner: ${hosts.size} families gathered at their parents'. ${alone} of ${elders} older people who live alone have no one round`, 0);
}

function person(w: WorldState, p: Person) {
  const t = w.t;
  if (p.caregiver >= 0) return;
  const pl = w.places[p.placeId];
  needs(w, p, pl);
  if (p.mode === 'travel') {
    if (p.pause <= t) {
      p.pathPos = Math.min(p.pathLen, p.pathPos + p.speed);
      const q = pointAt(p.path, p.pathPos);
      p.x = q.x; p.z = q.z; p.heading = q.h;
      if (p.pathPos >= p.pathLen) arrive(w, p, pl);
    }
  } else {
    // bedtime is not booked like a shift, so an evening at home can outlast it: check now and then and turn in
    if (p.activity === 'home' && p.placeId === p.home && (t + p.id) % 5 === 0 && p.until > t) {
      const m = t % DAY;
      if ((m >= 19 * 60 || m < 5 * 60) && sleepWindow(w, p) > t) p.until = t;
      // nor is Christmas dinner: a long lazy morning at home gives way when it's time to head over
      else if (m >= 11 * 60 && m <= 14 * 60 && (t + p.id) % 30 === 0 && p.age >= 13 && holiday(t) === 'Christmas') p.until = t;
    }
    // a guest doesn't sit on in an empty house: when the hosts have all gone out or to bed, the visit is over
    if (p.activity === 'visit' && p.mode === 'at' && p.hostHh >= 0 && (t + p.id) % 10 === 0 && p.until > t
      && !householdOf(w, p.hostHh).some((q) => q.alive && q.mode === 'at' && q.placeId === p.placeId && q.activity !== 'sleep')) p.until = t;
    if (t >= p.until) nextActivity(w, p, pl, t);
  }
  if ((t + p.id) % 5 === 0) updateMood(w, p, 5);
}

function nextActivity(w: WorldState, p: Person, pl: Place, t: number) {
  const before = p.activity, beforeUntil = p.until;
  if (p.activity === 'work' && !p.job && pl.kind === 'townhall' && p.lastSearch !== undefined) tryHire(w, p);
  finishExperience(p, t);
  decide(w, p);
  if (p.why && p.why.t !== t) { p.why.t = t; p.why.kind = 'duty'; p.why.act = p.activity; p.why.options = []; }
  if (p.mode === 'at' && (p.activity !== before || p.until !== beforeUntil)) begin(w, p, w.places[p.placeId]);
}

function needs(w: WorldState, p: Person, pl: Place) {
  const N = p.needs, h = 1 / 60;
  const asleep = p.activity === 'sleep' && p.mode === 'at';
  const kid = p.age < 13;
  N.energy = clamp(N.energy + (asleep ? SLEEP_GAIN * (kid ? 0.85 : 1) : -DECAY.energy * (p.activity === 'exercise' ? 2 : 1)) * h);
  N.hunger = clamp(N.hunger - DECAY.hunger * (asleep ? 0.35 : 1) * h);
  N.social = clamp(N.social - DECAY.social * (0.6 + p.traits.E * 0.8) * (asleep ? 0.2 : 1) * h);
  N.fun = clamp(N.fun - DECAY.fun * (asleep ? 0.2 : 1) * h);
  N.hygiene = clamp(N.hygiene - DECAY.hygiene * (p.activity === 'exercise' || p.activity === 'shovel' ? 3 : 1) * h);
  if (p.mode !== 'at') return;
  const home = pl.kind === 'house' || pl.kind === 'apartment';
  const a = p.activity;
  if (home) {
    // home only feeds you when you actually eat; screens/TV and showering are part of 'home'
    if (a === 'eat') {
      N.hunger = clamp(N.hunger + 2.2 * h);
      if (p.placeId === p.home) w.pantry[p.household] = Math.max(0, (w.pantry[p.household] ?? 0) - 0.0007);
      p.lastMeal = w.t;
    } else if (a === 'home' || a === 'visit' || a === 'sick') {
      N.fun = clamp(N.fun + (w.outage ? 0.08 : 0.3) * h);
      N.hygiene = clamp(N.hygiene + 1.5 * h);
    }
  } else {
    const g = VENUES[pl.kind].provides;
    for (const k in g) { const n = k as Need; N[n] = clamp(N[n] + (g[n] ?? 0) * h); }
    if (a === 'date' || a === 'event') N.fun = clamp(N.fun + 0.4 * h);
  }
  // lunch break at work or school (packed lunch / cafeteria), ~30 min around noon
  if ((a === 'work' || a === 'school') && Math.abs(minuteOfDay(w.t) - 735) < 15) N.hunger = clamp(N.hunger + 2.2 * h);
  // work strain and recovery
  if (a === 'work' && p.job) { p.stress = clamp(p.stress + p.job.stress * 0.0009); p.money += p.job.wage / 60; }
  else p.stress = clamp(p.stress - (asleep ? 0.0006 : a === 'exercise' || a === 'worship' || a === 'stroll' ? 0.0012 : 0.0003));
  if (a === 'school') p.stress = clamp(p.stress + 0.0002);
}

function arrive(w: WorldState, p: Person, pl: Place) {
  p.mode = 'at'; p.speed = 0; p.pause = 0;
  // stand just inside / in front of the door (renderer hides people indoors)
  p.x = pl.door.x + range(w.rng, -2, 2); p.z = pl.door.z + range(w.rng, -2, 2);
  if (pl.outdoor) { p.x = pl.x + range(w.rng, -pl.w * 0.4, pl.w * 0.4); p.z = pl.z + range(w.rng, -pl.d * 0.4, pl.d * 0.4); }
  // the visit was planned on an estimated arrival; a slow trip doesn't buy time after closing
  if (p.placeId !== p.home && p.activity !== 'work' && p.activity !== 'school' && p.activity !== 'visit' && p.until > w.t) p.until = w.t + openFor(w, pl, w.t, p.until - w.t);
  begin(w, p, pl);
}

/** What happens when an activity starts at a place: paying, buying, being hired. */
function begin(w: WorldState, p: Person, pl: Place) {
  const a = p.activity;
  p.experience ??= { t: w.t, mood: p.mood, act: a, place: pl.id };
  if (a === 'shop' && (pl.kind === 'shop' || pl.kind === 'hardware')) p.lastErrand = w.t;
  if (a === 'exercise') {
    p.lastExercise = w.t;
    const now = minuteOfDay(w.t);
    if (p.exerciseTime === undefined || Math.abs(now - p.exerciseTime) > 120) {
      p.exerciseTime = now; p.exerciseHabit = 0;
    }
    p.exerciseHabit += (1 - p.exerciseHabit) * 0.12;
  }
  if (a === 'walkdog') p.lastWalk = w.t;
  if (a === 'shovel') pl.shoveledDay = Math.floor(w.t / DAY);
  if (pl.kind === 'house' || pl.kind === 'apartment') return;
  if (p.age >= 16 && PAID.has(a)) {
    const charge = Math.min(Math.max(0, p.money), VENUES[pl.kind].cost * (a === 'shop' && pl.kind === 'grocery' ? 0 : 1));
    if (charge > 0) pl.customers = (pl.customers ?? 0) + 1;
    p.money -= charge;
  }
  if (a === 'shop' && pl.kind === 'grocery' && p.age >= 18) {
    const stock = w.pantry[p.household] ?? 0;
    const size = householdOf(w, p.household).filter((q) => q.alive).length;
    if (stock < 0.6) { householdExpense(w, p, (1 - stock) * 55 * size); w.pantry[p.household] = 1; }
  }
  // Christmas presents
  if (a === 'shop' && p.gifts > 0 && (pl.kind === 'shop' || pl.kind === 'hardware' || pl.kind === 'grocery')) {
    const n = Math.min(p.gifts, Math.ceil(range(w.rng, 0, 3)));
    if (p.money > n * 30) { p.gifts -= n; p.money -= n * 30; if (!p.gifts) remember(w, p, '🎁', 'got all my gifts', 0.3, 2 * DAY); }
  }
  // ATUS groups searches with work-related activity. Apply at the end, so the trip
  // earns no pay and the audit can count it separately from paid work.
  if (a === 'work' && !p.job && pl.kind === 'townhall') p.lastSearch = w.t;
  // products sold here
  for (const tp of w.topics) {
    if (tp.kind !== 'product' || tp.placeId !== pl.id || !tp.aware[p.id] || tp.adopted[p.id]) continue;
    if (tp.att[p.id] > 0.15 && p.money > tp.price) adopt(w, p, tp.id);
  }
}

function adopt(w: WorldState, p: Person, id: number) {
  const tp = w.topics[id];
  tp.adopted[p.id] = 1; tp.adoptT[p.id] = w.t; p.adopted.push(id);
  p.money -= tp.price;
  remember(w, p, tp.icon, `bought ${tp.name}`, 0.25, 2 * DAY);
}

/** What a toddler is doing while their carer does X: indoors while the carer shovels, in the stroller or gym crèche. */
const TODDLER_ACT: Partial<Record<Activity, Activity>> = { work: 'home', school: 'home', shovel: 'home', exercise: 'play', walkdog: 'stroll' };
/** Toddlers (under 5) go wherever their caregiver goes. */
function toddler(w: WorldState, p: Person) {
  let c = w.people[p.caregiver];
  if (!c || !c.alive) { p.caregiver = -1; return; }
  // a parent heading to work, a date or a bar (or a teen sitter heading to school) hands the child to someone 13+ at home
  const away = c.activity === 'work' || c.activity === 'date' || c.activity === 'socialize' || c.activity === 'school';
  if (away) {
    const alt = householdOf(w, p.household).find((q) => q !== c && q.alive && q.age >= 13 && q.caregiver < 0 && q.mode === 'at' && q.placeId === q.home); // teens babysit too
    if (alt) { p.caregiver = alt.id; c = alt; }
    else if ((w.sitter[p.household] ?? 0) > w.t && c.placeId !== p.home) {
      // stays home with the babysitter
      const m = minuteOfDay(w.t), home = w.places[p.home];
      p.mode = 'at'; p.placeId = p.home; p.activity = m < 7 * 60 || m >= 20 * 60 ? 'sleep' : 'home'; p.until = w.sitter[p.household];
      p.x = home.door.x; p.z = home.door.z;
      return;
    }
  }
  p.mode = c.mode; p.placeId = c.placeId; p.driving = c.driving; p.transit = c.transit; p.pause = c.pause;
  p.activity = TODDLER_ACT[c.activity] ?? c.activity;
  p.x = c.x + Math.sin(c.heading + 1.6) * 0.7; p.z = c.z + Math.cos(c.heading + 1.6) * 0.7; p.heading = c.heading;
  p.until = c.until;
  // at home a toddler keeps their own bedtime even when the grown-up stays up
  if (p.mode === 'at' && p.placeId === p.home && p.activity !== 'sleep') {
    const m = minuteOfDay(w.t);
    if ((m >= 18 * 60 || m < 6 * 60) && sleepWindow(w, p) > w.t) p.activity = 'sleep';
  }
  const N = p.needs; N.energy = p.activity === 'sleep' ? Math.min(1, N.energy + 0.003) : Math.max(0.3, N.energy - 0.001);
  N.hunger = c.needs.hunger; N.social = Math.max(N.social, 0.5); N.fun = Math.max(0.4, N.fun - 0.0005);
  if ((w.t + p.id) % 5 === 0) updateMood(w, p, 5);
}

function endEvents(w: WorldState) {
  for (const e of w.events) {
    if (e.t1 !== w.t) continue;
    if (e.kind === 'outage') { w.outage = w.events.some((x) => x !== e && x.kind === 'outage' && x.t0 <= w.t && x.t1 > w.t); post(w, '💡', 'Power is back', 1); }
    else if (e.kind === 'snowstorm') post(w, '🌤️', 'The blizzard is over', 1);
    else if (e.kind === 'festival' || e.kind === 'celebrity') post(w, e.icon, `${e.label} wrapped up`, 0, undefined, e.placeId);
    else if (e.kind === 'meeting') meetingResult(w, e.topic, e.placeId);
  }
}

/** Town meeting vote: those who showed up decide (turnout bias is the point). */
function meetingResult(w: WorldState, topicId: number, placeId: number) {
  if (topicId < 0) return;
  const tp = w.topics[topicId];
  let yes = 0, no = 0;
  for (const p of w.people) if (p.alive && p.age >= 18 && p.mode === 'at' && p.placeId === placeId && p.activity === 'event') { if (tp.att[p.id] > 0) yes++; else if (tp.att[p.id] < 0) no++; }
  let ay = 0, an = 0; // what the whole adult town thinks (aware or not)
  for (const p of w.people) if (p.alive && p.age >= 18 && tp.aware[p.id]) { if (tp.att[p.id] > 0) ay++; else if (tp.att[p.id] < 0) an++; }
  post(w, '🗳️', `${tp.name}: ${yes > no ? 'passed' : 'failed'} ${yes}–${no} (town opinion ${ay}–${an})`, 0, undefined, placeId);
}

function hourly(w: WorldState) {
  const t = w.t;
  sampleFriction(w);
  mediaHourly(w);
  for (const tp of w.topics) {
    // mass media / ads reach people independent of their network (Bass "innovation" p)
    if (tp.media > 0) {
      const ph = tp.media / 24;
      for (const p of w.people) if (p.alive && p.age >= 12 && !tp.aware[p.id] && chance(w.rng, ph)) makeAware(w, p, tp);
    }
    if (tp.kind === 'product') {
      for (const p of w.people) {
        if (!p.alive || p.age < 14) continue;
        if (tp.adopted[p.id]) {
          // reality check ~2 days after buying: quality vs the hype
          const since = t - tp.adoptT[p.id];
          if (since >= 2 * DAY && since < 2 * DAY + 60) {
            const gap = tp.quality - tp.appeal;
            tp.att[p.id] = clamp(tp.att[p.id] * 0.4 + tp.quality * 0.6, -1, 1);
            if (gap < -0.3) remember(w, p, '😒', `${tp.name} is overrated`, -0.3, 3 * DAY);
            else if (gap > 0.2) remember(w, p, '😍', `${tp.name} is great`, 0.3, 3 * DAY);
          }
          continue;
        }
        // online products: buy from home once convinced; social proof lowers the bar (threshold model)
        if (tp.placeId >= 0 || !tp.aware[p.id]) continue;
        // cheap tests first (same outcome and random draws): can't afford it, or too sceptical even if every friend had one
        if (p.money <= tp.price * 3) continue;
        const base = 0.55 - p.traits.O * 0.35;
        if (tp.att[p.id] <= base - 0.6) continue;
        if (tp.att[p.id] > base - friendShare(w, p, tp.id) * 0.6 && chance(w.rng, 0.08)) adopt(w, p, tp.id);
      }
    }
    // rumours and reviews move a place's reputation toward what aware people believe
    if ((tp.kind === 'rumor' || tp.kind === 'place') && tp.placeId >= 0) {
      let s = 0, n = 0;
      for (let i = 0; i < w.people.length; i++) if (tp.aware[i]) { s += tp.att[i]; n++; }
      if (n) { const pl = w.places[tp.placeId]; pl.rep += (clamp(0.6 + (s / n) * 0.5) - pl.rep) * 0.15; }
    }
  }
  // flu recovery → temporary immunity
  for (const p of w.people) if (p.infected >= 0 && t >= p.sickUntil) { p.infected = -1; p.sickUntil = -1; p.immuneUntil = t + 90 * DAY; }
  // forget finished appointments
  if (w.appts.length > 50) w.appts = w.appts.filter((a) => !a.done || t - a.t < DAY);
}

function daily(w: WorldState) {
  fadeTies(w);
  const wd = dow(w.t);
  for (const p of w.people) {
    if (!p.alive || p.age < 18) continue;
    p.money -= DAILY_COST;
    if (!p.job && p.age >= 65) p.money += PENSION;
    else if (!p.job && p.unemployedSince >= 0 && p.quitAt !== p.unemployedSince) p.money += BENEFIT; // quitting voids UI in most states
    else if (!p.job && p.unemployedSince < 0) {
      const others = householdOf(w, p.household).filter((q) => q !== p && q.alive && q.age >= 18);
      if (p.unemployedSince === -2 && !others.some((q) => q.job)) p.money += CARER_AID;
      else if (p.unemployedSince === -1 && !others.length) p.money += DISABILITY;
    }
  }
  // Settle bills after all pensions, wages and benefits, before applying debt distress.
  for (const p of w.people) {
    if (!p.alive || p.age < 18) continue;
    if (p.money < 0) householdExpense(w, p, 0);
    if (p.money < 0) { p.stress = clamp(p.stress + 0.08); if (p.money < -300) remember(w, p, '💳', 'behind on bills', -0.4, 4 * DAY); }
    if (!p.job && p.unemployedSince >= 0 && w.t - p.unemployedSince > 7 * DAY && wd === 1) remember(w, p, '😔', 'still no job', -0.35, 4 * DAY);
  }
  for (let h = 0; h < w.pantry.length; h++) if (w.pantry[h] !== undefined) w.pantry[h] = Math.max(0, w.pantry[h] - 0.01); // spoilage
  if (holiday(w.t) === 'Christmas') for (const p of w.people) p.gifts = 0; // no gift shopping from Christmas Day on
  // news that explains what the viewer is about to see: quiet streets on holidays, a busy clinic in a flu wave
  const hol = holiday(w.t);
  if (hol === 'Christmas Eve') post(w, '🎄', 'Christmas Eve: shops close at 2 pm, restaurants and bars at 9', 0);
  else if (hol && isClosedHoliday(w.t)) post(w, hol === 'Christmas' ? '🎄' : hol === 'Thanksgiving' ? '🦃' : '🎆', `${hol}: most of the town is closed`, 0);
  else if (hol === "New Year's Eve") post(w, '🎆', `${hol}: a late night for most of town`, 0);
  else if (hol) post(w, '🇺🇸', hol, 0);
  const sick = w.people.reduce((n, p) => n + (p.alive && symptomatic(p, w.t) ? 1 : 0), 0);
  if (!w.fluWave && sick >= w.people.length * 0.0075) { w.fluWave = true; post(w, '🤒', `Flu is going around: ${sick} people are sick at home`, -1); }
  else if (w.fluWave && sick < w.people.length * 0.003) { w.fluWave = false; post(w, '🩺', 'The flu wave is easing', 1); }
  // flu season: someone catches it out of town (travel, visitors) about once a day per 4,000; the town spreads it from there
  if (chance(w.rng, Math.min(1, w.people.length / 4000))) {
    const p = w.people[Math.floor(rand(w.rng) * w.people.length)];
    if (p.alive && p.infected < 0 && p.immuneUntil <= w.t) { p.infected = w.t; p.sickUntil = w.t + DAY + range(w.rng, 3, 5) * DAY; }
  }
}

function sample(w: WorldState) {
  let n = 0, mood = 0, stress = 0, lonely = 0, money = 0, awake = 0, outside = 0, social = 0, sick = 0, inGroup = 0, cross = 0;
  for (const p of w.people) {
    if (!p.alive) continue;
    n++; mood += p.mood; stress += p.stress; social += p.needs.social; money += p.age >= 18 ? p.money : 0;
    if (p.needs.social < 0.25) lonely++;
    if (p.activity !== 'sleep') awake++;
    if (isVisible(w, p)) outside++;
    if (symptomatic(p, w.t)) sick++;
    if (p.group > 0) {
      inGroup++;
      for (const [id, r] of p.rels) if (r.aff > 0.3 && w.people[id].group !== p.group) { cross++; break; }
    }
  }
  const topics: Record<number, number> = {};
  for (const tp of w.topics) {
    let k = 0;
    const arr = tp.kind === 'product' ? tp.adopted : tp.aware;
    for (let i = 0; i < w.people.length; i++) if (arr[i]) k++;
    topics[tp.id] = n ? k / n : 0;
  }
  const s: Sample = {
    t: w.t, mood: mood / n, stress: stress / n, lonely: lonely / n, money: money / Math.max(1, w.people.filter((p) => p.alive && p.age >= 18).length),
    awake: awake / n, outside: outside / n, social: social / n, sick: sick / n, topics, groups: w.groups.length - 1, crossGroup: inGroup ? cross / inGroup : 0,
  };
  s.cohorts = cohortSample(w);
  if (w.t % HIST_EVERY === 0) recordHistory(w);
  w.samples.push(s);
  if (w.samples.length > 2000) w.samples.splice(0, w.samples.length - 2000);
}

function occupancy(w: WorldState) {
  for (const pl of w.places) pl.occ = pl.load = 0;
  for (const p of w.people) if (p.alive) { const pl = w.places[p.placeId]; if (p.mode === 'at') pl.occ++; pl.load++; }
}

/** Drawn on screen: anyone outdoors (walking, driving, in a park, shovelling). Indoors is hidden. */
export function isVisible(w: WorldState, p: Person): boolean {
  if (!p.alive) return false;
  if (p.mode === 'travel') return !p.transit;
  const pl = w.places[p.placeId];
  return pl.outdoor || p.activity === 'shovel';
}

const ACT_THOUGHT: Record<string, string> = {
  sleep: 'zzz', home: 'at home', work: 'working', school: 'at school', eat: 'eating', eatout: 'eating out', socialize: 'out with people',
  visit: 'visiting', date: 'on a date', leisure: 'having fun', exercise: 'working out', shop: 'shopping', worship: 'at service',
  walkdog: 'walking the dog', stroll: 'out for a walk', sick: 'feeling sick', event: 'at the event', flee: 'running!', shovel: 'shovelling',
  play: 'playing', clinic: 'seeing a doctor', chat: 'chatting',
};
/** One short line: what they're thinking. Explicit thoughts win, then the strongest recent memory, then the activity. */
export function personThought(w: WorldState, p: Person): string {
  if (p.thought) return p.thought;
  if (p.activity === 'work' && !p.job) return 'looking for work';
  let best = null as null | { icon: string; text: string }, bw = 0.25;
  for (const m of p.memories) { const s = Math.abs(m.v) * Math.pow(0.5, (w.t - m.t) / m.half); if (s > bw) { bw = s; best = m; } }
  if (best) return `${best.text} ${best.icon}`;
  const N = p.needs;
  if (N.hunger < 0.2) return 'hungry';
  if (N.energy < 0.15 && p.activity !== 'sleep') return 'exhausted';
  if (N.social < 0.2) return 'lonely';
  if (p.stress > 0.7) return 'stressed';
  if (p.activity === 'home' && p.mode === 'at') {
    const m = minuteOfDay(w.t), day = Math.floor(w.t / DAY);
    if (m >= 18 * 60 && m < 23 * 60) {
      const pr = w.progress?.projects.find((x) => x.who === p.id);
      if (pr && pairHash(p.id, day, 7) < 0.5) return `working on an idea for ${DOMAINS[pr.domain].toLowerCase()} 🔧`;
      const c = w.media?.creators.get(p.id);
      if (c && pairHash(p.id, day, 9) < 0.25) return `filming ${c.niche} for ${c.handle} 🎥`;
      if (p.age >= 6) return pairHash(p.id, day, 11) < 0.475 ? 'watching a stream 📺' : 'watching TV 📺'; // Nielsen: streaming 47.5% of TV time
    }
  }
  return ACT_THOUGHT[p.activity] ?? p.activity;
}

export const moodEmoji = (m: number) => (m > 0.55 ? '😄' : m > 0.25 ? '🙂' : m > -0.05 ? '😐' : m > -0.35 ? '🙁' : '😢');
