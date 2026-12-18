// One decision per person, with the same random draws, circumstances and learned history.
// Reset the small set of people a decision can send out (invitees and dependants) between trials.
import { createWorld, step } from '../src/sim/world.ts';
import { decide, householdOf } from '../src/sim/brain.ts';
import { makeRng } from '../src/sim/rng.ts';
import { DAY } from '../src/sim/calendar.ts';

const w = createWorld(20261218, 4000);
while (w.t < 8 * DAY + 14 * 60) step(w);
// Freeze unfinished stays too, so an invitation during a trial cannot teach the next trial.
for (const q of w.people) q.experience = undefined;
let n = 0, changed = 0, activity = 0;
for (const p of w.people) {
  if (p.age < 18 || p.mode !== 'at' || p.activity !== 'home' || p.placeId !== p.home || w.appts.some(a => !a.done && a.people.includes(p.id))) continue;
  const people = new Set([...householdOf(w, p.household), ...Array.from(p.rels.keys(), id => w.people[id])]);
  const before = [...people].map(q => ({ ...q }));
  const choose = (mood: number) => {
    w.rng = makeRng(8000 + p.id);
    p.mood = mood;
    decide(w, p);
    const out = { act: p.activity, place: p.placeId, free: p.why?.t === w.t && p.why.kind === 'choice' };
    for (const q of before) Object.assign(w.people[q.id], q);
    return out;
  };
  const low = choose(-0.8), high = choose(0.8);
  if (!low.free || !high.free) continue;
  n++;
  if (low.act !== high.act) activity++;
  if (low.act !== high.act || low.place !== high.place) changed++;
}
console.log({ n, changed, activity });
