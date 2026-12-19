// Named places for the New York map: labels you can find the city by, and the spots you can drop into on foot.
// Positions are real (lat, lon from OpenStreetMap / Wikipedia), projected like the map data: x east, z south, metres
// from Times Square (scripts/map/manhattan.py).
const LAT0 = 40.758, LON0 = -73.9855, KX = 111320 * Math.cos(LAT0 * Math.PI / 180), KZ = 111034;
export const project = (lat: number, lon: number): [number, number] => [(lon - LON0) * KX, -(lat - LAT0) * KZ];

/** view: how many metres across the camera shows when you click the label; star: one of the drop zones */
export type Place = { name: string; x: number; z: number; kind: 'borough' | 'landmark'; view: number; star?: boolean };
const at = (name: string, lat: number, lon: number, kind: Place['kind'], view: number, star = false): Place => {
  const [x, z] = project(lat, lon);
  return { name, x, z, kind, view, star };
};
// drop zones first: when labels would overlap, earlier ones win
export const PLACES: Place[] = [
  at('Wall Street', 40.7064, -74.0094, 'landmark', 700, true),
  at('Coney Island', 40.5749, -73.9859, 'landmark', 1300, true),
  at('Staten Island', 40.5795, -74.1502, 'borough', 16000, true),
  at('Times Square', 40.7580, -73.9855, 'landmark', 700, true),
  at('Manhattan', 40.7831, -73.9712, 'borough', 9000),
  at('Brooklyn', 40.6500, -73.9496, 'borough', 14000),
  at('Queens', 40.7282, -73.7949, 'borough', 18000),
  at('The Bronx', 40.8448, -73.8648, 'borough', 12000),
  at('St. George Ferry', 40.6437, -74.0736, 'landmark', 1300),
  at('Statue of Liberty', 40.6892, -74.0445, 'landmark', 900),
  at('Central Park', 40.7812, -73.9665, 'landmark', 4200),
  at('Brooklyn Bridge', 40.7061, -73.9969, 'landmark', 1300),
  at('Empire State Building', 40.7484, -73.9857, 'landmark', 700),
  at('Prospect Park', 40.6602, -73.9690, 'landmark', 2800),
  at('Yankee Stadium', 40.8296, -73.9262, 'landmark', 1100),
  at('Flushing Meadows-Corona Park', 40.7400, -73.8407, 'landmark', 2800),
];

/** Where "walk around" can drop you: a spot on the street and what you face when you land. */
/** shore: walk from the spot toward what you face until the land ends, so you land at the water's edge */
export type Drop = { name: string; hint: string; x: number; z: number; faceX: number; faceZ: number; shore: boolean };
const drop = (name: string, hint: string, lat: number, lon: number, faceLat: number, faceLon: number, shore = false): Drop => {
  const [x, z] = project(lat, lon), [faceX, faceZ] = project(faceLat, faceLon);
  return { name, hint, x, z, faceX, faceZ, shore };
};
export const DROPS: Drop[] = [
  // Wall St at William St, looking west down Wall St to the church at its head (Trinity Church, 40.7081, -74.0123)
  drop('Wall Street', 'Financial District, Manhattan', 40.7061, -74.0087, 40.7081, -74.0123),
  // the Coney Island boardwalk at the foot of W 12th St, looking inland at the Wonder Wheel and the Cyclone
  drop('Coney Island', 'Boardwalk & rides, Brooklyn', 40.5726, -73.9791, 40.5750, -73.9781),
  // St. George esplanade by the Postcards memorial, just north of the ferry terminal, looking across the harbour to Lower Manhattan
  drop('Staten Island', 'St. George waterfront, by the ferry', 40.6463, -74.0763, 40.7033, -74.0170, true),
  // Duffy Square, the pedestrian plaza at the north end (the red steps), looking south down the bowtie
  drop('Times Square', 'Midtown, Manhattan', 40.75905, -73.98500, 40.75636, -73.98640),
];

/** The five boroughs by NYC borough code (as in the map's land polygons): 2020 Census population and land area. */
export const BOROUGHS: Record<number, { name: string; people: number; sqmi: number }> = {
  1: { name: 'Manhattan', people: 1694251, sqmi: 22.66 },          // New York County
  2: { name: 'The Bronx', people: 1472654, sqmi: 42.10 },          // Bronx County
  3: { name: 'Brooklyn', people: 2736074, sqmi: 69.38 },           // Kings County
  4: { name: 'Queens', people: 2405464, sqmi: 108.53 },            // Queens County
  5: { name: 'Staten Island', people: 495747, sqmi: 57.48 },       // Richmond County
};
/** residents per square mile, relative to Manhattan's (Brooklyn ≈ .53, Queens ≈ .30, Staten Island ≈ .12) */
export const density = (code: number) => {
  const b = BOROUGHS[code], m = BOROUGHS[1];
  return b ? (b.people / b.sqmi) / (m.people / m.sqmi) : 0;
};
export const NYC_PEOPLE = 8804190;                    // 2020 Census, New York City (sum of the five)
