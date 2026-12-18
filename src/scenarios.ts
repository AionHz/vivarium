// Scenarios: the only way to change Millbrook. The app itself is observe-only.
//
// To run an experiment, add an entry to SCENARIOS and reload. At `at`, the app runs `run(w)`.
// If `compare` is not false, it first forks an untouched copy of the world, so the trend charts show
// "with" (solid) against "without" (dashed). One run is one sample: after the change, chance plays out
// differently in each copy, so part of the gap is luck. To measure an effect, run
// `node --experimental-strip-types scripts/experiment.ts <example>`, which repeats it over many seeds
// and compares it with a placebo.
//
// The list below ships empty on purpose. The default run is the baseline: an ordinary city living
// through Christmas week 2026. The examples show the building blocks, and each one asks a question.
import type { WorldState } from './sim/types.ts';
import { DAY } from './sim/calendar.ts';
import { addGroup, addProduct, startEvent } from './sim/interventions.ts';

export type Scenario = { at: number; name: string; icon: string; run: (w: WorldState) => void; compare?: boolean };

/** Sim time for a calendar moment. Day 0 is Friday 18 Dec 2026. Example: at(3, 18) = Mon 21 Dec, 18:00. */
export const at = (day: number, hour = 0, minute = 0) => day * DAY + hour * 60 + minute;

/** Ready-made experiments. To run one, copy or spread it into SCENARIOS below. */
export const EXAMPLES: Record<string, Scenario[]> = {
  // Does losing work spread unhappiness beyond the people laid off, through families and friends?
  layoffs: [{ at: at(3, 10), name: 'Factory layoffs', icon: '📉', run: (w) => { startEvent(w, 'layoff', { mag: 1.5 }); } }],

  // Social contagion: how far does a false rumour travel, and how much business does the diner lose?
  rumor: [{ at: at(2, 9), name: 'Rumour about the diner', icon: '🗣️', run: (w) => {
    const diner = w.places.find((p) => p.kind === 'diner' && !p.vacantLot);
    startEvent(w, 'rumor', { placeId: diner?.id, label: 'Food-poisoning rumour' });
  } }],

  // Contact hypothesis: do newcomers and locals become friends, or stay in separate circles?
  newcomers: [{ at: at(1, 12), name: '60 newcomer families arrive', icon: '🧳', run: (w) => { addGroup(w, 'newcomers', 60); } }],

  // Isolation versus mood: what does a 36-hour blizzard do to loneliness and stress?
  blizzard: [{ at: at(4, 4), name: 'Blizzard', icon: '🌨️', run: (w) => { startEvent(w, 'snowstorm', { durMin: 36 * 60 }); } }],

  // Diffusion of innovations: who adopts a new product first, and does word of mouth beat advertising?
  product: [{ at: at(2, 8), name: 'New fitness app', icon: '📱', run: (w) => {
    const gym = w.places.find((p) => p.kind === 'gym' && !p.vacantLot);
    addProduct(w, { name: 'StrideUp', icon: '📱', price: 8, appeal: 0.4, quality: 0.7, effect: 'health', media: 0.3, placeId: gym?.id ?? -1 });
  } }],
};

export const SCENARIOS: Scenario[] = [
  // ...EXAMPLES.layoffs,
];
