import * as T from 'three';
import type { WorldState } from '../sim/types.ts';
import { carColor, Crowd, vehiclePaint } from './actors.ts';
import { carGeometry } from './assets.ts';
import { carFootprint, trafficShare, type Way } from './streets.ts';

type Car = { s: number; speed: number; color: number; tick: number; entryX?: number; entryZ?: number };
type Node = { exits: Lane[]; degree: number };
type Lane = {
  a: T.Vector3; b: T.Vector3; from: Node; to: Node; dx: number; dz: number; length: number;
  offset: number; forward: boolean; cls: number; seed: number; cars: Car[]; active: boolean; curb: number;
};
const hash = (n: number) => { const h = Math.sin(n * 127.1 + 311.7) * 43758.5453; return h - Math.floor(h); };
const key = (p: T.Vector3) => p.x * 100000 + p.z;
const speed = [0, 8, 11, 19];

export function boroughTraffic(scene: T.Scene, w: WorldState) {
  const paint = vehiclePaint(), body = carGeometry(), fleet = new Crowd(scene, body, 384, paint);
  // Hundreds of curbside cars can be in range. Keep the same silhouette and lamps at distance,
  // skipping subpixel wheel, trim and mirror triangles from the non-indexed vehicle batch.
  const simple = body.clone(), indices: number[] = [];
  const pos = body.getAttribute('position'), lamps = body.getAttribute('lampColor');
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    if (lamps.getX(i) || b.sub(a).cross(c.sub(a)).lengthSq() > .04) indices.push(i, i + 1, i + 2);
  }
  simple.setIndex(indices);
  const far = new Crowd(scene, simple, 2048, paint);
  const detail = (d2: number) => d2 < 140 ** 2 ? fleet : far;
  const tiles = new Map<string, Lane[]>(), nodes = new Map<number, Node>();
  const node = (p: T.Vector3) => {
    let n = nodes.get(key(p));
    if (!n) nodes.set(key(p), n = { exits: [], degree: 0 });
    return n;
  };
  let active: Lane[] = [], clock = 0, scan = -1, tick = 0;
  // Use the city's decoded geometry, including ramp heights. Shared nodes connect across tile seams.
  function load(id: string, ways: Way[]) {
    const lanes: Lane[] = [];
    for (const { cls, pts, width, oneway } of ways) {
      if (cls < 1 || cls > 3) continue;
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1], q = pts[i], length = Math.hypot(p.x - q.x, p.z - q.z);
        if (length < .1) continue;
        node(p).degree++; node(q).degree++;
        for (let j = 0; j < (oneway ? 1 : 2); j++) {
          const a = j ? q : p, b = j ? p : q, from = node(a), to = node(b);
          const dx = (b.x - a.x) / length, dz = (b.z - a.z) / length;
          const offset = oneway ? (cls === 1 ? 0 : Math.max(0, (Math.round((width - 1.4) / 3.4) - 1) * 1.7))
            : Math.min(1.65, width / 4);
          const curb = !j && cls === 1 && width / 2 - offset >= 3.65 && Math.max(a.y, b.y) < .5 ? width / 2 - 1.2 : 0;
          const lane = { a, b, from, to, dx, dz, length, offset, forward: j === 0, cls, seed: key(a) + key(b) * .013,
            cars: [], active: false, curb: oneway ? -curb : curb };
          from.exits.push(lane); lanes.push(lane);
        }
      }
    }
    tiles.set(id, lanes); scan = -1;
  }
  function drop(id: string) {
    for (const l of tiles.get(id) ?? []) {
      l.active = false;
      l.from.exits.splice(l.from.exits.indexOf(l), 1);
      if (l.forward) {
        if (!--l.from.degree) nodes.delete(key(l.a));
        if (!--l.to.degree) nodes.delete(key(l.b));
      }
    }
    tiles.delete(id); scan = -1;
  }
  function next(l: Lane) {
    let best: Lane | undefined, dot = -1;
    for (const e of l.to.exits) {
      const d = e.dx * l.dx + e.dz * l.dz;
      if (e.active && e.to !== l.from && d > dot && Math.abs(e.a.y - l.b.y) < 1) { best = e; dot = d; }
    }
    return best;
  }
  function draw(dt: number, focus: T.Vector3, radius: number) {
    dt = Math.min(dt, .1); clock += dt; tick++;
    fleet.mesh.count = far.mesh.count = 0;
    const R = Math.min(850, radius * 1.2), visible = Math.min(120, radius * .9);
    const distance = (l: Lane, s: number) => (l.a.x + l.dx * s - focus.x) ** 2 + (l.a.z + l.dz * s - focus.z) ** 2;
    if (scan < 0 || clock - scan > .5) {
      active = []; scan = clock;
      const share = trafficShare(w.t);
      for (const lanes of tiles.values()) for (const l of lanes) {
        const on = radius < 2600 && distance(l, l.length / 2) < (R + l.length / 2 + 60) ** 2;
        if (!on) { l.active = false; l.cars.length = 0; continue; }
        active.push(l);
        const rate = share / (l.cls === 1 ? 95 : l.cls === 2 ? 40 : 32);
        if (!l.active) {
          for (let s = l.length - 5 - hash(l.seed) * 9; s > 5; s -= 11)
            if (hash(l.seed + s) < rate * 11) l.cars.push({ s, speed: speed[l.cls] * .6, color: carColor(l.seed + s), tick });
          l.active = true;
        } else if (l.cars.length > l.length * rate * 1.6 + 1 && distance(l, l.cars[0].s) > visible ** 2) {
          l.cars.shift();
        } else if (l.length > 25 && distance(l, 0) > visible ** 2 && (l.cars.at(-1)?.s ?? Infinity) > 18 &&
            l.cars.length < l.length * rate && hash(l.seed + tick) < rate * speed[l.cls] * .5) {
          l.cars.push({ s: 0, speed: 4, color: carColor(l.seed + tick), tick });
        }
      }
    }
    for (const l of active) {
      if (!l.cars.length || !dt) continue;
      const out = next(l), junction = l.to.degree > 2 && l.cls !== 3;
      // Opposing approaches share a phase. Leave two seconds clear between crossing streams.
      const phase = (clock + Math.abs(key(l.b) % 73)) % 72;
      const red = Math.abs(l.dx) > Math.abs(l.dz) ? phase >= 34 : phase < 36 || phase >= 70;
      let leader = l.length + (out?.cars.at(-1)?.s ?? Infinity);
      if (!out && distance(l, l.length) <= visible ** 2) leader = l.length + 3;
      for (const c of l.cars) {
        if (c.tick !== tick) {
          const gap = Math.min(leader - c.s - 6.5, junction && red && c.s < l.length - 8 ? l.length - 10 - c.s : Infinity);
          const target = Math.min(speed[l.cls], Math.sqrt(5 * Math.max(0, gap)));
          c.speed = Math.max(0, Math.min(c.speed + dt * 1.8, Math.max(c.speed - dt * 6, target)));
          c.s += Math.max(0, Math.min(c.speed * dt, gap)); c.tick = tick;
        }
        leader = c.s;
      }
      const first = l.cars[0];
      if (first.s >= l.length) {
        l.cars.shift(); first.s -= l.length;
        if (out && distance(l, l.length) < R * R) {
          // Keep the same world position when a bend changes the right-hand normal.
          first.entryX = out.dz * out.offset - l.dz * l.offset;
          first.entryZ = l.dx * l.offset - out.dx * out.offset;
          out.cars.push(first);
        }
      }
    }
    for (const l of active) {
      const { a, b, dx, dz, length, curb } = l, angle = Math.atan2(dx, dz);
      for (const c of l.cars) {
        const d2 = distance(l, c.s);
        if (d2 > R * R) continue;
        const blend = 1 - T.MathUtils.smoothstep(c.s, 0, Math.min(8, length));
        detail(d2).put(a.x + dx * c.s - dz * l.offset + (c.entryX ?? 0) * blend, a.y + (b.y - a.y) * c.s / length,
          a.z + dz * c.s + dx * l.offset + (c.entryZ ?? 0) * blend, angle, 1, c.color);
      }
      if (curb) for (let s = 13; s < length - 13; s += 6.4) for (const side of [-1, 1]) {
        const d2 = distance(l, s);
        if (d2 > R * R || hash(l.seed + s + side) < .28) continue;
        const off = Math.abs(curb) * side;
        detail(d2).put(a.x + dx * s - dz * off, a.y, a.z + dz * s + dx * off,
          angle + (curb > 0 && side < 0 ? Math.PI : 0), 1, carColor(l.seed + s * 13 + side));
      }
    }
    fleet.flush(); far.flush();
  }
  return { load, drop, draw, carAt: (x: number, z: number) => carFootprint(fleet, x, z) || carFootprint(far, x, z),
    headlights: (power: number) => { paint.emissiveIntensity = power * 2.4; } };
}
