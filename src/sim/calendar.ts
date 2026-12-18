import { LAT, SOLAR_NOON, START_DATE, START_DOW } from './data.ts';
import { chance, gauss, range, type Rng } from './rng.ts';
import type { WorldState } from './types.ts';

export const DAY = 1440;
export const dayIndex = (t: number) => Math.floor(t / DAY);
export const minuteOfDay = (t: number) => ((t % DAY) + DAY) % DAY;
export const dow = (t: number) => (START_DOW + dayIndex(t)) % 7;
export const hourOf = (t: number) => minuteOfDay(t) / 60;

export function dateOf(t: number): Date {
  return new Date(START_DATE.y, START_DATE.m, START_DATE.d + dayIndex(t), 0, minuteOfDay(t));
}
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(t: number): string { const d = dateOf(t); return `${DOW[d.getDay()]} ${MON[d.getMonth()]} ${d.getDate()}`; }
export function fmtTime(t: number): string {
  const m = minuteOfDay(t); const hh = Math.floor(m / 60), mm = Math.floor(m % 60);
  const h12 = ((hh + 11) % 12) + 1;
  return `${h12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
}

/** US federal / common holidays in the window we simulate. */
const holidayCache = new Map<number, string | null>();
export function holiday(t: number): string | null {
  const di = dayIndex(t);
  let h = holidayCache.get(di);
  if (h === undefined) holidayCache.set(di, (h = holidayOf(dateOf(t))));
  return h;
}
function holidayOf(d: Date): string | null {
  const m = d.getMonth(), day = d.getDate();
  if (m === 11 && day === 24) return 'Christmas Eve';
  if (m === 11 && day === 25) return 'Christmas';
  if (m === 11 && day === 31) return "New Year's Eve";
  if (m === 0 && day === 1) return "New Year's Day";
  return null;
}
/** Businesses closed (most) on these days. */
export const isClosedHoliday = (t: number) => { const h = holiday(t); return h === 'Christmas' || h === "New Year's Day"; };

/** Places that stay open (or staffed) on holidays: emergency services, fuel, worship, outdoors, livestock. */
export const ESSENTIAL = new Set(['gas', 'police', 'park', 'church', 'farm', 'clinic']);
/** One holiday schedule shared by opening hours and work shifts: minute of day a place closes on day `dayT`, 0 = closed all day, null = normal hours. */
export function holidayClose(kind: string, dayT: number): number | null {
  if (ESSENTIAL.has(kind)) return null;
  if (isClosedHoliday(dayT)) return 0;
  if (holiday(dayT) === 'Christmas Eve') return kind === 'bar' || kind === 'restaurant' ? 21 * 60 : 14 * 60;
  return null;
}

/** Winter break: last school day Fri Dec 18 2026, back Mon Jan 4 2027. */
export function schoolDay(t: number): boolean {
  const wd = dow(t); if (wd === 0 || wd === 6) return false;
  const d = dateOf(t);
  const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
  if (y === 2026 && m === 11 && day >= 19) return false;
  if (y === 2027 && m === 0 && day < 4) return false;
  return true;
}

function dayOfYear(d: Date) { return Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 864e5); }

/** Sun elevation (degrees) and azimuth (radians, 0 = south, + west) for the town. */
export function sun(t: number): { elev: number; az: number; rise: number; set: number } {
  const d = dateOf(t);
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (dayOfYear(d) + 10)) * Math.PI / 180;
  const lat = LAT * Math.PI / 180;
  const ha = ((minuteOfDay(t) - SOLAR_NOON) / 4) * Math.PI / 180; // 15° per hour
  const sinE = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const elev = Math.asin(sinE);
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat));
  const h0 = Math.acos(Math.max(-1, Math.min(1, -Math.tan(lat) * Math.tan(decl)))) * 180 / Math.PI;
  return { elev: elev * 180 / Math.PI, az, rise: SOLAR_NOON - h0 * 4, set: SOLAR_NOON + h0 * 4 };
}
export const isDark = (t: number) => sun(t).elev < -4;

/** Late-December Midwest climate (e.g. Chicago normals): highs ~1°C, lows ~-6°C, ~1 in 4 days with snow. */
export function planWeather(rng: Rng, day: number) {
  const hiC = 1 + gauss(rng) * 3.5;
  const loC = hiC - range(rng, 5, 10);
  const cloud = Math.min(1, Math.max(0, 0.55 + gauss(rng) * 0.3));
  let snowFrom = -1, snowTo = -1, intensity = 0;
  if (chance(rng, 0.27 + cloud * 0.15)) {
    snowFrom = Math.floor(range(rng, 0, 20) * 60); snowTo = snowFrom + Math.floor(range(rng, 2, 9) * 60); intensity = range(rng, 0.2, 0.8);
  }
  return { day, hiC, loC, snowFrom, snowTo, cloud, intensity };
}

export function updateWeather(w: WorldState) {
  const day = dayIndex(w.t);
  while (w.weatherPlan.length <= day + 1) w.weatherPlan.push(planWeather(w.weatherRng, w.weatherPlan.length));
  const p = w.weatherPlan[day];
  const m = minuteOfDay(w.t);
  // diurnal temperature: min ~7am, max ~3pm
  const phase = Math.cos(((m - 15 * 60) / DAY) * 2 * Math.PI);
  const ww = w.weather;
  ww.tempC = p.loC + (p.hiC - p.loC) * (phase * 0.5 + 0.5);
  const snowing = p.snowFrom >= 0 && m >= p.snowFrom && m < p.snowTo;
  const stormEv = w.events.find((e) => e.kind === 'snowstorm' && w.t >= e.t0 && w.t < e.t1);
  ww.storm = !!stormEv;
  const target = stormEv ? 1 : snowing ? p.intensity : 0;
  const cold = ww.tempC < 1.5;
  ww.snow += ((cold ? target : 0) - ww.snow) * 0.05;
  ww.rain += ((cold ? 0 : target) - ww.rain) * 0.05;
  ww.cloud += ((stormEv ? 1 : Math.max(p.cloud, target)) - ww.cloud) * 0.02;
  ww.wind = stormEv ? 0.9 : 0.2 + p.cloud * 0.3;
  // snow depth (cm): ~1 cm/hour at intensity 1, melts above freezing
  ww.snowDepth += ww.snow * (1.4 / 60);
  if (ww.tempC > 0.5) ww.snowDepth = Math.max(0, ww.snowDepth - (ww.tempC * 0.08) / 60); // ~2 cm per degree-day
  ww.snowDepth = Math.min(ww.snowDepth, 60);
}
