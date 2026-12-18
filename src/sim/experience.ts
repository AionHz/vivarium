// Taquet et al. (2016): low mood favours activities associated with feeling better.
// The learning rate, reward scale and decision weights are model estimates, not study coefficients.
import { clamp } from './rng.ts';
import type { Activity, Person, Rel } from './types.ts';

export function finishExperience(p: Person, t: number) {
  const start = p.experience;
  if (!start) return;
  p.experience = undefined;
  if (t - start.t < 10) return; // ignore brief waits and interrupted trips
  const reward = clamp((p.mood - start.mood) * 5, -1, 1);
  const a = p.learned.activities, places = p.learned.places;
  a[start.act] = (a[start.act] ?? 0) * 0.7 + reward * 0.3;
  if (start.place >= 0) places.set(start.place, (places.get(start.place) ?? 0) * 0.7 + reward * 0.3); // -1: a walk or jog, no place
}

// An encounter supplies its own signal, even when several companions share a room.
export function learnCompanion(r: Rel, valence: number) {
  r.reward = (r.reward ?? 0) * 0.8 + valence * 0.2;
}

export function preference(p: Person, act: Activity, place: number, companion?: Rel) {
  const reward = (p.learned.activities[act] ?? 0) + (p.learned.places.get(place) ?? 0) * 0.6 + (companion?.reward ?? 0);
  return clamp(1 + reward * (0.3 + Math.max(0, -p.mood) * 1.2), 0.25, 2.5);
}
