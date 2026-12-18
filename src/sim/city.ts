// Real-map regions. The street graph and candidate places come from OpenStreetMap via scripts/map/manhattan.py;
// this file turns them into a town the simulation can run: it samples real homes, workplaces, schools, parks and
// shops in proportion to the simulated population, and hangs each one on its nearest street.
//
// Scale: the simulation runs a few thousand residents, a sample of the real population (Manhattan: about 1.6M).
// Venues are sampled at the same per-resident rate as the small town, so the sim stays calibrated; their positions
// follow the real map, so Midtown gets more restaurants than Inwood because it really has more.
// Real names are used only for public places (parks, schools, libraries, hospitals, places of worship, civic).
import { VENUES } from './data.ts';
import { pick, rand, shuffle, type Rng } from './rng.ts';
import { addPlace, projectOnRoad, type Spec, type Zone } from './town.ts';
import type { Place, PlaceKind, Vec2, WorldState } from './types.ts';

/** [x, z, width, depth, angle, floors, area] of a real building's minimum rectangle */
type Box = [number, number, number, number, number, number, number];
export interface MapData {
  origin: [number, number];
  nodes: [number, number][];
  roads: [number, number, number, number][];       // a, b, name index, flags (1 arterial, 2 bridge)
  names: string[];
  pois: [PlaceKind, string | null, number, number][];
  homes: Box[]; offices: Box[]; works: Box[];
  parks: [string | null, number, number, number, number, number, number][];
  bounds: [number, number, number, number];
}

// Venues per 1,000 residents, taken from the small town as seeded (calibrated there against ATUS time use).
const PER_1000: Partial<Record<PlaceKind, number>> = {
  grocery: 2.3, church: 2.1, school: 2.1, daycare: 2.1, hardware: 1, townhall: .2, police: .4, clinic: .6, library: .4,
  cinema: .4, diner: 1, cafe: 2.9, gym: 1, bar: 2.1, salon: 2.7, restaurant: 3.4, shop: 4.5, gas: .4,
};

export function buildCity(w: WorldState, rng: Rng, data: MapData, people: number) {
  w.cityName = 'Manhattan, New York'; w.region = 'manhattan'; w.transit = true;
  w.realPopulation = 1694251;                              // 2020 Census, New York County
  // Central Park 1991–2020 normals: January high 39.5 °F (4.2 °C), July high 84.9 °F (29.4 °C) (NOAA NCEI)
  w.climate = { mean: 16.8, amp: 12.6 };
  w.nodes = data.nodes.map(([x, z]) => ({ x, z }));
  w.roads = data.roads.map(([a, b, n, f]) => ({ a, b, name: data.names[n], arterial: (f & 1) > 0, bridge: (f & 2) > 0 }));
  const [minX, maxX, minZ, maxZ] = data.bounds;
  w.bounds = { minX, maxX, minZ, maxZ };
  // Central Park: the Ramble stands in for "the woods", the North Meadow for open fields; Manhattan has no inland river
  w.woods = { x: 640, z: -1750, w: 260, d: 220 };
  w.fields = { x: 1500, z: -3300, w: 300, d: 260 };
  w.river = { x: 1e6, w: 0, z0: 0, z1: 0 };

  // nearest street segment, through a 120 m grid
  const CELL = 120, cells = new Map<number, number[]>();
  const keyOf = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);
  w.roads.forEach((r, k) => {
    const A = w.nodes[r.a], B = w.nodes[r.b];
    for (let i = Math.floor(Math.min(A.x, B.x) / CELL); i <= Math.floor(Math.max(A.x, B.x) / CELL); i++)
      for (let j = Math.floor(Math.min(A.z, B.z) / CELL); j <= Math.floor(Math.max(A.z, B.z) / CELL); j++) {
        const c = cells.get(keyOf(i, j)); if (c) c.push(k); else cells.set(keyOf(i, j), [k]);
      }
  });
  const nearestSeg = (x: number, z: number): [number, Vec2] => {
    let best = -1, bd = Infinity, bp: Vec2 = { x, z };
    for (let ring = 0; ring < 12; ring++) {
      if (best >= 0 && (ring - 1) * CELL > bd) break;     // every street in this ring or beyond is farther than the best
      const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
      for (let i = ci - ring; i <= ci + ring; i++) for (let j = cj - ring; j <= cj + ring; j++) {
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== ring) continue;
        for (const k of cells.get(keyOf(i, j)) ?? []) {
          const q = projectOnRoad(w, k, { x, z }), d = Math.hypot(q.x - x, q.z - z);
          if (d < bd) { bd = d; best = k; bp = q; }
        }
      }
    }
    return [best, bp];
  };

  const used = new Map<PlaceKind, number>();
  const taken = new Set<string>();
  const zoneOf = (floors: number, kind: PlaceKind): Zone => kind === 'factory' ? 'I' : floors >= 15 ? 'D' : floors >= 6 ? 'U' : 'S';
  /** Places a venue in a real footprint, facing the nearest street, with its door on the sidewalk. */
  const place = (sp: Spec, x: number, z: number, wd: number, dp: number, floors: number, angle?: number): Place | undefined => {
    const id = `${Math.round(x)},${Math.round(z)}`;
    if (taken.has(id)) return; taken.add(id);
    const [seg, q] = nearestSeg(x, z);
    if (seg < 0 || Math.hypot(q.x - x, q.z - z) > 250) return;
    const dx = q.x - x, dz = q.z - z, L = Math.hypot(dx, dz) || 1;
    const door = { x: q.x - (dx / L) * 6, z: q.z - (dz / L) * 6 };
    const kind = sp.kind as PlaceKind;
    const name = sp.name ?? `${w.roads[seg].name} ${VENUES[kind].label}`;
    const p = addPlace(w, rng, used, { ...sp, floors, name }, zoneOf(floors, sp.kind as PlaceKind), x, z, Math.max(6, wd), Math.max(6, dp), angle === undefined ? Math.atan2(dx, dz) : -angle, seg, door);   // rot = the real footprint's angle (three.js y-rotation)
    return p;
  };
  const boxAt = new Map<string, Box>();
  for (const b of data.homes) boxAt.set(`${Math.round(b[0] / 25)},${Math.round(b[1] / 25)}`, b);
  /** The real building a point-of-interest sits in, if it's a mapped one; else a small storefront. */
  const shell = (x: number, z: number): [number, number, number, number?] => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const b = boxAt.get(`${Math.round(x / 25) + i},${Math.round(z / 25) + j}`);
      if (b && Math.abs(b[0] - x) < b[2] && Math.abs(b[1] - z) < b[3]) return [Math.min(b[2], 30), Math.min(b[3], 30), b[5], b[4]];
    }
    return [14, 16, 4];
  };

  // ---- civic and everyday venues: a sample of the real ones, at the small town's per-resident rate
  const byKind = new Map<PlaceKind, MapData['pois']>();
  for (const poi of data.pois) { const l = byKind.get(poi[0]); if (l) l.push(poi); else byKind.set(poi[0], [poi]); }
  const scale = people / 1000;
  for (const [kind, rate] of Object.entries(PER_1000) as [PlaceKind, number][]) {
    let pool = shuffle(rng, [...(byKind.get(kind) ?? [])]);
    // New York City Hall (40.7127° N, 74.0060° W), in case the map doesn't tag it as a town hall
    if (kind === 'townhall') pool = [['townhall', 'City Hall', -1728, 5030]];
    if (kind === 'clinic') pool.sort((a, b) => (b[1]?.includes('Hospital') ? 1 : 0) - (a[1]?.includes('Hospital') ? 1 : 0));
    const n = Math.max(1, Math.round(rate * scale));
    let made = 0;
    for (const [, name, x, z] of pool) {
      if (made >= n) break;
      const [wd, dp, fl, ang] = shell(x, z);
      const big = kind === 'clinic' && name?.includes('Hospital');
      const p = place({ kind, span: 1, name: name ?? undefined, staff: big ? 4 : kind === 'police' ? 3 : undefined }, x, z, wd, dp, Math.min(fl, 40), ang);
      if (p) made++;
    }
  }

  // ---- parks: the biggest ones (Central Park, Riverside, Fort Tryon...) plus a spread of smaller named ones
  const parks = [...data.parks].sort((a, b) => b[6] - a[6]);
  const wantParks = Math.max(8, Math.round(2.3 * scale));
  const chosen = [...parks.slice(0, Math.ceil(wantParks / 2)), ...shuffle(rng, parks.slice(Math.ceil(wantParks / 2)).filter((p) => p[0])).slice(0, Math.floor(wantParks / 2))];
  for (const [name, x, z, wd, dp, ang] of chosen) {
    const p = place({ kind: 'park', span: 3, name: name ?? undefined }, x, z, wd, dp, 1, ang);
    if (p) { p.floors = 0; p.capacity = Math.round(VENUES.park.cap * Math.min(6, Math.max(1, Math.sqrt(wd * dp) / 120))); }
  }

  // ---- workplaces: office towers (Manhattan's main employers) and the few remaining industrial buildings
  const weighted = (list: Box[], n: number) => {
    const out: Box[] = [], pool = list.map((b) => ({ b, k: Math.pow(rand(rng), 1 / Math.max(1, b[6] * b[5])) }));
    pool.sort((a, b) => b.k - a.k);                        // weighted sample without replacement (Efraimidis–Spirakis)
    for (const { b } of pool) { if (out.length >= n) break; out.push(b); }
    return out;
  };
  for (const b of weighted(data.offices, Math.round(8 * scale))) {
    place({ kind: 'office', span: 1, staff: Math.min(8, Math.max(1, b[5] / 4)) }, b[0], b[1], b[2], b[3], b[5], b[4]);
  }
  for (const b of weighted(data.works, Math.max(1, Math.round(.6 * scale)))) place({ kind: 'factory', span: 2, staff: 1 }, b[0], b[1], b[2], b[3], b[5], b[4]);

  // ---- homes: real residential buildings, more likely the bigger they are; a building's units are about one
  // in ten of its real flats (≈ 90 m² each), so dense blocks hold more simulated households
  const needed = Math.ceil(people / 1.9 / 0.95 * 1.06);   // Manhattan averages ~1.9 people per household (ACS, approx.)
  let units = 0;
  for (const b of weighted(data.homes, data.homes.length)) {
    if (units >= needed) break;
    const [x, z, wd, dp, angle, floors, area] = b;
    const row = floors <= 4 && area < 220;                 // brownstones and rowhouses
    const p = place({ kind: row ? 'house' : 'apartment', span: 1 }, x, z, wd, dp, floors, angle);
    if (!p) continue;
    if (!row) p.units = Math.max(2, Math.min(40, Math.round((area * floors) / 900)));
    p.name = row ? `Townhouse · ${w.roads[p.seg].name}` : `${w.roads[p.seg].name} ${pick(rng, ['Apartments', 'Residences', 'Flats'])}`;
    units += p.units;
  }
}
