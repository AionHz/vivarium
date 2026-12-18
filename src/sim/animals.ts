// Animals: pets follow owners on walks, cats roam yards, deer graze at dawn/dusk and flee people,
// squirrels dart in the park, birds circle, farm animals graze. They are ambient life; none of them drives the research.
import { minuteOfDay, sun } from './calendar.ts';
import { chance, range } from './rng.ts';
import type { Animal, Person, WorldState } from './types.ts';

const SPEED: Record<string, number> = { dog: 90, cat: 40, deer: 70, squirrel: 60, bird: 500, horse: 30, cow: 12 };
const FLEE: Record<string, number> = { deer: 30, squirrel: 7, bird: 5, cat: 4 };

// pedestrians bucketed into 16 m cells once per tick (animals only react to people on foot nearby)
const CELL = 16;
let grid = new Map<number, Person[]>();
const cellKey = (x: number, z: number) => Math.floor(x / CELL) * 8192 + Math.floor(z / CELL);
function buildGrid(w: WorldState) {
  grid = new Map();
  for (const p of w.people) {
    if (!p.alive || !visibleOutside(p)) continue;
    const k = cellKey(p.x, p.z);
    let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(p);
  }
}
function nearestPerson(x: number, z: number, r: number): Person | null {
  let best: Person | null = null, bd = r * r;
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), n = Math.ceil(r / CELL);
  for (let i = cx - n; i <= cx + n; i++) for (let j = cz - n; j <= cz + n; j++) {
    const a = grid.get(i * 8192 + j); if (!a) continue;
    for (const p of a) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = p; } }
  }
  return best;
}
const visibleOutside = (p: Person) => p.mode === 'travel' && !p.driving;

function wander(w: WorldState, a: Animal, radius: number) {
  const ang = range(w.ambientRng, 0, Math.PI * 2), r = Math.sqrt(range(w.ambientRng, 0, 1)) * radius;
  a.tx = a.home.x + Math.cos(ang) * r; a.tz = a.home.z + Math.sin(ang) * r;
  // land animals stay out of the river: keep the target on the animal's own bank
  const rv = w.river, half = rv.w / 2 + 4;
  if (a.kind !== 'bird' && Math.abs(a.tx - rv.x) < half && a.tz > rv.z0 && a.tz < rv.z1) a.tx = rv.x + (a.x < rv.x ? -half : half);
  a.state = 'move';
}

function moveTo(a: Animal, speed: number) {
  const dx = a.tx - a.x, dz = a.tz - a.z, d = Math.hypot(dx, dz);
  if (d < 0.5) { a.state = a.state === 'flee' ? 'idle' : a.state === 'follow' ? 'follow' : 'idle'; a.speed = 0; return true; }
  const s = Math.min(d, speed);
  a.x += (dx / d) * s; a.z += (dz / d) * s; a.heading = Math.atan2(dx, dz); a.speed = speed;
  return false;
}

export function animalsTick(w: WorldState) {
  const m = minuteOfDay(w.t), el = sun(w.t).elev;
  const twilight = el > -8 && el < 10;
  buildGrid(w);
  for (const a of w.animals) {
    if (a.state === 'gone') continue;
    if (a.owner >= 0 && a.kind !== 'dog' && a.indoor) { a.state = 'inside'; continue; }
    const base = SPEED[a.kind] ?? 30;
    // flee from nearby walkers
    const fr = FLEE[a.kind];
    if (fr && a.state !== 'flee') {
      const p = nearestPerson(a.x, a.z, fr);
      if (p) {
        const dx = a.x - p.x, dz = a.z - p.z, d = Math.hypot(dx, dz) || 1;
        a.tx = a.x + (dx / d) * fr * 1.8; a.tz = a.z + (dz / d) * fr * 1.8; a.state = 'flee';
        const rv = w.river, half = rv.w / 2 + 4;
        if (a.kind !== 'bird' && Math.abs(a.tx - rv.x) < half && a.tz > rv.z0 && a.tz < rv.z1) a.tx = rv.x + (a.x < rv.x ? -half : half);
      }
    }
    if (a.state === 'flee') { moveTo(a, base * 1.8); continue; }
    switch (a.kind) {
      case 'dog': {
        const o = w.people[a.owner];
        if (o && o.alive && o.activity === 'walkdog' && o.mode === 'travel') {
          a.state = 'follow';
          a.tx = o.x + Math.sin(o.heading + 1.2) * 1.4; a.tz = o.z + Math.cos(o.heading + 1.2) * 1.4;
          moveTo(a, base * 1.5);
        } else {
          // between walks a dog is indoors; a house dog is let into the yard by day while someone is home
          const out = !a.indoor && el > 0 && !!o && o.alive && o.mode === 'at' && o.placeId === o.home;
          if (a.state === 'follow') { a.state = 'move'; a.tx = a.home.x; a.tz = a.home.z; }
          if (a.state === 'inside') { if (!out) break; a.state = 'idle'; a.x = a.home.x; a.z = a.home.z; }
          if (a.state === 'idle' && !out) { a.state = 'inside'; a.x = a.home.x; a.z = a.home.z; break; }
          if (a.state === 'idle' && chance(w.ambientRng, 0.03)) wander(w, a, 5);
          moveTo(a, a.state === 'move' && !out ? base : base * 0.3);
        }
        break;
      }
      case 'cat':
        if (a.state === 'idle' && chance(w.ambientRng, m > 1200 || m < 360 ? 0.05 : 0.015)) wander(w, a, 5); // around its own yard, not out in the road
        moveTo(a, base * 0.4);
        break;
      case 'deer': {
        // venture to the woods' edge at dawn/dusk, deeper in by day
        if (a.state === 'idle' && chance(w.ambientRng, 0.02)) {
          wander(w, a, 45);
          if (twilight) { const f = w.fields; a.tx = (a.tx + f.x) / 2; a.tz = (a.tz + f.z + f.d / 2) / 2; }
          const wd = w.woods; // stay in the woods (its town-side edge at dusk)
          a.tx = Math.max(wd.x - wd.w / 2, Math.min(wd.x + wd.w / 2, a.tx)); a.tz = Math.max(wd.z - wd.d / 2, Math.min(wd.z + wd.d / 2, a.tz));
          const rv = w.river, half = rv.w / 2 + 4;
          if (Math.abs(a.tx - rv.x) < half && a.tz > rv.z0 && a.tz < rv.z1) a.tx = rv.x + (a.x < rv.x ? -half : half);
        }
        moveTo(a, base * 0.2);
        break;
      }
      case 'squirrel':
        if (a.state === 'idle' && chance(w.ambientRng, el > 0 ? 0.12 : 0.01)) wander(w, a, 35);
        moveTo(a, base * 0.5);
        break;
      case 'bird': {
        if (a.state === 'idle' && chance(w.ambientRng, 0.08)) { const b = w.bounds; a.tx = range(w.ambientRng, b.minX + 150, b.maxX - 150); a.tz = range(w.ambientRng, b.minZ + 150, b.maxZ - 150); a.state = 'move'; }
        moveTo(a, base * 0.25);
        break;
      }
      case 'horse': case 'cow':
        if (a.state === 'idle' && chance(w.ambientRng, 0.01)) wander(w, a, 30);
        moveTo(a, base * 0.3);
        break;
    }
  }
}
