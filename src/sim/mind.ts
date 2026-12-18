// Inner life: memories with hedonic decay, mood, stress, the town feed, topic bookkeeping.
import { clamp, gauss, rand } from './rng.ts';
import type { FeedItem, Person, ProductEffect, Topic, TopicKind, WorldState } from './types.ts';

/** Store an episodic memory. v = valence −1..1, half = half-life in minutes (hedonic adaptation). */
export function remember(w: WorldState, p: Person, icon: string, text: string, v: number, half = 3 * 1440) {
  p.memories.push({ t: w.t, icon, text, v, half });
  if (p.memories.length > 24) {
    // forget the faintest
    let k = 0, kv = Infinity;
    for (let i = 0; i < p.memories.length; i++) { const s = Math.abs(memWeight(w.t, p.memories[i])); if (s < kv) { kv = s; k = i; } }
    p.memories.splice(k, 1);
  }
}
const memWeight = (t: number, m: { t: number; v: number; half: number }) => m.v * Math.pow(0.5, (t - m.t) / m.half);

export function memoryMood(w: WorldState, p: Person): number {
  let s = 0;
  for (const m of p.memories) s += memWeight(w.t, m);
  return Math.tanh(s * 0.8);
}

export function post(w: WorldState, icon: string, text: string, tone: -1 | 0 | 1 = 0, who?: number, place?: number) {
  const f: FeedItem = { t: w.t, icon, text, tone };
  if (who !== undefined) f.who = who;
  if (place !== undefined) f.place = place;
  w.feed.push(f);
  if (w.feed.length > 300) w.feed.splice(0, w.feed.length - 300);
}

export function newTopic(w: WorldState, o: {
  kind: TopicKind; name: string; icon: string; appeal?: number; quality?: number; price?: number;
  virality?: number; media?: number; effect?: ProductEffect; placeId?: number;
}): Topic {
  const n = w.people.length + 400; // room for newcomers
  const tp: Topic = {
    id: w.topics.length, kind: o.kind, name: o.name, icon: o.icon, t0: w.t,
    appeal: o.appeal ?? 0, quality: o.quality ?? 0, price: o.price ?? 0, virality: o.virality ?? 0.3,
    media: o.media ?? 0, effect: o.effect ?? 'none', placeId: o.placeId ?? -1,
    aware: new Uint8Array(n), att: new Float32Array(n), adopted: new Uint8Array(n), adoptT: new Float32Array(n),
  };
  w.topics.push(tp);
  w.counters.topics++;
  return tp;
}

/** Make sure per-person topic arrays cover every person (newcomers). */
export function growTopics(w: WorldState) {
  for (const tp of w.topics) {
    if (tp.aware.length >= w.people.length) continue;
    const n = w.people.length + 200;
    const grow = <T extends Uint8Array | Float32Array>(a: T, m: T): T => { m.set(a); return m; };
    tp.aware = grow(tp.aware, new Uint8Array(n)); tp.adopted = grow(tp.adopted, new Uint8Array(n));
    tp.att = grow(tp.att, new Float32Array(n)); tp.adoptT = grow(tp.adoptT, new Float32Array(n));
  }
}

/** First impression when someone hears about a topic (before social influence). */
export function priorAttitude(w: WorldState, p: Person, tp: Topic): number {
  const T = p.traits;
  switch (tp.kind) {
    case 'product': return clamp(tp.appeal * 0.6 + (T.O - 0.5) * 0.6 - (tp.price > p.money * 0.3 ? 0.25 : 0) + gauss(w.rng) * 0.2, -1, 1);
    case 'group': return clamp((T.A - 0.5) * 0.6 + (T.O - 0.5) * 0.6 - w.outgroupBias * (1 - T.O) * 0.7 + gauss(w.rng) * 0.2, -1, 1);
    case 'rumor': return clamp(tp.appeal * (0.5 + (1 - T.O) * 0.3 + T.N * 0.3) + gauss(w.rng) * 0.15, -1, 1);
    case 'alert': return clamp(-0.4 - T.N * 0.5, -1, 1);
    case 'place': return clamp(0.2 + (T.O - 0.5) * 0.8 + gauss(w.rng) * 0.2, -1, 1);
    // a ballot question splits along ideology (Vote: … topics come from town meetings)
    case 'event': if (tp.name.startsWith('Vote:')) return clamp(-p.ideology * 0.8 + gauss(w.rng) * 0.2, -1, 1);
      return clamp(tp.appeal * 0.5 + (T.E - 0.5) * 0.4 + gauss(w.rng) * 0.2, -1, 1);
  }
}

export function makeAware(w: WorldState, p: Person, tp: Topic, from?: Person) {
  if (tp.aware[p.id]) return false;
  tp.aware[p.id] = 1;
  let a = priorAttitude(w, p, tp);
  if (from) {
    // conformity: agreeable, less open, closer people adopt the teller's view more
    const r = p.rels.get(from.id);
    const trust = clamp(0.25 + (r ? r.aff * 0.4 + r.fam * 0.2 : 0) + p.traits.A * 0.2 - (from.group !== p.group ? w.outgroupBias * 0.3 : 0));
    a = a * (1 - trust) + tp.att[from.id] * trust;
  }
  tp.att[p.id] = clamp(a, -1, 1);
  return true;
}

/** Mood target from needs, memories, stress and temperament (Neuroticism lowers the baseline). */
export function updateMood(w: WorldState, p: Person, dtMin: number) {
  const N = p.needs;
  const needs = (N.energy * 0.8 + N.hunger + N.social * (0.6 + p.traits.E * 0.6) + N.fun + N.hygiene * 0.5) / (4.3 + p.traits.E * 0.6);
  const low = Math.min(N.energy, N.hunger, N.social, N.fun);
  const baseline = 0.15 - (p.traits.N - 0.5) * 0.5 + (p.traits.E - 0.5) * 0.2;
  const sick = p.sickUntil > w.t && (p.infected < 0 || w.t - p.infected >= 1440);
  const asleep = p.activity === 'sleep' && p.mode === 'at';
  // each part is kept so the person panel can show what pushes mood up or down
  const parts: Record<string, number> = asleep
    // asleep: bodily needs don't register; mood settles toward temperament + memories (sleep resets mood a little)
    ? { temperament: baseline, memories: memoryMood(w, p) * 0.7, stress: -p.stress * 0.5 }
    : {
      temperament: baseline, needs: (needs - 0.55) * 1.4, lowNeed: low < 0.15 ? -0.35 : 0, memories: memoryMood(w, p) * 0.7,
      stress: -p.stress * 0.7, fear: -p.fear * 0.6, illness: sick ? -0.35 : 0, money: p.money < 100 && p.age >= 18 ? -0.2 : 0,
    };
  let target = 0;
  for (const k in parts) target += parts[k];
  if (Math.abs(target) > 1) parts.limit = Math.sign(target) - target; // mood can't pass ±1: the excess is shown, so the parts still sum
  if (p.why) p.why.mood = parts; else p.why = { mood: parts, t: -1, kind: 'duty', act: p.activity, options: [] };
  // social contagion happens in social.ts; here only a gentle drift (~2h time-constant)
  p.mood += (clamp(target, -1, 1) - p.mood) * (1 - Math.exp(-dtMin / 120));
  p.fear = Math.max(0, p.fear - dtMin * 0.002);
}

export function noise(w: WorldState, s = 1) { return (rand(w.rng) - 0.5) * s; }
