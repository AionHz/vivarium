// Careers: pay grows with time on the job, and people who stay can be promoted into better roles at the same
// workplace. Without this every worker earned the same wage for life, so a 60-year-old machinist and a new hire
// were identical and the town's money spread never changed except through job switches.
//
// Sourced: the earnings-experience profile is concave, steep early and flattening later (Mincer 1974, Schooling,
// Experience, and Earnings, NBER). Programmed (not measured): the raise sizes, the age at which raises flatten,
// how much conscientiousness matters, and the promotion odds.
import { DAY } from './calendar.ts';
import { JOBS } from './data.ts';
import { openings } from './interventions.ts';
import { post, remember } from './mind.ts';
import { makeJob } from './population.ts';
import { chance, rand, range } from './rng.ts';
import type { Person, WorldState } from './types.ts';

const YEAR = 365 * DAY;

/** Yearly raise on the job anniversary: about 5% early in a career, falling toward ~0.5% after 45 years (programmed). */
export function raiseFor(p: Person) {
  const exp = Math.max(0, p.age - 20);
  return Math.max(0.005, 0.05 - 0.001 * exp) * (0.6 + p.traits.C * 0.8);
}

/** At creation: the founding townsfolk already have some years behind them. */
export function seedCareers(w: WorldState) {
  for (const p of w.people) if (p.alive && p.job) p.job.since = w.t - Math.floor(rand(w.rng) * Math.min(Math.max(0, p.age - 18), 12) * YEAR);
}

/** Daily: give each worker a tenure, then handle anniversaries (raise, maybe a promotion). */
export function careersDaily(w: WorldState) {
  let open: ReturnType<typeof openings> | undefined;
  for (const p of w.people) {
    const job = p.job; if (!p.alive || !job) continue;
    if (job.since === undefined) { job.since = w.t; continue; } // a new hire since yesterday
    const days = Math.floor((w.t - job.since) / DAY);
    if (days <= 0 || days % 365 !== 0) continue;
    const years = days / 365;
    const r = raiseFor(p);
    job.wage *= 1 + r;
    w.counters.raises++;
    remember(w, p, '💵', `got a ${(r * 100).toFixed(1)}% raise after ${years} year${years > 1 ? 's' : ''} ${job.remote ? 'working remotely' : 'at ' + w.places[job.placeId].name}`, 0.3, 5 * DAY);
    if (job.remote || job.role === 'Founder' || years < 2 || !chance(w.rng, 0.35 * p.traits.C)) continue;
    open ??= openings(w);
    const base = JOBS[w.places[job.placeId].kind]?.find(s => s.role === job.role)?.wage ?? job.wage;
    // a step up: a role at the same workplace that pays clearly more than the one they hold
    const fits = (o: { spec: { wage: number; minAge?: number } }) => o.spec.wage > base * 1.15 && p.age >= (o.spec.minAge ?? 18);
    let idx = open.findIndex(o => o.place.id === job.placeId && fits(o));
    // no room above them here: the usual way up is a better role at another employer in the same line of work
    if (idx < 0) idx = open.findIndex(o => o.place.id !== job.placeId && o.place.kind === w.places[job.placeId].kind && fits(o));
    if (idx < 0) continue;
    const { spec, place } = open[idx]; open.splice(idx, 1);
    const from = job.role;
    if (place.id !== job.placeId) {
      const old = w.places[job.placeId].name;
      p.job = { ...makeJob(place, spec, w.rng), wage: Math.max(job.wage * 1.1, spec.wage * range(w.rng, 1, 1.1)), since: w.t };
      w.counters.promotions++;
      remember(w, p, '🎖', `left ${old} to become ${spec.role} at ${place.name}`, 0.7, 14 * DAY);
      post(w, '🎖', `${p.first} ${p.last} moved up to ${spec.role} at ${place.name}`, 1, p.id, place.id);
      continue;
    }
    Object.assign(job, { role: spec.role, start: spec.start, end: spec.end, stress: spec.stress, wage: Math.max(job.wage * 1.1, spec.wage * range(w.rng, 1, 1.1)) });
    w.counters.promotions++;
    remember(w, p, '🎖', `promoted from ${from} to ${spec.role}`, 0.7, 14 * DAY);
    post(w, '🎖', `${p.first} ${p.last} promoted to ${spec.role} at ${w.places[job.placeId].name} after ${years} years`, 1, p.id, job.placeId);
  }
}

export const tenureYears = (w: WorldState, p: Person) => (p.job?.since === undefined ? 0 : Math.max(0, (w.t - p.job.since) / YEAR));
