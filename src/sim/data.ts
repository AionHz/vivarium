// Static tuning tables. Numbers marked ATUS/BLS/etc come from research/realism.md; others are tuning values.
import type { Need, PlaceKind } from './types.ts';

export const START_DOW = 5; // Fri 18 Dec 2026 (0 = Sunday)
export const START_DATE = { y: 2026, m: 11, d: 18 }; // JS month index (11 = December)
export const LAT = 40; // degrees north — a generic Midwestern small town
export const SOLAR_NOON = 12 * 60 + 25; // minutes, Eastern-time town slightly west of meridian

export const WALK_MPM = 78;  // ~1.3 m/s
export const DRIVE_MPM = 560; // ~21 mph average incl. stops
export const TRANSIT_MPM = 250; // subway door to door incl. walk and wait (~15 km/h, programmed)
export const SIDEWALK = 6.2; // pedestrians walk this far right of road centre
export const LANE = 2.4;

export interface VenueSpec {
  provides: Partial<Record<Need, number>>; // need gain per hour while there
  cost: number;                            // $ per visit
  open: [number, number] | null;           // hours; null = always
  days: number;                            // bitmask open days (bit0 Sunday)
  cap: number;
  label: string;
  icon: string;
}
const ALL = 0b1111111, WEEKDAYS = 0b0111110, MON_SAT = 0b1111110;

export const VENUES: Record<PlaceKind, VenueSpec> = {
  house:     { provides: { energy: 0.13, hunger: 0.9, hygiene: 3, fun: 0.25 }, cost: 0, open: null, days: ALL, cap: 12, label: 'Home', icon: '🏠' },
  apartment: { provides: { energy: 0.13, hunger: 0.9, hygiene: 3, fun: 0.25 }, cost: 0, open: null, days: ALL, cap: 40, label: 'Apartments', icon: '🏢' },
  school:    { provides: { fun: 0.08 }, cost: 0, open: [7, 18], days: WEEKDAYS, cap: 200, label: 'School', icon: '🏫' },
  church:    { provides: { fun: 0.1 }, cost: 0, open: [8, 21], days: ALL, cap: 150, label: 'Church', icon: '⛪' },
  clinic:    { provides: {}, cost: 40, open: [8, 18], days: MON_SAT, cap: 30, label: 'Clinic', icon: '🏥' },
  townhall:  { provides: {}, cost: 0, open: [8, 17], days: WEEKDAYS, cap: 80, label: 'Town Hall', icon: '🏛️' },
  police:    { provides: {}, cost: 0, open: null, days: ALL, cap: 15, label: 'Police', icon: '🚓' },
  grocery:   { provides: { fun: 0.05 }, cost: 45, open: [7, 22], days: ALL, cap: 60, label: 'Grocery', icon: '🛒' },
  cafe:      { provides: { hunger: 0.8, fun: 0.25, energy: 0.08 }, cost: 8, open: [6, 17], days: ALL, cap: 30, label: 'Café', icon: '☕' },
  diner:     { provides: { hunger: 1.6, fun: 0.15 }, cost: 16, open: [6, 21], days: ALL, cap: 45, label: 'Diner', icon: '🍳' },
  restaurant:{ provides: { hunger: 1.5, fun: 0.35 }, cost: 38, open: [11, 22], days: 0b1111101, cap: 50, label: 'Restaurant', icon: '🍝' },
  bar:       { provides: { fun: 0.55, hunger: 0.3 }, cost: 22, open: [16, 26], days: ALL, cap: 50, label: 'Bar', icon: '🍺' },
  shop:      { provides: { fun: 0.25 }, cost: 30, open: [10, 19], days: ALL, cap: 25, label: 'Shop', icon: '🛍️' },
  salon:     { provides: { fun: 0.2, hygiene: 1 }, cost: 35, open: [9, 18], days: 0b1111100, cap: 10, label: 'Salon', icon: '💇' },
  hardware:  { provides: { fun: 0.1 }, cost: 25, open: [7, 19], days: MON_SAT, cap: 20, label: 'Hardware', icon: '🔨' },
  office:    { provides: {}, cost: 0, open: [7, 19], days: WEEKDAYS, cap: 60, label: 'Office', icon: '💼' },
  factory:   { provides: {}, cost: 0, open: null, days: ALL, cap: 80, label: 'Factory', icon: '🏭' },
  gym:       { provides: { fun: 0.4 }, cost: 6, open: [5, 22], days: ALL, cap: 30, label: 'Gym', icon: '🏋️' },
  library:   { provides: { fun: 0.4 }, cost: 0, open: [9, 20], days: MON_SAT, cap: 40, label: 'Library', icon: '📚' },
  gas:       { provides: { hunger: 0.4 }, cost: 12, open: [5, 23], days: ALL, cap: 10, label: 'Gas', icon: '⛽' },
  farm:      { provides: {}, cost: 0, open: null, days: ALL, cap: 10, label: 'Farm', icon: '🚜' },
  daycare:   { provides: { fun: 0.3 }, cost: 0, open: [7, 18], days: WEEKDAYS, cap: 30, label: 'Daycare', icon: '🧸' },
  cinema:    { provides: { fun: 0.9 }, cost: 14, open: [13, 23], days: ALL, cap: 80, label: 'Cinema', icon: '🎬' },
  park:      { provides: { fun: 0.35 }, cost: 0, open: null, days: ALL, cap: 300, label: 'Park', icon: '🌲' },
};

export interface JobSpec { role: string; n: number; start: number; end: number; days: number; wage: number; stress: number; minAge?: number }
const h = (x: number) => Math.round(x * 60);
/** jobs per venue kind. ~85% daytime schedules (BLS 2024-25), some evening/night. */
export const JOBS: Partial<Record<PlaceKind, JobSpec[]>> = {
  school:    [{ role: 'Teacher', n: 11, start: h(7.5), end: h(15.75), days: WEEKDAYS, wage: 31, stress: 0.55 }, { role: 'Principal', n: 1, start: h(7), end: h(16.5), days: WEEKDAYS, wage: 45, stress: 0.6 }, { role: 'Janitor', n: 1, start: h(10), end: h(18.5), days: WEEKDAYS, wage: 18, stress: 0.2 }],
  clinic:    [{ role: 'Doctor', n: 2, start: h(8), end: h(17), days: WEEKDAYS, wage: 95, stress: 0.6 }, { role: 'Nurse', n: 4, start: h(7.5), end: h(18), days: MON_SAT, wage: 38, stress: 0.6 }, { role: 'Receptionist', n: 1, start: h(8), end: h(17), days: WEEKDAYS, wage: 19, stress: 0.35 }],
  townhall:  [{ role: 'Clerk', n: 3, start: h(8), end: h(16.5), days: WEEKDAYS, wage: 24, stress: 0.3 }, { role: 'Mayor', n: 1, start: h(8.5), end: h(17.5), days: WEEKDAYS, wage: 35, stress: 0.6 }],
  police:    [{ role: 'Officer', n: 2, start: h(7), end: h(19), days: ALL, wage: 32, stress: 0.6 }, { role: 'Night officer', n: 1, start: h(19), end: h(31), days: ALL, wage: 34, stress: 0.6 }],
  grocery:   [{ role: 'Cashier', n: 4, start: h(7), end: h(15), days: ALL, wage: 15, stress: 0.35 }, { role: 'Stocker', n: 2, start: h(14), end: h(22), days: ALL, wage: 15, stress: 0.3 }, { role: 'Store manager', n: 1, start: h(8), end: h(17), days: MON_SAT, wage: 28, stress: 0.5 }],
  cafe:      [{ role: 'Barista', n: 3, start: h(5.5), end: h(13.5), days: ALL, wage: 14, stress: 0.35 }, { role: 'Afternoon barista', n: 1, start: h(12.5), end: h(17.25), days: ALL, wage: 14, stress: 0.3 }, { role: 'Café owner', n: 1, start: h(6), end: h(16), days: MON_SAT, wage: 22, stress: 0.5 }],
  diner:     [{ role: 'Cook', n: 2, start: h(5.5), end: h(14), days: ALL, wage: 17, stress: 0.5 }, { role: 'Server', n: 2, start: h(6), end: h(14), days: ALL, wage: 13, stress: 0.4 }, { role: 'Evening server', n: 1, start: h(14), end: h(21), days: ALL, wage: 13, stress: 0.4 }, { role: 'Evening cook', n: 1, start: h(14), end: h(21), days: ALL, wage: 17, stress: 0.5 }],
  restaurant:[{ role: 'Line cook', n: 1, start: h(10.5), end: h(15), days: 0b1111101, wage: 18, stress: 0.55 }, { role: 'Lunch server', n: 1, start: h(10.75), end: h(15), days: 0b1111101, wage: 13, stress: 0.4 }, { role: 'Chef', n: 2, start: h(14), end: h(22.5), days: 0b1111101, wage: 24, stress: 0.6 }, { role: 'Waiter', n: 3, start: h(16), end: h(22.5), days: 0b1111101, wage: 14, stress: 0.45 }],
  bar:       [{ role: 'Bartender', n: 2, start: h(16), end: h(26.25), days: ALL, wage: 15, stress: 0.4 }, { role: 'Bar owner', n: 1, start: h(15), end: h(25), days: 0b1111100, wage: 24, stress: 0.5 }],
  shop:      [{ role: 'Shop clerk', n: 2, start: h(9.75), end: h(19), days: ALL, wage: 15, stress: 0.3 }],
  salon:     [{ role: 'Stylist', n: 2, start: h(9), end: h(18), days: 0b1111100, wage: 18, stress: 0.3 }],
  hardware:  [{ role: 'Clerk', n: 2, start: h(7), end: h(17), days: MON_SAT, wage: 17, stress: 0.3 }, { role: 'Evening clerk', n: 1, start: h(13), end: h(19), days: MON_SAT, wage: 16, stress: 0.3 }],
  office:    [{ role: 'Accountant', n: 4, start: h(8.5), end: h(17), days: WEEKDAYS, wage: 34, stress: 0.5 }, { role: 'Insurance agent', n: 3, start: h(9), end: h(17.5), days: WEEKDAYS, wage: 29, stress: 0.45 }, { role: 'Bank teller', n: 3, start: h(8.5), end: h(17), days: WEEKDAYS, wage: 19, stress: 0.35 }, { role: 'Software dev', n: 3, start: h(9), end: h(17.5), days: WEEKDAYS, wage: 52, stress: 0.5 }],
  factory:   [{ role: 'Machinist', n: 12, start: h(6), end: h(14.5), days: WEEKDAYS, wage: 24, stress: 0.5 }, { role: 'Assembler', n: 8, start: h(14.5), end: h(23), days: WEEKDAYS, wage: 22, stress: 0.5 }, { role: 'Night operator', n: 3, start: h(22.5), end: h(30.5), days: 0b0111111, wage: 26, stress: 0.55 }, { role: 'Plant manager', n: 1, start: h(7), end: h(16), days: WEEKDAYS, wage: 48, stress: 0.7 }],
  gym:       [{ role: 'Trainer', n: 2, start: h(4.75), end: h(14), days: ALL, wage: 18, stress: 0.25 }, { role: 'Front desk', n: 1, start: h(14), end: h(22), days: ALL, wage: 15, stress: 0.2 }],
  library:   [{ role: 'Librarian', n: 2, start: h(9), end: h(17.5), days: MON_SAT, wage: 22, stress: 0.2 }, { role: 'Evening librarian', n: 1, start: h(12), end: h(20), days: MON_SAT, wage: 21, stress: 0.2 }],
  gas:       [{ role: 'Attendant', n: 2, start: h(5), end: h(14), days: ALL, wage: 14, stress: 0.3 }, { role: 'Night attendant', n: 1, start: h(14), end: h(23), days: ALL, wage: 15, stress: 0.35 }],
  farm:      [{ role: 'Farmer', n: 3, start: h(5.5), end: h(16), days: ALL, wage: 20, stress: 0.4 }],
  daycare:   [{ role: 'Daycare worker', n: 3, start: h(7), end: h(18), days: WEEKDAYS, wage: 15, stress: 0.45 }],
  cinema:    [{ role: 'Usher', n: 2, start: h(13), end: h(23), days: ALL, wage: 13, stress: 0.2 }],
  church:    [{ role: 'Pastor', n: 1, start: h(9), end: h(17), days: 0b1011101, wage: 26, stress: 0.35 }],
};

export const FIRST_F = ['Emma','Olivia','Ava','Sophia','Mia','Harper','Ella','Grace','Chloe','Lily','Nora','Zoe','Hannah','Abby','Leah','Ruby','Megan','Jessica','Ashley','Sarah','Amanda','Rachel','Laura','Karen','Linda','Susan','Donna','Carol','Brenda','Denise','Tina','Kim','Maria','Ana','Priya','Mei','Aaliyah','Keisha','Rosa','Fatima','Ivy','Maya','Paige','Brooke','Dorothy','Betty','Joan','Shirley','Peggy','Gloria'];
export const FIRST_M = ['Liam','Noah','Oliver','Elijah','James','Lucas','Mason','Ethan','Logan','Jack','Owen','Wyatt','Caleb','Ryan','Tyler','Kyle','Josh','Brandon','Justin','Matt','Chris','Mike','Dave','Steve','Mark','Jeff','Scott','Greg','Rick','Doug','Gary','Dennis','Carlos','Luis','Raj','Wei','Andre','Darnell','Omar','Hassan','Cole','Hunter','Austin','Dylan','Frank','Walter','Harold','Earl','Ray','Gene'];
export const LAST = ['Miller','Johnson','Smith','Brown','Davis','Wilson','Anderson','Taylor','Thomas','Moore','Martin','Jackson','Thompson','White','Harris','Clark','Lewis','Walker','Hall','Allen','Young','King','Wright','Scott','Green','Baker','Adams','Nelson','Hill','Campbell','Mitchell','Roberts','Carter','Phillips','Evans','Turner','Parker','Collins','Edwards','Stewart','Morris','Murphy','Cook','Rogers','Morgan','Cooper','Peterson','Reed','Bailey','Kelly','Howard','Ward','Cox','Garcia','Rodriguez','Martinez','Lopez','Nguyen','Patel','Kim','Schmidt','Becker','Novak','Kowalski','Sullivan','Brooks','Foster','Gray','Hughes','Price'];

export const SHIRTS = [0x3b5b92, 0xb0413e, 0x2e7d5b, 0xd9a441, 0x6a4c93, 0x2b2d42, 0xc96b4b, 0x5c8dbd, 0x8a9a5b, 0xe07a5f, 0x3d405b, 0x81b29a, 0xf2cc8f, 0x9c6644, 0x457b9d, 0xe63946, 0x1d3557, 0x7f5539];
export const SKINS = [0xf1d3bc, 0xe8b996, 0xd29f7c, 0xb57e5b, 0x8d5a3c, 0x5e3a24, 0xf5dcc8, 0xc68863];
export const DOG_NAMES = ['Max','Bella','Charlie','Luna','Cooper','Daisy','Buddy','Sadie','Rocky','Molly','Bear','Lucy','Duke','Bailey','Tucker','Rosie','Zeus','Penny'];
export const CAT_NAMES = ['Milo','Cleo','Oliver','Nala','Simba','Mittens','Shadow','Pepper','Tiger','Ginger','Smokey','Socks'];

export const ACTIVITY_ICON: Record<string, string> = {
  sleep: '😴', home: '🏠', work: '💼', school: '🎒', eat: '🍽️', eatout: '🍔', socialize: '🍻', visit: '🫂', date: '❤️',
  leisure: '🎲', exercise: '🏃', shop: '🛍️', worship: '🙏', walkdog: '🐕', stroll: '🚶', sick: '🤒', event: '🎉',
  flee: '😱', shovel: '❄️', play: '⛄', clinic: '🩺', chat: '💬',
};
export const ACTIVITY_COLOR: Record<string, number> = {
  sleep: 0x4b5563, home: 0x9ca3af, work: 0x3b82f6, school: 0xf59e0b, eat: 0x84cc16, eatout: 0x84cc16, socialize: 0xec4899,
  visit: 0xf472b6, date: 0xef4444, leisure: 0x8b5cf6, exercise: 0x10b981, shop: 0xf97316, worship: 0xfde68a,
  walkdog: 0x14b8a6, stroll: 0x22d3ee, sick: 0x65a30d, event: 0xe879f9, flee: 0xdc2626, shovel: 0xe5e7eb, play: 0xfacc15,
  clinic: 0xf87171, chat: 0xf9a8d4,
};
