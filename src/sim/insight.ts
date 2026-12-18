// What the observer can ask of the simulation: per-person history and cohort comparisons.
// Mood parts and decision records (Person.why) are written in mind.ts updateMood and brain.ts decide.
// Mood keys: temperament, needs (including belonging), lowNeed, memories, stress, fear, illness, money.
// Pure and deterministic: these only read the world, and never draw random numbers.
import type { Person, WorldState } from './types.ts';

/** One history slot every 3 sim-hours, kept for 25 days. Per person: mood, stress, social need, money. */
export const HIST_EVERY = 180, HIST_LEN = 200, HIST_VALUES = 4;

export function recordHistory(w: WorldState) {
  const slot = w.hist.n % HIST_LEN;
  w.hist.t[slot] = w.t;
  w.hist.n++;
  for (const p of w.people) {
    if (!p.alive) continue;
    const h = (p.hist ??= new Float32Array(HIST_LEN * HIST_VALUES).fill(NaN));
    h[slot * HIST_VALUES] = p.mood; h[slot * HIST_VALUES + 1] = p.stress; h[slot * HIST_VALUES + 2] = p.needs.social; h[slot * HIST_VALUES + 3] = p.money;
  }
}

/** A person's history, oldest first. Values are NaN for slots before they existed (newcomers). */
export function personHistory(w: WorldState, p: Person) {
  const n = Math.min(w.hist.n, HIST_LEN), first = w.hist.n - n;
  const out = { t: [] as number[], mood: [] as number[], stress: [] as number[], social: [] as number[], money: [] as number[] };
  for (let i = 0; i < n; i++) {
    const slot = (first + i) % HIST_LEN, k = slot * HIST_VALUES, h = p.hist;
    out.t.push(w.hist.t[slot]);
    out.mood.push(h ? h[k] : NaN); out.stress.push(h ? h[k + 1] : NaN); out.social.push(h ? h[k + 2] : NaN); out.money.push(h ? h[k + 3] : NaN);
  }
  return out;
}

/**
 * Two-way splits of the population. `builtIn` names the rule that wires the split into mood directly,
 * so the observer can tell a programmed difference from one that emerges. Keep these notes true when rules change.
 */
export const COHORTS: { key: string; labels: [string, string]; test: (p: Person, w: WorldState) => boolean | null; builtIn?: string }[] = [
  { key: 'neuroticism', labels: ['Anxious', 'Calm'], test: (p) => p.age < 15 ? null : p.traits.N >= 0.5, builtIn: 'Neuroticism lowers the mood baseline, makes lonely people warier (smaller belonging gains) and deepens rejection memories by rule' },
  { key: 'extraversion', labels: ['Outgoing', 'Reserved'], test: (p) => p.age < 15 ? null : p.traits.E >= 0.5, builtIn: 'Extraversion raises the mood baseline, the weight of social need and how fast social need drains by rule, so the loneliness gap is partly built in' },
  { key: 'money', labels: ['Under $1,000', 'Over $10,000'], test: (p) => p.age < 18 ? null : p.money < 1000 ? true : p.money > 10000 ? false : null, builtIn: 'Under $100 lowers mood by rule; households share costs and debt raises stress' },
  { key: 'job', labels: ['Jobless', 'Employed'], test: (p) => p.age < 18 || p.age >= 65 ? null : !p.job, builtIn: 'Losing a job adds stress and a negative memory, a weekly "still no job" memory follows, and a hire gives a strong good memory and less stress, all by rule' },
  { key: 'partner', labels: ['Partnered', 'Single'], test: (p) => {
    if (p.age < 18) return null;
    for (const r of p.rels.values()) if (r.kin === 'spouse' || r.kin === 'partner' || r.dating) return true;
    return false;
  }, builtIn: 'Partners live together (more daily contact and closeness), and dates leave good or bad memories by rule' },
];

/** Per split: [mood of A, mood of B, lonely share of A, lonely share of B] (lonely = social need under 0.25). */
export function cohortSample(w: WorldState): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const c of COHORTS) {
    let na = 0, nb = 0, ma = 0, mb = 0, la = 0, lb = 0;
    for (const p of w.people) {
      if (!p.alive) continue;
      const g = c.test(p, w);
      if (g === null) continue;
      const lonely = p.needs.social < 0.25 ? 1 : 0;
      if (g) { na++; ma += p.mood; la += lonely; } else { nb++; mb += p.mood; lb += lonely; }
    }
    out[c.key] = [na ? ma / na : NaN, nb ? mb / nb : NaN, na ? la / na : NaN, nb ? lb / nb : NaN];
  }
  return out;
}

/** Time series of one split for the charts. */
export function cohortSeries(w: WorldState, key: string, metric: 'mood' | 'lonely') {
  const i = metric === 'mood' ? 0 : 2;
  const s = w.samples.filter((x) => x.cohorts?.[key]);
  return { t: s.map((x) => x.t), a: s.map((x) => x.cohorts![key][i]), b: s.map((x) => x.cohorts![key][i + 1]) };
}

/** Learned positive associations away from home, strongest first. Scores reflect past
 * mood changes during stays, not a venue's public reputation or a visit count. */
export function favouritePlaces(p: Person, limit = 3) {
  return [...p.learned.places]
    .filter(([place, reward]) => place !== p.home && reward > 0)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, limit)
    .map(([place, reward]) => ({ place, reward }));
}
