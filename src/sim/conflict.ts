// When an argument turns physical. Most arguments end with words (social.ts); a small share escalate, more often
// late at night in bars, between young people, and between people who were already stressed or hostile.
//
// Sourced: US simple assault ran at 14.4 per 1,000 persons aged 12+ in 2024 (BJS, Criminal Victimization 2024,
// legacy NCVS); victimization rates are highest among the young. Programmed (not measured): the escalation odds,
// the bar/late-night multipliers, the injury share, and the reporting share (most victimizations go unreported).
import { DAY, minuteOfDay } from './calendar.ts';
import { post, remember } from './mind.ts';
import { chance, clamp } from './rng.ts';
import type { Person, Place, WorldState } from './types.ts';

const BASE = 0.00027;    // per argument, before context (programmed; tuned so the town lands near the NCVS rate)
const REPORTED = 0.45;  // share that reach the police (programmed)
const INJURY = 0.25;    // share where one of them is hurt (remembered and reported; programmed)

const youth = (p: Person) => (p.age < 25 ? 2.2 : p.age < 35 ? 1.5 : p.age < 50 ? 0.8 : 0.3);

/** Called for every real argument; returns true if it turned into a fight. */
export function escalate(w: WorldState, a: Person, b: Person, pl: Place | null): boolean {
  w.counters.args++;
  if (a.age < 14 || b.age < 14) return false;
  const ra = a.rels.get(b.id);
  if (ra?.kin && (a.age < 18 || b.age < 18)) return false; // family rows with children stay arguments here
  const m = minuteOfDay(w.t), late = m >= 21 * 60 || m < 3 * 60;
  const bar = pl?.kind === 'bar'; // pl is null when the row happens on the way somewhere
  const men = (a.sex === 'M' ? 1.4 : 0.7) * (b.sex === 'M' ? 1.4 : 0.7);
  const temper = (1 + a.stress + b.stress) * (1.3 - (a.traits.A + b.traits.A) / 2) * (0.7 + (a.traits.N + b.traits.N) / 2);
  const odds = BASE * (bar ? 4 : 1) * (late ? 2 : 1) * Math.sqrt(youth(a) * youth(b)) * men * temper * (ra && ra.aff < -0.4 ? 1.6 : 1);
  if (!chance(w.rng, Math.min(0.3, odds))) return false;

  w.counters.fights++;
  const rb = b.rels.get(a.id);
  if (ra) ra.aff = clamp(ra.aff - 0.5, -1, 1);
  if (rb) rb.aff = clamp(rb.aff - 0.5, -1, 1);
  for (const p of [a, b]) { p.stress = clamp(p.stress + 0.25); p.fear = clamp(p.fear + 0.2); }
  const other = (p: Person) => (p === a ? b : a);
  const hurt = chance(w.rng, INJURY) ? (chance(w.rng, 0.5) ? a : b) : undefined;
  for (const p of [a, b]) remember(w, p, '🥊', `got into a fight with ${other(p).first}${p === hurt ? ' and got hurt' : ''}`, -0.6, 10 * DAY);
  // anyone else in the room saw it
  const home = pl?.kind === 'house' || pl?.kind === 'apartment';
  const where = pl ? `at ${pl.name}` : 'on the street';
  if (pl && !home) for (const p of w.people) if (p.alive && p !== a && p !== b && p.mode === 'at' && p.placeId === pl.id && p.activity !== 'sleep') {
    p.fear = clamp(p.fear + 0.1);
    remember(w, p, '😟', `saw a fight ${where}`, -0.25, 2 * DAY);
  }
  const reported = chance(w.rng, home ? REPORTED * 0.8 : REPORTED);
  if (reported) {
    w.counters.reported++;
    // a family fight stays a private matter in the feed; a public one is town news
    if (!home) post(w, '🚔', `Police called to a fight ${where}${hurt ? ' · one person hurt' : ''}`, -1, a.id, pl?.id);
  }
  return true;
}
