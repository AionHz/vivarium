import * as T from 'three';
import { landmarks, replacesLandmark } from './landmarks.ts';
import { foliage, minuteOfDay } from '../sim/calendar.ts';
import type { Place, Weather, WorldState } from '../sim/types.ts';
import { waterTowerGeometry } from './assets.ts';
import { streetNames } from './streetNames.ts';
import { signAtlas, SIGN_ASPECT } from './signs.ts';
import { boroughTraffic } from './boroughtraffic.ts';
import { boroughPeople } from './boroughpeople.ts';
import type { StreetInput, Way } from './streets.ts';
import type { TransitInput } from './transit.ts';

// Real-map regions (Manhattan first). Draws what scripts/map/manhattan.py extracted from OpenStreetMap:
// the shoreline, parks, water, every street at its mapped width, and every building footprint extruded to its
// mapped height. Facades are drawn in the shader as window grids whose rhythm follows the building's style
// (tenement brick, glass curtain wall, pre-war limestone, modern concrete, loft, brownstone, civic), so a block
// reads like the real one from above without a model per building. Visual only: never touches w.rng.

export interface CityMap {
  origin: [number, number]; q: number; attribution: string;
  land: [number, number[][]][];
  water: [number, number[][]][];
  green: [string, number[][]][];
  roads: [number, number, number, number, number[]][];
  /** style, base, top, wall colour, roof colour, rings, roof: 0 flat or [1 pointed | 2 dome | 3 skillion, roof height, downhill bearing or -1] */
  buildings: [number, number, number, number, number, number[][], (0 | [number, number, number])?][];
  labels: [string, number, number, string][];
  names: string[];
  /** kind (0 subway, 1 rail), flags (1 bridge/viaduct, 2 cutting/embankment, layer << 2), name, points: open-air track only */
  rails?: [number, number, number, number[]][];
  entrances?: [number, number][];
  /** storefront signs: x, z, facing (three.js y-rotation), width, trade (0 grocery … 9 salon) */
  shops?: [number, number, number, number, number][];
}

type Ring = T.Vector2[];
/** Hand-traced Hudson / Upper Bay shore of New Jersey, Bayonne to Englewood Cliffs (lat, lon), closed inland. */
const NEW_JERSEY: [number, number][] = [
  [40.648, -74.30], [40.648, -74.09], [40.652, -74.070], [40.670, -74.065], [40.690, -74.055], [40.705, -74.045],
  [40.716, -74.033], [40.728, -74.030], [40.737, -74.027], [40.750, -74.023], [40.760, -74.020], [40.775, -74.010],
  [40.790, -73.998], [40.810, -73.985], [40.830, -73.973], [40.851, -73.962], [40.870, -73.948], [40.890, -73.938],
  [40.910, -73.930], [40.920, -73.927], [40.920, -74.30],
];
const unpack = (flat: number[], q: number): Ring => {
  const out: Ring = [];
  let x = 0, z = 0;
  for (let i = 0; i < flat.length; i += 2) { x += flat[i]; z += flat[i + 1]; out.push(new T.Vector2(x * q, z * q)); }
  return out;
};
const area = (r: Ring) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], n = r[(i + 1) % r.length]; a += p.x * n.y - n.x * p.y; } return a / 2; };
const hash = (n: number) => { let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function inside(x: number, z: number, r: Ring) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a.y > z) !== (b.y > z) && x < a.x + (z - a.y) * (b.x - a.x) / (b.y - a.y)) c = !c;
  }
  return c;
}
const inPolygon = (x: number, z: number, rings: Ring[]) => inside(x, z, rings[0]) && (rings.length === 1 || !rings.slice(1).some(h => inside(x, z, h)));
const bbox = (r: Ring) => { const b = [Infinity, -Infinity, Infinity, -Infinity]; for (const p of r) { b[0] = Math.min(b[0], p.x); b[1] = Math.max(b[1], p.x); b[2] = Math.min(b[2], p.y); b[3] = Math.max(b[3], p.y); } return b; };

// Index ground-level obstacles by their actual extent, including footprints that straddle
// a tile boundary. The 4 m occupancy samples used for vegetation are too coarse for a camera.
class WalkGrid {
  private polygons = new Map<number, Ring[][]>();
  private trunks = new Map<number, number[]>();
  add(rings: Ring[], b = bbox(rings[0])) {
    for (let i = Math.floor(b[0]/32); i <= Math.floor(b[1]/32); i++)
      for (let j = Math.floor(b[2]/32); j <= Math.floor(b[3]/32); j++) {
        const key = i*4096+j, list = this.polygons.get(key);
        if (list) list.push(rings); else this.polygons.set(key, [rings]);
      }
  }
  trees(data: number[]) {
    for (let k = 0; k < data.length; k += 4) {
      const x = data[k], z = data[k+1], r = .36*data[k+2] + .3;
      for (let i = Math.floor((x-r)/32); i <= Math.floor((x+r)/32); i++)
        for (let j = Math.floor((z-r)/32); j <= Math.floor((z+r)/32); j++) {
          const key = i*4096+j, list = this.trunks.get(key);
          if (list) list.push(x,z,r*r); else this.trunks.set(key, [x,z,r*r]);
        }
    }
  }
  has(x: number, z: number) {
    const key = Math.floor(x/32)*4096 + Math.floor(z/32);
    const trees = this.trunks.get(key);
    if (trees) for (let i = 0; i < trees.length; i += 3)
      if ((x-trees[i])**2 + (z-trees[i+1])**2 < trees[i+2]) return true;
    return this.polygons.get(key)?.some(r => inPolygon(x,z,r)) ?? false;
  }
}

/** Growable vertex soup for one chunk: position, normal, colour, plus a free vec3 for the shader. */
class Soup {
  p: number[] = []; n: number[] = []; c: number[] = []; f: number[] = []; i: number[] = [];
  get count() { return this.p.length / 3; }
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, col: T.Color, f0 = 0, f1 = 0, f2 = 0) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(col.r, col.g, col.b); this.f.push(f0, f1, f2);
    return this.p.length / 3 - 1;
  }
  geometry() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(this.c, 3));
    g.setAttribute('facade', new T.Float32BufferAttribute(this.f, 3));
    const count = this.p.length / 3;
    g.setIndex(count > 65535 ? new T.Uint32BufferAttribute(this.i, 1) : new T.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
// Streamed buildings dominate the vertex count. Write their attributes directly into a GPU-ready
// interleaved buffer instead of growing four JS arrays and copying them again for every tile.
class TileBuildings extends Soup {
  private data: Float32Array;
  private size = 0;
  private bounds = new T.Box3();
  constructor(count: number) { super(); this.data = new Float32Array(Math.max(256, count * 31) * 12); }
  override get count() { return this.size; }
  override vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, col: T.Color, u = 0, style = 0, seed = 0) {
    const i = this.size * 12;
    if (i === this.data.length) {
      const larger = new Float32Array(Math.ceil(this.size * 1.4) * 12);
      larger.set(this.data); this.data = larger;
    }
    const d = this.data;
    d[i] = x; d[i+1] = y; d[i+2] = z; d[i+3] = nx; d[i+4] = ny; d[i+5] = nz;
    d[i+6] = col.r; d[i+7] = col.g; d[i+8] = col.b; d[i+9] = u; d[i+10] = style; d[i+11] = seed;
    const { min, max } = this.bounds;
    min.x = Math.min(min.x, x); min.y = Math.min(min.y, y); min.z = Math.min(min.z, z);
    max.x = Math.max(max.x, x); max.y = Math.max(max.y, y); max.z = Math.max(max.z, z);
    return this.size++;
  }
  override geometry() {
    const g = new T.BufferGeometry(), buffer = new T.InterleavedBuffer(this.data.subarray(0, this.size * 12), 12);
    for (const [i, name] of ['position', 'normal', 'color', 'facade'].entries())
      g.setAttribute(name, new T.InterleavedBufferAttribute(buffer, 3, i * 3));
    g.setIndex(this.size > 65535 ? new T.Uint32BufferAttribute(this.i, 1) : new T.Uint16BufferAttribute(this.i, 1));
    g.boundingBox = this.bounds; g.boundingSphere = this.bounds.getBoundingSphere(new T.Sphere());
    return g;
  }
}

// Outer-borough style ids in the facade shader. Street-facing walls add 10.
const ROW = 11, FRAME = 12, WALKUP = 13, SLAB = 14, SHOP = 15, SHED = 16;
const BLOCK_COLOURS = [
  [0x754a39, 0x865342, 0x905742, 0x986752, 0x865b49], // sandstone and pressed brick
  [0xb7b9ad, 0xb4bfc1, 0xd3ccba, 0xc8b9a3, 0xa1aeae], // clapboard
  [0x8d4935, 0x9d5940, 0xac6c4a, 0xb68059, 0xb29169],
  [0x894331, 0x995039, 0xa45f40, 0xa66949],
  [0x90604c, 0xa27759, 0xac9276, 0x91816c],
  [0x978c7e, 0x99897a, 0xa99e90, 0x938f87],
];
const SHINGLE = [0x45494b, 0x555458, 0x645d55, 0x56585a];
const MEMBRANE = [0x565453, 0x646262, 0x777572, 0x858481, 0xaaa9a4];

type Frontage = { a: T.Vector2; b: T.Vector2; width: number; main: boolean; block: number };
/** Index street segments once. The same segment gives neighbouring lots a common palette and roof vocabulary. */
function frontages(roads: { cls: number; width: number; bridge: boolean; pts: Ring }[], ground: Soup) {
  const grid = new Map<number, Frontage[]>(), concrete = new T.Color(0xb8b5ad);
  for (const { cls, width, bridge, pts } of roads) {
    if (bridge || cls < 1 || cls > 2) continue;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], length = a.distanceTo(b);
      if (!length) continue;
      const dx = (b.x - a.x) / length, dz = (b.y - a.y) / length, half = width / 2;
      const road = { a, b, width: half, main: cls === 2, block: hash(a.x * 7919 ^ a.y) };
      for (let x = Math.floor((Math.min(a.x, b.x) - 40) / 40); x <= Math.floor((Math.max(a.x, b.x) + 40) / 40); x++)
        for (let z = Math.floor((Math.min(a.y, b.y) - 40) / 40); z <= Math.floor((Math.max(a.y, b.y) + 40) / 40); z++) {
          const key = x * 4096 + z;
          let list = grid.get(key);
          if (!list) grid.set(key, list = []);
          list.push(road);
        }
      // Below every road surface, above grass. Cross streets cut the ribbons without covering their markings.
      const wide = cls === 2 ? 3.8 : 2.65;
      for (const side of [-1, 1]) {
        const v = ground.count;
        for (const end of [0, 1]) for (const off of [0, wide]) {
          const along = end ? length + 1.4 : -1.4, across = (half + off) * side;
          ground.vert(a.x + dx * along - dz * across, .073, a.y + dz * along + dx * across, 0, 1, 0, concrete, off, 3);
        }
        if (side > 0) ground.i.push(v, v+1, v+3, v, v+3, v+2);
        else ground.i.push(v, v+3, v+1, v, v+2, v+3);
      }
    }
  }
  return (x: number, z: number) => {
    const list = grid.get(Math.floor(x / 40) * 4096 + Math.floor(z / 40));
    let distance = 40, rx = 0, rz = 0, main = false, block = hash(Math.floor(x / 100) * 7919 ^ Math.floor(z / 100));
    if (list) for (const {a, b, width, main: arterial, block: seed} of list) {
      const dx = b.x - a.x, dz = b.y - a.y;
      const t = T.MathUtils.clamp(((x - a.x) * dx + (z - a.y) * dz) / (dx * dx + dz * dz), 0, 1);
      const vx = a.x + dx * t - x, vz = a.y + dz * t - z, d = Math.sqrt(vx * vx + vz * vz);
      if (d > 0 && d - width < distance) { distance = d - width; rx = vx / d; rz = vz / d; main = arterial; block = seed; }
    }
    return { distance, rx, rz, main, block };
  };
}

// A hipped roof has a ridge along the long axis. Projecting both eave edges onto the same
// ridge also handles the extra collinear points left by the 1 m tile quantisation.
function hip(s: Soup, ring: Ring, x: number, z: number, dx: number, dz: number, ridge: number, eave: number, top: number, colour: T.Color) {
  const ccw = area(ring) > 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], ex = b.x - a.x, ez = b.y - a.y;
    const t = T.MathUtils.clamp((a.x - x) * dx + (a.y - z) * dz, -ridge, ridge);
    const u = T.MathUtils.clamp((b.x - x) * dx + (b.y - z) * dz, -ridge, ridge);
    const ax = x + dx * t, az = z + dz * t, h = top - eave;
    let nx = ez * h, nz = -ex * h, ny = ex * (az - a.y) - ez * (ax - a.x);
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (length < .001) continue;
    const scale = (ccw ? 1 : -1) / length;
    nx *= scale; ny *= scale; nz *= scale;
    const v = s.vert(a.x, eave, a.y, nx, ny, nz, colour, 0, 10);
    s.vert(b.x, eave, b.y, nx, ny, nz, colour, 0, 10);
    s.vert(ax, top, az, nx, ny, nz, colour, 0, 10);
    if (ccw) s.i.push(v, v+2, v+1); else s.i.push(v, v+1, v+2);
    if (Math.abs(u - t) < .01) continue;
    s.vert(x + dx * u, top, z + dz * u, nx, ny, nz, colour, 0, 10);
    if (ccw) s.i.push(v+1, v+2, v+3); else s.i.push(v+1, v+3, v+2);
  }
}

function yard(s: Soup, x: number, z: number, dx: number, dz: number, length: number, width: number, col: T.Color, lawn: boolean, h = lawn ? .024 : .016) {
  const ax = dx * length, az = dz * length, bx = -dz * width, bz = dx * width;
  const kind = lawn ? 1 : h > .03 ? 0 : 4;
  const v = s.vert(x-ax-bx, h, z-az-bz, 0, 1, 0, col, 0, kind);
  s.vert(x-ax+bx, h, z-az+bz, 0, 1, 0, col, 0, kind);
  s.vert(x+ax+bx, h, z+az+bz, 0, 1, 0, col, 0, kind);
  s.vert(x+ax-bx, h, z+az-bz, 0, 1, 0, col, 0, kind);
  s.i.push(v, v+1, v+2, v, v+2, v+3);
}

/** Flat polygon (with holes) at height y, facing up. */
type Height = number | ((x: number, z: number) => number);
const at = (y: Height, p: T.Vector2) => typeof y === 'number' ? y : y(p.x, p.y);
function flat(s: Soup, rings: Ring[], y: Height, col: T.Color, kind = 0, n = UP) {
  const outer = rings[0], holes = rings.slice(1).filter(h => h.length >= 3);
  if (outer.length < 3) return;
  // Most houses have four corners. A diagonal strictly inside the quad needs no ear clipping.
  if (outer.length === 4 && !holes.length && s instanceof TileBuildings) {
    const [a, b, c, d] = outer;
    const cross = (p: T.Vector2) => (p.x-a.x)*(c.y-a.y) - (p.y-a.y)*(c.x-a.x);
    const side = cross(b);
    if (side * cross(d) < 0) {
      const v = s.count;
      for (const p of outer) s.vert(p.x, at(y, p), p.y, n.x, n.y, n.z, col, p.x, kind);
      if (side > 0) s.i.push(v, v+2, v+1, v, v+3, v+2);
      else s.i.push(v, v+1, v+2, v, v+2, v+3);
      return;
    }
  }
  const faces = T.ShapeUtils.triangulateShape(outer, holes);
  const pts = [outer, ...holes].flat();
  const base = s.count;
  for (const p of pts) s.vert(p.x, at(y, p), p.y, n.x, n.y, n.z, col, p.x, kind, 0);
  for (const [a, b, c] of faces) {
    const A = pts[a], B = pts[b], C = pts[c];
    const up = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y);   // y of (B-A)×(C-A)
    if (up >= 0) s.i.push(base + a, base + b, base + c); else s.i.push(base + a, base + c, base + b);
  }
}
/** Vertical walls around each ring from y0 to y1, facing out of the solid. u runs along the wall in metres. */
function walls(s: Soup, rings: Ring[], y0: Height, y1: Height, col: T.Color, style: number, seed: number, inward = false,
  edgeStyle?: (mx: number, mz: number, nx: number, nz: number, edge: number) => number) {
  rings.forEach((r, k) => {
    const ccw = area(r) > 0;
    let u = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], dx = b.x - a.x, dz = b.y - a.y, L = Math.hypot(dx, dz);
      if (L < .01) continue;
      // outward is to the right of travel for a counter-clockwise outer ring; holes face into the courtyard
      let nx = dz / L, nz = -dx / L;
      if ((ccw !== (k === 0)) !== inward) { nx = -nx; nz = -nz; }
      let u0 = Math.round(u / 1.3) * 1.3;   // start each wall on a whole bay so windows don't straddle corners
      // the shader gets the wall's top too (whole metres + the seed's fraction) to draw cornices
      const height = Math.min(at(y1, a), at(y1, b));
      const st = edgeStyle ? edgeStyle((a.x + b.x) / 2, (a.y + b.y) / 2, nx, nz, k ? -1 : i) : style;
      // Outer-borough bays fit a whole wall. Store its height in decimetres to line the top floor up with the eaves.
      const kind = st > 20 ? st % 10 + 10 : st;
      let u1 = u0 + L;
      if (kind >= ROW) {
        const bay = kind === FRAME ? 3 : kind === ROW ? 2.3 : kind === WALKUP ? 2.55 : kind === SLAB ? 2.8 : kind === SHOP ? 3.5 : 5;
        u0 = 0; u1 = Math.max(kind === ROW && L >= 4.5 ? 2 : 1, Math.round(L / bay));
      }
      const f2 = Math.max(0, kind >= ROW ? Math.round(height * 10) : Math.floor(height)) + Math.min(seed, .999);
      const a0 = s.vert(a.x, at(y0,a), a.y, nx, 0, nz, col, u0, st, f2), b0 = s.vert(b.x, at(y0,b), b.y, nx, 0, nz, col, u1, st, f2);
      const b1 = s.vert(b.x, at(y1, b), b.y, nx, 0, nz, col, u1, st, f2), a1 = s.vert(a.x, at(y1, a), a.y, nx, 0, nz, col, u0, st, f2);
      // the triangle a0,b0,b1 faces (-dz,dx); flip it when outward is the other way
      if (-dz * nx + dx * nz > 0) s.i.push(a0, b0, b1, a0, b1, a1); else s.i.push(a0, b1, b0, a0, a1, b1);
      u += L;
    }
  });
}

const UP = new T.Vector3(0, 1, 0);
/** A pointed (1) or domed (2) roof over a ring: rings shrink toward the centre from the eaves up to the top. Flat-shaded. */
function crown(s: Soup, ring: Ring, eave: number, top: number, shape: number, col: T.Color) {
  let cx = 0, cz = 0;
  for (const p of ring) { cx += p.x; cz += p.y; }
  cx /= ring.length; cz /= ring.length;
  const steps = shape === 2 ? 5 : 1;
  const level = (k: number) => shape === 2 ? [Math.cos(k / steps * Math.PI / 2), eave + (top - eave) * Math.sin(k / steps * Math.PI / 2)] : [1 - k, eave + (top - eave) * k];
  const A = new T.Vector3(), B = new T.Vector3(), C = new T.Vector3(), n = new T.Vector3(), e = new T.Vector3();
  const tri = (a: T.Vector3, b: T.Vector3, c: T.Vector3) => {
    n.subVectors(b, a).cross(e.subVectors(c, a));
    if (n.lengthSq() < 1e-8) return;
    n.normalize();
    if (n.x * ((a.x + b.x + c.x) / 3 - cx) + n.z * ((a.z + b.z + c.z) / 3 - cz) + n.y * .01 < 0) n.negate();   // face away from the axis
    const i = s.vert(a.x, a.y, a.z, n.x, n.y, n.z, col, a.x, 10, 0); s.vert(b.x, b.y, b.z, n.x, n.y, n.z, col, b.x, 10, 0); s.vert(c.x, c.y, c.z, n.x, n.y, n.z, col, c.x, 10, 0);
    s.i.push(i, i + 1, i + 2);
  };
  const P = (p: T.Vector2, f: number, y: number, v: T.Vector3) => v.set(cx + (p.x - cx) * f, y, cz + (p.y - cz) * f);
  for (let k = 0; k < steps; k++) {
    const [f0, y0] = level(k), [f1, y1] = level(k + 1);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const a0 = P(a, f0, y0, A).clone(), b0 = P(b, f0, y0, B).clone(), a1 = P(a, f1, y1, C).clone(), b1 = P(b, f1, y1, new T.Vector3());
      tri(a0, b0, b1);
      if (f1 > 1e-3) tri(a0, b1, a1);
    }
  }
}
/** Height of a one-slope (skillion) roof: highest on the uphill edge, falling by `rise` toward the downhill bearing. */
function skillion(ring: Ring, top: number, rise: number, bearing: number): [(x: number, z: number) => number, T.Vector3] {
  let deg = bearing;
  if (deg < 0) {                          // no direction mapped: slope across the longest edge
    let best = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], L = a.distanceTo(b);
      if (L > best) { best = L; deg = Math.atan2(b.x - a.x, -(b.y - a.y)) * 180 / Math.PI + 90; }
    }
  }
  const dx = Math.sin(deg * Math.PI / 180), dz = -Math.cos(deg * Math.PI / 180);   // compass: north is -z
  let lo = Infinity, hi = -Infinity;
  for (const p of ring) { const d = p.x * dx + p.y * dz; lo = Math.min(lo, d); hi = Math.max(hi, d); }
  const span = Math.max(.5, hi - lo), g = rise / span;
  return [(x, z) => top - rise * Math.min(1, Math.max(0, (x * dx + z * dz - lo) / span)), new T.Vector3(g * dx, 1, g * dz).normalize()];
}

// palettes per facade style (see style_of in scripts/map/manhattan.py)
const WALL = [
  [0x8a4b3a, 0x9c5a43, 0x7a4436, 0xa8735a, 0x8f6a55, 0x9a7b66],   // brick tenement / walk-up
  [0x5f7a8a, 0x4e6677, 0x6f8996, 0x445a69, 0x7a929e, 0x55706b],   // glass curtain wall (blue, grey, green-tint)
  [0xc9b99b, 0xbfae90, 0xd4c7ad, 0xb3a58c, 0xa89a82],             // pre-war limestone
  [0xb9b6ae, 0xa7a49c, 0xcac7bf, 0x9c9a94, 0xd2cdc2],             // modern concrete
  [0x8d7f6c, 0x9a8a75, 0x7c7568, 0x86705e],                       // loft / industrial
  [0x6e4a3a, 0x7b5442, 0x8e5f48, 0xa07a63, 0x9a8070, 0x6b5546],   // brownstone / rowhouse
  [0xd6cfbf, 0xc8c0ae, 0xbdb6a6, 0xcfc4ad],                       // civic stone
];
// flat roofs from above: black tar and grey membrane, plus the white and silver "cool roof" coatings (NYC CoolRoofs) that
// now cover a good share of them
const ROOF = [0x47474a, 0x55524f, 0x6f6d69, 0x7c7a76, 0x8a8782, 0x5f5f60, 0xb9bab6, 0xd6d6d1];
const GREEN: Record<string, number> = { park: 0x7fa463, garden: 0x86aa66, play: 0xb9a688, pitch: 0x6fa55a, grass: 0x8db06c, wood: 0x5d8a4c, sand: 0xd9cba3, pier: 0x9b968e, track: 0xa8634f };
const ROAD = [0x8c8b88, 0x6e7177, 0x62666c, 0x56595f, 0xb8b0a2, 0xc2b79f];   // service, local, arterial, motorway, plaza, path
const ROAD_Y = [.1, .11, .13, .15, .09, .08];
// deck heights of the big water crossings (m above the water, approx. clearance)
const DECK: Record<string, number> = {
  'Brooklyn Bridge': 41, 'Manhattan Bridge': 41, 'Williamsburg Bridge': 41, 'Ed Koch Queensboro Bridge': 40, 'Queensboro Bridge': 40,
  'George Washington Bridge': 65, 'Robert F. Kennedy Bridge': 41, 'Henry Hudson Bridge': 43, 'Washington Bridge': 46, 'Alexander Hamilton Bridge': 32,
};
// steel or stone towers on the suspension bridges, near each shore (height above the water, approx.)
const TOWER: Record<string, [number, number, number]> = {   // height, colour, style
  'Brooklyn Bridge': [84, 0xb7a68a, 2], 'Manhattan Bridge': [103, 0x5e7f9e, 4], 'Williamsburg Bridge': [101, 0x9aa3a8, 4], 'George Washington Bridge': [184, 0x9aa3a8, 4],
};

// open water: wind ripples tilt the surface normal (so sun glints break up), tone drifts in broad patches; both fade
// with screen size (fwidth), so far water stays calm instead of shimmering
const ripple = (shader: T.WebGLProgramParametersWithUniforms) => {
  shader.uniforms.wclock = wclock;
  shader.vertexShader = 'varying vec2 vWater;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWater=(modelMatrix*vec4(transformed,1.)).xz;');
  shader.fragmentShader = `uniform float wclock; varying vec2 vWater;
    float wh(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
    float wn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(wh(i),wh(i+vec2(1,0)),f.x),mix(wh(i+vec2(0,1)),wh(i+vec2(1,1)),f.x),f.y); }
  ` + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
    float wfw=fwidth(vWater.x);
    diffuseColor.rgb*=.92+.14*wn(vWater*.004+wclock*.002);`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
    {
      vec2 p=vWater*.35+vec2(wclock*.6,wclock*.25), e=vec2(.5,0.);
      float k=(1.-smoothstep(.4,3.,wfw))*.35;
      float h0=wn(p)+.5*wn(p*2.3-wclock*.4), hx=wn(p+e.xy)+.5*wn((p+e.xy)*2.3-wclock*.4), hz=wn(p+e.yx)+.5*wn((p+e.yx)*2.3-wclock*.4);
      vec3 tilt=(viewMatrix*vec4((h0-hx)*k,0.,(h0-hz)*k,0.)).xyz;
      normal=normalize(normal+tilt);
    }`);
};
const wclock = { value: 0 };

export function city(scene: T.Scene, w: WorldState, map: CityMap) {
  const q = map.q, col = new T.Color(), tmp = new T.Color(), hsl = { h: 0, s: 0, l: 0 };
  const cover = { value: 0 }, lights = { value: 0 }, clock = { value: 0 }, day = { value: 1 };
  const CHUNK = 900;

  // ---------------------------------------------------------------- water and land
  const water = new T.Mesh(new T.PlaneGeometry(160000, 160000).rotateX(-Math.PI / 2).translate(0, -1.6, 0),
    new T.MeshStandardMaterial({ color: 0x2f5062, roughness: .3, metalness: .05 }));
  water.material.onBeforeCompile = ripple;
  scene.add(water);

  const land: Ring[][] = map.land.map(([, rings]) => rings.map(r => unpack(r, q)));
  const ground = new Soup(), edge = new Soup();
  // New Jersey across the Hudson (outside the NYC borough data), so the river reads at its real width
  const [lat0, lon0] = map.origin, kx = 111320 * Math.cos(lat0 * Math.PI / 180);
  land.push([NEW_JERSEY.map(([la, lo]) => new T.Vector2((lo - lon0) * kx, -(la - lat0) * 111034))]);
  for (const rings of land) {
    flat(ground, rings, 0, col.setHex(rings === land[land.length - 1] ? 0xa3a69b : (map.land[land.indexOf(rings)]?.[0] ?? 1) === 1 ? 0xb2b0aa : 0x918f88), 0);
    walls(edge, rings, -2.2, 0, col.setHex(0x8b8780), 7, 0);
  }
  const green = new Soup();
  const greens = map.green.map(([kind, rings]) => ({ kind, rings: rings.map(r => unpack(r, q)) }));
  for (const g of greens) flat(green, g.rings, g.kind === 'pier' ? .3 : .04 + (g.kind === 'park' || g.kind === 'wood' ? 0 : .02), col.setHex(GREEN[g.kind] ?? 0x8db06c), g.kind === 'pier' ? 0 : 1);
  const pools = new Soup();
  const waters = map.water.map(([, rings]) => rings.map(r => unpack(r, q)));
  // rivers and the harbour share the open water's colour (no seam at the polygon edge); small inland ponds are lighter
  for (const rings of waters) { const b = bbox(rings[0]); flat(pools, rings, .07, col.setHex((b[1] - b[0]) * (b[3] - b[2]) > 4e5 ? 0x2f5062 : 0x4a6f80), 2); }

  // ground shader: snow cover on open ground, grass slightly greyer in winter
  const season = { value: new T.Color(1, 1, 1) };
  const groundMaterial = new T.MeshLambertMaterial({ vertexColors: true });
  groundMaterial.onBeforeCompile = shader => {
    shader.uniforms.cover = cover; shader.uniforms.season = season;
    shader.vertexShader = 'attribute vec3 facade; varying float soft, curb; varying vec2 vGround;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nsoft=facade.y; curb=facade.x; vGround=position.xz;');
    shader.fragmentShader = 'uniform float cover; uniform vec3 season; varying float soft, curb; varying vec2 vGround;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      // New York sidewalks: 5 ft (1.52 m) concrete flags with tooled joints, a little patchy flag to flag; seen only up close
      bool sidewalk=soft>2.5 && soft<3.5;
      if(soft<.5 || sidewalk) {
        vec2 g=vGround/1.52, fw=max(fwidth(g),vec2(1e-4)), e=abs(fract(g)-.5);
        float joint=max(smoothstep(.5-fw.x*1.2,.5,e.x),smoothstep(.5-fw.y*1.2,.5,e.y));
        float near=1.-smoothstep(.12,.35,max(fw.x,fw.y));
        float flag=fract(sin(dot(floor(g),vec2(12.9898,78.233)))*43758.5453);
        diffuseColor.rgb*=1.-near*(.16*joint+.05*(flag-.5));
      }
      if(sidewalk) {
        float fw=max(fwidth(curb),.001);
        diffuseColor.rgb*=1.+(.17-.42*smoothstep(.14-fw,.14+fw,curb))*(1.-smoothstep(.21-fw,.21+fw,curb));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.93,.96,1.),cover*.42);
      }
      if(soft>.5 && soft<1.5) diffuseColor.rgb*=season;
      if(soft<1.5) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.93,.96,1.),cover*(soft>.5 ? 1. : .55));
    `);
  };
  const add = (g: T.BufferGeometry, m: T.Material, shadow = false, order = 0) => {
    const mesh = new T.Mesh(g, m); mesh.receiveShadow = true; mesh.castShadow = shadow; mesh.renderOrder = order; scene.add(mesh); return mesh;
  };
  add(ground.geometry(), groundMaterial);
  add(edge.geometry(), new T.MeshLambertMaterial({ vertexColors: true }));
  add(green.geometry(), groundMaterial);
  const poolMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: .3, metalness: .05 });
  poolMaterial.onBeforeCompile = ripple;
  add(pools.geometry(), poolMaterial);

  // ---------------------------------------------------------------- streets and bridges
  const landBoxes = land.map(r => bbox(r[0]));
  // Each street checks its borough. Bin the long coastlines by northing so that
  // a tile's last slice needn't scan thousands of distant edges for every street.
  const coast = land.map(rings => {
    const rows = new Map<number, T.Vector2[]>();
    for (const ring of rings) for (let i = 0, j = ring.length-1; i < ring.length; j=i++) {
      const a = ring[i], b = ring[j];
      for (let row = Math.floor(Math.min(a.y,b.y)/100); row <= Math.floor(Math.max(a.y,b.y)/100); row++) {
        const edges = rows.get(row);
        if (edges) edges.push(a,b); else rows.set(row,[a,b]);
      }
    }
    return rows;
  });
  const inland = (x: number, z: number, k: number) => {
    const b = landBoxes[k];
    if (x < b[0] || x > b[1] || z < b[2] || z > b[3]) return false;
    const edges = coast[k].get(Math.floor(z/100));
    let inside = false;
    if (edges) for (let i = 0; i < edges.length; i+=2) {
      const a = edges[i], b = edges[i+1];
      if ((a.y > z) !== (b.y > z) && x < a.x + (z-a.y)*(b.x-a.x)/(b.y-a.y)) inside = !inside;
    }
    return inside;
  };
  const onLand = (x: number, z: number) => land.some((_, k) => inland(x,z,k));
  const decodeRoads = (data: CityMap['roads'], grid: number, bits?: string, names = map.names) =>
    data.map(([cls, width, flags, name, packed], i) => {
      const oneway = !!(flags & 16) || bits?.[i] === '1', lanes = (flags >> 5) & 15;
      // OSM represents each carriageway separately. Don't add two parking lanes to each half of a divided road.
      if (oneway && cls >= 2 && cls <= 3) width = Math.min(width, (lanes || (width > 15 ? 3 : 1)) * 3.4 + 1.4);
      if (cls === 0) width = Math.min(width, 4.5);
      return { cls, width, bridge: !!(flags & 1), layer: (flags >> 1) & 7, oneway, lanes,
        name: names[name] ?? '', pts: unpack(packed, grid) };
    });
  /** the NYC borough code (1 Manhattan, 2 Bronx, 3 Brooklyn, 4 Queens, 5 Staten Island) at (x, z), 0 off the city's land */
  const boroughAt = (x: number, z: number) => {
    for (let k = 0; k < map.land.length; k++) {
      if (inland(x,z,k)) return map.land[k][0];
    }
    return 0;
  };
  // A 200 m sample is enough for architectural tendencies. Keep the exact polygon lookup for UI and pedestrians.
  const districts = new Map<number, number>();
  const district = (x: number, z: number) => {
    const i = Math.floor(x / 200), j = Math.floor(z / 200), id = i * 4096 + j;
    let value = districts.get(id);
    if (value === undefined) { value = boroughAt(i * 200 + 100, j * 200 + 100); districts.set(id, value); }
    return value;
  };
  const roads = decodeRoads(map.roads, q);
  // The base file includes a 1.2 km fringe across the rivers, notably the lower Grand Concourse.
  const fringe = new Soup();
  frontages(roads.filter(r => r.pts.length && district(r.pts[0].x, r.pts[0].y) > 1), fringe);
  if (fringe.i.length) add(fringe.geometry(), groundMaterial);
  // Each named water crossing rises to its real deck height over the water and ramps down over its approaches.
  const crossings = new Map<string, { wet: T.Vector2[]; deck: number }>();
  for (const r of roads) {
    if (!r.bridge || !r.name || !DECK[r.name]) continue;
    let c = crossings.get(r.name);
    if (!c) crossings.set(r.name, c = { wet: [], deck: DECK[r.name] });
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], n = Math.ceil(a.distanceTo(b) / 15);
      for (let k = 0; k <= n; k++) { const p = a.clone().lerp(b, k / n); if (!onLand(p.x, p.y)) c.wet.push(p); }
    }
  }
  const seams = new Map<number, number>();
  const markings = (roads: ReturnType<typeof decodeRoads>, chunks?: Map<number, Soup>) => {
    // ---------------------------------------------------------------- road markings (NYC DOT standard)
    // two-way streets: double yellow centre line; lane lines: 10 ft white dashes with 30 ft gaps; high-visibility
    // "ladder" crosswalks and stop bars at every junction; a pale concrete curb along each edge
    const result = new Soup();
    const jkey = (p: T.Vector2) => p.x * 100000 + p.y;
    const degree = new Map<number, number>(), jwidth = new Map<number, number>();
    const minor = new Set<number>();
    for (const r of roads) if (r.cls <= 4 && !r.bridge) r.pts.forEach((p, i) => {
      const k = jkey(p), n = (i > 0 ? 1 : 0) + (i < r.pts.length - 1 ? 1 : 0);
      if (r.cls === 0) { minor.add(k); return; }
      degree.set(k, (degree.get(k) ?? (seams.has(k) ? 3 : 0)) + n);
      jwidth.set(k, Math.max(jwidth.get(k) ?? seams.get(k) ?? 0, r.width / 2));
    });
    const WHITE = new T.Color(0xe9e7df), YELLOW = new T.Color(0xe0b53a), CURB = new T.Color(0xb3afa6);
    for (const r of roads) {
      if (r.cls < 1 || r.cls > 3 || r.bridge || r.width < 6) continue;
      const pts = r.pts, cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
      const total = cum.at(-1)!, half = r.width / 2, y = ROAD_Y[r.cls] + .008;
      if (total < 8) continue;
      /** a painted strip from s0 to s1 along the road, centred `off` metres right of travel, `hw` half wide */
      const strip = (s0: number, s1: number, off: number, hw: number, c: T.Color) => {
        for (let i = 1; i < pts.length; i++) {
          const a0 = Math.max(s0, cum[i - 1]), a1 = Math.min(s1, cum[i]);
          if (a1 - a0 < .05) continue;
          const a = pts[i - 1], b = pts[i], L = cum[i] - cum[i - 1], dx = (b.x - a.x) / L, dz = (b.y - a.y) / L, rx = -dz, rz = dx;
          const x0 = a.x + dx * (a0 - cum[i - 1]) + rx * off, z0 = a.y + dz * (a0 - cum[i - 1]) + rz * off;
          const x1 = x0 + dx * (a1 - a0), z1 = z0 + dz * (a1 - a0);
          // Keep the Manhattan-wide paint pass out of distant street views.
          let paint = result;
          if (chunks) {
            const key = Math.floor(x0/2000)*4096 + Math.floor(z0/2000);
            const chunk = chunks.get(key);
            if (chunk) paint = chunk;
            else chunks.set(key, paint = new Soup());
          }
          const v = paint.vert(x0 - rx * hw, y, z0 - rz * hw, 0, 1, 0, c);
          paint.vert(x0 + rx * hw, y, z0 + rz * hw, 0, 1, 0, c);
          paint.vert(x1 + rx * hw, y, z1 + rz * hw, 0, 1, 0, c);
          paint.vert(x1 - rx * hw, y, z1 - rz * hw, 0, 1, 0, c);
          paint.i.push(v, v + 1, v + 2, v, v + 2, v + 3);
        }
      };
      // junctions along this road, and the stretches kept clear of lane paint around them
      const js: [number, number][] = [];
      pts.forEach((p, i) => { const k = jkey(p); if ((degree.get(k) ?? 0) >= 3) js.push([cum[i], jwidth.get(k)!]); });
      const clear: [number, number][] = js.map(([sj, jw]) => [sj - jw - 6, sj + jw + 6]);
      // A driveway interrupts the curb, but does not warrant a zebra crossing.
      pts.forEach((p, i) => { if (minor.has(jkey(p))) clear.push([cum[i] - 3, cum[i] + 3]); });
      // At an unresolved tile boundary keep paint back from the adjoining carriageway.
      if (degree.get(jkey(pts[0])) === 1) clear.push([-1, half + 2]);
      if (degree.get(jkey(pts.at(-1)!)) === 1) clear.push([total - half - 2, total + 1]);
      /** paint [s0,s1] minus the clear zones, as dashes (dash, gap) or solid */
      const run = (off: number, hw: number, c: T.Color, dash = 0, gap = 0) => {
        const step = dash ? dash + gap : 0;
        for (let s0 = 0; s0 < total; s0 += step || total) {
          const s1 = dash ? s0 + dash : total;
          let segs: [number, number][] = [[s0, Math.min(s1, total)]];
          for (const [c0, c1] of clear) segs = segs.flatMap(([a, b]) => b <= c0 || a >= c1 ? [[a, b]] : [[a, c0], [c1, b]].filter(([x0, x1]) => x1 - x0 > .3) as [number, number][]);
          for (const [a, b] of segs) strip(a, b, off, hw, c);
        }
      };
      const lanes = r.lanes || (r.cls === 1 ? (r.oneway ? 1 : 2) : Math.max(1, Math.round((r.width - 2) / 3.4))), lw = (r.width - 1) / lanes;
      if (r.oneway) {
        for (let k = 1; k < lanes; k++) run(-half + .5 + k * lw, .06, WHITE, 3, 9);
      } else {
        run(-.16, .06, YELLOW); run(.16, .06, YELLOW);
        const side = Math.max(1, Math.floor(lanes / 2)), sw = (half - .5) / side;
        for (let k = 1; k < side; k++) for (const sg of [-1, 1]) run(sg * k * sw, .06, WHITE, 3, 9);
      }
      if (r.cls === 3) for (const sg of [-1, 1]) run(sg * (half - .6), .07, WHITE);
      for (const sg of [-1, 1]) run(sg * (half - .12), .14, CURB);
      // ladder crosswalks across the whole roadway, and a stop bar for the lanes coming in
      if (r.cls === 3) continue;
      for (const [sj, jw] of js) for (const sg of [-1, 1]) {
        // Two closely spaced nodes of a divided avenue form a single junction. Paint only the outside approaches.
        if (js.some(([other, width]) => (other - sj) * sg > 0 && (other - sj) * sg < jw + width + 11)) continue;
        const near = sj + sg * (jw + 1), far = sj + sg * (jw + 4.2);
        if (Math.min(near, far) < 0 || Math.max(near, far) > total) continue;
        if (total < jw + 6 + half && (sg > 0 ? sj === 0 : sj === total)) continue;
        for (let u = -half + .7; u <= half - .5; u += 1.2) strip(Math.min(near, far), Math.max(near, far), u, .3, WHITE);
        const bar = sj + sg * (jw + 5);
        if (sg < 0) strip(bar - .25, bar + .25, r.oneway ? 0 : half / 2, r.oneway ? half - .3 : half / 2 - .3, WHITE);
        else if (!r.oneway) strip(bar - .25, bar + .25, -half / 2, half / 2 - .3, WHITE);
      }
    }
    return result;
  };
  const buildRoads = (roads: ReturnType<typeof decodeRoads>) => {
    const bridgeEnds = new Map<string, number>();
    const endKey = (p: T.Vector2) => `${Math.round(p.x)},${Math.round(p.y)}`;
    for (const r of roads) if (r.bridge) for (const p of [r.pts[0], r.pts.at(-1)!]) bridgeEnds.set(endKey(p), (bridgeEnds.get(endKey(p)) ?? 0) + 1);
    const heightAt = (r: typeof roads[number], p: T.Vector2, along: number, length: number) => {
      if (!r.bridge) return 0;
      // The separate Brooklyn foot and cycle ways otherwise use a generic viaduct
      // height and hang well below the cars, leaving water visible down the centre.
      const promenade = r.name === 'Brooklyn Bridge Promenade';
      const cycleway = r.name === 'Brooklyn Bridge Bicycle Path';
      const c = crossings.get(promenade || cycleway ? 'Brooklyn Bridge' : r.name);
      if (c && c.wet.length) {
        let d = Infinity;
        for (const s of c.wet) d = Math.min(d, s.distanceToSquared(p));
        const ramp = Math.max(250, c.deck * 9);
        return (c.deck + (promenade ? 3 : cycleway ? .15 : 0)) * T.MathUtils.smootherstep(1 - Math.sqrt(d) / ramp, 0, 1);
      }
      // overpasses and viaducts: a storey per layer, ramped where the bridge meets the ground
      const H = 5.5 * Math.max(1, r.layer), ramp = 45;
      const startFree = (bridgeEnds.get(endKey(r.pts[0])) ?? 0) < 2, endFree = (bridgeEnds.get(endKey(r.pts.at(-1)!)) ?? 0) < 2;
      let k = 1;
      if (startFree) k = Math.min(k, along / ramp);
      if (endFree) k = Math.min(k, (length - along) / ramp);
      return H * T.MathUtils.smoothstep(k, 0, 1);
    };
    const street = new Soup(), decks = new Soup();
    for (const r of roads) {
      if (r.pts.length < 2) continue;
      let length = 0;
      for (let i = 1; i < r.pts.length; i++) length += r.pts[i].distanceTo(r.pts[i - 1]);
      const s = r.bridge ? decks : street, half = r.bridge && r.name === 'Brooklyn Bridge Promenade' ? 2.9 : r.width / 2, base = ROAD_Y[r.cls];
      col.setHex(ROAD[r.cls]);
      if (r.bridge) col.multiplyScalar(1.08);
      let along = 0;
      for (let i = 1; i < r.pts.length; i++) {
        const a = r.pts[i - 1], b = r.pts[i], L = a.distanceTo(b);
        if (L < .01) continue;
        // split long bridge segments so the deck can follow its ramp
        const parts = r.bridge ? Math.max(1, Math.ceil(L / 25)) : 1;
        const dx = (b.x - a.x) / L, dz = (b.y - a.y) / L, nx = -dz * half, nz = dx * half;
        for (let k = 0; k < parts; k++) {
          const t0 = k / parts, t1 = (k + 1) / parts;
          const p0 = a.clone().lerp(b, t0), p1 = a.clone().lerp(b, t1);
          // Extend only enough to close the outside of a bend. Straight pieces meet exactly.
          const join = (p: T.Vector2, other: T.Vector2 | undefined, sign: number) => {
            if (!other) return Math.min(half * .35, 1.4);
            const x = (other.x - p.x) * sign, z = (other.y - p.y) * sign;
            return Math.min(half, L / 2, half * Math.abs(dx * z - dz * x) / Math.max(.001, Math.hypot(x, z) + dx * x + dz * z));
          };
          const e0 = k === 0 ? join(a, r.pts[i - 2], -1) : 0, e1 = k === parts - 1 ? join(b, r.pts[i + 1], 1) : 0;
          const x0 = p0.x - dx * e0, z0 = p0.y - dz * e0, x1 = p1.x + dx * e1, z1 = p1.y + dz * e1;
          const y0 = base + heightAt(r, p0, along + L * t0, length), y1 = base + heightAt(r, p1, along + L * t1, length);
          const u0 = along + L * t0 - e0, u1 = along + L * t1 + e1;
          const v = [s.vert(x0 + nx, y0, z0 + nz, 0, 1, 0, col, u0, 1, half), s.vert(x0 - nx, y0, z0 - nz, 0, 1, 0, col, u0, -1, half),
            s.vert(x1 - nx, y1, z1 - nz, 0, 1, 0, col, u1, -1, half), s.vert(x1 + nx, y1, z1 + nz, 0, 1, 0, col, u1, 1, half)];
          // y of (v1-v0)×(v2-v0) decides which winding faces up
          const ay = (-2 * nz) * (x1 - nx - x0 - nx) - (-2 * nx) * (z1 - nz - z0 - nz);
          if (ay >= 0) s.i.push(v[0], v[1], v[2], v[0], v[2], v[3]); else s.i.push(v[0], v[2], v[1], v[0], v[3], v[2]);
          if (r.bridge && Math.max(y0, y1) > 1.5) {          // deck edge girders
            tmp.setHex(0x6c6f73);
            for (const side of [1, -1]) {
              const sx = nx * side, sz = nz * side, nn = Math.hypot(sx, sz) || 1;
              const g = [s.vert(x0 + sx, y0 - 1.6, z0 + sz, sx / nn, 0, sz / nn, tmp), s.vert(x1 + sx, y1 - 1.6, z1 + sz, sx / nn, 0, sz / nn, tmp),
                s.vert(x1 + sx, y1 + .5, z1 + sz, sx / nn, 0, sz / nn, tmp), s.vert(x0 + sx, y0 + .5, z0 + sz, sx / nn, 0, sz / nn, tmp)];
              s.i.push(g[0], g[1], g[2], g[0], g[2], g[3], g[0], g[2], g[1], g[0], g[3], g[2]);
            }
          }
        }
        along += L;
      }
    }
    // the same streets as lanes for traffic and sidewalks, following each bridge deck's height
    const ways: Way[] = roads.map(r => {
      let length = 0;
      for (let i = 1; i < r.pts.length; i++) length += r.pts[i].distanceTo(r.pts[i - 1]);
      const pts: T.Vector3[] = [];
      let along = 0;
      r.pts.forEach((b, i) => {
        if (i && r.bridge) {
          const a = r.pts[i - 1], L = a.distanceTo(b), n = Math.ceil(L / 25);
          for (let k = 1; k < n; k++) { const p = a.clone().lerp(b, k / n); pts.push(new T.Vector3(p.x, heightAt(r, p, along + L * k / n, length) + ROAD_Y[r.cls] + .05, p.y)); }
          along += L;
        } else if (i) along += r.pts[i - 1].distanceTo(b);
        pts.push(new T.Vector3(b.x, heightAt(r, b, along, length) + ROAD_Y[r.cls] + .05, b.y));
      });
      return { cls: r.cls, width: r.width, oneway: r.oneway, name: r.name, pts };
    });

    return { street, decks, ways };
  };
  const { street, decks, ways } = buildRoads(roads);
  const roadMaterial = new T.MeshLambertMaterial({ vertexColors: true, emissive: 0xffb15e, emissiveIntensity: 0 });
  const lamps = { value: 0 };
  roadMaterial.onBeforeCompile = shader => {
    shader.uniforms.cover = cover; shader.uniforms.lamps = lamps;
    shader.vertexShader = 'attribute vec3 facade; varying vec2 vRoad; varying vec3 vLane;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad=(modelMatrix*vec4(transformed,1.)).xz; vLane=facade;');
    // worn asphalt: broad patches of older, paler paving, darker fresh repairs (utility cuts), and fine aggregate grain
    shader.fragmentShader = `uniform float cover, lamps; varying vec2 vRoad; varying vec3 vLane;
      float rh(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float rn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(rh(i),rh(i+vec2(1,0)),f.x),mix(rh(i+vec2(0,1)),rh(i+vec2(1,1)),f.x),f.y); }
    ` + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float fw=fwidth(vRoad.x);
      float wear=rn(vRoad*.045)*.6+rn(vRoad*.13)*.4;
      float repair=smoothstep(.74,.76,rn(vRoad*.06+31.))*(1.-smoothstep(1.5,4.,fw));
      float grain=(rn(vRoad*2.3)-.5)*(1.-smoothstep(.15,.6,fw));
      diffuseColor.rgb*=.9+.16*wear+.08*grain;
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*.72,repair*.8);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.88,.9,.93),cover*.55);`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      // street lamps: NYC cobra-head poles stand at the curb about every 30 m, staggered side to side; each throws a
      // warm sodium/LED pool onto the roadway (vLane: metres along, side −1..1, half width)
      if(lamps>0. && vLane.z>0.) {
        float side=vLane.y>0. ? 0. : 15.;
        float dl=mod(vLane.x+side,30.)-15., dc=(1.-abs(vLane.y))*vLane.z;
        float pool=exp(-(dl*dl+dc*dc*1.4)/26.);
        totalEmissiveRadiance+=vec3(1.,.72,.42)*pool*lamps;
      }`);
  };
  // From beneath an overpass, back-face culling left just the edge girders hanging in space.
  // Keep the exact same road mesh and render a concrete soffit on the underside.
  const deckMaterial = roadMaterial.clone();
  deckMaterial.side = T.DoubleSide;
  deckMaterial.onBeforeCompile = (shader, renderer) => {
    roadMaterial.onBeforeCompile(shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', `
      #include <normal_fragment_begin>
      if(!gl_FrontFacing && vLane.z==0.) discard; // girders already have both windings
      if(!gl_FrontFacing && vLane.z>0.) {
        float rib=smoothstep(.82,.88,fract(vLane.y*vLane.z*.5));
        diffuseColor.rgb=vec3(.26,.285,.32)*(1.-.32*rib);
        totalEmissiveRadiance+=vec3(.025,.031,.043)*(1.-.35*rib);
      }`);
  };
  add(street.geometry(), roadMaterial);
  add(decks.geometry(), deckMaterial, true);

  const paintMaterial = new T.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -1 });
  paintMaterial.onBeforeCompile = shader => {
    shader.uniforms.cover = cover;
    // thin paint shimmers once it is under a pixel wide: fade it out as the view pulls back; snow hides it
    // (the camera is orthographic, so measure metres per pixel rather than distance)
    shader.vertexShader = 'varying vec2 vPaint;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaint=(modelMatrix*vec4(transformed,1.)).xz;');
    shader.fragmentShader = 'uniform float cover; varying vec2 vPaint;\n' + shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\nfloat mpp=length(fwidth(vPaint));\ndiffuseColor.a*=(1.-smoothstep(.35,.9,mpp))*(1.-cover);');
  };
  const paintChunks = new Map<number, Soup>();
  markings(roads, paintChunks);
  for (const lines of paintChunks.values()) add(lines.geometry(), paintMaterial, false, 1);
  paintChunks.clear();
  // ---------------------------------------------------------------- trains: track heights and street bearings
  const SEG = 40, segGrid = new Map<string, [T.Vector3, T.Vector3, number][]>();
  ways.forEach(wy => { for (let i = 1; i < wy.pts.length; i++) {
    const a = wy.pts[i - 1], b = wy.pts[i];
    const k = `${Math.floor((a.x + b.x) / 2 / SEG)},${Math.floor((a.z + b.z) / 2 / SEG)}`;
    const l = segGrid.get(k), e: [T.Vector3, T.Vector3, number] = [a, b, wy.cls]; if (l) l.push(e); else segGrid.set(k, [e]);
  } });
  /** nearest street segment within ~60 m: its closest point and bearing */
  const nearestWay = (x: number, z: number, test: (cls: number, y: number) => boolean) => {
    let best = Infinity, out: [T.Vector3, number] | undefined;
    const ci = Math.floor(x / SEG), cj = Math.floor(z / SEG), p = new T.Vector3();
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const [a, b, cls] of segGrid.get(`${i},${j}`) ?? []) {
      const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
      p.copy(a).lerp(b, t);
      if (!test(cls, p.y)) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < best) { best = d; out = [p.clone(), Math.atan2(dx, dz)]; }
    }
    return out;
  };
  const transitInput: TransitInput = {
    tracks: (map.rails ?? []).map(([kind, flags, name, packed]) => {
      const bridge = (flags & 1) > 0, layer = flags >> 2;
      return { kind, name: map.names[name], pts: unpack(packed, q).map(p => {
        // on a river bridge the tracks run beside the roadway at its deck height; elsewhere an el stands ~5 m per level
        const deck = bridge ? nearestWay(p.x, p.y, (_, y) => y > 6) : undefined;
        const y = deck && Math.hypot(deck[0].x - p.x, deck[0].z - p.y) < 40 ? deck[0].y : layer > 0 || bridge ? 4 + 5 * Math.max(1, layer) : .25;
        return new T.Vector3(p.x, y, p.y);
      }) };
    }),
    entrances: map.entrances ?? [],
    onLand,
    street: (x, z) => {
      const n = nearestWay(x, z, cls => cls >= 1 && cls <= 3);
      return n && n[1];
    },
  };

  // bridge towers: two near the shores of each suspension crossing, where the deck leaves the land
  const obstacles = new WalkGrid();
  for (const rings of waters) obstacles.add(rings);
  const towers = new Soup();
  const brooklynTowers = [new T.Vector2(-1082.25, 5633), new T.Vector2(-746.75, 5984.25)];
  // main cables, backstays and suspenders as thin lines: they read at any distance, where a 0.5 m tube would vanish
  const wire: number[] = [], wireCol: number[] = [];
  const line = (a: T.Vector3, b: T.Vector3, c: T.Color) => { wire.push(a.x, a.y, a.z, b.x, b.y, b.z); wireCol.push(c.r, c.g, c.b, c.r, c.g, c.b); };
  for (const [name, [height, colour, style]] of Object.entries(TOWER)) {
    const c = crossings.get(name);
    if (!c || c.wet.length < 4) continue;
    // the two wet samples farthest apart are the shore ends of the main span
    let A = c.wet[0], B = c.wet[0], best = 0;
    for (const p of c.wet) for (const o of [c.wet[0], c.wet[Math.floor(c.wet.length / 2)], c.wet.at(-1)!]) {
      const d = p.distanceToSquared(o); if (d > best) { best = d; A = p; B = o; }
    }
    for (const o of c.wet) { const d = o.distanceToSquared(A); if (d > best) { best = d; B = o; } }
    // Brooklyn has surveyed tower footprints. Use the same centres for masonry and cables.
    if (style === 2) [A, B] = brooklynTowers;
    const dir = B.clone().sub(A).normalize(), side = new T.Vector2(-dir.y, dir.x);
    const span = A.distanceTo(B), inset = style === 2 ? 0 : Math.min(60, span * .08);
    const deck = c.deck, cable = col.setHex(colour).multiplyScalar(.7).clone();
    const tA = A.clone().addScaledVector(dir, inset), tB = B.clone().addScaledVector(dir, -inset), main = tA.distanceTo(tB);
    const P = (v: T.Vector2, s: number, y: number) => new T.Vector3(v.x + side.x * s * 13, y, v.y + side.y * s * 13);
    for (const s of [-1, 1]) {
      // main span: a parabola from tower top down to just above the deck at midspan
      const at = (u: number) => P(tA.clone().lerp(tB, u), s, deck + 3 + (height - deck - 3) * (2 * u - 1) ** 2);
      for (let k = 0; k < 48; k++) line(at(k / 48), at((k + 1) / 48), cable);
      for (let d = 8; d < main - 4; d += 8) { const u = d / main, top = at(u); line(top, new T.Vector3(top.x, deck, top.z), cable); }
      // side spans: backstays down to the anchorages on land
      for (const [t, sign] of [[tA, -1], [tB, 1]] as [T.Vector2, number][]) {
        const anchor = t.clone().addScaledVector(dir, sign * main * .32);
        const back = (u: number) => P(t.clone().lerp(anchor, u), s, height - (height - deck + 2) * (u * .6 + u * u * .4));
        for (let k = 0; k < 16; k++) line(back(k / 16), back((k + 1) / 16), cable);
        for (let d = 8; d < main * .3; d += 8) { const top = back(d / (main * .32)); line(top, new T.Vector3(top.x, deck, top.z), cable); }
        // Brooklyn Bridge: Roebling's diagonal stays fan from the tower tops, giving the bridge its web
        if (style === 2) for (let k = 1; k <= 10; k++) for (const way of [-sign, sign]) {
          const foot = t.clone().addScaledVector(dir, way * k * main * .028);
          line(P(t, s, height * .93), P(foot, s, deck), cable);
        }
      }
    }
    for (const [end, sign] of [[A, 1], [B, -1]] as [T.Vector2, number][]) {
      const c0 = end.clone().addScaledVector(dir, inset * sign);
      for (const s of [-1, 1]) {              // a leg either side of the deck, joined by an arch
        const leg = c0.clone().addScaledVector(side, s * (style === 2 ? 16 : 13)), hw = style === 2 ? 2 : 4.5, hd = 6;
        const ring = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => leg.clone().addScaledVector(dir, v).addScaledVector(side, u));
        obstacles.add([ring]);
        walls(towers, [ring], -2, height, col.setHex(colour), 7, 0);
        flat(towers, [ring], height, col.setHex(colour), 10);
      }
      const ring = [[-17, -4], [17, -4], [17, 4], [-17, 4]].map(([u, v]) => c0.clone().addScaledVector(dir, v).addScaledVector(side, u));
      walls(towers, [ring], height * .78, height * .9, col.setHex(colour), 7, 0);
      flat(towers, [ring], height * .9, col.setHex(colour), 10);
      if (style === 2) {
        // the Brooklyn Bridge's granite towers: a solid masonry wall between the legs up to the deck, then the twin
        // Gothic arches the roadway passes through (the wall between and around them is filled in above the arches)
        const fill = [[-13, -3], [13, -3], [13, 3], [-13, 3]].map(([u, v]) => c0.clone().addScaledVector(dir, v).addScaledVector(side, u));
        obstacles.add([fill]);
        walls(towers, [fill], -2, deck - 1, col.setHex(colour), 7, 0);
        const mid = [[-2.5, -3.5], [2.5, -3.5], [2.5, 3.5], [-2.5, 3.5]].map(([u, v]) => c0.clone().addScaledVector(dir, v).addScaledVector(side, u));
        walls(towers, [mid], -2, height * .78, col.setHex(colour), 7, 0);
        for (const sign of [-1, 1]) {
          // Two pitched arch heads meet above each open traffic lane.
          for (const [lo,hi] of [[2.5,8.25],[8.25,14]]) {
            const arch = [[lo,-3],[hi,-3],[hi,3],[lo,3]].map(([u,v]) => c0.clone().addScaledVector(dir,v).addScaledVector(side,sign*u));
            const peak = (x: number, z: number) => height*.78 - Math.abs(((x-c0.x)*side.x + (z-c0.y)*side.y)*sign-8.25)*1.7;
            walls(towers, [arch], peak, height*.78, col.setHex(colour), 7, 0);
          }
        }
      }
    }
  }
  if (wire.length) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(wire, 3)); g.setAttribute('color', new T.Float32BufferAttribute(wireCol, 3));
    scene.add(new T.LineSegments(g, new T.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .85 })));
  }

  // ---------------------------------------------------------------- buildings
  const chunks = new Map<string, Soup>();
  const chunkOf = (x: number, z: number) => {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let s = chunks.get(key); if (!s) chunks.set(key, s = new Soup()); return s;
  };
  // building cells (4 m, inside the real footprint) so trees don't grow inside the Met or the boathouse, yet still line the sidewalks
  const GX = 4, gx0 = w.bounds.minX - 3000, gz0 = w.bounds.minZ - 3000;
  const GW = Math.ceil((w.bounds.maxX - w.bounds.minX + 6000) / GX), GH = Math.ceil((w.bounds.maxZ - w.bounds.minZ + 6000) / GX);
  const built = new Uint8Array(GW * GH);
  // floor space per 100 m cell: where the city's people are (offices by day, homes by night), for street crowds and traffic
  const AC = 100, AW = Math.ceil(GW * GX / AC), AH = Math.ceil(GH * GX / AC), floorSpace = new Float32Array(AW * AH);
  const tanks: number[] = [], kit: number[] = [];
  // Times Square: the bowtie between 42nd and 47th Streets is walled with lit screens on every building that faces it
  const TS0 = new T.Vector2(-126, 222), TS1 = new T.Vector2(51, -167), tsDir = TS1.clone().sub(TS0).normalize(), tsLen = TS0.distanceTo(TS1);
  const screenPos: number[] = [], signUv: number[] = [], signSeed: number[] = [];
  const screens = (ring: Ring, base: number, top: number, k: number) => {
    let cx = 0, cz = 0; for (const p of ring) { cx += p.x; cz += p.y; } cx /= ring.length; cz /= ring.length;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], L = a.distanceTo(b);
      if (L < 7) continue;
      const m = a.clone().add(b).multiplyScalar(.5), u = Math.max(0, Math.min(tsLen, m.clone().sub(TS0).dot(tsDir)));
      const foot = TS0.clone().addScaledVector(tsDir, u), toSq = foot.clone().sub(m), d = toSq.length();
      if (d > 48 || d < 4) continue;
      let nx = b.y - a.y, nz = a.x - b.x; const nl = Math.hypot(nx, nz); nx /= nl; nz /= nl;
      if (nx * (m.x - cx) + nz * (m.y - cz) < 0) { nx = -nx; nz = -nz; }        // outward
      if ((nx * toSq.x + nz * toSq.y) / d < .55) continue;                       // must face the square
      const y0 = base + 4 + hash(k * 3 + i) * 3, y1 = Math.min(top - 2, y0 + 12 + hash(k * 5 + i) * 26);
      if (y1 - y0 < 6) continue;
      const P = (p: T.Vector2, y: number) => [p.x + nx * .4, y, p.y + nz * .4];
      screenPos.push(...P(a, y0), ...P(b, y0), ...P(b, y1), ...P(a, y0), ...P(b, y1), ...P(a, y1));
      signUv.push(0, 0, L, 0, L, y1 - y0, 0, 0, L, y1 - y0, 0, y1 - y0);
      const sd = hash(k * 11 + i * 7); for (let v = 0; v < 6; v++) signSeed.push(sd);
    }
  };
  // The four Queensboro steel bents are mapped as narrow 110 m building envelopes.
  // Keep their footprints and height, but leave the deck open between the two legs.
  const queensboro = (r: Ring, top: number, style: number) => {
    if (style !== 2 || top !== 110 || r.length !== 4 || r[0].x < 2200 || r[0].x > 3000 ||
        Math.abs(r[0].y - (.575*r[0].x - 1355)) > 20) return false;
    const [a,b,c,d] = r;
    if (a.distanceTo(b) > 6 || Math.abs(b.distanceTo(c)-33) > 2) return false;
    const member = (ring: Ring, y: number, h: number, colour: number) => {
      walls(towers, [ring], y, h, col.setHex(colour), 7, 0);
      flat(towers, [ring], h, col, 10);
      if (y < 0) obstacles.add([ring]);
    };
    for (const [u,v] of [[0,.105],[.895,1]]) {
      const leg = [a.clone().lerp(d,u), b.clone().lerp(c,u), b.clone().lerp(c,v), a.clone().lerp(d,v)];
      member(leg, -2, 35, 0x88847e);
      member(leg, 35, top, 0x627885);
    }
    for (const h of [36,62,84,108]) member(r,h-2,h,0x6c838f);
    return true;
  };
  // every footprint first, so each wall knows whether another building stands against it
  const allRings = map.buildings.map(([style, base, top, , , packed]) => {
    const rings = packed.map(r => unpack(r, q)).filter(r => r.length >= 3);
    if (!rings.length || top - base < .5) return rings;
    const b = bbox(rings[0]);
    // Suppress the two solid mapped envelopes that would close the arches and add office windows.
    if (Math.abs(top-82.9) < .1 && brooklynTowers.some(t =>
      Math.abs((b[0]+b[1])/2-t.x) < 2 && Math.abs((b[2]+b[3])/2-t.y) < 2)) return [];
    if (queensboro(rings[0], top, style)) return [];
    if (base < 1.9) obstacles.add(rings, b);
    for (let i = Math.max(0, Math.floor((b[0] - gx0) / GX)); i <= Math.min(GW - 1, Math.floor((b[1] - gx0) / GX)); i++)
      for (let j = Math.max(0, Math.floor((b[2] - gz0) / GX)); j <= Math.min(GH - 1, Math.floor((b[3] - gz0) / GX)); j++)
        if (!built[j * GW + i] && inPolygon(gx0 + (i + .5) * GX, gz0 + (j + .5) * GX, rings)) built[j * GW + i] = 1;
    return rings;
  });
  map.buildings.forEach(([style, base, top, colour, roofColour, , roof], k) => {
    const rings = allRings[k];
    if (!rings.length || top - base < .5) return;
    const seed = hash(k + 1), b = bbox(rings[0]);
    if (replacesLandmark(b, top)) return;
    if (b[1] > -200 && b[0] < 130 && b[3] > -230 && b[2] < 290 && top > 12) screens(rings[0], base, top, k);
    if (district(b[0], b[2]) > 1 && base < 1 && (style === 0 || style === 2 || style === 3 || style === 5)) {
      if (top >= 30 && top < 88 && (b[1]-b[0]) * (b[3]-b[2]) > 500) style = SLAB;
      else if (top >= 12 && top < 30) style = WALKUP;
    }
    const palette = BLOCK_COLOURS[style - ROW] ?? WALL[style] ?? WALL[0];
    col.setHex(palette[Math.floor(seed * palette.length)]);
    if (colour >= 0) {
      col.lerp(tmp.setHex(colour), .65).getHSL(hsl);
      if (hsl.s > .22) col.setHSL(hsl.h, .22, hsl.l);
    }
    col.offsetHSL(0, 0, (hash(k * 7 + 3) - .5) * .06);
    const s = chunkOf((b[0] + b[1]) / 2, (b[2] + b[3]) / 2);
    const [shape, rise, bearing] = roof || [0, 0, -1];
    const eave = shape === 1 || shape === 2 ? top - rise : top;
    const [slope, normal] = shape === 3 ? skillion(rings[0], top, rise, bearing) : [top, UP];
    // flat roofs end in a parapet: the facade runs ~1 m past the roof, with its inner face round the roof's edge
    const wallHex = col.getHex();
    const para = !shape && top - base > 7 ? (style === 1 ? .7 : 1.1) : 0;
    const party = style === 1 || style === 6 ? undefined : (mx: number, mz: number, nx: number, nz: number) => {
      const x = mx + nx * 2.2, z = mz + nz * 2.2, i = Math.floor((x - gx0) / GX), j = Math.floor((z - gz0) / GX);
      if (i < 0 || j < 0 || i >= GW || j >= GH || !built[j * GW + i]) return style;
      return inPolygon(gx0 + (i + .5) * GX, gz0 + (j + .5) * GX, rings) ? style : 8;
    };
    if (eave - base > .3) walls(s, rings, base, para ? top + para : slope, col, style, seed, false, party);
    if (para) walls(s, rings, top, top + para, tmp.copy(col).multiplyScalar(.82), 7, 0, true);
    // tall spires and crowns (One WTC's mast, the Empire State's) keep the facade's colour, a touch lighter; low roofs are tar or slate
    if (roofColour >= 0) { col.setHex(roofColour).getHSL(hsl); if (hsl.s > .22) col.setHSL(hsl.h, .22, hsl.l); }
    else if (shape && rise > 12) col.offsetHSL(0, -.05, .08);
    else col.setHex(style === 1 ? 0x8c9096 : ROOF[Math.floor(hash(k * 13 + 5) * ROOF.length)]);
    if (shape === 1 || shape === 2) crown(s, rings[0], Math.max(base, eave), top, shape, col);
    else flat(s, rings, slope, col, 10, normal);
    const area = (b[1] - b[0]) * (b[3] - b[2]) * .7, ai = Math.floor(((b[0] + b[1]) / 2 - gx0) / AC), aj = Math.floor(((b[2] + b[3]) / 2 - gz0) / AC);
    if (ai >= 0 && aj >= 0 && ai < AW && aj < AH) floorSpace[aj * AW + ai] += area * Math.max(1, (top - base) / 3.3);
    // rooftop kit on flat roofs: the stair/elevator bulkhead every walk-up and tower has, a big mechanical penthouse
    // on towers, and HVAC units on large commercial roofs
    if (!shape && top - base > 12 && area > 110) {
      const r0 = rings[0];
      let cx = 0, cz = 0, ang = 0, lmax = 0;
      for (let i = 0; i < r0.length; i++) {
        const a = r0[i], c = r0[(i + 1) % r0.length], L = a.distanceTo(c);
        cx += a.x; cz += a.y; if (L > lmax) { lmax = L; ang = Math.atan2(c.y - a.y, c.x - a.x); }
      }
      cx /= r0.length; cz /= r0.length;
      const tower = top > 90 && style !== 0 && style !== 5;
      const v = r0[Math.floor(hash(k * 47) * r0.length)], f = tower ? .1 : .25 + hash(k * 53) * .3;
      const bx = cx + (v.x - cx) * f, bz = cz + (v.y - cz) * f;
      const side = Math.sqrt(area);
      const bw = tower ? side * .45 : 3.5 + hash(k * 59) * 3, bd = tower ? side * .38 : 3 + hash(k * 61) * 2.5, bh = tower ? 5 + hash(k * 67) * 4 : 3.2;
      if (inPolygon(bx, bz, rings)) {
        const kc = tower ? (style === 1 ? 0x56636d : 0x8e8a84) : style === 0 || style === 5 ? tmp.setHex(wallHex).multiplyScalar(.78).getHex() : 0x9a968e;
        kit.push(bx, top, bz, ang, bw, bh, bd, kc);
      }
      for (let u = 0, n = Math.min(4, Math.floor(area / 450)); u < n; u++) {
        const p = r0[Math.floor(hash(k * 71 + u) * r0.length)], g = .3 + hash(k * 73 + u) * .4;
        const hx = cx + (p.x - cx) * g, hz = cz + (p.y - cz) * g;
        if (inPolygon(hx, hz, rings)) kit.push(hx, top, hz, ang, 2.6, 1.5, 1.7, 0xb6b8b6);
      }
    }
    // rooftop water tanks: New York's mid-rise buildings (6+ storeys) need them to keep upper-floor pressure; ~1 in 3 here
    if (!shape && style !== 1 && top > 19 && top < 90 && area > 160 && hash(k * 29 + 7) < .33) {
      let cx = 0, cz = 0;
      for (const p of rings[0]) { cx += p.x; cz += p.y; }
      cx /= rings[0].length; cz /= rings[0].length;
      const f = .35 + hash(k * 31) * .3, c = rings[0][Math.floor(hash(k * 37) * rings[0].length)];
      const x = cx + (c.x - cx) * f, z = cz + (c.y - cz) * f;
      if (inPolygon(x, z, rings)) tanks.push(x, top, z, hash(k * 41) * 6.28, .85 + hash(k * 43) * .35);
    }
  });

  // facade shader: window grid per style, lit rooms at night, snow on roofs
  const buildingMaterial = new T.MeshLambertMaterial({ vertexColors: true, emissive: 0xffc27a });
  buildingMaterial.onBeforeCompile = shader => {
    shader.uniforms.cover = cover; shader.uniforms.lights = lights; shader.uniforms.clock = clock; shader.uniforms.day = day;
    shader.vertexShader = 'attribute vec3 facade; varying vec3 vFacade; varying float vY;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade=facade; vY=position.y;');
    shader.fragmentShader = `
      uniform float cover, lights, clock, day;
      varying vec3 vFacade; varying float vY;
      float cityHash(vec3 p) { p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
      float glass=0.; float lit=0.; float fseed=0.;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float style=floor(vFacade.y+.5);
      fseed=fract(vFacade.z); float wallTop=floor(vFacade.z);
      bool front=style>20.5;
      float kind=front ? mod(style,10.)+10. : style;
      bool stoop=style==21.;
      bool row=kind==11., frame=kind==12., apt=kind==13., tower=kind==14., strip=kind==15., shed=kind==16.;
      bool local=kind>10.5;
      if(local) {
        wallTop*=.1;
        style=row || frame ? 5. : tower || shed ? 4. : 0.;
      }
      if(style>9.5) {
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.93,.96,1.),cover);
      } else if(style>7.5) {
        // lot-line wall: windowless common brick, often parged grey-buff, darker toward the street
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.6,.56,.5),.35)*(.82+.18*smoothstep(0.,14.,vY));
      } else if(style<6.5) {
        // floor height, bay width, window width and height (fractions of the bay and floor)
        vec4 P = style<.5 ? vec4(3.1,2.4,.44,.56) : style<1.5 ? vec4(3.9,1.5,.9,.74) : style<2.5 ? vec4(3.6,2.3,.42,.6)
               : style<3.5 ? vec4(3.4,3.2,.84,.46) : style<4.5 ? vec4(4.4,3.6,.62,.56) : style<5.5 ? vec4(3.2,2.1,.4,.58) : vec4(5.2,3.4,.36,.62);
        // Fit full storeys between the foundation and the cornice. Siding and brick use distinct
        // rhythms, and tall public-housing slabs have paired, smaller punched openings.
        float base=row ? 1.05 : frame ? .22 : .0;
        if(local) {
          float span=max(2.,wallTop-base-(frame ? .12 : .6));
          float floors=max(1.,floor(span/(frame ? 2.9 : row ? 3.4 : tower ? 2.95 : 3.2)+.5));
          P=vec4(span/floors,1.,row ? .46 : frame ? .48 : tower ? .53 : .43,row ? .62 : frame ? .5 : .54);
          if(shed) P=vec4(wallTop,1.,.7,.19);
        }
        vec2 cell=vec2(vFacade.x/P.y, (vY-base)/P.x);
        if(shed) cell.y-=.22;
        vec2 f=fract(cell)-.5;
        vec2 aa=max(fwidth(cell),vec2(1e-4));
        float wx=1.-smoothstep(P.z*.5-aa.x,P.z*.5+aa.x,abs(f.x)), wy=1.-smoothstep(P.w*.5-aa.y,P.w*.5+aa.y,abs(f.y));
        // a storefront band along the street on walk-ups, brownstones and towers
        float shop=(style<.5 || (style>1.5 && style<3.5)) && vY<4.4 && vY>.6 ? 1. : 0.;
        if(local) shop=strip && front && vY>.32 && vY<4.5 ? 1. : 0.;
        if(shop>.5) { wx=1.-smoothstep(.42-aa.x,.42+aa.x,abs(f.x)); wy=.9; }
        float win=wx*wy;
        // pre-war masonry (walk-ups, limestone, brownstones, civic): a projecting cornice with its shadow line under it,
        // a belt course over the shopfronts, and stone lintels over the windows
        float prewar=(style<.5 || (style>1.5 && style<2.5) || style>4.5) ? 1. : 0.;
        if(local) prewar=row || apt || strip ? 1. : 0.;
        float ay=max(fwidth(vY),1e-3), dTop=wallTop-vY;
        float corn=prewar*step(6.,wallTop)*(1.-smoothstep(.8-ay,.8+ay,dTop));
        float shade=prewar*step(6.,wallTop)*smoothstep(.8-ay,.8+ay,dTop)*(1.-smoothstep(1.2-ay,1.2+ay,dTop));
        float belt=prewar*(1.-step(4.5,style))*smoothstep(4.4-ay,4.4+ay,vY)*(1.-smoothstep(4.85-ay,4.85+ay,vY));
        if(local && !strip) belt=0.;
        float lintel=prewar*(shop>.5 ? 0. : 1.)*(1.-smoothstep(P.z*.5+.05-aa.x,P.z*.5+.05+aa.x,abs(f.x)))
          *smoothstep(P.w*.5-aa.y,P.w*.5+aa.y,f.y)*(1.-smoothstep(P.w*.5+.07-aa.y,P.w*.5+.07+aa.y,f.y));
        win*=(1.-corn)*(1.-shade)*(1.-belt);
        // far away the grid is sub-pixel: each direction fades to its average on its own, so at mid zoom floors still
        // read as bands (spandrels) and bays as mullions, and only the far skyline goes flat without shimmering
        float dX=1.-smoothstep(.3,.75,aa.x), dY=1.-smoothstep(.45,1.,aa.y), detail=dX*dY;
        float share=P.z*P.w;
        float pane=mix(P.z,wx,dX)*mix(shop>.5 ? .9 : P.w,wy,dY)*(1.-corn)*(1.-shade)*(1.-belt);
        // curtain wall: dark blue-green glass with pale spandrels; masonry windows: dark recessed panes
        vec3 glassDay=style>.5 && style<1.5 ? vec3(.2,.29,.35) : vec3(.17,.2,.24);
        diffuseColor.rgb=mix(diffuseColor.rgb,glassDay,pane*(style>.5 && style<1.5 ? .7 : .82));
        if(local) {
          float closeUp=1.-smoothstep(.05,.22,ay);
          float cladding=frame ? .18 : shed ? .55 : .084;
          float course=fract(vY/cladding);
          float seam=(1.-smoothstep(.01,.18,course))*(1.-smoothstep(.22,.65,ay/cladding));
          diffuseColor.rgb*=1.-seam*(frame ? .22 : .085);
          if(!frame && !shed && ay<.055) {
            vec2 brick=vec2(cell.x*11.+.5*mod(floor(vY/cladding),2.),vY/cladding);
            float grain=cityHash(vec3(floor(brick),fseed));
            float mortar=1.-smoothstep(.01,.065,fract(brick.x));
            diffuseColor.rgb*=1.+(.11*(grain-.5)+.1*mortar+.17*seam)*(1.-smoothstep(.02,.055,ay));
          }
          if(shed) diffuseColor.rgb*=.94+.06*smoothstep(.14,.16,cell.y);
          if(!shed && shop<.5) {
            float ax=abs(f.x), cy=abs(f.y);
            float trim=(1.-smoothstep(P.z*.5+.035-aa.x,P.z*.5+.035+aa.x,ax))
              *(1.-smoothstep(P.w*.5+.027-aa.y,P.w*.5+.027+aa.y,cy));
            float bars=max(1.-smoothstep(.006,.016+aa.y,cy),1.-smoothstep(.004,.012+aa.x,ax));
            float casing=max(trim*(1.-pane),pane*bars)*closeUp;
            vec3 paint=frame ? vec3(.76,.73,.65) : tower ? vec3(.42,.39,.34) : vec3(.35,.305,.25);
            vec3 paneDay=mix(vec3(.035,.052,.066),vec3(.14,.19,.22),cityHash(vec3(floor(cell),fseed*131.)));
            diffuseColor.rgb=mix(diffuseColor.rgb,paneDay,pane*.87);
            diffuseColor.rgb=mix(diffuseColor.rgb,paint,casing);
            pane*=1.-casing;
            if(vY<base) { diffuseColor.rgb=vColor.rgb*.63; pane=0.; }
            float sill=stoop ? 1.05 : .08;
            if(front && cell.x<1. && vY>=sill && vY<sill+2.38 && ax<.275) {
              vec3 door=fseed>.5 ? vec3(.048,.075,.069) : vec3(.082,.046,.03);
              diffuseColor.rgb=ax>.228 || vY>sill+2.22 ? paint : door;
              if(ax<.155 && vY>sill+1.12 && vY<sill+2.02) diffuseColor.rgb=vec3(.14,.18,.19);
              pane=0.;
            }
          }
          if(row || apt) {
            float cap=1.-smoothstep(.56-ay,.56+ay,dTop);
            diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.08,.071,.06),cap*.87);
            diffuseColor.rgb*=1.+.4*cap*step(.67,fract(vY*6.))*closeUp;
          }
        }
        if(shop>.5) {
          // shopfronts: dark painted iron between the display windows, and a canvas awning over about half the bays
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.16,.17,.19),.6*(1.-wx)*dX);
          float ah=cityHash(vec3(floor(cell.x),3.,fseed*917.));
          float aw=step(ah,.5)*smoothstep(3.5-ay,3.5+ay,vY)*(1.-smoothstep(4.3-ay,4.3+ay,vY))*dX;
          vec3 ac=ah<.13 ? vec3(.1,.3,.22) : ah<.25 ? vec3(.5,.13,.13) : ah<.37 ? vec3(.1,.2,.34) : vec3(.09,.09,.1);
          diffuseColor.rgb=mix(diffuseColor.rgb,ac,aw); pane*=1.-aw;
        }
        // tenement fire escapes: black iron balconies at each floor with ladders zig-zagging between them, over two bays
        // in the middle of some street fronts (the 1867 Tenement House Act made them standard on walk-ups)
        if(style<.5 && !strip && vY>4.9 && dTop>1.4 && dX>0.) {
          float gx=floor(cell.x/5.), lx=cell.x-gx*5.;
          float fe=step(cityHash(vec3(gx,5.,fseed*917.)),.45)*step(1.4,lx)*step(lx,3.6);
          float s=(lx-1.4)/2.2, fy=fract(cell.y);
          float plat=1.-smoothstep(.07-aa.y,.07+aa.y,fy);
          float rail=smoothstep(.3-aa.y,.3+aa.y,fy)*(1.-smoothstep(.34-aa.y,.34+aa.y,fy));
          float post=local ? 1.-smoothstep(.025-aa.x,.025+aa.x,abs(fract(lx*6.)-.5))
            : 1.-smoothstep(.04-aa.x,.04+aa.x,abs(fract(lx*2.)-.5)-.44);
          float zz=mod(floor(cell.y),2.)<.5 ? s : 1.-s;
          float lad=1.-smoothstep(.05,.05+2.*max(aa.x,aa.y),abs(fy-zz));
          float iron=fe*max(max(plat,rail),max(lad,post*step(fy,.34)))*dX;
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.12,.125,.135),iron*.92); pane*=1.-iron*.7;
          diffuseColor.rgb*=1.-fe*.12*dX*(1.-smoothstep(.07,.2,fy));   // the platform's shadow on the brick
        }
        // far away, groups of floors differ a little in tone, so towers keep some grain when single floors are sub-pixel
        float grp=cityHash(vec3(floor(cell.y/3.),11.,fseed*917.));
        diffuseColor.rgb*=1.+(grp-.5)*.14*(1.-dY)*(1.-smoothstep(.7,2.,aa.y/3.));
        // the street canyon: less sky reaches the lowest floors
        diffuseColor.rgb*=.8+.2*smoothstep(0.,14.,vY);
        if(vY<.6) diffuseColor.rgb*=.8;
        float near=1.-smoothstep(.25,.6,ay);
        diffuseColor.rgb*=1.+(.16*corn+.12*belt+.14*lintel*detail)*near-.38*shade*near;
        // whether this room is lit: a stable per-window coin against how late it is
        float coin=cityHash(vec3(floor(cell),fseed*917.));
        float on=step(coin,lights*(shop>.5 ? 1.2 : style>.5 && style<1.5 ? .4 : .45));
        // far away a whole floor reads as one band, brighter or dimmer floor by floor, so the skyline stays lit without a flat wash
        float band=.5+cityHash(vec3(7.,floor(cell.y),fseed*917.));
        lit=mix(lights*.16*band,on,detail)*pane*(shop>.5 ? 1.25 : 1.);
        glass=pane;
      }
    `).replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      totalEmissiveRadiance*=lit*(.75+.5*fract(fseed*13.7));
      if(style>.5 && style<1.5) totalEmissiveRadiance*=vec3(.85,1.1,1.75);   // office glass: cool white fluorescent, homes stay amber
      // glass reflects the sky: more at grazing angles (Fresnel), brighter higher up where it sees open sky instead of the street
      if(glass>0. && day>0.) {
        float fr=pow(1.-abs(normalize(normal).z),2.);
        vec3 seen=mix(vec3(.26,.31,.36),vec3(.66,.77,.88),smoothstep(0.,240.,vY+60.*fract(fseed*7.1)));
        totalEmissiveRadiance+=glass*day*seen*(.06+.32*fr)*(style>.5 && style<1.5 ? 1. : .45);
      }
    `);
  };
  for (const s of chunks.values()) add(s.geometry(), buildingMaterial, true);
  // A single Manhattan-wide batch submitted 2.6 million rooftop triangles even from Queens.
  // Keep the same geometry and transforms, but cull by neighbourhood as we do for buildings.
  const m = new T.Matrix4(), quat = new T.Quaternion(), pos = new T.Vector3(), scl = new T.Vector3();
  function batches(data: number[], stride: number, size: number, zIndex = 2) {
    const groups = new Map<number, number[]>();
    for (let i = 0; i < data.length; i += stride) {
      const key = Math.floor(data[i] / size) * 4096 + Math.floor(data[i + zIndex] / size);
      const group = groups.get(key);
      if (group) group.push(i); else groups.set(key, [i]);
    }
    return groups.values();
  }
  const tank = waterTowerGeometry(), timber = new T.MeshLambertMaterial({ vertexColors: true });
  const unit = new T.BoxGeometry(1, 1, 1).translate(0, .5, 0), metal = new T.MeshLambertMaterial();
  for (const group of batches(tanks, 5, CHUNK * 2)) {
    const mesh = new T.InstancedMesh(tank, timber, group.length);
    group.forEach((i, n) => mesh.setMatrixAt(n, m.compose(pos.set(tanks[i], tanks[i+1], tanks[i+2]),
      quat.setFromAxisAngle(UP, tanks[i+3]), scl.setScalar(tanks[i+4]))));
    mesh.computeBoundingSphere(); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
  }
  for (const group of batches(kit, 8, CHUNK * 2)) {
    const mesh = new T.InstancedMesh(unit, metal, group.length);
    group.forEach((i, n) => {
      mesh.setMatrixAt(n, m.compose(pos.set(kit[i], kit[i+1], kit[i+2]), quat.setFromAxisAngle(UP, -kit[i+3]), scl.set(kit[i+4], kit[i+5], kit[i+6])));
      mesh.setColorAt(n, col.setHex(kit[i+7]));
    });
    mesh.computeBoundingSphere(); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
  }
  // activity 0–1: floor space nearby, softened over 300 m, relative to the busiest blocks (Midtown)
  const activityGrid = new Float32Array(AW * AH);
  for (let j = 0; j < AH; j++) for (let i = 0; i < AW; i++) {
    let sum = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < AW && jj < AH) sum += floorSpace[jj * AW + ii] * (a || b ? .6 : 1); }
    activityGrid[j * AW + i] = sum;
  }
  const busiest = [...activityGrid].filter(v => v > 0).sort((a, b) => a - b);
  const top98 = busiest[Math.floor(busiest.length * .985)] || 1;
  for (let i = 0; i < activityGrid.length; i++) activityGrid[i] = Math.min(1, Math.sqrt(activityGrid[i] / top98));
  const activity = (x: number, z: number) => {
    const fx = (x - gx0) / AC - .5, fz = (z - gz0) / AC - .5, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const g = (a: number, b: number) => a >= 0 && b >= 0 && a < AW && b < AH ? activityGrid[b * AW + a] : 0;
    return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v;
  };
  const streets: StreetInput = { ways, activity };
  if (screenPos.length) {
    // each screen cycles through a few kinds of ad: a full-bleed photo-like gradient, a brand block with a bold mark,
    // and a scrolling news ticker band. uv is in metres so the 0.6 m LED pixel grid stays square at every size.
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(screenPos, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(signUv, 2));
    g.setAttribute('seed', new T.Float32BufferAttribute(signSeed, 1));
    const mat = new T.ShaderMaterial({
      uniforms: { clock },
      vertexShader: `attribute float seed; varying vec2 vUv; varying float vSeed; varying vec2 vSize;
        void main(){ vUv=uv; vSeed=seed; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform float clock; varying vec2 vUv; varying float vSeed;
        vec3 hue(float h){ return clamp(abs(fract(h+vec3(0.,.667,.333))*6.-3.)-1.,0.,1.); }
        float h1(float n){ return fract(sin(n)*43758.5453); }
        void main(){
          float slot=floor(clock/9.+vSeed*7.), r=h1(slot*1.7+vSeed*91.), kind=floor(r*3.);
          vec3 a=hue(h1(slot+vSeed*13.)), b=hue(h1(slot*3.1+vSeed*5.));
          vec2 p=vUv; vec3 c;
          if(kind<1.){            // photo-like: soft diagonal gradient with a bright subject blob
            c=mix(a*.35,b,smoothstep(0.,1.,fract((p.x*.04+p.y*.06)+r)));
            c+=vec3(1.,.95,.85)*smoothstep(5.,0.,length(p-vec2(6.+r*10.,6.)));
          } else if(kind<2.){     // brand block: flat colour, a white disc logo and a text bar
            c=a*.9+.05; float logo=step(length(p-vec2(5.,fract(p.y/40.)*0.+5.)),3.);
            c=mix(c,vec3(1.),logo); c=mix(c,vec3(1.),step(abs(p.y-2.),.6)*step(.5,fract(p.x*.7))*step(8.5,p.x));
          } else {                // ticker: dark field, a lit band of scrolling "letters"
            c=vec3(.03,.04,.08)+b*.15;
            float band=step(abs(p.y-3.),1.2), ch=step(.35,h1(floor(p.x*1.6-clock*8.)+vSeed));
            c=mix(c,vec3(1.,.85,.35),band*ch);
          }
          vec2 px=fract(p/.6)-.5; c*=1.-.35*smoothstep(.3,.5,max(abs(px.x),abs(px.y)));    // LED grid
          c*=.85+.15*sin(clock*2.+vSeed*40.);
          gl_FragColor=vec4(c*1.6,1.);
          #include <colorspace_fragment>
        }`,
    });
    const m = new T.Mesh(g, mat); m.renderOrder = 1; scene.add(m);
  }
  add(towers.geometry(), buildingMaterial, true);

  // ---------------------------------------------------------------- park trees
  const trees: number[] = [];
  const density: Record<string, number> = { wood: 1 / 55, park: 1 / 210, garden: 1 / 160, grass: 1 / 900 };
  const waterBoxes = waters.map(r => bbox(r[0]));
  const wet = (x: number, z: number) => waters.some((r, k) => { const b = waterBoxes[k]; return x >= b[0] && x <= b[1] && z >= b[2] && z <= b[3] && inPolygon(x, z, r); });
  // pitches, playgrounds and paths stay open
  const open = greens.filter(g => g.kind === 'pitch' || g.kind === 'play' || g.kind === 'track' || g.kind === 'sand');
  const openBoxes = open.map(g => bbox(g.rings[0]));
  const clear = (x: number, z: number) => open.some((g, k) => { const b = openBoxes[k]; return x >= b[0] && x <= b[1] && z >= b[2] && z <= b[3] && inPolygon(x, z, g.rings); });
  greens.forEach((g, gi) => {
    const rate = density[g.kind];
    if (!rate) return;
    const b = bbox(g.rings[0]), n = Math.round((b[1] - b[0]) * (b[3] - b[2]) * rate);
    for (let k = 0; k < n && trees.length < 4 * 70000; k++) {
      const x = b[0] + hash(gi * 7919 + k * 2) * (b[1] - b[0]), z = b[2] + hash(gi * 7919 + k * 2 + 1) * (b[3] - b[2]);
      const ci = Math.floor((x - gx0) / GX), cj = Math.floor((z - gz0) / GX);
      if (ci < 0 || cj < 0 || ci >= GW || cj >= GH || built[cj * GW + ci]) continue;
      if (!inPolygon(x, z, g.rings) || wet(x, z) || clear(x, z)) continue;
      trees.push(x, z, .75 + hash(k * 31 + gi) * .6, hash(k * 17 + gi * 3));
    }
  });
  // street trees on local streets (London planes, honey locusts): one every ~12 m on each side
  for (const r of roads) {
    if (r.cls !== 1 || r.bridge) continue;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], L = a.distanceTo(b), dx = (b.x - a.x) / L, dz = (b.y - a.y) / L;
      for (let s = 8; s < L - 8; s += 12) for (const side of [1, -1]) {
        const h = hash(Math.round(a.x * 3 + s) * 31 + Math.round(a.y) + side);
        if (h < .45) continue;
        const off = r.width / 2 + 1.6, x = a.x + dx * s - dz * off * side, z = a.y + dz * s + dx * off * side;
        const ci = Math.floor((x - gx0) / GX), cj = Math.floor((z - gz0) / GX);
        if (ci < 0 || cj < 0 || ci >= GW || cj >= GH || built[cj * GW + ci]) continue;
        trees.push(x, z, .55 + h * .3, h);
      }
    }
  }
  const crownGeometry = new T.IcosahedronGeometry(4.4, 1).scale(1, .85, 1).translate(0, 8.4, 0);
  const distantCrown = new T.IcosahedronGeometry(4.4, 0).scale(1, .85, 1).translate(0, 8.4, 0);
  const trunkGeometry = new T.CylinderGeometry(.22, .36, 5.6, 5).translate(0, 2.8, 0);
  const crownMaterial = new T.MeshLambertMaterial({ color: 0xffffff });
  const trunkMaterial = new T.MeshLambertMaterial({ color: 0x5b4a3c });
  // The walk camera sees beyond the distance where fog is fully opaque. Skip those groves.
  const groves = new Set<T.InstancedMesh>();
  const plant = (data: number[], parent: T.Object3D, size: number) => {
    for (const grove of batches(data, 4, size, 1)) {
      const crowns = new T.InstancedMesh(crownGeometry, crownMaterial, grove.length);
      const trunks = new T.InstancedMesh(trunkGeometry, trunkMaterial, grove.length);
      grove.forEach((i, n) => {
        const h = data[i+3];
        m.compose(pos.set(data[i], 0, data[i+1]), quat.setFromAxisAngle(UP, h * 6.28), scl.setScalar(data[i+2]));
        crowns.setMatrixAt(n, m); trunks.setMatrixAt(n, m);
        crowns.setColorAt(n, col.setHSL(.27 + h * .06, .38 + h * .12, .16 + h * .05));
      });
      for (const mesh of [crowns, trunks]) { mesh.computeBoundingSphere(); mesh.castShadow = mesh.receiveShadow = true; parent.add(mesh); groves.add(mesh); }
    }
  };
  obstacles.trees(trees);
  plant(trees, scene, CHUNK / 2);
  const summer = new T.Color(1, 1, 1), fall = new T.Color(1.55, .98, .42), bare = new T.Color(.78, .66, .58);

  // ---------------------------------------------------------------- picking sim places in their real footprints
  const local = new T.Ray(), box = new T.Box3(), hit = new T.Vector3();
  function pick(ray: T.Ray) {
    let best: Place | undefined, distance = Infinity;
    for (const p of w.places) {
      if (p.vacantLot) continue;
      const c = Math.cos(-p.rot), s = Math.sin(-p.rot);
      const ox = ray.origin.x - p.x, oz = ray.origin.z - p.z, dx = ray.direction.x, dz = ray.direction.z;
      local.origin.set(ox * c + oz * s, ray.origin.y, -ox * s + oz * c);
      local.direction.set(dx * c + dz * s, ray.direction.y, -dx * s + dz * c);
      const h = p.outdoor ? .3 : Math.max(4, p.floors * 3.4);
      box.min.set(-p.w / 2, 0, -p.d / 2); box.max.set(p.w / 2, h, p.d / 2);
      if (local.intersectBox(box, hit)) {
        const d = local.origin.distanceTo(hit);
        if (d < distance) { best = p; distance = d; }
      }
    }
    return best && { place: best, distance };
  }

  // ---------------------------------------------------------------- storefront signs
  // A painted board over each mapped shop's street door with readable generic lettering for its trade (DELI & GROCERY,
  // PIZZA, LAUNDROMAT...) in the trade's colours (signs.ts), backlit after dark like the real box signs.
  const signs = { value: 0 };
  const atlas = signAtlas();
  const signMaterial = new T.MeshLambertMaterial({ map: atlas.texture, emissive: 0xffffff, emissiveIntensity: 1 });
  signMaterial.onBeforeCompile = shader => {
    shader.uniforms.signs = signs;
    shader.vertexShader = 'attribute vec4 cell; attribute float aspect; varying vec2 vSign; varying vec4 vCell; varying float vAspect;\n'
      + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSign=uv; vCell=cell; vAspect=aspect;');
    // the board's lettering keeps its proportions: a long board gets more margin, a short one a smaller line of text
    shader.fragmentShader = 'uniform float signs; varying vec2 vSign; varying vec4 vCell; varying float vAspect;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `vec2 q=vSign-.5;
      if (vAspect>${SIGN_ASPECT.toFixed(4)}) q.x*=vAspect/${SIGN_ASPECT.toFixed(4)}; else q.y*=${SIGN_ASPECT.toFixed(4)}/vAspect;
      q=clamp(q+.5,vec2(.012,.06),vec2(.988,.94));
      diffuseColor*=texture2D(map,vCell.xy+q*vCell.zw);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance=diffuseColor.rgb*.6*signs;');
  };
  const SIGN_H = 1;
  const signGeometry = new T.BoxGeometry(1, SIGN_H, .16);
  const signMesh = (list: number[][]) => {
    const geometry = signGeometry.clone(), N = Math.max(1, list.length);
    const cells = new Float32Array(N * 4), aspects = new Float32Array(N).fill(SIGN_ASPECT);
    const mesh = new T.InstancedMesh(geometry, signMaterial, N);
    const m = new T.Matrix4(), qt = new T.Quaternion(), v = new T.Vector3(), sc = new T.Vector3();
    let n = 0;
    for (const [x, z, ang, wd, kind] of list) {
      if (wd < 2) continue;
      const h = hash(Math.round(x * 7) ^ Math.round(z * 13)), width = Math.max(2.5, wd) * (.8 + .2 * h);
      qt.setFromAxisAngle(UP, ang);
      v.set(x + Math.sin(ang) * .2, 3.95 + (h - .5) * .3, z + Math.cos(ang) * .2);
      mesh.setMatrixAt(n, m.compose(v, qt, sc.set(width, 1, 1)));
      mesh.setColorAt(n, col.setScalar(.92 + .08 * hash(n * 31 + 7)));
      cells.set(atlas.cell(kind, hash(Math.round(x * 3) + Math.round(z * 5) * 7919)), n * 4);
      aspects[n++] = width / SIGN_H;
    }
    geometry.setAttribute('cell', new T.InstancedBufferAttribute(cells, 4));
    geometry.setAttribute('aspect', new T.InstancedBufferAttribute(aspects, 1));
    mesh.count = n; mesh.receiveShadow = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  };
  if (map.shops?.length) scene.add(signMesh(map.shops));

  // ---------------------------------------------------------------- Liberty Island
  // The tiled map contains the pedestal tiers but drops Fort Wood's outline. Restore
  // its eleven points from OSM w32965412, relative to the centre of w229651145.
  const star = new T.Shape([
    [-39.7,3.5],[-48.4,-10.3],[-33.9,-18.6],[-36.4,-32.9],[-25,-30.5],[-20.2,-33.8],
    [-18.3,-45.4],[-5.3,-37.8],[8.8,-46.8],[17.4,-32.9],[31.1,-35.2],[28.5,-19.7],
    [44.4,-17.1],[37,-3.5],[48,12.8],[33,18.6],[28,44.1],[2.2,38.4],[-9.9,49.8],
    [-20.4,33.6],[-35.5,35.4],[-31.9,20.1],[-48,16.2],
  ].map(([x,z]) => new T.Vector2(x,-z)));
  const fort = new T.Mesh(new T.ExtrudeGeometry(star, { depth: 10, bevelEnabled: false }).rotateX(-Math.PI/2),
    new T.MeshLambertMaterial({ color: 0xa29382 }));
  fort.position.set(-4977.75, 0, 7633.25);
  fort.castShadow = fort.receiveShadow = true;
  scene.add(fort);

  // NPS measurements, in metres above the 46.9 m pedestal. Local +Z faces
  // the harbour, so the torch is in her right hand (local -X).
  const copper = new T.MeshLambertMaterial({ color: 0x7fae9c }), flame = new T.MeshLambertMaterial({ color: 0xe0a640, emissive: 0xffb347, emissiveIntensity: .2 });
  const statue = new T.Group();
  const part = (geo: T.BufferGeometry, x: number, y: number, z: number, mat: T.Material = copper, rz = 0, rx = 0) => {
    const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, 0, rz); m.castShadow = m.receiveShadow = true; statue.add(m);
  };
  part(new T.CylinderGeometry(5.335, 6.5, 21, 12).scale(1,1,.82), 0, 10.5, 0);
  part(new T.CylinderGeometry(4.5, 5.335, 8, 12).scale(1,1,.82), 0, 25, 0);
  part(new T.SphereGeometry(1, 12, 8).scale(1.525,2.63,1.85), 0, 31.23, .3);
  for (let k = 0; k < 7; k++) {
    const a = (k - 3) * .49, ray = new T.ConeGeometry(.35, 3.6, 4).translate(0, 1.8, 0);
    const m = new T.Mesh(ray, copper); m.position.set(Math.sin(a) * 1.23, 32.5, Math.cos(a) * 1.46 + .3);
    m.rotation.set(Math.cos(a) * 1.15, 0, -Math.sin(a) * 1.15); statue.add(m);
  }
  part(new T.CylinderGeometry(1.05, 1.83, 12.8, 8), -5, 33.6, .8, copper, .18);
  part(new T.CylinderGeometry(1.75, .85, 3.5, 8), -6.15, 41.5, .8);
  part(new T.ConeGeometry(1.25, 2.8, 7), -6.15, 44.65, .8, flame);
  part(new T.BoxGeometry(.61, 7.19, 4.14), 4.6, 23.4, 2.55, copper, -.24, -.2);
  part(new T.CylinderGeometry(1.2, 1.45, 6.2, 8), 4.65, 21.3, 1.45, copper, -.13, 1.19);
  statue.position.set(-4977.75, 46.9, 7633.25); statue.rotation.y = .578;
  scene.add(statue);
  const sights = landmarks(scene);

  // ---------------------------------------------------------------- the other boroughs, streamed by tile
  // Brooklyn, Queens, the Bronx and Staten Island come as 2 km tiles (public/maps/nyc) loaded around the camera and
  // dropped when it moves away: streets, parks, water, every building extruded to its mapped height, shop signs.
  type Tile = { q: number; names?: string[]; roads: [number, number, number, number, number[]][]; buildings: CityMap['buildings']; green: [string, number[][]][]; water: [number, number[][]][]; shops: number[][] };
  const TILE = 2000, phoneLike = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches, MAXT = phoneLike ? 6 : 14;
  const tileObstacles = new Map<string, WalkGrid>();
  const traffic = boroughTraffic(scene, w);
  const walkers = boroughPeople(scene, w, boroughAt);
  const unpainted = new Map<string, ReturnType<typeof decodeRoads>>();
  let directions: Record<string, string> = {};
  const tileSet = new Set<string>(), loaded = new Map<string, T.Group>(), pending = new Set<string>(), queue: [string, Tile][] = [];
  let indexed = false;
  fetch(import.meta.env.BASE_URL + 'maps/nyc/index.json').then(r => r.json()).then((ix: { tiles: [number, number, number][]; oneway?: Record<string, string>; junctions?: number[][] }) => {
    directions = ix.oneway ?? {};
    for (const [x, z, width] of ix.junctions ?? []) seams.set(x * 100000 + z, width / 2);
    for (const [i, j] of ix.tiles) tileSet.add(`${i},${j}`);
  }).catch(() => { /* tiles are optional: Manhattan alone still works */ }).finally(() => { indexed = true; });
  // One shared flight of stone steps. Doors and stoops use the same first bay on the street wall.
  const steps = new T.Shape();
  steps.moveTo(0, 0); steps.lineTo(0, 1.05); steps.lineTo(.7, 1.05);
  for (let i = 1; i <= 6; i++) {
    steps.lineTo(.7 + i * .27, (7-i) * .15); steps.lineTo(.7 + i * .27, (6-i) * .15);
  }
  steps.closePath();
  const stoopGeometry = new T.ExtrudeGeometry(steps, { depth: 1.65, bevelEnabled: false }).translate(0, 0, -.825).rotateY(-Math.PI/2);
  const stoopMaterial = new T.MeshLambertMaterial({ color: 0x90796b });
  // Geometry stays private until the last slice. Panning away can discard the generator
  // without publishing phantom collisions, traffic, or half-built meshes.
  function* buildTile(d: Tile, ti: number, tj: number) {
    // 4 m building cells over the tile (plus a margin), so street and park trees stay out of buildings
    const ox = ti * TILE - 100, oz = tj * TILE - 100, CW = (TILE + 200) / 4, cells = new Uint8Array(CW * CW);
    const cellAt = (x: number, z: number) => { const i = Math.floor((x - ox) / 4), j = Math.floor((z - oz) / 4); return i < 0 || j < 0 || i >= CW || j >= CW ? -1 : j * CW + i; };
    const solids = new WalkGrid();
    const g = new T.Group(), tq = d.q, gr = new Soup(), wa = new Soup(), bs = new TileBuildings(d.buildings.length);
    const id = `${ti},${tj}`, tileRoads = decodeRoads(d.roads, tq, directions[id] ?? '', d.names ?? []);
    labels.add(id, tileRoads);
    const local = buildRoads(tileRoads);
    yield;
    const nearest = frontages(tileRoads, gr), stoops: number[] = [], signs = d.shops.slice();
    // Mapped shop boards take precedence over inferred retail, including on mixed-use blocks.
    const shops = new Map<number, number[][]>();
    for (const sign of d.shops) {
      const ix = Math.floor(sign[0]/16), iz = Math.floor(sign[1]/16);
      for (let i = ix-1; i <= ix+1; i++) for (let j = iz-1; j <= iz+1; j++) {
        const key = i*4096+j, list = shops.get(key);
        if (list) list.push(sign); else shops.set(key, [sign]);
      }
    }
    const openSpace = new WalkGrid();
    const parks = d.green.map(([kind, packed]) => {
      const rings = packed.map(r => unpack(r, tq));
      flat(gr, rings, .04 + (kind === 'park' || kind === 'wood' ? 0 : .02), col.setHex(GREEN[kind] ?? 0x8db06c), kind === 'sand' ? 4 : 1);
      if (kind === 'pitch' || kind === 'play' || kind === 'track' || kind === 'sand') openSpace.add(rings);
      return {kind, rings};
    });
    for (const [, rings] of d.water) {
      const rs = rings.map(r => unpack(r, tq)), b = bbox(rs[0]);
      solids.add(rs, b); openSpace.add(rs, b);
      flat(wa, rs, .07, col.setHex((b[1] - b[0]) * (b[3] - b[2]) > 4e5 ? 0x2f5062 : 0x4a6f80), 2);
    }
    yield;
    const building = ([style, base, top, colour, roofColour, packed, roof]: CityMap['buildings'][number]) => {
      const rings = packed.map(r => unpack(r, tq)).filter(r => r.length >= 3);
      if (!rings.length || top - base < .5) return;
      const fb = bbox(rings[0]);
      if (base < 1.9) solids.add(rings, fb);
      for (let x = Math.floor(fb[0] / 4) * 4 + 2; x < fb[1]; x += 4) for (let z = Math.floor(fb[2] / 4) * 4 + 2; z < fb[3]; z += 4) {
        const c = cellAt(x, z); if (c >= 0 && !cells[c] && inPolygon(x, z, rings)) cells[c] = 1;
      }
      if (replacesLandmark(fb, top)) return;
      const r = rings[0], footprint = Math.abs(area(r));
      if (footprint < 2) return; // quantisation can collapse a thin annex to a line
      const seed = hash(Math.round(r[0].x * 3) * 92821 ^ Math.round(r[0].y * 3)), k = Math.floor(seed * 1e6);
      let dx = 0, dz = 0, longest = 0;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i+1) % r.length], l = a.distanceToSquared(b);
        if (l > longest) { longest = l; dx = b.x - a.x; dz = b.y - a.y; }
      }
      dx /= Math.sqrt(longest); dz /= Math.sqrt(longest);
      let lo = Infinity, hi = -Infinity, left = Infinity, right = -Infinity;
      for (const p of r) {
        const t = p.x * dx + p.y * dz, u = p.y * dx - p.x * dz;
        lo = Math.min(lo, t); hi = Math.max(hi, t); left = Math.min(left, u); right = Math.max(right, u);
      }
      const x = (dx * (lo + hi) - dz * (left + right)) / 2, z = (dz * (lo + hi) + dx * (left + right)) / 2;
      const length = (hi - lo) / 2, width = (right - left) / 2, h = top - base;
      const street = nearest(x, z), borough = district(x, z);
      const gap = street.distance - Math.abs(dx * street.rx + dz * street.rz) * length - Math.abs(dx * street.rz - dz * street.rx) * width;
      const small = footprint < 275 && h < 13 && width < 7.5;
      const suburban = borough === 5 || (borough === 3 && z > 13200) || (borough === 4 && (x > 7400 || h < 9));
      const nearby = shops.get(Math.floor(x/16)*4096 + Math.floor(z/16));
      const board = nearby?.find(([sx, sz, angle]) =>
        inside(sx - Math.sin(angle) * 1.1, sz - Math.cos(angle) * 1.1, r));
      const shop = !!board || (street.main && gap < 9 && h >= 4.6 && h <= 10 && footprint > 70 && footprint < 1100 && style === 0);
      const kind = base > 1 || style === 1 || style === 6 || (roof && roof[0] !== 1) ? style
        : style === 4 || h < 4.3 || (footprint > 750 && h < 12) ? SHED
        : shop ? SHOP
        : small && (roof || suburban || (borough === 4 && street.block > .62 && h < 10.5)) ? FRAME
        : footprint < 240 && h < 16 ? ROW
        : h >= 30 && h < 88 && footprint > 330 ? SLAB
        : h < 30 ? WALKUP : style;
      const palette = BLOCK_COLOURS[kind - ROW] ?? WALL[style] ?? WALL[0];
      const tone = .56 * street.block + .44 * seed;
      col.setHex(palette[Math.floor(tone * palette.length)]);
      if (colour >= 0) { col.lerp(tmp.setHex(colour), .5).getHSL(hsl); if (hsl.s > .24) col.setHSL(hsl.h, .24, hsl.l); }
      col.multiplyScalar(.9 + hash(k * 7 + 3) * .2);
      const pitched = kind === FRAME && rings.length === 1 && footprint > 4 * length * width * .78 && width > 1.6;
      const shape = pitched ? 1 : roof ? roof[0] : 0;
      const rise = pitched ? Math.min(h * .34, width * .68, 3.2) : roof ? roof[1] : 0;
      const eave = shape === 1 || shape === 2 ? top - rise : top;
      const para = !shape && h > 7 && kind !== ROW && kind !== SHED ? .65 : 0;
      const lawn = kind === FRAME || kind === ROW || kind === SLAB;
      if (lawn || ((kind === SHED || kind === SHOP) && footprint > 330)) {
        const pad = kind === FRAME ? 6 : kind === ROW ? 3 : kind === SLAB ? 8 : 9;
        const back = (kind === ROW || kind === FRAME) && street.distance < 26 && Math.abs(dx*street.rx + dz*street.rz) > .72
          ? -Math.sign(dx*street.rx + dz*street.rz) * 5 : 0;
        yard(gr, x+dx*back, z+dz*back, dx, dz, length + pad + Math.abs(back), width + (kind === ROW ? .5 : pad * .65),
          tmp.setHex(lawn ? 0x819263 : 0x727478), lawn);
      }

      // Pick one facade for the entrance. Reserve enough space on the lot for the stoop, and
      // never put a shop sign around the corner from its display windows.
      let front = -1, best = 0, stoop = false;
      const sign = area(r) > 0 ? 1 : -1;
      if (kind >= ROW) for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length], l = a.distanceTo(b);
        if (l < 3.4) continue;
        const nx = sign*(b.y-a.y)/l, nz = -sign*(b.x-a.x)/l;
        // The board can be far from the middle of a long strip. Match its outward normal
        // and distance to the wall plane, so the windows wrap the signed side of the corner.
        const score = board ? (nx*Math.sin(board[2]) + nz*Math.cos(board[2])) /
          (1 + Math.abs((board[0]-a.x)*nx + (board[1]-a.y)*nz))
          : (nx*street.rx + nz*street.rz) * Math.min(l / 6, 1);
        if (score > best) { front = i; best = score; }
      }
      if (front >= 0) {
        const a = r[front], b = r[(front+1) % r.length], l = a.distanceTo(b);
        const nx = sign * (b.y-a.y) / l, nz = -sign * (b.x-a.x) / l;
        const mx = (a.x+b.x)/2, mz = (a.y+b.y)/2;
        if (kind === SHOP && !board && l >= 4 && !nearby?.some(s => Math.abs(s[0]-mx) < l/2 && Math.abs(s[1]-mz) < l/2))
          signs.push([mx, mz, Math.atan2(nx, nz), Math.min(l - .5, 7), Math.floor(hash(k * 31) * 10)]);
        if ((kind === ROW || kind === FRAME) && gap > .5 && gap < 20 && best > .7 && l >= 4.5) {
          const t = .5 / Math.max(kind === ROW ? 2 : 1, Math.round(l / (kind === ROW ? 2.3 : 3)));
          const px = a.x + (b.x-a.x)*t, pz = a.y + (b.y-a.y)*t;
          stoop = gap > 2.45 && kind === ROW;
          if (stoop) stoops.push(px, pz, Math.atan2(nx, nz));
          yard(gr, px + nx*gap/2, pz + nz*gap/2, nx, nz, gap/2, .72, tmp.setHex(0xaaa69c), false, .032);
        }
      }
      const edge = (_mx: number, _mz: number, nx: number, nz: number, i: number) => {
        if (i < 0) return kind;
        if (i === front) return kind + (kind === ROW && !stoop ? 20 : 10);
        if (kind === ROW && Math.abs(nx * street.rx + nz * street.rz) < .42) return 8;
        return kind;
      };
      if (eave - base > .3) walls(bs, rings, base, eave + para, col, kind, seed, false, kind >= ROW ? edge : undefined);
      if (para) walls(bs, rings, top, top + para, tmp.copy(col).multiplyScalar(.82), 7, 0, true);
      if (roofColour >= 0) { col.setHex(roofColour).getHSL(hsl); if (hsl.s > .22) col.setHSL(hsl.h, .22, hsl.l); }
      else col.setHex(shape ? SHINGLE[Math.floor(hash(k * 17) * 4)] : style === 1 ? 0x8c9096 :
        kind === SHED && footprint > 500 ? 0xa8a8a3 : MEMBRANE[Math.floor((street.block * .42 + hash(k * 13 + 5) * .58) * MEMBRANE.length)]);
      if (pitched) hip(bs, r, x, z, dx, dz, Math.max(0, length - width * (.38 + .45 * street.block)), eave, top, col);
      else if ((shape === 1 || shape === 2) && rings.length === 1 && inside(x, z, r)) crown(bs, r, Math.max(base, eave), top, shape, col);
      else flat(bs, rings, eave, col, 10);
    };
    for (let i = 0; i < d.buildings.length; i++) {
      building(d.buildings[i]);
      if (i % 256 === 255) yield;
    }
    // trees: London planes and honey locusts along local streets, scattered stands in parks and woods
    const tt: number[] = [], free = (x: number, z: number) => { const c = cellAt(x, z); return c >= 0 && !cells[c] && !openSpace.has(x, z); };
    for (const [cls, width, flags, , packed] of d.roads) {
      if (cls !== 1 || flags & 1) continue;
      const pts = unpack(packed, tq);
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], L = a.distanceTo(b), dx = (b.x - a.x) / L, dz = (b.y - a.y) / L;
        for (let s = 8; s < L - 8; s += 12) for (const side of [1, -1]) {
          const h = hash(Math.round(a.x * 3 + s) * 31 + Math.round(a.y) + side);
          if (h < .4) continue;
          const off = width / 2 + 1.6, x = a.x + dx * s - dz * off * side, z = a.y + dz * s + dx * off * side;
          if (free(x, z)) tt.push(x, z, .55 + h * .3, h);
        }
      }
    }
    yield;
    for (const [gi, {kind, rings: rs}] of parks.entries()) {
      const rate = density[kind]; if (!rate) continue;
      const b = bbox(rs[0]), n = Math.min(3000, Math.round((b[1] - b[0]) * (b[3] - b[2]) * rate));
      for (let k = 0; k < n; k++) {
        const x = b[0] + hash(gi * 7919 + k * 2 + ti * 131) * (b[1] - b[0]), z = b[2] + hash(gi * 7919 + k * 2 + 1 + tj * 137) * (b[3] - b[2]);
        if (free(x, z) && inPolygon(x, z, rs)) tt.push(x, z, .75 + hash(k * 31 + gi) * .6, hash(k * 17 + gi * 3));
      }
      if (n > 512) yield;
    }
    solids.trees(tt);
    yield;
    plant(tt, g, tt.length > 16000 ? TILE / 4 : TILE / 2);
    const part = (s: Soup, m: T.Material, shadow = false) => { if (!s.i.length) return; const mesh = new T.Mesh(s.geometry(), m); mesh.receiveShadow = true; mesh.castShadow = shadow; g.add(mesh); };
    part(local.street, roadMaterial); part(local.decks, deckMaterial, true);
    part(gr, groundMaterial); part(wa, poolMaterial); part(bs, buildingMaterial, true);
    if (signs.length) g.add(signMesh(signs));
    if (stoops.length) {
      const stairs = new T.InstancedMesh(stoopGeometry, stoopMaterial, stoops.length / 3);
      for (let i = 0; i < stoops.length; i += 3)
        stairs.setMatrixAt(i / 3, m.makeRotationY(stoops[i+2]).setPosition(stoops[i], 0, stoops[i+1]));
      stairs.receiveShadow = true; g.add(stairs);
    }
    tileObstacles.set(id, solids);
    unpainted.set(id, tileRoads);
    traffic.load(id, local.ways); walkers.load(id, local.ways);
    return g;
  }
  const drop = (key: string) => {
    const g = loaded.get(key); if (!g) return;
    unpainted.delete(key);
    traffic.drop(key); walkers.drop(key); labels.drop(key);
    tileObstacles.delete(key);
    scene.remove(g); loaded.delete(key);
    g.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      if (o.geometry !== stoopGeometry && o.geometry !== signGeometry && o.geometry !== crownGeometry &&
          o.geometry !== distantCrown && o.geometry !== trunkGeometry) o.geometry.dispose();
      if (o instanceof T.InstancedMesh) { groves.delete(o); o.dispose(); }
    });
  };
  const lensTarget = new T.Vector3();
  let job: {key: string; work: ReturnType<typeof buildTile>} | undefined;
  /** Keeps the tiles within reach of the view loaded (nearest first, a couple of fetches at a time) and builds at most one per frame. */
  const view = (x: number, z: number, radius: number, lens?: T.OrthographicCamera) => {
    const streetView = scene.fog instanceof T.Fog && scene.fog.far <= 1500;
    const fog = streetView ? 1500 : Infinity;
    for (const mesh of groves) {
      const {center, radius: r} = mesh.boundingSphere!;
      const distance = (center.x-x)**2 + (center.z-z)**2;
      mesh.visible = distance <= (fog+r)**2;
      if (mesh.material === crownMaterial)
        mesh.geometry = streetView && distance > (r+180)**2 ? distantCrown : crownGeometry;
    }
    if (!tileSet.size) return;
    const R = T.MathUtils.clamp(radius, 1500, 6000), want: [string, number, number][] = [];
    // The map is rotated and foreshortened. Prefer visible corners over closer off-screen
    // tiles, with a little hysteresis to avoid swapping two edge tiles on every pan.
    const yaw = lens ? Math.atan2(lens.position.x-x, lens.position.z-z) : 0;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const halfW = lens ? lens.right/lens.zoom : 0;
    const halfH = lens ? lens.top/lens.zoom * lens.position.distanceTo(lensTarget.set(x,0,z))/lens.position.y : 0;
    for (let i = Math.floor((x - R) / TILE); i <= Math.floor((x + R) / TILE); i++)
      for (let j = Math.floor((z - R) / TILE); j <= Math.floor((z + R) / TILE); j++) {
        const key = `${i},${j}`;
        if (!tileSet.has(key)) continue;
        const dx = (i + .5) * TILE - x, dz = (j + .5) * TILE - z, distance = Math.hypot(dx,dz);
        const edge = Math.hypot(Math.max(0,Math.abs(c*dx-s*dz)-halfW), Math.max(0,Math.abs(s*dx+c*dz)-halfH));
        want.push([key, distance, edge + distance*.12 - (loaded.has(key) ? 70 : 0)]);
      }
    want.sort((a, b) => a[2] - b[2]);
    const keep = new Set(want.slice(0, MAXT).map(([k]) => k));
    if (job && !keep.has(job.key)) job = undefined;
    for (let i = queue.length-1; i >= 0; i--) if (!keep.has(queue[i][0])) queue.splice(i,1);
    // Keep recently zoomed-out neighbours resident until their slots are needed. A close
    // inspection and return to the same map should not rebuild the entire neighbourhood.
    for (const key of loaded.keys()) {
      const [i,j] = key.split(',').map(Number);
      if (Math.hypot((i+.5)*TILE-x,(j+.5)*TILE-z) > 8500) drop(key);
    }
    for (const key of keep) {
      if (pending.size >= 2 || queue.length + pending.size >= 3) break;
      if (loaded.has(key) || job?.key === key || pending.has(key) || queue.some(([id]) => id === key)) continue;
      pending.add(key);
      fetch(`${import.meta.env.BASE_URL}maps/nyc/${key.replace(',', '_')}.json`).then(r => r.json()).then((d: Tile) => queue.push([key, d]))
        .catch(() => tileSet.delete(key)).finally(() => pending.delete(key));
    }
    // Paint is subpixel on the overview. Build it near street level, one tile at a time on a separate frame.
    if (radius <= 1500) for (const [id, distance] of want) {
      const data = unpainted.get(id), group = loaded.get(id);
      if (!data || !group || distance > 2200) continue;
      const lines = markings(data);
      if (lines.i.length) {
        const mesh = new T.Mesh(lines.geometry(), paintMaterial);
        mesh.receiveShadow = true; mesh.renderOrder = 1; group.add(mesh);
      }
      unpainted.delete(id);
      return;
    }
    if (!job) for (const key of keep) {
      const i = queue.findIndex(([id]) => id === key);
      if (i < 0) continue;
      const [ti, tj] = key.split(',').map(Number);
      job = {key, work: buildTile(queue.splice(i,1)[0][1], ti, tj)};
      break;
    }
    if (!job) return;
    const deadline = performance.now() + (lens ? 9 : 4);
    do {
      const result = job.work.next();
      if (!result.done) continue;
      if (loaded.size >= MAXT) for (const id of loaded.keys()) {
        if (!keep.has(id)) { drop(id); break; }
      }
      loaded.set(job.key, result.value); scene.add(result.value);
      job = undefined;
      return true;
    } while (performance.now() < deadline);
  };
  /** Whether a walker at (x, z) would be inside a building or in the water (first-person walking). */
  const solid = (x: number, z: number) => {
    if (!onLand(x, z)) return true;
    if (obstacles.has(x,z)) return true;
    for (const grid of tileObstacles.values()) if (grid.has(x,z)) return true;
    return false;
  };
  /** Wait for the tile underfoot and immediate neighbours at a seam, even if the index is still loading. */
  const ready = (x: number, z: number) => {
    if (!indexed) return false;
    for (let i = Math.floor((x-60)/TILE); i <= Math.floor((x+60)/TILE); i++)
      for (let j = Math.floor((z-60)/TILE); j <= Math.floor((z+60)/TILE); j++) {
        const key = `${i},${j}`;
        if (tileSet.has(key) && !loaded.has(key)) return false;
      }
    return true;
  };
  // the whole city's land, for the camera's limits (New Jersey, traced last, is left out)
  const extent = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const b of landBoxes.slice(0, -1)) { extent.minX = Math.min(extent.minX, b[0]); extent.maxX = Math.max(extent.maxX, b[1]); extent.minZ = Math.min(extent.minZ, b[2]); extent.maxZ = Math.max(extent.maxZ, b[3]); }

  const labels = streetNames(scene, solid, map.labels);
  labels.add('core', roads);
  return {
    streets, traffic, walkers, labels,
    transit: transitInput,
    sync() { /* the real map is static; sim places sit in buildings that are already drawn */ },
    residents() { /* room lights follow the time of day (see update) */ },
    mood(_: boolean) { /* the mood lens needs per-place buildings; not drawn on real maps yet */ },
    weather(_weather: Weather, dt: number) {
      clock.value = (clock.value + dt) % 1e4; wclock.value = clock.value;
      // Weather runs every frame, while update below only runs on simulation steps and zoom changes.
      sights.update(1 - day.value, dt);
    },
    update(depth: number, power: number, _near: boolean, t: number) {
      cover.value = (1 - Math.exp(-depth / 3.8)) * .8;
      // share of rooms lit: most in the evening, few after midnight, some before dawn
      const h = minuteOfDay(t) / 60;
      const share = h >= 17 ? .85 : h < 1 ? .6 : h < 5 ? .22 : h < 8 ? .55 : .5;
      lights.value = power * share; day.value = 1 - power;
      buildingMaterial.emissiveIntensity = 1.5;
      traffic.headlights(power);
      deckMaterial.emissiveIntensity = roadMaterial.emissiveIntensity = power * .025; lamps.value = power * .7; signs.value = power * .9; flame.emissiveIntensity = .2 + power * 1.6;
      const f = foliage(t);
      season.value.setRGB(1, 1, 1).lerp(tmp.setRGB(.86, .84, .72), 1 - f.lawn);
      crownMaterial.color.copy(summer).lerp(fall, f.autumn).lerp(bare, 1 - f.leaves);
    },
    pick,
    view,
    extent,
    solid,
    ready,
    /** whether (x, z) is land rather than water */
    land: onLand,
    borough: boroughAt,
  };
}
