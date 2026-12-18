import * as T from 'three';
import type { WorldState } from '../sim/types.ts';
import { Crowd, walkingMaterial } from './actors.ts';
import { personGeometry } from './assets.ts';
import { density } from './places.ts';
import { CLOTHES, SKIN, walkShare, type Way } from './streets.ts';

// Sidewalk crowds for the Bronx, Brooklyn, Queens and Staten Island, streamed with the map tiles.
// Manhattan's walkers come from streets.ts (driven by its floor-space activity grid); here each street's crowd is
// set by its borough's real residential density (2020 Census people per square mile, see places.ts), the kind of
// street (main shopping streets busier than side streets) and the hour, so Flatbush Avenue at lunch is busy and a
// Staten Island side street at 3 AM is empty. Visual only: real seconds, no simulation state, no w.rng.

const PEAK = 1 / 2.4;              // walkers per metre of sidewalk, each side, at Midtown's lunchtime peak (as streets.ts)
const BASE = .15;                  // a typical outer-borough block next to Midtown's busiest, at equal density
// by road class: 0 service, 1 residential, 2 main street, 3 highway (no sidewalk), 4 pedestrian street, 5 path
const KIND = [.25, .8, 1.6, 0, 2, .45];
const hash = (n: number) => { const h = Math.sin(n * 127.1 + 311.7) * 43758.5453; return h - Math.floor(h); };

type Walker = { s0: number; v: number; side: number; seen: number; body: number; skin: number; scale: number; shown?: boolean };
type Strip = { cls: number; pts: T.Vector3[]; cum: number[]; L: number; width: number; path: boolean; share: number; seed: number;
  box: [number, number, number, number]; walkers: Walker[]; active: boolean };

export function boroughPeople(scene: T.Scene, w: WorldState, boroughAt: (x: number, z: number) => number) {
  const person = personGeometry(), walking = walkingMaterial();
  const bodies = new Crowd(scene, person.body, 3000, walking), heads = new Crowd(scene, person.head, 3000, walking);
  const tiles = new Map<string, Strip[]>();
  const placed: number[] = [];                                  // x, z of every walker drawn this frame (walk collisions)
  let clock = 0, scan = -1;

  function load(id: string, ways: Way[]) {
    const strips: Strip[] = [];
    for (const { cls, width, pts } of ways) {
      const kind = KIND[cls] ?? 0;
      if (!kind || pts.length < 2) continue;
      const mid = pts[pts.length >> 1], d = density(boroughAt(mid.x, mid.z));
      // Manhattan (code 1) is drawn by streets.ts; New Jersey and the water have no density here
      if (!d || boroughAt(mid.x, mid.z) === 1) continue;
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
      const L = cum[cum.length - 1];
      if (L < 8) continue;
      const box = pts.reduce<[number, number, number, number]>((b, p) => [Math.min(b[0], p.x), Math.max(b[1], p.x), Math.min(b[2], p.z), Math.max(b[3], p.z)],
        [Infinity, -Infinity, Infinity, -Infinity]);
      strips.push({ cls, pts, cum, L, width, path: cls >= 4, share: Math.min(1, BASE * d * kind), seed: mid.x * .37 + mid.z * 1.91,
        box, walkers: [], active: false });
    }
    tiles.set(id, strips);
  }
  function drop(id: string) { tiles.delete(id); }

  /** point s metres along a strip, `side` metres to its right */
  const P = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  function at(k: Strip, s: number, side: number) {
    let i = 1;
    while (i < k.cum.length - 1 && k.cum[i] < s) i++;
    const a = k.pts[i - 1], b = k.pts[i], seg = k.cum[i] - k.cum[i - 1] || 1, f = Math.min(1, Math.max(0, (s - k.cum[i - 1]) / seg));
    P.dx = (b.x - a.x) / seg; P.dz = (b.z - a.z) / seg;
    P.x = a.x + (b.x - a.x) * f - P.dz * side; P.y = a.y + (b.y - a.y) * f; P.z = a.z + (b.z - a.z) * f + P.dx * side;
  }
  function populate(k: Strip) {
    // as many as the busiest hour needs; the hour decides how many of them are out
    const n = Math.round(k.L * PEAK * k.share * (k.path ? Math.max(1, k.width / 4) : 2));
    k.walkers = Array.from({ length: n }, (_, j) => {
      const s = k.seed;
      return { s0: hash(s + j * 1.37) * k.L * 2, v: (hash(s * 7.13 + j) < .5 ? -1 : 1) * (1.15 + hash(j * 3.1 + s) * .45),
        side: k.path ? (hash(j * 5.7 + s) - .5) * Math.max(1, k.width - 1) : (hash(j * 9.1 + s) < .5 ? -1 : 1) * (k.width / 2 + 1.2 + hash(j * 2.3 + s) * 1.6),
        seen: hash(j * 11.3 + s * 1.9), body: CLOTHES[Math.floor(hash(j * 13.7 + s) * CLOTHES.length)],
        skin: SKIN[Math.floor(hash(j * 17.9 + s) * SKIN.length)], scale: .92 + hash(j * 19.3 + s) * .16 };
    });
  }

  /** dt: real seconds (0 while paused); focus and radius: what the camera can see. */
  function draw(dt: number, focus: T.Vector3, radius: number) {
    clock += Math.min(.1, dt);
    bodies.mesh.count = heads.mesh.count = 0; placed.length = 0;
    const show = radius < 2600, RW = Math.min(radius * 1.15, 650), hidden = Math.min(radius * .9, 120);
    const walk$ = walkShare(w.t) * (w.weather.rain > .3 ? .6 : 1);
    const near = (b: Strip['box'], R: number) => Math.max(b[0] - focus.x, 0, focus.x - b[1]) ** 2 + Math.max(b[2] - focus.z, 0, focus.z - b[3]) ** 2 < R * R;
    if (scan < 0 || clock - scan > .5) {
      scan = clock;
      for (const strips of tiles.values()) for (const k of strips) {
        const on = show && near(k.box, RW);
        if (on && !k.active) populate(k);
        if (!on) k.walkers = [];
        k.active = on;
      }
    }
    if (show) for (const strips of tiles.values()) for (const k of strips) {
      if (!k.active) continue;
      for (const p of k.walkers) {
        // up one side, across at the corner, back down the other (paths just turn round), as in streets.ts
        const c = k.path ? 0 : 2 * Math.abs(p.side), loop = 2 * (k.L + c);
        const q = ((p.s0 + Math.abs(p.v) * clock) % loop + loop) % loop;
        let s = q, side = p.side, dir = 1;
        if (q >= k.L && q < k.L + c) { s = k.L; side = p.side * (1 - 2 * (q - k.L) / c); dir = 0; }
        else if (q >= k.L + c && q < 2 * k.L + c) { s = 2 * k.L + c - q; side = -p.side; dir = -1; }
        else if (q >= 2 * k.L + c) { s = 0; side = -p.side * (1 - 2 * (q - 2 * k.L - c) / c); dir = 0; }
        if (p.v < 0) { s = k.L - s; dir = -dir; }
        at(k, s, side);
        // whether they're out changes only where nobody is looking, so no one pops in or out in view
        const out = walk$ > p.seen;
        if (p.shown === undefined || (out !== p.shown && (P.x - focus.x) ** 2 + (P.z - focus.z) ** 2 > hidden * hidden)) p.shown = out;
        if (!p.shown || (P.x - focus.x) ** 2 + (P.z - focus.z) ** 2 > RW * RW) continue;
        const cross = Math.sign(p.side) * (q < 2 * k.L + c ? -1 : 1) * (p.v < 0 ? -1 : 1);
        const angle = dir ? Math.atan2(P.dx * dir, P.dz * dir) : Math.atan2(-P.dz * cross, P.dx * cross);
        bodies.put(P.x, P.y, P.z, angle, p.scale, p.body, p.scale, q * 1.25);
        heads.put(P.x, P.y, P.z, angle, p.scale, p.skin, p.scale, q * 1.25);
        placed.push(P.x, P.z);
      }
    }
    bodies.flush(); heads.flush();
  }
  return {
    load, drop, draw,
    /** the nearest outer-borough street (not a path) within `R` m: a sidewalk point beside it and the street's bearing */
    street(x: number, z: number, R = 300): { x: number; z: number; yaw: number } | undefined {
      let best = R, out: { x: number; z: number; yaw: number } | undefined;
      for (const strips of tiles.values()) for (const k of strips) {
        if (k.cls < 1 || k.cls > 2 || Math.max(k.box[0] - x, 0, x - k.box[1]) > best || Math.max(k.box[2] - z, 0, z - k.box[3]) > best) continue;
        for (let i = 1; i < k.pts.length; i++) {
          const a = k.pts[i - 1], b = k.pts[i], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1, L = Math.sqrt(L2);
          const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2)), px = a.x + dx * t, pz = a.z + dz * t;
          const d = Math.hypot(px - x, pz - z);
          if (d >= best) continue;
          // the sidewalk on the side nearer the point asked about
          const side = ((x - px) * -dz + (z - pz) * dx) >= 0 ? 1 : -1, o = (k.width / 2 + 1.6) * side;
          best = d; out = { x: px - dz / L * o, z: pz + dx / L * o, yaw: Math.atan2(-dx, -dz) };
        }
      }
      return out;
    },
    /** whether a walker at (x, z) would bump into one of these pedestrians */
    personAt(x: number, z: number) {
      for (let i = 0; i < placed.length; i += 2) if ((placed[i] - x) ** 2 + (placed[i + 1] - z) ** 2 < .36) return true;
      return false;
    },
  };
}
