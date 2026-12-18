import type { MediaState } from './media.ts';
import type { ProgressState } from './progress.ts';
// All world state is plain data (Maps/arrays/typed arrays) so it can be structuredClone'd for experiments.
import type { Rng } from './rng.ts';

export interface Vec2 { x: number; z: number }

export type PlaceKind =
  | 'house' | 'apartment' | 'school' | 'church' | 'clinic' | 'townhall' | 'police'
  | 'grocery' | 'cafe' | 'diner' | 'restaurant' | 'bar' | 'shop' | 'salon' | 'hardware'
  | 'office' | 'factory' | 'gym' | 'library' | 'gas' | 'farm' | 'daycare' | 'cinema'
  | 'park';

export type Need = 'energy' | 'hunger' | 'social' | 'fun' | 'hygiene';
export const NEEDS: readonly Need[] = ['energy', 'hunger', 'social', 'fun', 'hygiene'];

export type Activity =
  | 'sleep' | 'home' | 'work' | 'school' | 'eat' | 'eatout' | 'socialize' | 'visit' | 'date'
  | 'leisure' | 'exercise' | 'shop' | 'worship' | 'walkdog' | 'stroll' | 'sick' | 'event'
  | 'flee' | 'shovel' | 'play' | 'clinic' | 'chat';

export interface Road { a: number; b: number; name: string; arterial: boolean; bridge: boolean }

export interface Place {
  id: number;
  kind: PlaceKind;
  name: string;
  /** footprint centre, size and facing (radians around Y; 0 = door faces +Z) */
  x: number; z: number; w: number; d: number; rot: number;
  floors: number; color: number; roofColor: number; seed: number;
  door: Vec2;
  /** road segment the door sits on + closest point on its centre line */
  seg: number; roadPt: Vec2;
  capacity: number;
  /** current occupant count (derived each tick) */
  occ: number;
  /** present + on the way (kept current as people set off); what newcomers check against capacity */
  load: number;
  customers?: number; // cumulative paid customer visits, excluding staff
  /** 0..1 public image; rumours move it */
  rep: number;
  closedUntil: number;
  units: number;           // dwellings (houses 1, apartments n)
  builtT: number;          // sim minute it appeared (for "new place" novelty)
  outdoor: boolean;
  vacantLot?: boolean;
  /** construction under way on a vacant lot: what it becomes and when work started / finishes */
  site?: { kind: PlaceKind; t0: number; t1: number; floors?: number; name?: string; founder?: number };
  positions?: Record<string, number>; // role headcounts after expansion, contraction or small-town calibration
  staff: number;           // job headcount multiplier (big offices / hospital)
  zone: 'D' | 'U' | 'S' | 'I' | 'R'; // downtown · urban · suburb · industrial · rural
  shoveledDay: number;     // last day the driveway was cleared
}

export interface Big5 { O: number; C: number; E: number; A: number; N: number } // 0..1 percentiles

export interface Job {
  placeId: number;
  role: string;
  start: number; end: number; // minutes of day; end may exceed 1440 for overnight
  days: number;               // bitmask, bit0 = Sunday
  wage: number;               // $/hour
  stress: number;             // 0..1
  remote?: boolean;
  since?: number;             // minute they started this job (set lazily for the founding townsfolk)
}

export interface Rel {
  fam: number;   // familiarity 0..1
  aff: number;   // affection -1..1
  rom: number;   // romantic interest 0..1
  kin?: 'spouse' | 'partner' | 'parent' | 'child' | 'sibling' | 'grandparent' | 'grandchild' | 'in-law';
  dating?: boolean;
  dates?: number;
  ex?: boolean; // dated before and it ended: a second try is news of a different kind
  reward?: number; // expected valence of time together
  last: number;  // last interaction minute
}

/** Why a person feels and acts as they do. Written by the sim, read by the person panel (see src/sim/insight.ts). */
export interface Why {
  mood: Record<string, number>; // signed parts of the current mood target; they sum to the target before clamping
  t: number;                     // minute of the last decision
  kind: 'duty' | 'choice';       // duty: illness, work, school, sleep, kids, appointment… · choice: picked among free-time options
  act: Activity;                 // what they decided
  options: { act: Activity; place: number; p: number }[]; // for a choice: the top options and their chance, best first
}

export interface Memory { t: number; icon: string; text: string; v: number; half: number }

export type Mode = 'at' | 'travel';

export interface Person {
  id: number;
  first: string; last: string;
  age: number; sex: 'F' | 'M';
  likesF: boolean; likesM: boolean;
  household: number;
  home: number;               // place id
  job: Job | null;
  school: boolean;
  schoolId: number;           // place id of their school, -1
  caregiver: number;          // person id a toddler follows, -1 none
  traits: Big5;
  religiosity: number;        // 0..1
  ideology: number;           // -1..1 (abstract worldview axis)
  group: number;              // 0 = original townsfolk, else injected group id
  chronotype: number;         // preferred bedtime minute (e.g. 1350 = 22:30)
  needs: Record<Need, number>;
  stress: number; mood: number; fear: number;
  money: number;
  hasCar: boolean;
  /** on the current trip they're riding the subway */
  transit?: boolean;
  shirt: number; skin: number;
  rels: Map<number, Rel>;
  memories: Memory[];
  learned: { activities: Partial<Record<Activity, number>>; places: Map<number, number> };
  experience?: { t: number; mood: number; act: Activity; place: number };
  // movement / activity
  mode: Mode;
  activity: Activity;
  placeId: number;            // current or destination place
  until: number;              // activity ends at this minute
  path: number[];             // flat [x,z,x,z,...]
  pathLen: number; pathPos: number; speed: number; driving: boolean;
  x: number; z: number; heading: number;
  apptId: number;             // appointment being attended, -1
  hostHh: number;             // household being visited (activity 'visit'), -1
  sickUntil: number; infected: number; immuneUntil: number; // flu model: infected = minute infected or -1
  lateCount: number;
  lastMeal: number;
  lastErrand: number;
  lastExercise?: number;
  exerciseTime?: number;
  exerciseHabit: number;
  unemployedSince: number;
  quitAt?: number; // minute of a voluntary quit; no unemployment benefit for that spell
  lastSearch?: number;
  referredBy?: number;
  thought: string;
  alive: boolean;
  pause: number;            // stopped (e.g. chatting on the street) until this minute
  gifts: number;            // Christmas gifts still to buy
  dog: number;              // animal id or -1
  lastWalk: number;
  adopted: number[];        // topic ids of products owned
  outing?: number[]; // shared by people who agreed to go out together
  escort?: number; // children under 12: the household adult they are out with, followed until home
  regulars?: number[]; // last small group to try inviting back
  why?: Why;
  hist?: Float32Array;      // history ring, see insight.ts
}

export interface Appointment {
  id: number; t: number; placeId: number; people: number[]; kind: 'date' | 'hangout'; dur: number; done: boolean;
}

export type AnimalKind = 'dog' | 'cat' | 'deer' | 'bear' | 'squirrel' | 'bird' | 'horse' | 'cow';
export interface Animal {
  id: number; kind: AnimalKind; name: string;
  owner: number;        // person id, -1 wild
  home: Vec2;           // territory centre
  x: number; z: number; heading: number;
  tx: number; tz: number; speed: number;
  state: 'idle' | 'move' | 'follow' | 'flee' | 'gone' | 'inside'; // inside: a pet indoors, not drawn
  wild: boolean; danger: number; // 0 harmless .. 1 dangerous
  until: number;
  indoor?: boolean;     // pets: lives indoors (apartment pets, most cats) and is only seen outside on walks
}

export type TopicKind = 'product' | 'rumor' | 'event' | 'alert' | 'group' | 'place';
export type ProductEffect = 'none' | 'fun' | 'social' | 'health' | 'status' | 'mobility' | 'warmth' | 'chores' | 'community' | 'money';
export interface Topic {
  id: number; kind: TopicKind; name: string; icon: string;
  t0: number;
  appeal: number;     // how good it looks  -1..1
  quality: number;    // how good it really is -1..1
  price: number;
  virality: number;   // 0..1 chance to come up in conversation
  media: number;      // external awareness per day (Bass p, per-day)
  effect: ProductEffect;
  placeId: number;    // where it's sold / where it happens (-1 anywhere)
  aware: Uint8Array; att: Float32Array; adopted: Uint8Array;
  adoptT: Float32Array;
}

export interface TownEvent {
  id: number; kind: EventKind; t0: number; t1: number; placeId: number; topic: number; mag: number; label: string; icon: string;
}
export type EventKind = 'festival' | 'snowstorm' | 'outage' | 'layoff' | 'windfall' | 'outbreak' | 'rumor' | 'crime' | 'celebrity' | 'meeting';

export interface Weather { tempC: number; cloud: number; snow: number; rain: number; snowDepth: number; wind: number; storm: boolean }

export interface FeedItem { t: number; icon: string; text: string; who?: number; place?: number; tone: -1 | 0 | 1 }

export interface Sample {
  t: number; mood: number; stress: number; lonely: number; money: number; awake: number; outside: number;
  social: number; sick: number; topics: Record<number, number>; groups: number; crossGroup: number;
  cohorts?: Record<string, number[]>; // per split in insight.ts COHORTS: [moodA, moodB, lonelyA, lonelyB]
}

export interface Group { id: number; name: string; color: number; icon: string }

export interface WorldState {
  seed: number;
  rng: Rng;
  /** Separate stream for ambient life (animals), so it never shifts the people's random draws. */
  ambientRng: Rng;
  weatherRng: Rng;
  /** Food stock 0..1 per household id. */
  pantry: number[];
  sitter: number[];          // by household: a babysitter is booked until this time
  t: number;                // sim minutes since 2026-12-18 00:00 local
  nodes: Vec2[];
  roads: Road[];
  dist: Float32Array;       // all-pairs node distances (n*n)
  next: Int16Array;         // next hop (n*n)
  places: Place[];
  people: Person[];
  animals: Animal[];
  appts: Appointment[];
  topics: Topic[];
  events: TownEvent[];
  groups: Group[];
  weather: Weather;
  weatherPlan: { day: number; hiC: number; loC: number; snowFrom: number; snowTo: number; cloud: number; intensity: number }[];
  feed: FeedItem[];
  samples: Sample[];
  hist: { n: number; t: number[] }; // per-person history ring: slots written so far, slot times (insight.ts)
  media?: MediaState; // creators and audiences (media.ts)
  progress?: ProgressState; // inventions, projects and friction (progress.ts)
  growthBase?: Partial<Record<PlaceKind, number>>; // residents per venue of each kind when the town was seeded
  fluWave?: boolean; // a flu wave was announced and hasn't eased yet
  counters: { appts: number; topics: number; events: number; animals: number; convos: number; quits: number; hires: number; referrals: number; expansions: number; introductions: number; reunions: number; dates: number; couples: number; births: number; builds: number; sites: number; moveIns: number; starts: number; args: number; fights: number; reported: number; raises: number; promotions: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  woods: { x: number; z: number; w: number; d: number };
  river: { x: number; w: number; z0: number; z1: number };
  cityName: string;
  /** the real place's population, when the sim follows only a sample of it */
  realPopulation?: number;
  /** which map the world is built on: the fictional Midwest town or a real place (src/sim/maps) */
  region: 'millbrook' | 'manhattan';
  /** seasonal normal high (°C) = mean − amp·cos(season); see calendar.ts normalHigh */
  climate: { mean: number; amp: number };
  /** residents can take the subway for longer trips (they ride underground, so they are hidden on the way) */
  transit: boolean;
  fields: { x: number; z: number; w: number; d: number };
  outage: boolean;
  outgroupBias: number;     // 0..1 global tuning knob
}
