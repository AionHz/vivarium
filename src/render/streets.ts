import * as T from 'three';
import { minuteOfDay, dow, DAY } from '../sim/calendar.ts';
import type { WorldState } from '../sim/types.ts';
import { Crowd, vehiclePaint, sidewalkCrowd, type Walker } from './actors.ts';
import { busGeometry, carGeometry, ferryGeometry, truckGeometry } from './assets.ts';

// Street life on a real map: the traffic and sidewalk crowds of the whole city, drawn around wherever you look.
// The simulation follows a few thousand residents in full detail; everyone else on the street is drawn here at
// real densities, so Midtown at 5 PM is packed and Inwood at 3 AM is nearly empty.
//
// Traffic: every car follows the one ahead (the Intelligent Driver Model, Treiber et al. 2000) and stops for
// signals. Signals run a 90 s cycle, avenues first, offset along the grid for a green wave (NYC DOT times most
// Manhattan avenues this way). Cars keep to their lane, carry on into the next block when a street changes name,
// and join or leave the stream (garages, side streets, the curb) so each block holds its target density.
// Mix (approx.): taxis and app cabs carry more than half of Midtown's traffic (Schaller Consulting, "Empty Seats,
// Full Streets", 2017); box trucks and vans about one in eight; MTA buses on the avenues.
// Visual only: it runs on real seconds, never touches the simulation and never uses w.rng.

export interface Way { cls: number; width: number; oneway: boolean; name: string; pts: T.Vector3[] }
export interface StreetInput { ways: Way[]; activity: (x: number, z: number) => number }

const CYCLE = 90, WAVE = 12;                                  // signal cycle (s); green-wave speed along the grid (m/s)
const AX = Math.sin(29 * Math.PI / 180), AZ = -Math.cos(29 * Math.PI / 180);   // Manhattan's avenues run 29° east of north
// share of the day's peak, by hour (approx.; NYC DOT counts: a morning ramp, a flat midday, an evening peak)
const DRIVE = [.35, .25, .18, .15, .18, .3, .6, .85, .95, .95, .93, .93, .95, .95, 1, 1, 1, .98, .9, .8, .7, .62, .55, .45];
const WALK = [.25, .15, .1, .08, .08, .1, .2, .45, .75, .8, .75, .8, 1, .95, .8, .8, .9, 1, .85, .75, .62, .52, .42, .32];
const PAINT = [0xc5c9cc, 0x1b1d21, 0x262d36, 0x364c63, 0xb94740, 0x66776f, 0xe4e4e0, 0x8d949a, 0x1b1d21, 0xe9e9e6];
// Staten Island Ferry: Whitehall (Manhattan) to St. George, about 25 minutes, west of Governors Island
const FERRY: [number, number][] = [[-2311, 6434], [-2293, 6562], [-2650, 6750], [-3800, 7900], [-5000, 9500], [-6300, 11300], [-7110, 12572], [-7233, 12626]];

const enum Kind { Car, Taxi, Truck, Bus }
const LEN = [4.4, 4.4, 7.4, 12.2];
type Car = { u: number; v: number; lat: number; kind: Kind; hex: number; fade: number; leaving: boolean; stop: number };
type Stop = { u: number; offset: number; major: boolean; x: number; y: number; z: number; heading: number };
type Lane = {
  way: number; dir: 1 | -1; off: number; curb: boolean; v0: number; L: number; cars: Car[]; stops: Stop[];
  next: number[]; active: boolean; minX: number; maxX: number; minZ: number; maxZ: number; bus: boolean;
};
type Stroke = { pts: T.Vector3[]; s: number[]; L: number; cls: number; width: number; oneway: boolean };

const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/** Signal state for an approach at time t: 0 green, 1 amber, 2 red. */
function signal(t: number, stop: Stop) {
  const ph = (((t + stop.offset) % CYCLE) + CYCLE) % CYCLE / CYCLE;
  return stop.major ? (ph < .55 ? 0 : ph < .59 ? 1 : 2) : (ph >= .62 && ph < .93 ? 0 : ph >= .62 && ph < .97 ? 1 : 2);
}

const hourShare = (table: number[], t: number) => {
  const m = minuteOfDay(t) / 60, h = Math.floor(m) % 24, f = m - Math.floor(m);
  const weekend = dow(t) === 0 || dow(t) === 6;
  return (table[h] * (1 - f) + table[(h + 1) % 24] * f) * (weekend ? (table === WALK ? .85 : .7) : 1);
};

export const trafficShare = (t: number) => hourShare(DRIVE, t);
export const walkShare = (t: number) => hourShare(WALK, t);

// Test exactly the visible instances. Local +Z is the vehicle's long axis. Ignore elevated decks.
export function carFootprint(fleet: Crowd, x: number, z: number, length = 4.4) {
  const { count, instanceMatrix: { array: a } } = fleet.mesh;
  for (let i = 0; i < count * 16; i += 16) {
    const dx = x - a[i + 12], dz = z - a[i + 14];
    if (a[i + 13] > 2 || Math.abs(dx) > 7 || Math.abs(dz) > 7) continue;
    if (Math.abs(dx * a[i + 8] + dz * a[i + 10]) <= length / 2 + .4 &&
        Math.abs(dx * a[i] + dz * a[i + 2]) <= (length > 5 ? 1.65 : 1.4)) return true;
  }
  return false;
}

export function streetLife(scene: T.Scene, w: WorldState, input: StreetInput) {
  // ---------------------------------------------------------------- join OSM ways into continuous streets
  const key = (p: T.Vector3) => `${Math.round(p.x)},${Math.round(p.z)}`;
  const ways = input.ways.filter(r => r.pts.length >= 2);
  const starts = new Map<string, number[]>();
  ways.forEach((r, i) => { const k = key(r.pts[0]); const l = starts.get(k); if (l) l.push(i); else starts.set(k, [i]); });
  const used = new Uint8Array(ways.length);
  const dirOf = (a: T.Vector3, b: T.Vector3) => { const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L]; };
  const strokes: Stroke[] = [];
  ways.forEach((r, i) => {
    if (used[i]) return;
    used[i] = 1;
    const pts = [...r.pts];
    for (;;) {                                               // follow the same street straight on
      const [ex, ez] = dirOf(pts[pts.length - 2], pts[pts.length - 1]);
      const next = (starts.get(key(pts[pts.length - 1])) ?? []).find(j => {
        const o = ways[j];
        if (used[j] || o.cls !== r.cls || o.oneway !== r.oneway || o.name !== r.name) return false;
        const [nx, nz] = dirOf(o.pts[0], o.pts[1]);
        return ex * nx + ez * nz > .82;
      });
      if (next === undefined) break;
      used[next] = 1; pts.push(...ways[next].pts.slice(1));
    }
    const s = [0];
    for (let k = 1; k < pts.length; k++) s.push(s[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
    strokes.push({ pts, s, L: s[s.length - 1], cls: r.cls, width: r.width, oneway: r.oneway });
  });
  const roads = strokes.filter(k => k.cls >= 1 && k.cls <= 3 && k.L > 20);
  const paths = strokes.filter(k => k.L > 15 && (k.cls <= 2 || k.cls >= 4));

  /** Point and heading at distance s along a stroke, shifted sideways by `side` metres (right of travel). */
  const at = (k: Stroke, s: number, side: number, out: { x: number; y: number; z: number; dx: number; dz: number }) => {
    s = Math.min(k.L, Math.max(0, s));
    let lo = 0, hi = k.s.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (k.s[m] <= s) lo = m; else hi = m; }
    const a = k.pts[lo], b = k.pts[hi], f = (s - k.s[lo]) / Math.max(1e-6, k.s[hi] - k.s[lo]);
    const L = k.s[hi] - k.s[lo] || 1, dx = (b.x - a.x) / L, dz = (b.z - a.z) / L;
    out.x = a.x + (b.x - a.x) * f - dz * side; out.z = a.z + (b.z - a.z) * f + dx * side; out.y = a.y + (b.y - a.y) * f;
    out.dx = dx; out.dz = dz;
    return out;
  };
  const P = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };

  // ---------------------------------------------------------------- intersections and signals
  const rank = (k: Stroke) => {                               // avenues outrank streets; a bigger road outranks a smaller one
    const [dx, dz] = dirOf(k.pts[0], k.pts[k.pts.length - 1]);
    return k.cls * 2 + Math.abs(dx * AX + dz * AZ);
  };
  const meet = new Map<string, number[]>();
  roads.forEach((k, i) => k.pts.forEach(p => { const id = key(p); const l = meet.get(id); if (!l) meet.set(id, [i]); else if (l[l.length - 1] !== i) l.push(i); }));
  const stopsOf = roads.map(() => [] as { s: number; offset: number; major: boolean }[]);
  roads.forEach((k, i) => k.pts.forEach((p, n) => {
    const l = meet.get(key(p))!;
    if (l.length < 2 || k.s[n] < 15 || k.s[n] > k.L - 2) return;
    const others = l.filter(j => j !== i);
    if (k.cls === 3 && others.every(j => roads[j].cls === 3)) return;    // ramps merging onto a highway: no light
    const major = others.every(j => rank(roads[j]) < rank(k));
    stopsOf[i].push({ s: k.s[n], offset: (p.x * AX + p.z * AZ) / WAVE, major });
  }));

  // ---------------------------------------------------------------- lanes
  const laneCount = (k: Stroke) => {
    if (k.cls === 1) return k.oneway ? 1 : 2;
    return k.oneway ? T.MathUtils.clamp(Math.round((k.width - 1.4) / 3.3), 1, 5)
      : T.MathUtils.clamp(Math.round((k.width - 4) / 3.3), 2, 6);
  };
  const lanes: Lane[] = [];
  roads.forEach((k, i) => {
    const total = laneCount(k);
    const v0 = k.cls === 3 ? 20 : k.cls === 2 ? 11 : 8.5;                    // m/s: highway, avenue (25 mph limit), side street
    const dirs: (1 | -1)[] = k.oneway ? [1] : [1, -1];
    for (const dir of dirs) {
      const n = k.oneway ? total : Math.max(1, Math.floor(total / 2));
      for (let j = 0; j < n; j++) {
        const off = k.oneway ? (j - (n - 1) / 2) * 3.2 : (j + .5) * 3.2;
        const stops = stopsOf[i].map(st => {
          const u = dir > 0 ? st.s : k.L - st.s;
          at(k, st.s, dir * (k.width / 2 + .8), P);
          return { u, offset: st.offset, major: st.major, x: P.x, y: P.y, z: P.z, heading: Math.atan2(P.dx * dir, P.dz * dir) };
        }).sort((a, b) => a.u - b.u);
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const p of k.pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
        lanes.push({ way: i, dir, off, curb: j === n - 1, v0: v0 * (.92 + hash(lanes.length) * .16), L: k.L, cars: [], stops, next: [],
          active: false, minX, maxX, minZ, maxZ, bus: k.cls === 2 && j === n - 1 && k.L > 600 });
      }
    }
  });
  // where a lane ends, the lanes it can carry on into (straight ahead or a turn)
  const entries = new Map<string, number[]>();
  const endOf = (l: Lane, first: boolean) => { const k = roads[l.way]; return key((l.dir > 0) === first ? k.pts[0] : k.pts[k.pts.length - 1]); };
  lanes.forEach((l, i) => { const id = endOf(l, true); const e = entries.get(id); if (e) e.push(i); else entries.set(id, [i]); });
  lanes.forEach(l => { l.next = (entries.get(endOf(l, false)) ?? []).filter(j => lanes[j].way !== l.way); });

  // ---------------------------------------------------------------- meshes
  const people = sidewalkCrowd(scene, w, 6000);
  const paint = vehiclePaint();
  const fleets = [new Crowd(scene, carGeometry(), 2000, paint), new Crowd(scene, carGeometry(true), 800, paint),
    new Crowd(scene, truckGeometry(false), 400, paint), new Crowd(scene, busGeometry(), 100, paint)];
  const lights = new Crowd(scene, new T.BoxGeometry(.5, 1.3, .5).translate(0, 5.2, 0), 1500, new T.MeshBasicMaterial());
  const poles = new Crowd(scene, new T.CylinderGeometry(.09, .12, 5.2, 5).translate(0, 2.6, 0), 1500,
    new T.MeshLambertMaterial({ color: 0x3c4146 }));
  const ferry = new Crowd(scene, ferryGeometry(), 6, paint);
  const parked = [new Crowd(scene, carGeometry(), 3000, paint), new Crowd(scene, truckGeometry(false), 300, paint)];
  for (const c of [...fleets, ferry, ...parked]) c.mesh.castShadow = true;

  // ---------------------------------------------------------------- parked cars: New York's curbs are full
  // Both curbs of side streets, and avenues wide enough to keep a parking lane outside their traffic lanes; a car
  // length (6.3 m) per space, with gaps for hydrants, driveways, bus stops and the no-standing zone before each corner.
  const curbOf = roads.map((k, i) => {
    if (k.cls !== 1 && k.cls !== 2) return 0;
    const total = laneCount(k);
    const n = k.oneway ? total : Math.max(1, Math.floor(total / 2));
    const outer = k.oneway ? (n - 1) / 2 * 3.2 : (n - .5) * 3.2, side = k.width / 2 - 1.25;
    return side - outer >= 2.6 && !lanes.some(l => l.way === i && l.bus) ? side : 0;
  });
  const curbBox = roads.map(k => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of k.pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    return { minX, maxX, minZ, maxZ };
  });
  const parkedAt = new Map<number, Float32Array>();
  const spaces = (i: number) => {
    let out = parkedAt.get(i);
    if (out) return out;
    const k = roads[i], side = curbOf[i], list: number[] = [];
    const corners = stopsOf[i].map(st => st.s).concat(0, k.L);
    for (const sd of [1, -1]) for (let u = 9, n = 0; u < k.L - 9; u += 6.3, n++) {
      const h = hash(i * 131 + n * 7.7 + (sd > 0 ? 0 : 3.3));
      if (h < .2 || corners.some(c => Math.abs(c - u) < 11)) continue;
      at(k, u, sd * side, P);
      // two-way streets: cars face the way traffic runs on their side
      const ang = Math.atan2(P.dx, P.dz) + (k.oneway || sd > 0 ? 0 : Math.PI);
      list.push(P.x, P.y, P.z, ang, h < .26 ? 1 : 0, PAINT[Math.floor(hash(i * 17 + n) * PAINT.length)]);
    }
    parkedAt.set(i, out = new Float32Array(list));
    return out;
  };
  const SIGNAL = [0x3dff8f, 0xffc23d, 0xff4a3d];

  // ---------------------------------------------------------------- sidewalk crowds: walkers on every block within reach
  const sidewalks = paths.map(k => ({ k, walkers: [] as Walker[], active: false,
    box: k.pts.reduce((b, p) => [Math.min(b[0], p.x), Math.max(b[1], p.x), Math.min(b[2], p.z), Math.max(b[3], p.z)], [Infinity, -Infinity, Infinity, -Infinity]) }));
  const PEAK_WALK = 1 / 2.4;                                    // walkers per metre of sidewalk, each side, Midtown at lunch
  function populate(sw: typeof sidewalks[number], seed: number) {
    const k = sw.k, path = k.cls >= 4, n = Math.round(k.L * PEAK_WALK * (path ? Math.max(1, k.width / 4) : 2));
    sw.walkers = Array.from({ length: n }, (_, j) => {
      const h = hash(seed * 7.13 + j);
      return { s0: hash(seed + j * 1.37) * k.L * 2, v: (h < .5 ? -1 : 1) * (1.15 + hash(j * 3.1 + seed) * .45),
        side: path ? (hash(j * 5.7 + seed) - .5) * Math.max(1, k.width - 1) : (hash(j * 9.1 + seed) < .5 ? -1 : 1) * (k.width / 2 + 1.2 + hash(j * 2.3) * 1.6),
        seen: hash(j * 11.3 + seed * 1.9), seed: Math.floor(hash(j * 13.7 + seed) * 0x100000000) };
    });
  }

  // ---------------------------------------------------------------- traffic
  // An avenue can extend kilometres beyond the focus. Keep a full circle around the eye for collisions,
  // then submit only street instances inside the camera frustum (with room for a bus or an umbrella).
  const bounds = new T.Sphere(new T.Vector3(), 8);
  function inView(frustum: T.Frustum, x: number, y: number, z: number) {
    if ((x - fx) ** 2 + (z - fz) ** 2 < 24 * 24) return true;
    bounds.center.set(x, y + 1, z);
    return frustum.intersectsSphere(bounds);
  }
  let clock = 0, lastScan = -1, scanX = 0, scanZ = 0, scanRadius = 0, fx = 0, fz = 0, hidden = 120;
  /** far enough from the viewer that a car or walker can come or go without being seen popping in */
  const unseen = (x: number, z: number) => (x - fx) ** 2 + (z - fz) ** 2 > hidden * hidden;
  const near = (b: { minX: number; maxX: number; minZ: number; maxZ: number }, x: number, z: number, R: number) =>
    Math.max(b.minX - x, 0, x - b.maxX) ** 2 + Math.max(b.minZ - z, 0, z - b.maxZ) ** 2 < R * R;
  const newCar = (lane: Lane, u: number, v: number, act: number): Car => {
    const r = Math.random(), taxi = .14 + .3 * act;
    const kind = lane.bus && r < .05 ? Kind.Bus : r < .05 + .12 ? Kind.Truck : r < .17 + taxi ? Kind.Taxi : Kind.Car;
    return { u, v, lat: lane.off, kind, hex: kind === Kind.Taxi ? 0xf6b21b : kind === Kind.Bus || kind === Kind.Truck ? 0xffffff : PAINT[Math.floor(Math.random() * PAINT.length)],
      fade: 1, leaving: false, stop: 0 };
  };
  const target = (lane: Lane, u: number, share: number) => {     // cars per metre of this lane
    const k = roads[lane.way];
    at(k, lane.dir > 0 ? u : k.L - u, 0, P);
    const act = input.activity(P.x, P.z);
    return [(1 / 160 + act * (1 / 24 - 1 / 160)) * share * (k.cls === 3 ? 1.3 : 1), act];
  };
  function balance(lane: Lane, share: number) {
    const BIN = 150;
    for (let u0 = 0; u0 < lane.L; u0 += BIN) {
      const u1 = Math.min(lane.L, u0 + BIN), inBin = lane.cars.filter(c => !c.leaving && c.u >= u0 && c.u < u1);
      const [want, act] = target(lane, (u0 + u1) / 2, share), goal = want * (u1 - u0);
      if (inBin.length < goal - .5 && Math.random() < .5) {          // turn in from the cross street, out of the viewer's sight
        const k = roads[lane.way];
        at(k, lane.dir > 0 ? 0 : k.L, 0, P);
        const last = lane.cars[lane.cars.length - 1];
        if ((!last || last.u > 14) && unseen(P.x, P.z)) {
          lane.cars.push(newCar(lane, 0, last ? Math.min(last.v, lane.v0 * .6) : lane.v0 * .6, act));
        }
      } else if (inBin.length > goal * 1.6 + 1) inBin[Math.floor(Math.random() * inBin.length)].leaving = true;
    }
  }
  function drive(lane: Lane, dt: number, t: number) {
    const cars = lane.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i], len = LEN[c.kind], front = c.u + len / 2;
      let gap = Infinity, vl = 0;
      if (i > 0) { const l = cars[i - 1]; gap = l.u - LEN[l.kind] / 2 - front; vl = l.v; }
      while (c.stop < lane.stops.length && lane.stops[c.stop].u - 7 < front - 1) c.stop++;
      const st = lane.stops[c.stop];
      if (st) {
        const state = signal(t, st), line = st.u - 7 - front;
        if (state === 2 || (state === 1 && line > c.v * c.v / 5)) if (line < gap) { gap = line; vl = 0; }
      }
      // Intelligent Driver Model: a = 1.6 m/s², b = 2.5 m/s², headway 1.3 s, jam gap 2 m
      const want = 2 + Math.max(0, c.v * 1.3 + c.v * (c.v - vl) / (2 * Math.sqrt(1.6 * 2.5)));
      const acc = 1.6 * (1 - (c.v / lane.v0) ** 4 - (want / Math.max(.2, gap)) ** 2);
      c.v = Math.max(0, c.v + Math.max(-8, acc) * dt);
      c.u += Math.min(c.v * dt, Math.max(0, gap));
      c.lat += (lane.off - c.lat) * Math.min(1, dt * 1.5);
    }
    // cars past the end carry on into the next block, or leave the map
    while (cars.length && cars[0].u > lane.L) {
      const c = cars.shift()!;
      at(roads[lane.way], lane.dir > 0 ? roads[lane.way].L : 0, 0, P);
      if (c.leaving && unseen(P.x, P.z)) continue;                // turns off out of sight; near you it drives on
      const options = lane.next.filter(j => lanes[j].active);
      // Wait at a blocked exit or a visible dead end. Never discard a car in the viewer's street.
      if (!options.length) {
        if (unseen(P.x, P.z)) continue;
        c.u = lane.L; c.v = 0; cars.unshift(c); break;
      }
      const to = lanes[options[Math.floor(Math.random() * options.length)]];
      if (to.cars.length && to.cars[to.cars.length - 1].u < c.u - lane.L + 8) {
        c.u = lane.L; c.v = 0; cars.unshift(c); break;
      }
      c.u -= lane.L; c.stop = 0;
      to.cars.push(c);
    }
  }

  return {
    personAt: people.personAt,
    carAt(x: number, z: number) {
      return fleets.some((f, i) => carFootprint(f, x, z, LEN[i])) ||
        parked.some((f, i) => carFootprint(f, x, z, i ? LEN[Kind.Truck] : LEN[Kind.Car]));
    },
    sync() { /* street life is drawn, not simulated */ },
    pick: () => null,
    headlights(d: number) { paint.emissiveIntensity = d * 2.4; },
    /** dt: real seconds (0 while paused); focus and radius: what the camera can see. */
    draw(alpha: number, dt: number, focus: T.Vector3, radius: number, view?: T.Frustum) {
      const t = w.t + alpha;
      clock += Math.min(.1, dt);
      fx = focus.x; fz = focus.z; hidden = Math.min(radius * .9, 120);
      const show = radius < 2600;
      const R = Math.min(radius * 1.15, 1100), RW = Math.min(radius * 1.15, 650);
      const walkR = view ? 280 : RW; // a pedestrian is roughly three pixels high here at street level
      const drive$ = hourShare(DRIVE, t), walk$ = hourShare(WALK, t) * (w.weather.rain > .3 ? .6 : 1);
      // every half second: wake the lanes and sidewalks in view, put the rest to sleep
      // Paused time must not strand a walker on an empty block after a camera move.
      const moved = (fx - scanX) ** 2 + (fz - scanZ) ** 2 > 16 ** 2 || Math.abs(scanRadius - radius) > 40;
      if (clock - lastScan > .5 || lastScan < 0 || (dt === 0 && moved)) {
        lastScan = clock; scanX = fx; scanZ = fz; scanRadius = radius;
        for (const lane of lanes) {
          const on = show && near(lane, focus.x, focus.z, R);
          if (on && !lane.active) {                              // arrive mid-flow at the block's density
            lane.cars = [];
            for (let u = 4 + Math.random() * 20; u < lane.L - 4; u += 7) {
              const [want, act] = target(lane, u, drive$);
              if (Math.random() < want * 9) lane.cars.push({ ...newCar(lane, u, lane.v0 * .5, act), fade: 1 });
              else u += 4;
            }
            lane.cars.sort((a, b) => b.u - a.u);
          }
          if (!on && lane.active) lane.cars = [];
          lane.active = on;
          if (on) balance(lane, drive$);
        }
        sidewalks.forEach((sw, i) => {
          const on = show && near({ minX: sw.box[0], maxX: sw.box[1], minZ: sw.box[2], maxZ: sw.box[3] }, focus.x, focus.z, walkR + 24);
          if (on && !sw.active) populate(sw, i + 1);
          if (!on && sw.active) sw.walkers = [];
          sw.active = on;
        });
      }
      for (const f of [...fleets, lights, poles, ferry, ...parked]) f.mesh.count = 0;
      if (show) roads.forEach((_, i) => {
        if (!curbOf[i] || !near(curbBox[i], focus.x, focus.z, RW)) return;
        const a = spaces(i);
        for (let j = 0; j < a.length; j += 6) {
          if ((a[j] - focus.x) ** 2 + (a[j + 2] - focus.z) ** 2 > RW * RW) continue;
          if (view && !inView(view, a[j], a[j + 1], a[j + 2])) continue;
          parked[a[j + 4]].put(a[j], a[j + 1], a[j + 2], a[j + 3], 1, a[j + 4] ? 0xffffff : a[j + 5]);
        }
      });
      const step = Math.min(.1, dt);
      const sub = step > .05 ? 2 : 1;
      for (const lane of lanes) {
        if (!lane.active) continue;
        if (step > 0) for (let k = 0; k < sub; k++) drive(lane, step / sub, clock);
        const k = roads[lane.way];
        for (const c of lane.cars) {
          if (c.u < -2 || c.u > lane.L + 2) continue;
          at(k, lane.dir > 0 ? c.u : k.L - c.u, lane.dir * c.lat, P);
          if (view && !inView(view, P.x, P.y, P.z)) continue;
          fleets[c.kind].put(P.x, P.y, P.z, Math.atan2(P.dx * lane.dir, P.dz * lane.dir), 1, c.hex);
        }
        if (lane.curb) for (const st of lane.stops) {
          if (!near({ minX: st.x, maxX: st.x, minZ: st.z, maxZ: st.z }, focus.x, focus.z, RW)) continue;
          poles.put(st.x, st.y, st.z, st.heading, 1);
          lights.put(st.x, st.y, st.z, st.heading, 1, SIGNAL[signal(clock, st)]);
        }
      }
      people.begin(focus, radius);
      // sidewalks: each walker keeps walking; whether they're out depends on the block and the hour
      for (const sw of sidewalks) {
        if (!sw.active) continue;
        const k = sw.k;
        // Bound the reachable arc length from either end before searching a long avenue's segments.
        const reach = walkR + k.width + 4, first = k.pts[0], last = k.pts[k.pts.length - 1];
        const lo = Math.hypot(first.x - fx, first.z - fz) - reach;
        const hi = k.L - Math.hypot(last.x - fx, last.z - fz) + reach;
        for (let j = 0; j < sw.walkers.length; j++) {
          const p = sw.walkers[j];
          if (p.shown === false && p.seen >= walk$) continue;
          // up one side of the street, across at the crosswalk, back down the other side, across again (park
          // paths just turn round): nobody vanishes into the pavement at the end of the block
          const c = k.cls >= 4 ? 0 : 2 * Math.abs(p.side), loop = 2 * (k.L + c);
          const q = (p.s0 + Math.abs(p.v) * clock) % loop;
          let s = q, side = p.side, dir = 1;
          if (q >= k.L && q < k.L + c) { s = k.L; side = p.side * (1 - 2 * (q - k.L) / c); dir = 0; }
          else if (q >= k.L + c && q < 2 * k.L + c) { s = 2 * k.L + c - q; side = -p.side; dir = -1; }
          else if (q >= 2 * k.L + c) { s = 0; side = -p.side * (1 - 2 * (q - 2 * k.L - c) / c); dir = 0; }
          if (p.v < 0) { s = k.L - s; dir = -dir; }
          if (s < lo || s > hi) continue;
          at(k, s, side, P);
          if ((P.x - fx) ** 2 + (P.z - fz) ** 2 > walkR * walkR || (view && !inView(view, P.x, P.y, P.z))) continue;
          // whether they're out depends on the block and the hour; that only changes where you can't see it happen
          if (p.shown === undefined || unseen(P.x, P.z)) p.shown = (.06 + .94 * input.activity(P.x, P.z)) * walk$ > p.seen;
          if (!p.shown) continue;
          const cross = Math.sign(p.side) * (q < 2 * k.L + c ? -1 : 1) * (p.v < 0 ? -1 : 1);
          const angle = dir ? Math.atan2(P.dx * dir, P.dz * dir) : Math.atan2(-P.dz * cross, P.dx * cross);
          people.put(p, P, angle, Math.abs(p.v) * clock);
        }
      }
      people.flush();
      // Staten Island Ferry: every 30 minutes each way (every 15 at rush hour), 25 minutes across
      const m = (t % DAY + DAY) % DAY, rush = (m > 6.5 * 60 && m < 9.5 * 60) || (m > 16 * 60 && m < 19.5 * 60);
      const every = rush ? 15 : 30;
      for (let d = Math.floor((m - 25) / every); d <= Math.floor(m / every); d++) for (const back of [false, true]) {
        const f = (m - d * every - (back ? every / 2 : 0)) / 25;
        if (f < 0 || f > 1) continue;
        const e = f * f * (3 - 2 * f), path = back ? [...FERRY].reverse() : FERRY;
        let total = 0; const seg: number[] = [0];
        for (let i = 1; i < path.length; i++) seg.push(total += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
        const want = e * total; let i = 1; while (i < path.length - 1 && seg[i] < want) i++;
        const g = (want - seg[i - 1]) / (seg[i] - seg[i - 1]), a = path[i - 1], b = path[i];
        ferry.put(a[0] + (b[0] - a[0]) * g, -1.6, a[1] + (b[1] - a[1]) * g, Math.atan2(b[0] - a[0], b[1] - a[1]), 1, 0xffffff);
      }
      for (const f of [...fleets, lights, poles, ferry, ...parked]) f.flush();
    },
  };
}
