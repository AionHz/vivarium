// City layout + road graph + routing. "Millbrook": a small Midwestern city (~4,000 residents simulated)
// with real zoning: downtown core → inner neighbourhoods → suburbs, an industrial strip on the river,
// neighbourhood services (school, park, church, grocery, gas) per district, farms and woods outside.
import { VENUES } from './data.ts';
import { chance, int, pick, range, shuffle, weighted, type Rng } from './rng.ts';
import type { Place, PlaceKind, Road, Vec2, WorldState } from './types.ts';

export const BLOCK = 80;       // block size (m)
export const ROAD_HALF = 7;    // road centre → block edge (5 m carriageway + 2 m sidewalk)
export const PITCH = BLOCK + ROAD_HALF * 2;
export const NX = 20, NZ = 15; // blocks
export const CENTER = { i: 6, j: 6 }; // node where Main St meets Grand Ave
const RIVER_I = 11;            // block column occupied by the river
const BRIDGES = [2, 6, 10, 14]; // node rows with a bridge
const ARTERIAL_ROWS = [0, 6, 12, 15], ARTERIAL_COLS = [0, 6, 16, 20];
/** Outer blocks are platted subdivisions: streets are in, most lots still empty for the town to grow into. */
const frontier = (i: number, j: number) => i >= 18 || j >= 14;

const ROW_NAMES = ['Ridge Rd', '1st St', '2nd St', '3rd St', '4th St', '5th St', 'Main St', '7th St', '8th St', '9th St', '10th St', '11th St', 'Mill Rd', '13th St', '14th St', 'Quarry Rd'];
const COL_NAMES = ['Western Ave', 'Ash Ave', 'Birch Ave', 'Cedar Ave', 'Dogwood Ave', 'Elm Ave', 'Grand Ave', 'Hickory Ave', 'Juniper Ave', 'Linden Ave', 'Maple Ave', 'West Bank Dr', 'East Bank Dr', 'Oak Ave', 'Pine Ave', 'Spruce Ave', 'Eastern Ave', 'Tamarack Ave', 'Walnut Ave', 'Willow Ave', 'Prairie Rd'];

export type Zone = Place['zone'];
export type Spec = { kind: PlaceKind | 'vacant'; span: number; floors?: number; staff?: number; name?: string };

const HOUSE_COLORS = [0xe9e2d0, 0xc9d6df, 0xd8c3a5, 0xb7c4a4, 0xe3c9a8, 0xf0efe9, 0xa9b8c9, 0xd4a59a, 0xc2b8a3, 0x9fb1a0, 0xe6d3b3, 0xbfa58a];
const ROOF_COLORS = [0x5b4a42, 0x3f4a55, 0x6e3b3b, 0x4a4a4a, 0x55606e, 0x7a5a3a];
const APT_COLORS = [0xc8b7a6, 0xa86f5a, 0x9a8f86, 0xb9a48c, 0x8e7a6b, 0xcfc4b5];
const OFFICE_COLORS = [0x9fb4c7, 0x7f93a6, 0xb3bcc4, 0x6e8296, 0xa7b7c2, 0x8c9aa3];
export const KIND_COLORS: Partial<Record<PlaceKind, [number, number]>> = {
  school: [0xb5523b, 0x4a4a4a], church: [0xf1ede4, 0x3d4a5c], clinic: [0xf3f4f6, 0x9aa5b1],
  townhall: [0xe8e1d1, 0x56677a], police: [0xdfe6ee, 0x2f3e56], grocery: [0xd9d4c7, 0x5f6b6d], cafe: [0xc98f62, 0x3d2f2a],
  diner: [0xd6dde3, 0xb7322c], restaurant: [0x8c4a3b, 0x2f2f2f], bar: [0x4b3a35, 0x262626], shop: [0xb6a6ca, 0x3e3e4f],
  salon: [0xf0c6c8, 0x5b4b5b], hardware: [0xc4a25a, 0x4b4033], factory: [0x9d9a92, 0x55524c],
  gym: [0x7d8b99, 0x30363d], library: [0xd8cdb8, 0x5a4636], gas: [0xe4e4e4, 0xc0392b], farm: [0xa33b2b, 0x4b4b4b],
  daycare: [0xf6d365, 0x4f86c6], cinema: [0x3a3f58, 0x1f1f2e],
};

const NAMES: Partial<Record<PlaceKind, string[]>> = {
  cafe: ['Morning Bell Café', 'Grind & Gather', 'Copper Kettle', 'Bean There', 'Northside Coffee', 'Little Owl Café'],
  diner: ["Dot's Diner", 'Starlite Diner', "Mel's Grill", 'Blue Plate'],
  restaurant: ['Ember & Oak', 'Casa Lupe', 'Golden Dragon', 'Trattoria Nonna', 'The Smokehouse', 'Saffron', 'Pho Ha', 'Riverside Grill'],
  bar: ['The Rusty Nail', "O'Malley's", 'Brass Tap', 'The Anchor', 'Dive 9', 'Millworks Brewing'],
  grocery: ['Hillside Market', 'FreshWay', 'Save-Mart', "Kroeger's Foods", 'Northgate Grocery'],
  shop: ['Maple & Co.', 'Threads', 'Paper Moon', 'Pixel Phones', 'Second Chapter Books', 'Rosie’s Gifts', 'Outfitters', 'Toy Barn'],
  salon: ['Shear Joy', 'Fade Masters', 'Bella Nails'], hardware: ['Becker Hardware', 'Ace Tools'],
  office: ['Main St Tower', 'First Midwest Bank', 'Calder Insurance', 'Prairie Tech', 'Grand Ave Plaza', 'Riverview Offices', 'Harlan Law', 'Union Building'],
  factory: ['Calder Tool & Die', 'Millbrook Plastics', 'Heartland Foods', 'Riverbend Steel', 'Apex Logistics', 'Northern Paper'],
  gym: ['Iron Valley Gym', 'FitHub', 'Peak Climbing'], library: ['Carnegie Library'], gas: ['Quik Fuel', 'Shell Stop', 'Corner Gas', 'Casey’s'],
  farm: ['Lindqvist Farm', 'Hollow Creek Farm'], daycare: ['Little Acorns', 'Sunshine Kids', 'Tiny Steps', 'Busy Bees'],
  cinema: ['The Strand'], school: ['Lincoln Elementary', 'Westview School', 'Millbrook High', 'Riverside School', 'Eastside Academy', 'Roosevelt School', 'Prairie School', 'Garfield School'],
  church: ['First Community Church', "St. Mary's", 'Grace Baptist', 'Bethel Lutheran', 'Hope Chapel', 'Masjid Al-Noor', 'Temple Beth El', 'New Life Church'],
  clinic: ['Millbrook General Hospital', 'Northside Clinic'], townhall: ['City Hall'], police: ['Police HQ'],
  park: ['Commons Park', 'Willow Park', 'Lakeside Park', 'Pioneer Park', 'Eastside Park', 'Bluebird Park', 'Ridge Park', 'Fox Run Park', 'Heritage Park'],
  apartment: ['Elm Court', 'The Lofts', 'Riverside Flats', 'Parkview Apts', 'Grand Tower', 'Union Square Apts', 'Maple Commons', 'The Monroe', 'Hillcrest Apts', 'Liberty Place'],
};

export const nodeId = (i: number, j: number) => j * (NX + 1) + i;
const blockCentre = (i: number, j: number) => ({ x: (i + 0.5 - NX / 2) * PITCH, z: (j + 0.5 - NZ / 2) * PITCH });

function zoneOf(i: number, j: number): Zone | 'W' {
  if (i === RIVER_I) return 'W';
  const d = Math.hypot(i + 0.5 - CENTER.i, j + 0.5 - CENTER.j);
  if (d < 1.6) return 'D';
  if (i > RIVER_I && i <= RIVER_I + 2 && j >= 6) return 'I';
  if (d < 3.2) return 'U';
  return 'S';
}

export function buildTown(w: WorldState, rng: Rng) {
  w.cityName = 'Millbrook'; w.region = 'millbrook';
  const nodes: Vec2[] = [];
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) nodes.push({ x: (i - NX / 2) * PITCH, z: (j - NZ / 2) * PITCH });
  const roads: Road[] = [];
  for (let j = 0; j <= NZ; j++) for (let i = 0; i < NX; i++) {
    const bridge = i === RIVER_I;
    if (bridge && !BRIDGES.includes(j)) continue; // the river blocks this street
    roads.push({ a: nodeId(i, j), b: nodeId(i + 1, j), name: ROW_NAMES[j], arterial: ARTERIAL_ROWS.includes(j), bridge });
  }
  for (let j = 0; j < NZ; j++) for (let i = 0; i <= NX; i++) roads.push({ a: nodeId(i, j), b: nodeId(i, j + 1), name: COL_NAMES[i], arterial: ARTERIAL_COLS.includes(i), bridge: false });
  // county road west to the farms
  const west = nodes[nodeId(0, 6)];
  nodes.push({ x: west.x - 260, z: west.z });
  roads.push({ a: nodeId(0, 6), b: nodes.length - 1, name: 'County Rd 9', arterial: true, bridge: false });
  w.nodes = nodes; w.roads = roads;
  computeAllPairs(w);

  const minX = nodes[0].x, maxX = nodes[nodeId(NX, 0)].x, minZ = nodes[0].z, maxZ = nodes[nodeId(0, NZ)].z;
  w.bounds = { minX: minX - 460, maxX: maxX + 200, minZ: minZ - 330, maxZ: maxZ + 170 };
  w.woods = { x: (minX + maxX) / 2, z: minZ - 170, w: maxX - minX + 500, d: 260 };
  w.fields = { x: minX - 250, z: west.z + 40, w: 300, d: 560 };
  const rc = blockCentre(RIVER_I, 0).x;
  w.river = { x: rc, w: 54, z0: w.bounds.minZ, z1: w.bounds.maxZ };

  // ---- zoning plan ----
  const plan = new Map<string, string>(); // block → special role
  const key = (i: number, j: number) => `${i},${j}`;
  plan.set(key(5, 3), 'park');      // Commons Park, just north of downtown
  // districts: 4 columns-ish × 2 rows, each gets a school, park, church and grocery block
  const districts: [number, number, number, number][] = [];
  for (const [j0, j1] of [[0, 6], [6, NZ]]) for (const [i0, i1] of [[0, 4], [4, 8], [8, RIVER_I], [RIVER_I + 1, 16], [16, NX]]) districts.push([i0, i1, j0, j1]);
  for (const [i0, i1, j0, j1] of districts) {
    const cands: [number, number, number][] = [];
    const ci = (i0 + i1) / 2, cj = (j0 + j1) / 2;
    for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) {
      const z = zoneOf(i, j);
      if ((z === 'S' || z === 'U') && !frontier(i, j) && !plan.has(key(i, j)) && j !== 5 && j !== 6) cands.push([i, j, Math.hypot(i + 0.5 - ci, j + 0.5 - cj) + range(rng, 0, 0.6)]);
    }
    cands.sort((a, b) => a[2] - b[2]);
    const used: [number, number][] = [];
    for (const role of ['school', 'park', 'church', 'grocery']) {
      const c = cands.find(([i, j]) => !plan.has(key(i, j)) && used.every(([ui, uj]) => Math.abs(ui - i) + Math.abs(uj - j) > 1));
      if (!c) continue;
      plan.set(key(c[0], c[1]), role); used.push([c[0], c[1]]);
    }
  }

  // downtown deck: civic first (central blocks), then a mix
  const dBlocks: [number, number][] = [];
  for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) if (zoneOf(i, j) === 'D') dBlocks.push([i, j]);
  dBlocks.sort((a, b) => Math.hypot(a[0] + 0.5 - CENTER.i, a[1] + 0.5 - CENTER.j) - Math.hypot(b[0] + 0.5 - CENTER.i, b[1] + 0.5 - CENTER.j));
  const civic: Spec[] = [
    { kind: 'townhall', span: 1, floors: 3 }, { kind: 'police', span: 1, floors: 2, staff: 3 }, { kind: 'clinic', span: 1, floors: 5, staff: 4, name: 'Millbrook General Hospital' },
    { kind: 'library', span: 1, floors: 2 }, { kind: 'cinema', span: 1, floors: 2 }, { kind: 'grocery', span: 1, floors: 1 },
  ];
  const mix: Spec[] = [];
  const addN = (n: number, s: () => Spec) => { for (let k = 0; k < n; k++) mix.push(s()); };
  addN(11, () => { const f = int(rng, 5, 12); return { kind: 'office', span: 1, floors: f, staff: f / 3 }; });
  addN(9, () => ({ kind: 'apartment', span: 1, floors: int(rng, 6, 11) }));
  addN(4, () => ({ kind: 'restaurant', span: 1, floors: 2 })); addN(3, () => ({ kind: 'bar', span: 1, floors: 2 }));
  addN(3, () => ({ kind: 'cafe', span: 1, floors: 2 })); addN(5, () => ({ kind: 'shop', span: 1, floors: 2 }));
  addN(1, () => ({ kind: 'salon', span: 1, floors: 2 })); addN(1, () => ({ kind: 'gym', span: 1, floors: 2 }));
  addN(2, () => ({ kind: 'vacant', span: 1 }));
  const dDeck = [...civic, ...shuffle(rng, mix)];

  const used = new Map<PlaceKind, number>();
  const strip = (): Spec => {
    const k = (['cafe', 'diner', 'restaurant', 'bar', 'shop', 'salon', 'hardware', 'gym', 'vacant', 'office', 'gas'] as const)[weighted(rng, [3, 2, 3, 2, 4, 2, 1, 1, 2, 1, 1])];
    return { kind: k, span: 1, floors: k === 'office' ? 3 : int(rng, 1, 2) };
  };
  const houses = (n: number, zone: Zone): Spec[] => Array.from({ length: n }, () => (chance(rng, zone === 'S' ? 0.035 : 0.05) ? { kind: 'vacant', span: 1 } : { kind: 'house', span: 1, floors: zone === 'U' ? 2 : chance(rng, 0.4) ? 2 : 1 }));

  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const zone = zoneOf(i, j);
    if (zone === 'W') continue;
    const role = plan.get(key(i, j));
    const c = blockCentre(i, j);
    if (role === 'park') {
      addPlace(w, rng, used, { kind: 'park', span: 3 }, zone, c.x, c.z, BLOCK, BLOCK, 0, roadIndex(w, nodeId(i, j + 1), nodeId(i + 1, j + 1)), { x: c.x, z: c.z + BLOCK / 2 + 1 });
      continue;
    }
    const onMain = (north: boolean) => (north ? j : j + 1) === 6;
    let N: Spec[], S: Spec[], L = 3;
    if (role === 'school') { N = [{ kind: 'school', span: 3, floors: 2 }]; S = [{ kind: 'daycare', span: 1 }, ...houses(2, zone)]; }
    else if (role === 'church') { N = [{ kind: 'church', span: 2, floors: 2 }, ...houses(1, zone)]; S = houses(3, zone); }
    else if (role === 'grocery') { N = [{ kind: 'grocery', span: 2 }, { kind: 'gas', span: 1 }]; S = houses(3, zone); }
    else if (zone === 'D') { L = 2; N = [dDeck.shift() ?? strip(), dDeck.shift() ?? strip()]; S = [dDeck.shift() ?? strip(), dDeck.shift() ?? strip()]; }
    else if (zone === 'I') {
      L = 2;
      N = [{ kind: 'factory', span: 2, floors: 2 }];
      const r = rand3(rng);
      S = r === 0 ? [{ kind: 'factory', span: 2, floors: 1, staff: 0.6 }] : r === 1 ? [{ kind: 'gas', span: 1 }, { kind: 'hardware', span: 1 }] : [{ kind: 'vacant', span: 1 }, { kind: 'vacant', span: 1 }];
    } else if (zone === 'U') {
      const side = (): Spec[] => { const r = rand3(rng); return r === 0 ? [{ kind: 'apartment', span: 2, floors: int(rng, 3, 4) }, strip()] : r === 1 ? houses(3, zone) : [{ kind: 'apartment', span: 3, floors: int(rng, 3, 5) }]; };
      N = side(); S = side();
    } else if (frontier(i, j)) {
      // a new subdivision: about one lot in seven already has a house (programmed estimate)
      const lots = (): Spec[] => Array.from({ length: 3 }, () => chance(rng, 0.14) ? { kind: 'house', span: 1, floors: int(rng, 1, 2) } : { kind: 'vacant', span: 1 });
      N = lots(); S = lots();
    } else { N = houses(3, zone); S = houses(3, zone); }
    if (zone !== 'D' && zone !== 'I' && !role) {
      const front = (): Spec[] => frontier(i, j) ? [{ kind: 'vacant', span: 1 }, { kind: 'vacant', span: 1 }, { kind: 'vacant', span: 1 }] : [strip(), strip(), strip()];
      if (onMain(true)) N = front(); if (onMain(false)) S = front();
    }
    placeSide(w, rng, used, i, j, true, L, N, zone);
    placeSide(w, rng, used, i, j, false, L, S, zone);
  }
  // farms on the county road
  const fn = nodes[nodes.length - 1], seg = roads.length - 1;
  addPlace(w, rng, used, { kind: 'farm', span: 1 }, 'R', fn.x + 40, fn.z - 30, 16, 12, Math.PI, seg, { x: fn.x + 40, z: fn.z - 8 });
  addPlace(w, rng, used, { kind: 'farm', span: 1 }, 'R', fn.x + 120, fn.z + 30, 16, 12, 0, seg, { x: fn.x + 120, z: fn.z + 8 });
}

const rand3 = (rng: Rng) => weighted(rng, [1, 1, 1]);

function placeSide(w: WorldState, rng: Rng, used: Map<PlaceKind, number>, i: number, j: number, north: boolean, L: number, specs: Spec[], zone: Zone) {
  const c = blockCentre(i, j);
  const slot = BLOCK / L;
  const edgeZ = north ? c.z - BLOCK / 2 : c.z + BLOCK / 2;
  const seg = north ? roadIndex(w, nodeId(i, j), nodeId(i + 1, j)) : roadIndex(w, nodeId(i, j + 1), nodeId(i + 1, j + 1));
  const rot = north ? Math.PI : 0;
  const dir = north ? 1 : -1; // inward
  let s0 = 0;
  for (const sp of specs) {
    if (s0 + sp.span > L) break;
    const lotW = slot * sp.span, lotCx = c.x - BLOCK / 2 + slot * s0 + lotW / 2;
    s0 += sp.span;
    const door = { x: lotCx, z: edgeZ + (north ? -1 : 1) };
    // US-style address: block number from the cross-street index, odd on the north side, even on the south
    const addr = `${(i + 1) * 100 + (s0 - sp.span) * 20 + (north ? 1 : 2)} ${w.roads[seg].name}`;
    if (sp.kind === 'vacant') {
      const p = addPlace(w, rng, used, { kind: 'house', span: sp.span }, zone, lotCx, edgeZ + dir * 20, lotW - 4, 36, rot, seg, door);
      p.vacantLot = true; p.units = 0; p.capacity = 0; p.name = `Lot · ${addr}`;
      continue;
    }
    let bw: number, bd: number, setback: number;
    const k = sp.kind;
    if (k === 'house') { bw = Math.min(lotW - 8, range(rng, 10, 14)); bd = range(rng, 9, 13); setback = range(rng, zone === 'U' ? 4 : 7, zone === 'U' ? 6 : 11); }
    else if (k === 'apartment') { bw = lotW - 6; bd = zone === 'D' ? 28 : 20; setback = zone === 'D' ? 2 : 5; }
    else if (k === 'school' || k === 'factory') { bw = lotW - 8; bd = 30; setback = 4; }
    else if (k === 'church') { bw = 18; bd = 30; setback = 5; }
    else if (k === 'office' || k === 'clinic' || k === 'townhall') { bw = lotW - 5; bd = zone === 'D' ? 30 : 22; setback = 2; }
    else { bw = lotW - 3.5; bd = sp.span > 1 ? 24 : zone === 'D' ? 26 : 18; setback = k === 'gas' ? 9 : 2; }
    const p = addPlace(w, rng, used, sp, zone, lotCx, edgeZ + dir * (setback + bd / 2), bw, bd, rot, seg, door);
    if (k === 'house') p.name = addr;
  }
}

export function addPlace(w: WorldState, rng: Rng, used: Map<PlaceKind, number>, sp: Spec, zone: Zone, x: number, z: number, wd: number, dp: number, rot: number, seg: number, door: Vec2): Place {
  const kind = sp.kind as PlaceKind;
  const n = used.get(kind) ?? 0; used.set(kind, n + 1);
  const col = KIND_COLORS[kind];
  const spec = VENUES[kind];
  const list = NAMES[kind];
  const street = w.roads[seg].name.split(' ')[0];
  const name = sp.name ?? (list && n < list.length ? list[n] : `${street} ${spec.label}`);
  const floors = sp.floors ?? (kind === 'house' ? int(rng, 1, 2) : kind === 'school' || kind === 'church' || kind === 'library' ? 2 : 1);
  const staff = sp.staff ?? 1;
  const color = kind === 'apartment' ? pick(rng, APT_COLORS) : kind === 'office' ? pick(rng, OFFICE_COLORS) : col ? col[0] : pick(rng, HOUSE_COLORS);
  const p: Place = {
    id: w.places.length, kind, name, x, z, w: wd, d: dp, rot, floors,
    color, roofColor: col ? col[1] : pick(rng, ROOF_COLORS),
    seed: Math.floor(range(rng, 0, 1e6)), door, seg, roadPt: projectOnRoad(w, seg, door), capacity: Math.round(spec.cap * Math.max(1, staff)), occ: 0, load: 0, rep: 0.6,
    closedUntil: -1, units: unitsFor(kind, floors, sp.span, zone), builtT: -1e9, outdoor: kind === 'park', staff, zone,
    shoveledDay: -1,
  };
  w.places.push(p);
  return p;
}

const unitsFor = (kind: PlaceKind, floors: number, span: number, zone: Zone) =>
  kind === 'house' ? 1 : kind === 'apartment' ? (zone === 'D' ? floors * 9 : floors * 5 * span) : 0; // ~90 m² units on the floor plate

/** Turn a vacant lot into something new (scenario code). */
export function buildOnLot(w: WorldState, lot: Place, kind: PlaceKind, name?: string, floors?: number): Place {
  const spec = VENUES[kind];
  const col = KIND_COLORS[kind] ?? [0xe9e2d0, 0x5b4a42];
  const isHouse = kind === 'house';
  const lotW = lot.w + 4;
  lot.kind = kind; lot.vacantLot = false; lot.site = undefined;
  lot.name = name || (NAMES[kind]?.[0] ? `New ${spec.label}` : spec.label);
  const dir = lot.rot === Math.PI ? 1 : -1;
  const edgeZ = lot.door.z + dir * 1;
  lot.w = isHouse ? 12 : Math.max(10, lotW - 5); lot.d = isHouse ? 11 : kind === 'park' ? 34 : 22;
  lot.z = edgeZ + dir * ((isHouse ? 9 : 3) + lot.d / 2);
  lot.floors = floors ?? (kind === 'apartment' ? (lot.zone === 'D' ? 8 : 4) : kind === 'office' ? (lot.zone === 'D' ? 6 : 3) : 1);
  lot.color = isHouse ? HOUSE_COLORS[lot.seed % HOUSE_COLORS.length] : kind === 'apartment' ? APT_COLORS[lot.seed % APT_COLORS.length] : col[0];
  lot.roofColor = isHouse ? ROOF_COLORS[lot.seed % ROOF_COLORS.length] : col[1];
  lot.staff = kind === 'office' ? lot.floors / 3 : 1;
  lot.capacity = Math.round(spec.cap * Math.max(1, lot.staff)); lot.units = unitsFor(kind, lot.floors, Math.max(1, Math.round(lotW / (BLOCK / 3))), lot.zone);
  lot.builtT = w.t; lot.rep = 0.6; lot.outdoor = kind === 'park';
  w.counters.builds++;
  return lot;
}

export function roadIndex(w: WorldState, a: number, b: number): number {
  const i = w.roads.findIndex((r) => (r.a === a && r.b === b) || (r.a === b && r.b === a));
  if (i < 0) throw new Error(`no road ${a}-${b}`);
  return i;
}

export function projectOnRoad(w: WorldState, seg: number, p: Vec2): Vec2 {
  const r = w.roads[seg]; const A = w.nodes[r.a], B = w.nodes[r.b];
  const dx = B.x - A.x, dz = B.z - A.z; const L2 = dx * dx + dz * dz;
  const t = Math.max(0, Math.min(1, ((p.x - A.x) * dx + (p.z - A.z) * dz) / L2));
  return { x: A.x + dx * t, z: A.z + dz * t };
}

function computeAllPairs(w: WorldState) {
  const n = w.nodes.length;
  const dist = new Float32Array(n * n).fill(Infinity);
  const next = new Int16Array(n * n).fill(-1);
  for (let i = 0; i < n; i++) { dist[i * n + i] = 0; next[i * n + i] = i; }
  for (const r of w.roads) {
    const L = Math.hypot(w.nodes[r.a].x - w.nodes[r.b].x, w.nodes[r.a].z - w.nodes[r.b].z);
    dist[r.a * n + r.b] = dist[r.b * n + r.a] = L;
    next[r.a * n + r.b] = r.b; next[r.b * n + r.a] = r.a;
  }
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
    const dik = dist[i * n + k]; if (dik === Infinity) continue;
    for (let j = 0; j < n; j++) {
      const d = dik + dist[k * n + j];
      if (d < dist[i * n + j]) { dist[i * n + j] = d; next[i * n + j] = next[i * n + k]; }
    }
  }
  w.dist = dist; w.next = next;
}

const d2 = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

// Shortest paths. The small town keeps a full all-pairs table (w.dist/w.next). Real maps have thousands of
// intersections, so there each destination's row is found on demand (Dijkstra) and a bounded number are kept.
type Row = { dist: Float32Array; next: Int32Array };
const graphs = new WeakMap<Road[], { adj: number[][]; len: number[][]; rows: Map<number, Row> }>();
const MAX_ROWS = 900;
function toward(w: WorldState, b: number): Row {
  let g = graphs.get(w.roads);
  if (!g) {
    const adj: number[][] = w.nodes.map(() => []), len: number[][] = w.nodes.map(() => []);
    for (const r of w.roads) {
      const L = d2(w.nodes[r.a], w.nodes[r.b]);
      adj[r.a].push(r.b); len[r.a].push(L); adj[r.b].push(r.a); len[r.b].push(L);
    }
    g = { adj, len, rows: new Map() };
    graphs.set(w.roads, g);
  }
  const hit = g.rows.get(b);
  if (hit) { g.rows.delete(b); g.rows.set(b, hit); return hit; }   // most recently used last
  const n = w.nodes.length, dist = new Float32Array(n).fill(Infinity), next = new Int32Array(n).fill(-1);
  dist[b] = 0; next[b] = b;
  const heap: number[] = [b], key: number[] = [0];
  const push = (v: number, k: number) => {
    let i = heap.length; heap.push(v); key.push(k);
    while (i > 0) { const up = (i - 1) >> 1; if (key[up] <= k) break; heap[i] = heap[up]; key[i] = key[up]; i = up; }
    heap[i] = v; key[i] = k;
  };
  const pop = () => {
    const top = heap[0], k = key[0], lv = heap.pop()!, lk = key.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1; if (c >= heap.length) break;
        if (c + 1 < heap.length && key[c + 1] < key[c]) c++;
        if (key[c] >= lk) break;
        heap[i] = heap[c]; key[i] = key[c]; i = c;
      }
      heap[i] = lv; key[i] = lk;
    }
    return [top, k];
  };
  while (heap.length) {
    const [u, du] = pop();
    if (du > dist[u]) continue;
    const au = g.adj[u], lu = g.len[u];
    for (let k = 0; k < au.length; k++) {
      const v = au[k], dv = du + lu[k];
      if (dv < dist[v]) { dist[v] = dv; next[v] = u; push(v, dist[v]); }   // key = the stored (float32) value, so it never looks stale
    }
  }
  const row = { dist, next };
  g.rows.set(b, row);
  if (g.rows.size > MAX_ROWS) g.rows.delete(g.rows.keys().next().value!);
  return row;
}
/** Road distance between two intersections (m). */
export function nodeDist(w: WorldState, a: number, b: number): number {
  return w.dist.length ? w.dist[a * w.nodes.length + b] : toward(w, b).dist[a];
}
/** The next intersection on the shortest way from a to b. */
export function nextHop(w: WorldState, a: number, b: number): number {
  return w.next.length ? w.next[a * w.nodes.length + b] : toward(w, b).next[a];
}

// Route costs recur across people and venues. Keep the derived rows out of forks
// and invalidate on construction. Float64 retains the exact uncached result.
const distances = new WeakMap<WorldState, { builds: number; rows: Float64Array[] }>();
/** Road distance between two places (m). */
export function travelDist(w: WorldState, a: Place, b: Place): number {
  if (a.id === b.id) return 0;
  let cache = distances.get(w);
  if (!cache || cache.builds !== w.counters.builds) {
    cache = { builds: w.counters.builds, rows: [] };
    distances.set(w, cache);
  }
  const row = cache.rows[a.id] ??= new Float64Array(w.places.length);
  if (row[b.id]) return row[b.id];
  if (a.seg === b.seg) return row[b.id] = d2(a.roadPt, b.roadPt) + 2;
  const ra = w.roads[a.seg], rb = w.roads[b.seg];
  let best = Infinity;
  for (const ea of [ra.a, ra.b]) for (const eb of [rb.a, rb.b]) {
    const d = d2(a.roadPt, w.nodes[ea]) + nodeDist(w, ea, eb) + d2(w.nodes[eb], b.roadPt);
    if (d < best) best = d;
  }
  return row[b.id] = best + 2;
}

/** Centre-line route between places: [roadPtA, nodes..., roadPtB] */
function centreRoute(w: WorldState, a: Place, b: Place): Vec2[] {
  if (a.seg === b.seg) return [a.roadPt, b.roadPt];
  const n = w.nodes.length; const ra = w.roads[a.seg], rb = w.roads[b.seg];
  let best = Infinity, bea = ra.a, beb = rb.a;
  for (const ea of [ra.a, ra.b]) for (const eb of [rb.a, rb.b]) {
    const d = d2(a.roadPt, w.nodes[ea]) + nodeDist(w, ea, eb) + d2(w.nodes[eb], b.roadPt);
    if (d < best) { best = d; bea = ea; beb = eb; }
  }
  const pts: Vec2[] = [a.roadPt];
  let cur = bea; let guard = 0;
  pts.push(w.nodes[cur]);
  while (cur !== beb && guard++ < n) { cur = nextHop(w, cur, beb); if (cur < 0) break; pts.push(w.nodes[cur]); }
  pts.push(b.roadPt);
  return dedupe(pts);
}

function dedupe(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) { const l = out[out.length - 1]; if (!l || d2(l, p) > 0.01) out.push(p); }
  return out;
}

/** Offset a polyline to the right of travel direction (x/z plane, +z = south). */
function offsetRight(pts: Vec2[], o: number): Vec2[] {
  if (pts.length < 2) return pts.slice();
  const nrm = (a: Vec2, b: Vec2) => { const dx = b.x - a.x, dz = b.z - a.z; const L = Math.hypot(dx, dz) || 1; return { x: -dz / L, z: dx / L }; };
  const out: Vec2[] = [];
  const n0 = nrm(pts[0], pts[1]); out.push({ x: pts[0].x + n0.x * o, z: pts[0].z + n0.z * o });
  for (let i = 1; i < pts.length - 1; i++) {
    const ni = nrm(pts[i - 1], pts[i]), no = nrm(pts[i], pts[i + 1]);
    const dot = ni.x * no.x + ni.z * no.z;
    if (dot > 0.99) out.push({ x: pts[i].x + ni.x * o, z: pts[i].z + ni.z * o });
    else if (dot < -0.99) { out.push({ x: pts[i].x + ni.x * o, z: pts[i].z + ni.z * o }); out.push({ x: pts[i].x + no.x * o, z: pts[i].z + no.z * o }); }
    else out.push({ x: pts[i].x + (ni.x + no.x) * o, z: pts[i].z + (ni.z + no.z) * o });
  }
  const nl = nrm(pts[pts.length - 2], pts[pts.length - 1]);
  out.push({ x: pts[pts.length - 1].x + nl.x * o, z: pts[pts.length - 1].z + nl.z * o });
  return out;
}

export interface Route { pts: number[]; len: number }
function flat(pts: Vec2[]): Route {
  const out: number[] = []; let len = 0;
  for (let i = 0; i < pts.length; i++) { out.push(pts[i].x, pts[i].z); if (i) len += d2(pts[i - 1], pts[i]); }
  return { pts: out, len };
}

/** Full door-to-door route for walking (sidewalk offset) or driving (lane offset). */
export function route(w: WorldState, a: Place, b: Place, offset: number, from?: Vec2): Route {
  const c = centreRoute(w, a, b);
  const side = offsetRight(c, offset);
  const start = from ?? a.door;
  return flat(dedupe([start, ...side, b.door]));
}

/** A walk around the block containing place p (or the park), returning to its door. */
export function loopRoute(w: WorldState, p: Place, offset: number, laps = 1): Route {
  const r = w.roads[p.seg]; const A = w.nodes[r.a], B = w.nodes[r.b];
  // the block lies on the side of the door relative to the road
  const sx = Math.sign(p.door.x - p.roadPt.x), sz = Math.sign(p.door.z - p.roadPt.z);
  if (w.region !== 'millbrook') {
    const c: Vec2[] = [p.roadPt];
    for (let i = 0; i < laps; i++) c.push(A, B);
    c.push(p.roadPt);
    return flat(dedupe([p.door, ...offsetRight(dedupe(c), offset), p.door]));
  }
  const horiz = Math.abs(A.z - B.z) < 1;
  const dx = horiz ? 0 : sx * PITCH, dz = horiz ? sz * PITCH : 0;
  const corners: Vec2[] = [A, { x: A.x + dx, z: A.z + dz }, { x: B.x + dx, z: B.z + dz }, B];
  const c: Vec2[] = [p.roadPt];
  for (let i = 0; i < laps; i++) c.push(...corners);
  c.push(p.roadPt);
  const side = offsetRight(dedupe(c), offset);
  return flat(dedupe([p.door, ...side, p.door]));
}

export function pointAt(path: number[], s: number): { x: number; z: number; h: number } {
  let acc = 0;
  for (let i = 0; i + 3 < path.length; i += 2) {
    const ax = path[i], az = path[i + 1], bx = path[i + 2], bz = path[i + 3];
    const L = Math.hypot(bx - ax, bz - az);
    if (acc + L >= s || i + 4 >= path.length) {
      const t = L > 0 ? Math.min(1, Math.max(0, (s - acc) / L)) : 1;
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, h: Math.atan2(bx - ax, bz - az) };
    }
    acc += L;
  }
  return { x: path[0] ?? 0, z: path[1] ?? 0, h: 0 };
}

// ---- venue lookup (cached; places only change through buildOnLot/scenarios, which bump counters.builds) ----
const venueCache = new WeakMap<WorldState, { key: string; by: Map<PlaceKind, Place[]> }>();
export function venuesOf(w: WorldState, kind: PlaceKind): Place[] {
  const key = `${w.places.length}:${w.counters.builds}`;
  let c = venueCache.get(w);
  if (!c || c.key !== key) {
    c = { key, by: new Map() };
    for (const pl of w.places) if (!pl.vacantLot) { let l = c.by.get(pl.kind); if (!l) c.by.set(pl.kind, (l = [])); l.push(pl); }
    venueCache.set(w, c);
  }
  return c.by.get(kind) ?? [];
}
/** Closest place of a kind by straight-line distance (people use their neighbourhood school, church, park). */
export function nearestOf(w: WorldState, kind: PlaceKind, x: number, z: number): Place | undefined {
  let best: Place | undefined, bd = Infinity;
  for (const pl of venuesOf(w, kind)) { const d = (pl.x - x) ** 2 + (pl.z - z) ** 2; if (d < bd) { bd = d; best = pl; } }
  return best;
}
