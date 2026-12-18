// Encounters: conversations at shared places and on the street, affinity, gossip (topic diffusion),
// mood contagion, romance → dates → couples, conflicts, and flu transmission.
import { DAY, minuteOfDay } from './calendar.ts';
import { chance, clamp, gauss, pairHash, pick, range } from './rng.ts';
import { isOpen } from './brain.ts';
import { makeAware, post, remember } from './mind.ts';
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
function valence(w: WorldState, a: Person, b: Person): number {
  const ideo = Math.abs(a.ideology - b.ideology);
  const age = Math.abs(a.age - b.age) / 40;
  let v = 0.25 + (a.traits.A + b.traits.A - 1) * 0.45 - ideo * 0.35 - age * 0.25 + (chemistry(a, b) - 0.5) * 0.5;
  if (a.group !== b.group) v -= w.outgroupBias * (1 - a.traits.O) * 0.6;
  v -= (a.stress + b.stress) * 0.15;
  v += (a.mood + b.mood) * 0.12;
  return clamp(v + gauss(w.rng) * 0.25, -1, 1);
}

export function interact(w: WorldState, a: Person, b: Person, intensity = 1) {
  const ra = relOf(w, a, b), rb = relOf(w, b, a);
  const v = valence(w, a, b);
  const famGain = 0.035 * intensity * (1 - ra.fam);
  ra.fam += famGain; rb.fam += famGain;
  // mere-exposure effect: familiarity alone nudges liking up a little
  ra.aff = clamp(ra.aff + (v * 0.05 + 0.006) * intensity, -1, 1);
  rb.aff = clamp(rb.aff + (v * 0.05 + 0.006) * intensity, -1, 1);
  ra.last = rb.last = w.t;
  w.counters.convos++;
  const sg = 0.05 * intensity * (v > -0.3 ? 1 : -0.5);
  a.needs.social = clamp(a.needs.social + sg); b.needs.social = clamp(b.needs.social + sg);
  // emotional contagion (Fowler & Christakis): mood drifts toward each other, stronger for close ties
  const k = 0.04 * intensity * (0.5 + Math.max(0, ra.aff));
  const ma = a.mood, mb = b.mood;
  a.mood += (mb - ma) * k; b.mood += (ma - mb) * k;
  if (a.group !== b.group && v > 0.25) { a.thought = `${b.first} is nice 🙂`; }
  // conflict
  // conflict: most unpleasant exchanges are just awkward; a real argument is rarer (NSDE: arguments on ~10% of days)
  if (v < -0.55 && chance(w.rng, 0.02 + (a.traits.N + b.traits.N) * 0.03 + (a.stress + b.stress) * 0.03)) {
    ra.aff = clamp(ra.aff - 0.12, -1, 1); rb.aff = clamp(rb.aff - 0.12, -1, 1);
    a.stress = clamp(a.stress + 0.05); b.stress = clamp(b.stress + 0.05);
    remember(w, a, '😤', `argued with ${b.first}`, -0.3, 1440); remember(w, b, '😤', `argued with ${a.first}`, -0.3, 1440);
    if (ra.aff < -0.4 && ra.fam > 0.3 && chance(w.rng, 0.15)) post(w, '😠', `${a.first} ${a.last} & ${b.first} ${b.last} fell out`, -1, a.id);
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

function askOut(w: WorldState, a: Person, b: Person, rb: Rel) {
  if (w.appts.some((x) => !x.done && x.kind === 'date' && (x.people.includes(a.id) || x.people.includes(b.id)))) return;
  const yes = rb.rom > 0.25 || (rb.aff > 0.45 && attracted(b, a) && chance(w.rng, 0.4));
  if (!yes) {
    remember(w, a, '💔', `${b.first} said no`, -0.45, 2 * DAY);
    a.rels.get(b.id)!.rom *= 0.4;
    a.thought = 'ouch 💔';
    return;
  }
  // date tomorrow (or tonight if early): dinner at the restaurant, else café, else the bar
  const venues = w.places.filter((p) => ['restaurant', 'cafe', 'bar', 'diner', 'cinema'].includes(p.kind));
  const day = Math.floor(w.t / DAY) + (minuteOfDay(w.t) > 15 * 60 ? 1 : 0);
  const slot = day * DAY + 19 * 60;
  const pl = venues.filter((v) => isOpen(w, v, slot) && isOpen(w, v, slot + 90));
  if (!pl.length) return;
  const place = pick(w.rng, pl);
  w.appts.push({ id: w.counters.appts++, t: slot, placeId: place.id, people: [a.id, b.id], kind: 'date', dur: 100, done: false });
  a.thought = `date with ${b.first} 😊`; b.thought = `date with ${a.first} 😳`;
}

/** Called when an appointment ends. */
export function finishAppt(w: WorldState, apptId: number) {
  const ap = w.appts.find((x) => x.id === apptId);
  if (!ap || ap.done) return;
  ap.done = true;
  const present = ap.people.map((i) => w.people[i]).filter((p) => p.mode === 'at' && p.placeId === ap.placeId);
  if (ap.kind !== 'date' || ap.people.length !== 2) return;
  const [a, b] = ap.people.map((i) => w.people[i]);
  const ra = relOf(w, a, b), rb = relOf(w, b, a);
  if (present.length < 2) { // stood up
    const flake = present[0] ? (present[0].id === a.id ? b : a) : a;
    const waited = flake.id === a.id ? b : a;
    if (present.length) { remember(w, waited, '😞', `${flake.first} didn't show`, -0.5, 2 * DAY); waited.rels.get(flake.id)!.aff -= 0.25; }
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
      post(w, '💕', `${a.first} & ${b.first} are a couple`, 1, a.id);
    } else if (ra.dates === 1) post(w, '🌹', `${a.first} & ${b.first} went on a first date`, 1, a.id);
    // schedule another
    const pl = w.places[ap.placeId];
    w.appts.push({ id: w.counters.appts++, t: (Math.floor(ap.t / DAY) + Math.floor(range(w.rng, 2, 6))) * DAY + 19 * 60, placeId: pl.id, people: [a.id, b.id], kind: 'date', dur: 100, done: false });
  } else {
    ra.rom *= 0.3; rb.rom *= 0.3;
    remember(w, a, '😐', `awkward date with ${b.first}`, -0.2, DAY); remember(w, b, '😐', `awkward date with ${a.first}`, -0.2, DAY);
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
  for (const ps of byRoom.values()) {
    if (ps.length < 2) continue;
    const pl = w.places[ps[0].placeId];
    const crowd = Math.min(ps.length, 30);
    for (const a of ps) {
      const chatty = (0.15 + a.traits.E * 0.45 + (1 - a.needs.social) * 0.3) * activityChat(a.activity) * (screenDamp(w, a));
      if (!chance(w.rng, chatty)) continue;
      // prefer people you know (but strangers sometimes)
      let b = pick(w.rng, ps);
      for (let k = 0; k < 2 && (b === a || !a.rels.has(b.id)); k++) b = pick(w.rng, ps);
      if (b === a) continue;
      if (!a.rels.has(b.id) && chance(w.rng, 0.5 - a.traits.E * 0.3)) continue; // shy
      interact(w, a, b, pl.kind === 'house' || pl.kind === 'apartment' ? 0.7 : 1);
    }
    flu(w, ps, pl, crowd);
  }
}

const activityChat = (a: string) => a === 'work' ? 0.35 : a === 'school' ? 0.8 : a === 'worship' ? 0.5 : a === 'shop' ? 0.25 : a === 'sick' ? 0.15 : a === 'clinic' ? 0.1 : a === 'leisure' ? 0.4 : 1;
const screenDamp = (w: WorldState, p: Person) => { for (const id of p.adopted) if (w.topics[id]?.effect === 'social') return 0.7; return 1; };

function flu(w: WorldState, ps: Person[], pl: Place, crowd: number) {
  const contagious = ps.filter((p) => p.infected >= 0 && w.t - p.infected > 720 && w.t - p.infected < 6 * DAY);
  if (!contagious.length) return;
  const home = pl.kind === 'house' || pl.kind === 'apartment';
  const beta = (home ? 0.02 : 0.006 * Math.min(1, 8 / crowd) * 4) * contagious.length;
  for (const p of ps) {
    if (p.infected >= 0 || p.immuneUntil > w.t) continue;
    let b = beta;
    for (const id of p.adopted) if (w.topics[id]?.effect === 'health') b *= 0.5;
    if (chance(w.rng, b)) {
      p.infected = w.t;
      p.sickUntil = w.t + DAY + range(w.rng, 3, 5) * DAY; // symptoms start ~1 day later (handled in world)
    }
  }
}

/** Every 2 min: acquaintances walking past each other stop to chat. */
export function streetTick(w: WorldState) {
  const cell = 8, grid = new Map<number, Person[]>();
  for (const p of w.people) {
    if (!p.alive || p.mode !== 'travel' || p.driving || p.pause > w.t || p.activity === 'flee') continue;
    const k = Math.floor(p.x / cell) * 4096 + Math.floor(p.z / cell);
    let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(p);
  }
  for (const ps of grid.values()) {
    if (ps.length < 2) continue;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], b = ps[j];
      if (a.pause > w.t || b.pause > w.t) continue;
      const r = a.rels.get(b.id);
      const known = r && r.fam > 0.25 && r.aff > -0.2;
      if (!known && !(a.traits.E > 0.75 && chance(w.rng, 0.1))) continue;
      if (!chance(w.rng, 0.35 + (a.traits.E + b.traits.E) * 0.2)) continue;
      const dur = Math.round(range(w.rng, 2, 6));
      a.pause = b.pause = w.t + dur;
      a.until += dur; b.until += dur;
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
