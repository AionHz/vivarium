// Invention and progress: residents notice what makes their own days harder, tinker on fixes in their spare
// time, and now and then invent something. Inventions are recombinations of technologies the town already has
// (Weitzman 1998, "Recombinant Growth"), so every success adds a new building block and the space of possible
// next inventions widens. Inventions spread (or flop) through the existing word-of-mouth product model, ease
// the friction they target for whoever adopts them, earn their inventor money, and strong ones become firms.
//
// Learning happens at three levels: inventors shift effort toward problem areas where they succeed; friends of
// a successful inventor are inspired to try the same area; and each domain gets easier to work in as the town's
// know-how in it grows, while each new generation of invention is harder than the last ("ideas get harder to find").
//
// Sourced: Iowa ≈ 0.9 patents per 1,000 residents a year (Patent Leaderboard, USPTO data 2025; third-party).
// Programmed (not measured): how often people start a project, effort hours, success odds, how much an
// invention eases its friction, royalties, and the adoption share at which an invention becomes a business.
import { DAY } from './calendar.ts';
import { JOBS } from './data.ts';
import { startSite } from './growth.ts';
import { remember, post, newTopic } from './mind.ts';
import { inTheNews } from './media.ts';
import { makeJob } from './population.ts';
import { chance, int, gauss, range, rand, weighted } from './rng.ts';
import type { Person, Place, ProductEffect, WorldState } from './types.ts';

/** Problem areas a person can feel in their own day. */
export const DOMAINS = ['Getting around', 'Staying warm', 'Chores', 'Loneliness', 'Health', 'Money', 'Boredom'] as const;
export const DOMAIN_ICON = ['🚲', '🔥', '🧺', '🤝', '🩺', '💰', '🎲'];
const EFFECT: ProductEffect[] = ['mobility', 'warmth', 'chores', 'community', 'health', 'money', 'fun'];
const ND = DOMAINS.length;

export interface Tech { id: number; name: string; adj: string; noun: string; domains: number[]; gen: number; by: number; t: number; topic: number; quality: number; firm: number; parts: [number, number] | null }
export interface Project { who: number; domain: number; parts: [number, number]; need: number; done: number; t0: number }
export interface ProgressState {
  tech: Tech[]; projects: Project[];
  /** Per person × domain: recent friction (hours a day, smoothed) and learned preference for working on it. */
  friction: Float32Array; pref: Float32Array;
  know: number[];            // successful inventions per domain
  tries: number; wins: number; patents: number; firms: number;
  sold: number[];            // adopters already paid royalties for, per tech
}

// What Millbrook already has in December 2026: the building blocks.
const BASE: [string, string, string, number[]][] = [
  ['Smartphone apps', 'App-based', 'app', [0, 3, 5, 6]], ['GPS mapping', 'Route-aware', 'planner', [0]],
  ['Electric motors and batteries', 'Electric', 'cart', [0, 2]], ['Heat pumps', 'Heat-pump', 'heater', [1]],
  ['Home sensors', 'Smart', 'monitor', [1, 2, 4]], ['Solar panels', 'Solar', 'panel', [1, 5]],
  ['3D printing', 'Printed', 'kit', [2, 5]], ['AI assistants', 'AI', 'assistant', [2, 3, 4, 6]],
  ['Drones', 'Drone', 'drop', [0, 2]], ['Video streaming', 'Streamed', 'channel', [3, 6]],
  ['Online marketplaces', 'Shared', 'exchange', [3, 5]], ['Wearables', 'Wearable', 'tracker', [4]],
  ['Insulation materials', 'Insulated', 'cover', [1]], ['Robotics', 'Robotic', 'helper', [2]],
  ['Telemedicine', 'Remote', 'check-up', [4]],
];
// Near-future fixes people could plausibly build from those parts (first generation).
const FIRST: [number, string, string, string][] = [
  [0, 'Snow-aware route planner', 'GPS mapping', 'AI assistants'], [0, 'Neighbour ride-share app', 'Smartphone apps', 'GPS mapping'],
  [0, 'Winter e-bike kit', 'Electric motors and batteries', 'Insulation materials'], [0, 'Shared e-cargo bikes', 'Electric motors and batteries', 'Online marketplaces'],
  [1, 'Heat-pump retrofit kit', 'Heat pumps', '3D printing'], [1, 'Smart draft finder', 'Home sensors', 'AI assistants'],
  [1, 'Solar-heated porch steps', 'Solar panels', 'Insulation materials'],
  [2, 'Auto-reorder pantry', 'Home sensors', 'Online marketplaces'], [2, 'Robotic snow blower', 'Robotics', 'GPS mapping'],
  [2, 'Drone grocery drop', 'Drones', 'Online marketplaces'],
  [3, 'Block-party planner', 'Smartphone apps', 'AI assistants'], [3, 'Skills-swap board', 'Online marketplaces', 'Smartphone apps'],
  [3, 'Senior check-in companion', 'AI assistants', 'Wearables'],
  [4, 'Wastewater flu alert', 'Home sensors', 'AI assistants'], [4, 'Fall-detect wearable', 'Wearables', 'AI assistants'],
  [4, 'Telehealth booth', 'Telemedicine', 'Home sensors'],
  [5, 'Tool library app', 'Online marketplaces', 'Smartphone apps'], [5, 'Community solar share', 'Solar panels', 'Online marketplaces'],
  [5, 'Spare-parts printer', '3D printing', 'Online marketplaces'],
  [6, 'Town radio stream', 'Video streaming', 'Smartphone apps'], [6, 'AR history walk', 'Smartphone apps', 'GPS mapping'],
  [6, 'Indoor winter mini-golf kit', '3D printing', 'Robotics'],
];
const PRICE = [180, 260, 220, 0, 90, 40, 25];
/** Where someone works shapes what they know how to fix. */
const JOB_DOMAIN: Partial<Record<string, number>> = { gas: 0, factory: 0, hardware: 1, office: 5, grocery: 2, diner: 2, restaurant: 2, cafe: 2, clinic: 4, daycare: 3, school: 3, library: 6, cinema: 6, gym: 4, townhall: 5, police: 3, farm: 1 };

export function seedProgress(w: WorldState) {
  const n = w.people.length + 400;
  const s: ProgressState = {
    tech: BASE.map(([name, adj, noun, domains], id) => ({ id, name, adj, noun, domains, gen: 0, by: -1, t: 0, topic: -1, quality: 0, firm: -1, parts: null })),
    projects: [], friction: new Float32Array(n * ND), pref: new Float32Array(n * ND).fill(1), know: new Array(ND).fill(0),
    tries: 0, wins: 0, patents: 0, firms: 0, sold: [],
  };
  w.progress = s;
}

function ensure(w: WorldState) {
  const s = w.progress!;
  if (s.friction.length >= w.people.length * ND) return s;
  const n = (w.people.length + 400) * ND;
  const f = new Float32Array(n); f.set(s.friction); s.friction = f;
  const p = new Float32Array(n).fill(1); p.set(s.pref); s.pref = p;
  return s;
}

const outdoors = (p: Person) => p.mode === 'travel' || p.activity === 'shovel' || p.activity === 'walkdog' || p.activity === 'stroll' || p.activity === 'play';

/** Hourly: sample what is making each person's day harder right now (one hour per sample). */
export function sampleFriction(w: WorldState) {
  const s = ensure(w), cold = w.weather.tempC;
  for (const p of w.people) {
    if (!p.alive || p.age < 12 || p.activity === 'sleep') continue;
    const o = p.id * ND, f = s.friction;
    if (p.mode === 'travel') f[o] += w.weather.snowDepth > 2 ? 2 : 1;
    if (outdoors(p) && cold < 0) f[o + 1] += cold < -10 ? 2 : 1;
    if (p.activity === 'shovel' || p.activity === 'shop') f[o + 2] += 1;
    if (p.needs.social < 0.3) f[o + 3] += 1;
    if (p.activity === 'sick' || p.activity === 'clinic') f[o + 4] += 1;
    if (p.age >= 18 && p.money < 200) f[o + 5] += 0.5;
    if (p.needs.fun < 0.3) f[o + 6] += 1;
  }
}

const has = (w: WorldState, p: Person, d: number) => { for (const id of p.adopted) if (w.topics[id]?.effect === EFFECT[d]) return true; return false; };

/** Daily at 21:00: smooth friction, ease it for adopters, advance and finish projects, start new ones. */
export function progressTick(w: WorldState) {
  const s = ensure(w);
  // 1. friction becomes a smoothed hours-a-day figure; inventions take the edge off for people who own them
  const quality = new Array(ND).fill(0);
  for (const tc of s.tech) if (tc.topic >= 0) { const d = tc.domains[0]; quality[d] = Math.max(quality[d], w.topics[tc.topic].quality); }
  for (const p of w.people) {
    if (!p.alive) continue;
    const o = p.id * ND;
    for (let d = 0; d < ND; d++) {
      // exponentially smoothed daily friction (about 10x a typical day's hours at steady state); thresholds assume that scale
      s.friction[o + d] = s.friction[o + d] * 0.9;
      if (quality[d] > 0 && has(w, p, d)) {
        const ease = Math.min(1, s.friction[o + d] / 20) * quality[d] * 0.04;
        p.stress = Math.max(0, p.stress - ease);
        if (d === 3) p.needs.social = Math.min(1, p.needs.social + quality[d] * 0.05);
        if (d === 5 && p.age >= 18) p.money += quality[d] * 4; // saves a few dollars a day
      }
    }
  }

  // 2. royalties for new adopters; popular, good inventions become businesses
  const pop = w.people.reduce((n, p) => n + (p.alive ? 1 : 0), 0);
  for (const tc of s.tech) {
    if (tc.topic < 0) continue;
    const tp = w.topics[tc.topic]; let n = 0;
    for (const p of w.people) if (tp.adopted[p.id]) n++;
    const inv = w.people[tc.by];
    if (n > (s.sold[tc.id] ?? 0)) { if (inv?.alive) inv.money += (n - (s.sold[tc.id] ?? 0)) * tp.price * 0.25; s.sold[tc.id] = n; }
    if (tc.firm < 0 && tp.quality > 0.25 && n >= pop * 0.05 && inv?.alive && inv.age >= 18 && !inv.school) foundFirm(w, s, tc, inv);
    // news of an invention fades: outside reach halves in about 140 days, then stops (word of mouth carries on)
    if (tp.media > 0) tp.media = tp.media < 0.0005 ? 0 : tp.media * 0.995;
  }

  // 3. projects move forward on evenings at home; some are abandoned
  for (let i = s.projects.length - 1; i >= 0; i--) {
    const pr = s.projects[i], p = w.people[pr.who];
    if (!p?.alive) { s.projects.splice(i, 1); continue; }
    if (p.mode === 'at' && p.placeId === p.home && p.activity !== 'sleep') pr.done += range(w.rng, 0.5, 2) * (0.5 + p.traits.C);
    if (chance(w.rng, 0.006 * (1.2 - p.traits.C))) {
      s.projects.splice(i, 1); learn(s, p, pr.domain, 0.9);
      remember(w, p, '🗂️', `shelved my ${DOMAINS[pr.domain].toLowerCase()} idea`, -0.1, 3 * DAY);
      continue;
    }
    if (pr.done >= pr.need) { s.projects.splice(i, 1); finish(w, s, p, pr); }
  }

  // 4. new projects: curious, conscientious people with a problem they feel and some free evenings
  const busy = new Set(s.projects.map((pr) => pr.who));
  for (const p of w.people) {
    if (!p.alive || p.age < 16 || p.age > 80 || busy.has(p.id)) continue;
    const odds = 0.0003 * p.traits.O * p.traits.O * (0.5 + p.traits.C);
    if (!chance(w.rng, odds)) continue;
    const o = p.id * ND, home = JOB_DOMAIN[p.job ? w.places[p.job.placeId].kind : ''] ;
    const weights: number[] = [];
    for (let d = 0; d < ND; d++) weights.push((0.3 + s.friction[o + d]) * s.pref[o + d] * (home === d ? 1.6 : 1) * (1 + 0.1 * Math.min(10, s.know[d])));
    const d = weighted(w.rng, weights);
    const parts = pickParts(w, s, d); if (!parts) continue;
    const gen = Math.max(s.tech[parts[0]].gen, s.tech[parts[1]].gen) + 1;
    s.projects.push({ who: p.id, domain: d, parts, need: range(w.rng, 40, 160) * (1 + 0.3 * (gen - 1)), done: 0, t0: w.t });
    s.tries++;
    remember(w, p, DOMAIN_ICON[d], `tinkering with ${s.tech[parts[0]].name.toLowerCase()} + ${s.tech[parts[1]].name.toLowerCase()}`, 0.15, 7 * DAY);
  }
}

/** Two building blocks relevant to the problem: curated first-generation fixes first, then open-ended recombination. */
function pickParts(w: WorldState, s: ProgressState, d: number): [number, number] | null {
  const byName = (n: string) => s.tech.find((t) => t.name === n)!.id;
  const open = FIRST.filter(([dd, name]) => dd === d && !s.tech.some((t) => t.name === name));
  if (open.length && chance(w.rng, 0.75)) { const f = open[int(w.rng, 0, open.length - 1)]; return [byName(f[2]), byName(f[3])]; }
  const pool = s.tech.filter((t) => t.domains.includes(d));
  const any = s.tech.filter((t) => t.gen > 0 || t.domains.includes(d));
  if (pool.length < 1 || any.length < 2) return null;
  const a = pool[int(w.rng, 0, pool.length - 1)];
  let b = any[int(w.rng, 0, any.length - 1)];
  for (let k = 0; k < 4 && b === a; k++) b = any[int(w.rng, 0, any.length - 1)];
  return b === a ? null : [a.id, b.id];
}

function learn(s: ProgressState, p: Person, d: number, f: number) { const o = p.id * ND + d; s.pref[o] = Math.min(4, Math.max(0.25, s.pref[o] * f)); }

function finish(w: WorldState, s: ProgressState, p: Person, pr: Project) {
  const A = s.tech[pr.parts[0]], B = s.tech[pr.parts[1]], gen = Math.max(A.gen, B.gen) + 1;
  const expert = JOB_DOMAIN[p.job ? w.places[p.job.placeId].kind : ''] === pr.domain ? 1.6 : 1;
  const odds = 0.3 * expert * (0.6 + p.traits.O) * (1 + 0.05 * Math.min(10, s.know[pr.domain])) / (1 + 0.25 * (gen - 1));
  if (!chance(w.rng, Math.min(0.85, odds))) {
    learn(s, p, pr.domain, 0.8);
    remember(w, p, '🔧', `my ${A.name.toLowerCase()} + ${B.name.toLowerCase()} idea didn't work`, -0.2, 4 * DAY);
    p.stress = Math.min(1, p.stress + 0.05);
    return;
  }
  const curated = FIRST.find(([d, name, a, b]) => d === pr.domain && !s.tech.some((t) => t.name === name) && ((a === A.name && b === B.name) || (a === B.name && b === A.name)));
  let name = curated ? curated[1] : `${A.adj} ${B.noun}`;
  if (s.tech.some((t) => t.name === name)) name = `${A.adj} ${B.noun} ${gen}`;
  const words = name.split(' ');
  const quality = Math.max(-0.6, Math.min(0.95, 0.15 + gauss(w.rng) * 0.3 + 0.03 * Math.min(10, s.know[pr.domain])));
  const tp = newTopic(w, {
    kind: 'product', name, icon: DOMAIN_ICON[pr.domain], appeal: Math.max(-1, Math.min(1, quality + gauss(w.rng) * 0.25)), quality,
    price: Math.round(PRICE[pr.domain] * range(w.rng, 0.6, 1.5)), virality: 0.3 + p.traits.E * 0.2, media: 0.004, effect: EFFECT[pr.domain], placeId: -1,
  });
  // the inventor's friends hear first
  for (const [id, r] of p.rels) if (r.aff > 0.3 && w.people[id]?.alive) { tp.aware[id] = 1; tp.att[id] = Math.max(tp.att[id], 0.2); }
  tp.aware[p.id] = 1; tp.adopted[p.id] = 1; tp.adoptT[p.id] = w.t; tp.att[p.id] = 0.8; p.adopted.push(tp.id);
  s.sold[s.tech.length] = 1; // the inventor's own copy earns no royalty
  const tc: Tech = { id: s.tech.length, name, adj: words[0], noun: words.slice(1).join(' ').toLowerCase() || B.noun, domains: [pr.domain, ...A.domains.filter((x) => x !== pr.domain).slice(0, 1)], gen, by: p.id, t: w.t, topic: tp.id, quality, firm: -1, parts: [A.id, B.id] };
  s.tech.push(tc); s.know[pr.domain]++; s.wins++;
  const patent = quality > 0.3 && chance(w.rng, 0.6);
  if (patent) s.patents++;
  learn(s, p, pr.domain, 1.4);
  remember(w, p, '💡', `invented the ${name}`, 0.6, 21 * DAY);
  p.stress = Math.max(0, p.stress - 0.1);
  // a success inspires the inventor's close friends to try the same kind of problem
  for (const [id, r] of p.rels) if (r.aff > 0.45) { const q = w.people[id]; if (q?.alive) learn(s, q, pr.domain, 1.15); }
  inTheNews(w, p, Math.max(0, quality) * 400);
  post(w, '💡', `${p.first} ${p.last} invented the ${name} (${A.name.toLowerCase()} + ${B.name.toLowerCase()})${patent ? ' · patent filed' : ''}`, 1, p.id);
}

function foundFirm(w: WorldState, s: ProgressState, tc: Tech, inv: Person) {
  let lot: Place | undefined, bs = Infinity;
  for (const p of w.places) {
    if (!p.vacantLot || p.site || p.zone === 'R' || (p.zone !== 'D' && p.zone !== 'I' && !w.roads[p.seg].arterial)) continue;
    const d = Math.hypot(p.x - w.places[inv.home].x, p.z - w.places[inv.home].z) + rand(w.rng) * 300;
    if (d < bs) { bs = d; lot = p; }
  }
  if (!lot) return;
  const kind = lot.zone === 'I' ? 'factory' : 'office';
  tc.firm = lot.id; s.firms++;
  startSite(w, lot, kind, 0, false, `${tc.name.split(' ').slice(0, 2).join(' ')} Co.`, inv.id);
  inTheNews(w, inv, 1500);
  post(w, '🏭', `${inv.first} ${inv.last} is starting a company to make the ${tc.name} · ${lot.name.replace('Lot · ', '')}`, 1, inv.id, lot.id);
}

/** When a founder's building opens, they go to work there. */
export function founderStarts(w: WorldState, pl: Place, founder: number) {
  const p = w.people[founder]; if (!p?.alive || p.age >= 75 || p.school) return;
  const spec = (JOBS[pl.kind] ?? [])[0]; if (!spec || p.age < (spec.minAge ?? 18)) return;
  p.job = makeJob(pl, { ...spec, role: 'Founder', wage: spec.wage * 1.3 }, w.rng); p.unemployedSince = -1; p.quitAt = undefined;
  remember(w, p, '🏭', `opened ${pl.name}`, 0.5, 21 * DAY);
}

export const isInventing = (w: WorldState, p: Person) => w.progress?.projects.find((pr) => pr.who === p.id);
