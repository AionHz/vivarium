// Creators, audiences and local fame. A minority of residents post or stream what they make; audiences are
// extremely unequal (preferential attachment: followers attract followers), and now and then a post goes viral.
// Big enough creators earn money from it, and once someone is famous, people notice them around town.
//
// Sourced: 18% of Americans 13+ say they create and share original content (Edison Research, 2025; sample size
// not disclosed, so treat as approximate). Streaming is 47.5% of US TV viewing (Nielsen The Gauge, Dec 2025),
// which is why home evenings are often "watching a stream". Programmed (not measured): follower growth, viral
// odds, income per follower, and when someone counts as recognisable.
import { DAY, minuteOfDay } from './calendar.ts';
import { post, remember } from './mind.ts';
import { chance, gauss, rand, range } from './rng.ts';
import type { Person, WorldState } from './types.ts';

export interface Creator { id: number; handle: string; niche: string; followers: number; peak: number; seen: Set<number> }
export interface MediaState { creators: Map<number, Creator>; viral: number }

const NICHES = ['gaming', 'cooking', 'fitness', 'DIY', 'music', 'comedy', 'local news', 'fishing', 'farm life', 'beauty', 'tech reviews', 'parenting'];
const MILESTONES = [1_000, 10_000, 100_000, 1_000_000];
export const FAMOUS = 50_000;

const handleOf = (p: Person) => `@${p.first.toLowerCase()}${p.last.toLowerCase().slice(0, 4)}${p.id % 100}`;

export function seedMedia(w: WorldState) {
  const m: MediaState = { creators: new Map(), viral: 0 };
  for (const p of w.people) {
    if (!p.alive || p.age < 13) continue;
    const odds = 0.18 * (p.age < 30 ? 1.7 : p.age < 50 ? 0.9 : 0.35) * (0.6 + p.traits.E * 0.5 + p.traits.O * 0.3);
    if (chance(w.rng, odds)) addCreator(w, m, p, Math.floor(Math.exp(3.2 + gauss(w.rng) * 1.9)));
  }
  w.media = m;
}

function addCreator(w: WorldState, m: MediaState, p: Person, followers: number) {
  const c: Creator = { id: p.id, handle: handleOf(p), niche: NICHES[Math.floor(rand(w.rng) * NICHES.length)], followers, peak: followers, seen: new Set() };
  m.creators.set(p.id, c);
  return c;
}

/** Someone in the news (an inventor, a founder) gains an audience: they may become a creator if they weren't. */
export function inTheNews(w: WorldState, p: Person, boost: number) {
  const m = w.media; if (!m) return;
  const c = m.creators.get(p.id) ?? addCreator(w, m, p, 20);
  c.followers = Math.round(c.followers + boost);
}

/** Daily: audiences grow or drift away; rare posts go viral; big creators earn from it. */
export function mediaDaily(w: WorldState) {
  const m = w.media; if (!m) return;
  for (const c of m.creators.values()) {
    const p = w.people[c.id]; if (!p?.alive) { m.creators.delete(c.id); continue; }
    // steady growth proportional to audience, with churn; effort tracks conscientiousness and openness
    c.followers = Math.max(0, Math.round(c.followers * (1 + range(w.rng, -0.004, 0.006) * (0.6 + p.traits.C * 0.4 + p.traits.O * 0.4)) + rand(w.rng) * 2));
    if (chance(w.rng, 0.00002 * (0.5 + p.traits.O))) {
      // capped: one post rarely adds more than a couple of million followers, however big the account already is
      const gain = Math.round(Math.min(2_000_000, Math.max(200, c.followers) * range(w.rng, 2, 40)));
      c.followers += gain; m.viral++;
      remember(w, p, '📈', `my ${c.niche} post went viral`, 0.6, 7 * DAY);
      post(w, '📈', `${c.handle} (${p.first} ${p.last}) went viral with a ${c.niche} post · +${fmt(gain)} followers`, 1, p.id);
    }
    for (const ms of MILESTONES) if (c.peak < ms && c.followers >= ms) {
      post(w, '🎥', `${c.handle} hit ${fmt(ms)} followers (${c.niche})`, 1, p.id);
      remember(w, p, '🎥', `hit ${fmt(ms)} followers`, 0.5, 7 * DAY);
    }
    c.peak = Math.max(c.peak, c.followers);
    // sponsorships and ad share: roughly $1 a day per 1,000 followers once past 10k (programmed)
    if (c.followers >= 10_000 && p.age >= 16) p.money += c.followers / 1000;
  }
}

/** Hourly: famous residents get recognised in public; the people who spot them remember it. */
export function mediaHourly(w: WorldState) {
  const m = w.media; if (!m) return;
  const hour = minuteOfDay(w.t) / 60;
  if (hour < 7 || hour > 23) return;
  // famous residents out in public, grouped by where they are, so the town is scanned once however many there are
  const at = new Map<number, { c: Creator; star: Person; reach: number; spotted: number }[]>();
  for (const c of m.creators.values()) {
    if (c.followers < FAMOUS) continue;
    const star = w.people[c.id]; if (!star?.alive || star.mode !== 'at' || star.placeId === star.home) continue;
    const pl = w.places[star.placeId]; if (pl.kind === 'house' || pl.kind === 'apartment') continue;
    // recognition odds scale with audience size and the viewer's age (younger people follow more creators)
    const here = at.get(pl.id) ?? []; here.push({ c, star, reach: Math.min(0.9, c.followers / 2_000_000), spotted: 0 }); at.set(pl.id, here);
  }
  if (!at.size) return;
  for (const p of w.people) {
    if (!p.alive || p.mode !== 'at' || p.age < 10) continue;
    const here = at.get(p.placeId); if (!here) continue;
    for (const f of here) {
      if (p === f.star || f.c.seen.has(p.id) || !chance(w.rng, f.reach * (p.age < 35 ? 1.5 : p.age < 55 ? 0.7 : 0.25))) continue;
      f.c.seen.add(p.id); f.spotted++;
      remember(w, p, '🤩', `saw ${f.c.handle} at ${w.places[p.placeId].name}`, 0.3, 3 * DAY);
      p.mood = Math.min(1, p.mood + 0.05);
    }
  }
  for (const [pid, here] of at) for (const f of here) if (f.spotted >= 3) post(w, '🤩', `${f.c.handle} spotted at ${w.places[pid].name} · ${f.spotted} fans noticed`, 1, f.star.id, pid);
}

export const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
