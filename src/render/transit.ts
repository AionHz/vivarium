// New York's trains where you can see them: the elevated lines (the 1 over 125th Street and in Inwood, the el
// approaches in the Bronx and Queens), the subway tracks across the Manhattan and Williamsburg Bridges, and
// Metro-North on the Park Avenue Viaduct. Tunnel sections are left out because they are underground. Station
// entrances with their green globes sit at their real mapped spots.
//
// Like street life this is visual only: real seconds drive the trains, the hour of day sets the headway, and it
// never touches the simulation's random stream.
import * as T from 'three';
import { minuteOfDay } from '../sim/calendar.ts';
import type { WorldState } from '../sim/types.ts';
import { Crowd, vehiclePaint } from './actors.ts';
import { subwayEntranceGeometry, trainCarGeometry } from './assets.ts';

export interface Track { kind: number; name: string; pts: T.Vector3[] }
export interface TransitInput {
  tracks: Track[];
  entrances: [number, number][];
  onLand(x: number, z: number): boolean;
  /** bearing of the nearest street at a point (radians, three.js y-rotation), or undefined */
  street(x: number, z: number): number | undefined;
}

const STEP = 6;                                          // resample spacing (m)
interface Chain { kind: number; name: string; pts: T.Vector3[]; len: number; dir: number; trains: number[]; timer: number; active: boolean; cars: number; car: number }

export function transit(scene: T.Scene, w: WorldState, input: TransitInput) {
  // ---------------------------------------------------------------- join OSM track pieces into continuous lines
  const key = (p: T.Vector3) => `${Math.round(p.x / 2)},${Math.round(p.z / 2)}`;
  const groups = new Map<string, Track[]>();
  for (const t of input.tracks) if (t.pts.length >= 2) {
    const g = `${t.kind}|${t.name}`; const l = groups.get(g); if (l) l.push(t); else groups.set(g, [t]);
  }
  const chains: Chain[] = [];
  for (const list of groups.values()) {
    const used = new Set<Track>();
    const ends = new Map<string, Track[]>();
    for (const t of list) for (const p of [t.pts[0], t.pts.at(-1)!]) { const k = key(p); const l = ends.get(k); if (l) l.push(t); else ends.set(k, [t]); }
    for (const seed of list) {
      if (used.has(seed)) continue;
      used.add(seed);
      let pts = [...seed.pts];
      for (const forward of [true, false]) {
        for (;;) {
          const tip = forward ? pts.at(-1)! : pts[0];
          const next = (ends.get(key(tip)) ?? []).find(t => !used.has(t));
          if (!next) break;
          used.add(next);
          const n = key(next.pts[0]) === key(tip) ? next.pts : [...next.pts].reverse();
          pts = forward ? [...pts, ...n.slice(1)] : [...[...n].reverse().slice(0, -1), ...pts];
        }
      }
      // resample evenly and smooth the heights so ramps between pieces don't step
      const out: T.Vector3[] = [pts[0].clone()];
      let carry = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], L = a.distanceTo(b);
        let d = STEP - carry;
        while (d <= L) { out.push(a.clone().lerp(b, d / L)); d += STEP; }
        carry = L - (d - STEP);
      }
      if (out.length < 3) continue;
      const ys = out.map(p => p.y);
      out.forEach((p, i) => { let s = 0, n = 0; for (let k = Math.max(0, i - 4); k <= Math.min(out.length - 1, i + 4); k++) { s += ys[k]; n++; } p.y = s / n; });
      const rail = seed.kind === 1, irt = /IRT/.test(seed.name);
      chains.push({ kind: seed.kind, name: seed.name, pts: out, len: (out.length - 1) * STEP, dir: Math.random() < .5 ? 1 : -1,
        trains: [], timer: 0, active: false, cars: rail ? 8 : irt ? 10 : 8, car: rail ? 25.9 : irt ? 15.6 : 18.3 });
    }
  }

  // ---------------------------------------------------------------- structure: el viaducts, ballast, rails
  const pos: number[] = [], nor: number[] = [], colr: number[] = [];
  const c = new T.Color();
  const quad = (a: T.Vector3, b: T.Vector3, cc: T.Vector3, d: T.Vector3, n: T.Vector3, hex: number) => {
    c.setHex(hex);
    for (const p of [a, b, cc, a, cc, d]) { pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); colr.push(c.r, c.g, c.b); }
  };
  const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
  /** a box along a-b: half width hw, from y-offset lo to hi relative to the centreline height */
  const beam = (a: T.Vector3, b: T.Vector3, off: number, hw: number, lo: number, hi: number, hex: number, sides = true) => {
    const d = b.clone().sub(a).setY(0).normalize(), s = V(-d.z, 0, d.x);
    const P = (p: T.Vector3, u: number, y: number) => V(p.x + s.x * (off + u), p.y + y, p.z + s.z * (off + u));
    const up = V(0, 1, 0);
    // top, faced up whichever way the segment runs
    quad(P(a, -hw, hi), P(a, hw, hi), P(b, hw, hi), P(b, -hw, hi), up, hex);
    if (!sides) return;
    for (const u of [-hw, hw]) {
      const n = s.clone().multiplyScalar(Math.sign(u)), A = P(a, u, lo), B = P(b, u, lo), C = P(b, u, hi), D = P(a, u, hi);
      quad(A, B, C, D, n, hex);                                 // windings are fixed below to face n
    }
  };
  const EL = 0x4f5c55, BALLAST = 0x6f665c, TIES = 0x3f3833, RAIL = 0x9a9893;
  for (const ch of chains) {
    let sinceColumn = 99;
    for (let i = 1; i < ch.pts.length; i++) {
      const a = ch.pts[i - 1], b = ch.pts[i], high = Math.min(a.y, b.y) > 3;
      if (high) beam(a, b, 0, 1.7, -1.5, -.1, EL);              // the el's deck girders, NYC dark green
      beam(a, b, 0, 1.4, -.08, .1, high ? TIES : BALLAST, false);
      for (const g of [-.72, .72]) beam(a, b, g, .05, .1, .22, RAIL, false);
      sinceColumn += STEP;
      if (high && sinceColumn >= 15 && input.onLand(b.x, b.z)) {   // steel columns down to the street every ~15 m
        sinceColumn = 0;
        const d = b.clone().sub(a).setY(0).normalize(), n = V(-d.z, 0, d.x);
        for (const u of [-1.5, 1.5]) {
          const p = V(b.x + n.x * u, 0, b.z + n.z * u);
          for (const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
            const e = V(dz * .35, 0, -dx * .35), o = V(dx * .35, 0, dz * .35);
            const A = p.clone().add(o).sub(e), B = p.clone().add(o).add(e);
            quad(A, B, V(B.x, b.y - 1.5, B.z), V(A.x, b.y - 1.5, A.z), V(dx, 0, dz), EL);
          }
        }
      }
    }
  }
  // fix windings once: each triangle must face its stored normal
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const ux = pos[i + 3] - ax, uy = pos[i + 4] - ay, uz = pos[i + 5] - az, vx = pos[i + 6] - ax, vy = pos[i + 7] - ay, vz = pos[i + 8] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nor[i] + ny * nor[i + 1] + nz * nor[i + 2] < 0) for (let k = 0; k < 3; k++) { const t = pos[i + 3 + k]; pos[i + 3 + k] = pos[i + 6 + k]; pos[i + 6 + k] = t; }
  }
  if (pos.length) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(colr, 3));
    const m = new T.Mesh(g, new T.MeshLambertMaterial({ vertexColors: true }));
    m.castShadow = true; m.receiveShadow = true; scene.add(m);
  }

  // ---------------------------------------------------------------- station entrances (static)
  const paint = vehiclePaint();
  const entrances = new Crowd(scene, subwayEntranceGeometry(), Math.max(1, input.entrances.length), paint);
  for (const [x, z] of input.entrances) entrances.put(x, 0, z, input.street(x, z) ?? 0, 1, 0xffffff);
  entrances.flush();

  // ---------------------------------------------------------------- trains
  const subway = new Crowd(scene, trainCarGeometry(), 300, paint), rail = new Crowd(scene, trainCarGeometry(true), 80, paint);
  const at = (ch: Chain, s: number, out: T.Vector3) => {
    const u = Math.max(0, Math.min(ch.len, ch.dir > 0 ? s : ch.len - s)) / STEP, i = Math.min(ch.pts.length - 2, Math.floor(u));
    return out.copy(ch.pts[i]).lerp(ch.pts[i + 1], u - i);
  };
  // headway on one track, in seconds: rush hours, daytime, evening, overnight (MTA timetables, approx.)
  const headway = (ch: Chain) => {
    const h = minuteOfDay(w.t) / 60, rush = (h >= 7 && h < 10) || (h >= 16 && h < 19.5);
    const sub = rush ? 180 : h >= 6 && h < 21 ? 360 : h >= 1 && h < 5 ? 1200 : 600;
    return ch.kind === 1 ? sub * 3.5 : sub;
  };
  const speed = (ch: Chain) => ch.kind === 1 ? 17 : 12;
  const A = new T.Vector3(), B = new T.Vector3();
  let clock = 0, lastScan = -1;
  return {
    lights(d: number) { paint.emissiveIntensity = d * 2.4; },
    draw(dt: number, focus: T.Vector3, radius: number) {
      clock += Math.min(.1, dt);
      const R = Math.min(radius * 1.3, 3500);
      if (clock - lastScan > 1 || lastScan < 0) {
        lastScan = clock;
        for (const ch of chains) {
          let near = false;
          for (let i = 0; i < ch.pts.length; i += 8) if (Math.hypot(ch.pts[i].x - focus.x, ch.pts[i].z - focus.z) < R) { near = true; break; }
          if (near && !ch.active) {                                     // arrive mid-service: trains already on the line
            const train = ch.cars * ch.car, gap = speed(ch) * headway(ch);
            for (let s = Math.random() * gap; s < ch.len + train; s += gap * (.7 + Math.random() * .6)) ch.trains.push(s);
            ch.timer = Math.random() * headway(ch);
          }
          if (!near) ch.trains = [];
          ch.active = near;
        }
      }
      subway.mesh.count = 0; rail.mesh.count = 0;
      for (const ch of chains) {
        if (!ch.active) continue;
        const v = speed(ch), train = ch.cars * ch.car;
        ch.timer -= dt;
        if (ch.timer <= 0) { ch.trains.push(0); ch.timer = headway(ch) * (.7 + Math.random() * .6); }
        ch.trains = ch.trains.map(s => s + v * dt).filter(s => s - train < ch.len);
        const fleet = ch.kind === 1 ? rail : subway;
        for (const s of ch.trains) for (let k = 0; k < ch.cars; k++) {
          const mid = s - (k + .5) * ch.car;
          if (mid < 0 || mid > ch.len) continue;                     // still in (or back in) the tunnel
          at(ch, mid + ch.car * .35, A); at(ch, mid - ch.car * .35, B);
          fleet.put((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2, Math.atan2(A.x - B.x, A.z - B.z), 1, 0xffffff, ch.car / (ch.kind === 1 ? 25.9 : 18.3));
        }
      }
      subway.flush(); rail.flush();
    },
  };
}
