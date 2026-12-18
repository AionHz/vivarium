// Encounters: conversations at shared places and on the street, affinity, gossip (topic diffusion),
// mood contagion, romance → dates → couples, conflicts, and flu transmission.
import { escalate } from './conflict.ts';
import { DAY, minuteOfDay } from './calendar.ts';
import { chance, clamp, gauss, pairHash, pick, rand, range } from './rng.ts';
import { isOpen, shiftOn } from './brain.ts';
import { makeAware, post, remember } from './mind.ts';
import { learnCompanion } from './experience.ts';
import { link } from './population.ts';
import type { Person, Place, Rel, WorldState } from './types.ts';

const relOf = (w: WorldState, a: Person, b: Person): Rel => {
  let r = a.rels.get(b.id);
  if (!r) { link(w, a.id, b.id, { fam: 0, aff: 0, last: w.t }); r = a.rels.get(b.id)!; }
  return r;
};

const single = (p: Person) => { for (const r of p.rels.values()) if (r.kin === 'spouse' || r.kin === 'partner' || r.dating) return false; return true; };
const attracted = (a: Person, b: Person) => (b.sex === 'F' ? a.likesF : a.likesM);
const ageOk = (a: Person, b: Person) => { const lo = Math.min(a.age, b.age), hi = Math.max(a.age, b.age); return lo >= 18 && lo >= hi / 2 + 7; };

/** Chemistry between two people is fixed per pair (deterministic hash) — some pairs just click. */
const chemistry = (a: Person, b: Person) => pairHash(a.id, b.id, 7);

/** How pleasant an interaction between a and b is (−1..1). Homophily + agreeableness + in/out-group. */
function valence(w: WorldState, a: Person, b: Person, r?: Rel): number {
  const ideo = Math.abs(a.ideology - b.ideology);
  const age = Math.abs(a.age - b.age) / 40;
  let v = 0.25 + (a.traits.A + b.traits.A - 1) * 0.45 - ideo * 0.35 - age * 0.25 + (chemistry(a, b) - 0.5) * 0.5;
  if (a.group !== b.group) v -= w.outgroupBias * (1 - a.traits.O) * 0.6;
  v -= (a.stress + b.stress) * 0.15;
  v += (a.mood + b.mood) * 0.12;
  // sentiment override (Weiss 1980): how you feel about someone colours how each exchange with them feels
  if (r) v += r.aff * 0.3;
  // family: routine exchanges with kin are mostly cooperative (attachment and commitment); conflict still happens under stress
  if (r?.kin) v += 0.3;
  return clamp(v + gauss(w.rng) * 0.25, -1, 1);
}

// Hawkley & Cacioppo (2010): belonging is subjective. Strangers offer little reassurance,
// and lonely people are more vigilant for rejection. Response sizes below are estimates.
function belonging(p: Person, r: Rel, v: number, intensity: number) {
  const close = r.fam * Math.max(0, r.aff);
  const wary = Math.max(0, 0.4 - p.needs.social) * p.traits.N * (1 - close);
  const felt = v - wary * 0.5;
  learnCompanion(r, felt);
  const gain = felt < -0.3 ? -0.02 * (1 + wary) : 0.003 + 0.17 * close;
  p.needs.social = clamp(p.needs.social + gain * intensity);
}

export function interact(w: WorldState, a: Person, b: Person, intensity = 1) {
  const ra = relOf(w, a, b), rb = relOf(w, b, a);
  const v = valence(w, a, b, ra);
  belonging(a, ra, v, intensity); belonging(b, rb, v, intensity);
  const famGain = 0.035 * intensity * (1 - ra.fam);
  ra.fam += famGain; rb.fam += famGain;
  // mere-exposure effect: familiarity alone nudges liking up a little
  ra.aff = clamp(ra.aff + (v * 0.05 + 0.006) * intensity, -1, 1);
  rb.aff = clamp(rb.aff + (v * 0.05 + 0.006) * intensity, -1, 1);
  ra.last = rb.last = w.t;
  w.counters.convos++;
  // emotional contagion (Fowler & Christakis): mood drifts toward each other, stronger for close ties
  const k = 0.04 * intensity * (0.5 + Math.max(0, ra.aff));
  const ma = a.mood, mb = b.mood;
  a.mood += (mb - ma) * k; b.mood += (ma - mb) * k;
  if (a.group !== b.group && v > 0.25) { a.thought = `${b.first} is nice 🙂`; }
  // conflict
  // conflict: most unpleasant exchanges are just awkward; a real argument is rarer (NSDE: arguments on ~10% of days)
  if (v < -0.55 && chance(w.rng, 0.02 + (a.traits.N + b.traits.N) * 0.03 + (a.stress + b.stress) * 0.03)) {
    const wasHostile = ra.aff < -0.4;
    ra.aff = clamp(ra.aff - 0.12, -1, 1); rb.aff = clamp(rb.aff - 0.12, -1, 1);
    a.stress = clamp(a.stress + 0.05); b.stress = clamp(b.stress + 0.05);
    remember(w, a, '😤', `argued with ${b.first}`, -0.3, 1440); remember(w, b, '😤', `argued with ${a.first}`, -0.3, 1440);
    if (escalate(w, a, b, a.mode === 'at' ? w.places[a.placeId] : null)) return;
    // a family row stays private (a memory, above); the town hears only about friends falling out
    if (!ra.kin && a.household !== b.household && !wasHostile && ra.aff < -0.4 && ra.fam > 0.3 && chance(w.rng, 0.3)) post(w, '😠', `${a.first} ${a.last} & ${b.first} ${b.last} fell out`, -1, a.id);
  }
  gossip(w, a, b); gossip(w, b, a);
  romance(w, a, b, ra, rb);
}

/** a tells b about something (Bass-style word-of-mouth: q via conversations). */
function gossip(w: WorldState, a: Person, b: Person) {
  for (const tp of w.topics) {
    if (!tp.aware[a.id]) continue;
    const opinionated = Math.abs(tp.att[a.id]);
    const talky = tp.virality * (0.4 + a.traits.E * 0.6) * (0.4 + opinionated) * (tp.adopted[a.id] ? 1.5 : 1);
    if (!chance(w.rng, talky)) continue;
    if (!tp.aware[b.id]) {
      makeAware(w, b, tp, a);
      if (tp.kind === 'alert') b.fear = clamp(b.fear + 0.2 + b.traits.N * 0.3);
    } else {
      // attitude conformity among the already-aware: weighted by trust
      const r = b.rels.get(a.id);
      const trust = clamp(0.05 + (r ? Math.max(0, r.aff) * 0.12 : 0) + b.traits.A * 0.05 - (a.group !== b.group ? w.outgroupBias * 0.05 : 0));
      tp.att[b.id] = clamp(tp.att[b.id] + (tp.att[a.id] - tp.att[b.id]) * trust, -1, 1);
    }
    // seeing someone own a status product makes you want it (and sometimes envy)
    if (tp.kind === 'product' && tp.adopted[a.id] && !tp.adopted[b.id]) tp.att[b.id] = clamp(tp.att[b.id] + (tp.effect === 'status' ? 0.08 : 0.04), -1, 1);
    break; // one topic per conversation turn
  }
}

function romance(w: WorldState, a: Person, b: Person, ra: Rel, rb: Rel) {
  if (ra.kin || rb.kin || a.household === b.household) return;
  if (!ageOk(a, b)) return;
  const ch = chemistry(a, b);
  if (ra.dating) { ra.rom = clamp(ra.rom + 0.01); rb.rom = clamp(rb.rom + 0.01); return; }
  if (!single(a) || !single(b)) return;
  if (attracted(a, b) && ch > 0.55) ra.rom = clamp(ra.rom + 0.035 * (ch - 0.4) * (0.5 + ra.aff));
  if (attracted(b, a) && ch > 0.55) rb.rom = clamp(rb.rom + 0.035 * (ch - 0.4) * (0.5 + rb.aff));
  // someone asks someone out (extraverts first; rejection is possible)
  if (ra.rom > 0.4 && ra.aff > 0.3 && chance(w.rng, 0.08 + a.traits.E * 0.15)) askOut(w, a, b, rb);
}

const DATE_VENUES = ['restaurant', 'cafe', 'bar', 'diner', 'cinema'];
const DATE_DUR = 100;

/** The first 19:00 from `day` on (within a week) when neither has a shift near the date and a venue is open; prefers `prefer`. */
function dateSlot(w: WorldState, a: Person, b: Person, day: number, prefer?: Place): { t: number; place: Place } | null {
  const start = 18 * 60 + 30 + Math.floor(rand(w.rng) * 7) * 15; // 18:30–20:00, not the whole town at once
  for (let d = day; d < day + 7; d++) {
    const t = d * DAY + start;
    const clash = [a, b].some((p) => [d - 1, d].some((dd) => { const s = shiftOn(w, p, dd); return !!s && s.t0 < t + DATE_DUR + 60 && s.t1 > t - 60; }));
    if (clash) continue;
    const ok = (v: Place) => isOpen(w, v, t) && isOpen(w, v, t + DATE_DUR - 10);
    if (prefer && ok(prefer)) return { t, place: prefer };
    const open = w.places.filter((v) => DATE_VENUES.includes(v.kind) && ok(v));
    if (open.length) return { t, place: pick(w.rng, open) };
  }
  return null;
}

function askOut(w: WorldState, a: Person, b: Person, rb: Rel) {
  if (w.appts.some((x) => !x.done && x.kind === 'date' && (x.people.includes(a.id) || x.people.includes(b.id)))) return;
  const yes = rb.rom > 0.25 || (rb.aff > 0.45 && attracted(b, a) && chance(w.rng, 0.4));
  if (!yes) {
    remember(w, a, '💔', `${b.first} said no`, -0.45 - Math.max(0, 0.4 - a.needs.social) * a.traits.N, 2 * DAY);
    a.rels.get(b.id)!.rom *= 0.4;
    a.thought = 'ouch 💔';
    return;
  }
  // date tomorrow (or tonight if early): dinner at the restaurant, else café, else the bar
  // the first evening both are off work (dates aren't booked over a shift)
  const slot = dateSlot(w, a, b, Math.floor(w.t / DAY) + (minuteOfDay(w.t) > 15 * 60 ? 1 : 0));
  if (!slot) return;
  w.appts.push({ id: w.counters.appts++, t: slot.t, placeId: slot.place.id, people: [a.id, b.id], kind: 'date', dur: DATE_DUR, done: false });
  a.thought = `date with ${b.first} 😊`; b.thought = `date with ${a.first} 😳`;
}

const names = (a: Person, b: Person) => `${a.first} ${a.last} & ${b.first} ${b.last}`;

/** Called when an appointment ends. */

export function finishAppt(w: WorldState, apptId: number) {
  const ap = w.appts.find((x) => x.id === apptId);
  if (!ap || ap.done) return;
  ap.done = true;
  const present = ap.people.map((i) => w.people[i]).filter((p) => p.mode === 'at' && p.placeId === ap.placeId);
  if (ap.kind !== 'date' || ap.people.length !== 2) return;
  const [a, b] = ap.people.map((i) => w.people[i]);
  const ra = relOf(w, a, b), rb = relOf(w, b, a);
  const endDating = () => {
    if (ra.dating || rb.dating) post(w, '💔', `${names(a, b)} broke up`, -1, a.id);
    if (ra.dates) ra.ex = rb.ex = true;
    ra.dating = rb.dating = false;
    ra.dates = rb.dates = 0;
    ra.rom *= 0.3; rb.rom *= 0.3;
  };
  if (present.length < 2) { // stood up
    const flake = present[0] ? (present[0].id === a.id ? b : a) : a;
    const waited = flake.id === a.id ? b : a;
    // kept away by work or illness: a rain check, not a rejection
    const shift = shiftOn(w, flake, Math.floor(ap.t / DAY));
    if ((shift && shift.t0 < ap.t + ap.dur && shift.t1 > ap.t) || flake.activity === 'work' || flake.sickUntil > ap.t) {
      if (present.length) remember(w, waited, '🗓️', `${flake.first} had to cancel`, -0.1, DAY);
      const again = dateSlot(w, a, b, Math.floor(w.t / DAY) + 1, w.places[ap.placeId]);
      if (again) w.appts.push({ id: w.counters.appts++, t: again.t, placeId: again.place.id, people: [a.id, b.id], kind: 'date', dur: DATE_DUR, done: false });
      return;
    }
    if (present.length) { remember(w, waited, '😞', `${flake.first} didn't show`, -0.5, 2 * DAY); waited.rels.get(flake.id)!.aff = clamp(waited.rels.get(flake.id)!.aff - 0.25, -1, 1); }
    endDating();
    return;
  }
  w.counters.dates++;
  const ch = chemistry(a, b);
  const went = ch * 0.6 + (ra.aff + rb.aff) * 0.2 + gauss(w.rng) * 0.15;
  ra.dates = (ra.dates ?? 0) + 1; rb.dates = ra.dates;
  if (went > 0.42) {
    ra.rom = clamp(ra.rom + 0.2); rb.rom = clamp(rb.rom + 0.2); ra.aff = clamp(ra.aff + 0.15, -1, 1); rb.aff = clamp(rb.aff + 0.15, -1, 1);
    remember(w, a, '💕', `great date with ${b.first}`, 0.6, 4 * DAY); remember(w, b, '💕', `great date with ${a.first}`, 0.6, 4 * DAY);
    if (ra.dates >= 2 && !ra.dating) {
      ra.dating = rb.dating = true; w.counters.couples++;
      post(w, '💕', `${names(a, b)} ${ra.ex ? 'are back together' : 'are a couple'}`, 1, a.id);
    } else if (ra.dates === 1) post(w, '🌹', `${names(a, b)} ${ra.ex ? 'are giving it another go' : 'went on a first date'}`, 1, a.id);
    // schedule another
    const next = dateSlot(w, a, b, Math.floor(ap.t / DAY) + Math.floor(range(w.rng, 2, 6)), w.places[ap.placeId]);
    if (next) w.appts.push({ id: w.counters.appts++, t: next.t, placeId: next.place.id, people: [a.id, b.id], kind: 'date', dur: DATE_DUR, done: false });
  } else {
    endDating();
    remember(w, a, '😐', `awkward date with ${b.first}`, -0.2, DAY); remember(w, b, '😐', `awkward date with ${a.first}`, -0.2, DAY);
  }
}

// Saramäki et al. (2014): finite attention is concentrated on a few contacts.
// One conversation per person per tick. Unmaintained non-kin ties fade daily
// after a grace period. Decay and pruning thresholds are simulation estimates.
// Families repair after rows (attachment and commitment; Gottman's repair attempts): each day a kin tie
// recovers 5% of the way toward its attachment baseline. Baselines and rate are simulation estimates.
const KIN_BASE: Record<NonNullable<Rel['kin']>, number> = { spouse: 0.55, partner: 0.5, parent: 0.6, child: 0.6, sibling: 0.35, grandparent: 0.55, grandchild: 0.55, 'in-law': 0.3 };

export function fadeTies(w: WorldState) {
  for (const p of w.people) for (const [id, r] of p.rels) {
    if (r.kin) { r.aff += (KIN_BASE[r.kin] - r.aff) * 0.05; continue; }
    if (r.dating || w.t - r.last < 7 * DAY) continue;
    r.fam *= 0.98; r.aff *= 0.98; r.rom *= 0.95;
    if (r.reward) r.reward *= 0.98;
    if (r.fam < 0.08 && Math.abs(r.aff) < 0.1 && w.t - r.last > 14 * DAY) {
      p.rels.delete(id);
      w.people[id].rels.delete(p.id);
    }
  }
}

/** Every 10 min: people sharing a place talk; flu spreads. */
export function socialTick(w: WorldState) {
  // a home is shared by one household (and its guests), not by every flat in the building
  const byRoom = new Map<number, Person[]>();
  for (const p of w.people) {
    if (!p.alive || p.mode !== 'at' || p.activity === 'sleep') continue;
    const key = p.placeId === p.home ? -1 - p.household : p.activity === 'visit' && p.hostHh >= 0 ? -1 - p.hostHh : p.placeId;
    let arr = byRoom.get(key); if (!arr) byRoom.set(key, arr = []); arr.push(p);
  }
  const busy = new Uint8Array(w.people.length);
  for (const ps of byRoom.values()) {
    if (ps.length < 2) continue;
    const pl = w.places[ps[0].placeId];
    const crowd = Math.min(ps.length, 30);
    for (const a of ps) {
      if (busy[a.id]) continue;
      const chatty = (0.15 + a.traits.E * 0.45 + (1 - a.needs.social) * 0.3) * activityChat(a.activity) * (screenDamp(w, a));
      if (!chance(w.rng, chatty)) continue;
      // prefer people you know (but strangers sometimes)
      let b = pick(w.rng, ps);
      for (let k = 0; k < 2 && (b === a || !a.rels.has(b.id)); k++) b = pick(w.rng, ps);
      const group = a.outing;
      if (group && chance(w.rng, 0.85)) {
        const other = w.people[pick(w.rng, group)];
        if (other.outing === group && other !== a && ps.includes(other)) b = other;
      }
      if (b === a || busy[b.id]) continue;
      if (!a.rels.has(b.id)) {
        if (group && b.outing === group && ps.includes(w.people[group[0]])) w.counters.introductions++;
        else if (chance(w.rng, 0.5 - a.traits.E * 0.3)) continue;
      }
      busy[a.id] = busy[b.id] = 1;
      interact(w, a, b, pl.kind === 'house' || pl.kind === 'apartment' ? 0.7 : 1);
    }
    flu(w, ps, pl, crowd);
  }
  hallways(w, busy);
}

/** Neighbours pass on the stairs or over the fence: brief hellos keep ties alive and, slowly, turn
 *  strangers in the same building into acquaintances (propinquity, Festinger et al. 1950). */
function hallways(w: WorldState, busy: Uint8Array) {
  const hour = (w.t % DAY) / 60;
  if (hour < 7 || hour > 21) return;
  const near = new Map<number, Person[]>();
  for (const p of w.people) {
    if (!p.alive || p.mode !== 'at' || p.placeId !== p.home || p.activity === 'sleep' || p.activity === 'sick' || p.age < 6) continue;
    const pl = w.places[p.home];
    const key = pl.kind === 'apartment' ? pl.id : -1 - pl.seg; // one building, or one street of houses
    let arr = near.get(key); if (!arr) near.set(key, arr = []); arr.push(p);
  }
  for (const [key, ps] of near) {
    if (ps.length < 2) continue;
    const q = key >= 0 ? 0.06 : 0.03; // a shared lobby makes run-ins likelier than a December front yard
    for (const a of ps) {
      if (busy[a.id] || !chance(w.rng, q)) continue;
      let b = pick(w.rng, ps);
      for (let k = 0; k < 5 && (b === a || b.household === a.household || !a.rels.has(b.id)); k++) b = pick(w.rng, ps);
      if (b === a || b.household === a.household || busy[b.id]) continue;
      if (!a.rels.has(b.id) && !chance(w.rng, 0.04 + (a.traits.E + b.traits.E) * 0.06)) continue; // usually a nod, no names
      busy[a.id] = busy[b.id] = 1;
      interact(w, a, b, 0.4);
    }
  }
}

const activityChat = (a: string) => a === 'work' ? 0.35 : a === 'school' ? 0.8 : a === 'worship' ? 0.5 : a === 'shop' ? 0.25 : a === 'sick' ? 0.15 : a === 'clinic' ? 0.1 : a === 'leisure' ? 0.4 : 1;
const screenDamp = (w: WorldState, p: Person) => { for (const id of p.adopted) if (w.topics[id]?.effect === 'social') return 0.7; return 1; };

function flu(w: WorldState, ps: Person[], pl: Place, crowd: number) {
  const contagious = ps.filter((p) => p.infected >= 0 && w.t - p.infected > 720 && w.t - p.infected < 6 * DAY);
  if (!contagious.length) return;
  const home = pl.kind === 'house' || pl.kind === 'apartment';
  // per 10-min tick per contagious person; tuned so a household catches it ~15% of the time (secondary attack rate
  // 10–20%) and the town's season stays at a few % symptomatic at peak instead of everyone at once
  const beta = (home ? 0.001 : 0.0012 * Math.min(1, 8 / crowd)) * contagious.length;
  for (const p of ps) {
    if (p.infected >= 0 || p.immuneUntil > w.t) continue;
    if (chance(w.rng, beta)) {
      p.infected = w.t;
      p.sickUntil = w.t + DAY + range(w.rng, 3, 5) * DAY; // symptoms start ~1 day later (handled in world)
    }
  }
}

/** Every 2 min: acquaintances walking past each other stop to chat. */
export function streetTick(w: WorldState) {
  const cell = 8, grid = new Map<number, Person[]>();
  for (const p of w.people) {
    if (!p.alive || p.mode !== 'travel' || p.driving || p.transit || p.pause > w.t || p.activity === 'flee' || p.caregiver >= 0) continue; // a carried toddler isn't a passer-by
    const k = Math.floor(p.x / cell) * 4096 + Math.floor(p.z / cell);
    let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(p);
  }
  for (const ps of grid.values()) {
    if (ps.length < 2) continue;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], b = ps[j];
      if (a.pause > w.t || b.pause > w.t) continue;
      // people walking together (a household, a parent and child, friends heading to the same place) are already talking
      if (a.household === b.household || a.placeId === b.placeId || a.escort === b.id || b.escort === a.id) continue;
      const r = a.rels.get(b.id);
      if (r && w.t - r.last < 120) continue; // you don't stop again for someone you just talked to
      const known = r && r.fam > 0.25 && r.aff > -0.2;
      if (!known && !(a.traits.E > 0.75 && chance(w.rng, 0.1))) continue;
      if (!chance(w.rng, 0.35 + (a.traits.E + b.traits.E) * 0.2)) continue;
      const dur = Math.round(range(w.rng, 2, 6));
      a.pause = b.pause = w.t + dur; // the chat comes out of the errand: no running past closing time
      interact(w, a, b, 0.8);
    }
  }
}

/** Fraction-of-friends who adopted (social proof) for threshold models. */
export function friendShare(w: WorldState, p: Person, topicId: number): number {
  const tp = w.topics[topicId];
  let n = 0, k = 0;
  for (const [id, r] of p.rels) { if (r.aff < 0.25) continue; n++; if (tp.adopted[id]) k++; }
  return n ? k / n : 0;
}

export const _test = { valence, chemistry, ageOk };
