// Headless realism audit: run N days, compare time use with the American Time Use Survey and check invariants.
// Usage: node --experimental-strip-types scripts/audit.ts [days] [people] [skipDays]
// skipDays lets you measure an ordinary week (e.g. 17 → Mon 4 Jan 2027) instead of the holiday week.
import { createWorld, step } from '../src/sim/world.ts';
import { DAY, dow, minuteOfDay } from '../src/sim/calendar.ts';
import type { Activity } from '../src/sim/types.ts';

const days = Number(process.argv[2] ?? 7), people = Number(process.argv[3] ?? 4000), skip = Number(process.argv[4] ?? 0);
const t0 = performance.now();
const w = createWorld(20261218, people);
const build = performance.now() - t0;
const kinds = new Map<string, number>();
for (const p of w.places) if (!p.vacantLot) kinds.set(p.kind, (kinds.get(p.kind) ?? 0) + 1);
const adults = w.people.filter((p) => p.age >= 18);
const employed = adults.filter((p) => p.job).length, remote = adults.filter((p) => p.job?.remote).length;
const seekers = adults.filter((p) => !p.job && (p.unemployedSince === -1000 || p.unemployedSince >= 0)).length;
const dwell = w.places.reduce((s, p) => s + (p.vacantLot ? 0 : p.units), 0);
console.log(`built in ${build.toFixed(0)} ms · ${w.people.length} people · ${dwell} dwellings · ${w.places.length} places · ${w.roads.length} roads · ${w.animals.length} animals`);
console.log('places:', [...kinds].map(([k, n]) => `${k} ${n}`).join(', '));
console.log(`adults ${adults.length} · employed ${employed} (${((employed / adults.length) * 100).toFixed(0)}%, remote ${remote}) · job seekers ${seekers} (unemployment ${((seekers / (employed + seekers)) * 100).toFixed(1)}%)`);
const kids = w.people.filter((p) => p.school);
console.log(`school kids ${kids.length}, without a school ${kids.filter((p) => p.schoolId < 0).length}`);
const deg = w.people.map((p) => p.rels.size).sort((a, b) => a - b);
console.log(`ties per person: median ${deg[deg.length >> 1]}, p90 ${deg[Math.floor(deg.length * 0.9)]}, max ${deg.at(-1)}`);

// minutes per activity per person-day, weekday vs weekend, ages 15+ (the ATUS population)
type Acc = Record<string, number>;
const wk: Acc = {}, we: Acc = {};
let wkDays = 0, weDays = 0, nan = 0, stuck = 0, workMin = 0, workDaysPP = 0;
const workedToday = new Set<number>();
const snap: Record<string, Acc> = {};
const startDay = Math.floor(w.t / DAY) + 1 + skip;
const lastPos = new Map<number, number>();
const startT = w.t, ts = performance.now();
while (w.t < (startDay + days) * DAY) {
  step(w);
  if (w.t >= (startDay + days) * DAY) break; // the measured window is [start, end)
  if (w.t < startDay * DAY) continue;
  const d = dow(w.t), weekend = d === 0 || d === 6, acc = weekend ? we : wk;
  const m = minuteOfDay(w.t);
  for (const p of w.people) if (p.activity === 'work' && p.job && p.mode === 'at') { workMin++; workedToday.add(p.id); }
  if (m === 1439) { if (weekend) weDays++; else wkDays++; workDaysPP += workedToday.size; workedToday.clear(); }
  for (const p of w.people) if (p.age >= 15 && p.alive) {
    const k = p.activity === 'work' && !p.job ? 'search' : p.activity;
    acc[k] = (acc[k] ?? 0) + 1;
  }
  if (m === 180 || m === 600 || m === 1140) {
    const key = `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]} ${String(m / 60).padStart(2, '0')}:00`;
    const a: Acc = {};
    for (const p of w.people) a[p.activity] = (a[p.activity] ?? 0) + 1;
    snap[key] = a;
  }
  if (m === 0) for (const p of w.people) {
    if (!Number.isFinite(p.x + p.z + p.money + p.mood)) nan++;
    if (p.mode === 'travel') { const k = Math.round(p.pathPos); if (lastPos.get(p.id) === k) stuck++; lastPos.set(p.id, k); }
  }
}
const run = performance.now() - ts;
const n15 = w.people.filter((p) => p.age >= 15).length;
const hrs = (acc: Acc, k: (Activity | 'search')[], nd: number) => k.reduce((s, a) => s + (acc[a] ?? 0), 0) / 60 / n15 / Math.max(1, nd);
const row = (label: string, k: (Activity | 'search')[], atusWk: string, atusWe: string) =>
  console.log(`${label.padEnd(18)} wkday ${hrs(wk, k, wkDays).toFixed(2).padStart(5)} h (ATUS ${atusWk.padEnd(4)})  wkend ${hrs(we, k, weDays).toFixed(2).padStart(5)} h (ATUS ${atusWe})`);
console.log(`\nmeasured ${days} days, including warm-up ran ${((w.t - startT) / DAY).toFixed(2)} days in ${(run / 1000).toFixed(1)} s (${(run / (w.t - startT)).toFixed(2)} ms per sim-minute) · weekdays ${wkDays} · weekend days ${weDays}`);
console.log('— time use, everyone 15+ (ATUS averages) —');
row('sleep', ['sleep'], '8.76', '9.68');
row('work', ['work'], '3.6', '1.2');
row('job search', ['search'], '-', '-');
row('school (no college)', ['school'], '0.9', '0.1');
row('socializing', ['socialize', 'visit', 'date', 'event', 'chat'], '0.44', '0.92');
row('home/chores/TV', ['home'], '~8', '~9');
row('eating', ['eat', 'eatout'], '1.1', '1.2');
row('shopping', ['shop'], '0.5', '0.7');
row('exercise', ['exercise'], '0.3', '0.4');
row('religious', ['worship'], '0.1', '0.3');
row('walks/play', ['stroll', 'walkdog', 'play'], '-', '-');
console.log(`hours worked on days worked, all employed: ${(workMin / 60 / Math.max(1, workDaysPP)).toFixed(2)} (BLS ATUS 2025 Table 4: 8.02; full-time 8.45)`);
console.log('\n— who is doing what (everyone) —');
for (const [k, a] of Object.entries(snap).slice(-9)) console.log(k.padEnd(10), Object.entries(a).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([x, n]) => `${x} ${n}`).join(' · '));
const S = w.samples.at(-1)!;
console.log(`\nmood ${S.mood.toFixed(2)} · stress ${S.stress.toFixed(2)} · lonely ${(S.lonely * 100).toFixed(0)}% · avg adult money $${S.money.toFixed(0)} · sick ${(S.sick * 100).toFixed(1)}%`);
const balances = new Map<number, number>();
for (const p of adults) balances.set(p.household, (balances.get(p.household) ?? 0) + p.money);
const unsupported = adults.filter(p => p.money < 0 && balances.get(p.household)! > 0).length;
const broke = adults.filter((p) => p.money < 0).length;
console.log(`adults in debt ${broke} (${((broke / adults.length) * 100).toFixed(0)}%) · debt with positive household balance ${unsupported} · couples formed ${w.counters.couples} · dates ${w.counters.dates} · feed items ${w.feed.length}`);
const hhs = new Set(w.people.filter((p) => p.alive).map((p) => p.household));
const pantryEmpty = [...hhs].filter((h) => (w.pantry[h] ?? 0) < 0.05).length;
console.log(`empty pantries ${pantryEmpty}/${hhs.size} households · NaN ${nan} · travellers stalled between midnight checks ${stuck}`);

const c = w.counters;
console.log(`since start: ${c.introductions} introductions · ${c.reunions} repeat trios · ${c.quits} quits · ${c.expansions} new slots · ${c.hires} hires (${c.referrals} referred)`);
