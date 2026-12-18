// Deterministic RNG stored inside world state so worlds can be cloned and replayed.
export interface Rng { s: number }

export function makeRng(seed: number): Rng { return { s: (seed >>> 0) || 1 }; }

/** mulberry32 — returns [0,1) */
export function rand(r: Rng): number {
  r.s = (r.s + 0x6d2b79f5) >>> 0;
  let t = r.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const range = (r: Rng, a: number, b: number) => a + (b - a) * rand(r);
export const int = (r: Rng, a: number, b: number) => Math.floor(range(r, a, b + 1));
export const chance = (r: Rng, p: number) => rand(r) < p;
export function pick<T>(r: Rng, arr: readonly T[]): T { return arr[Math.floor(rand(r) * arr.length)]; }
export function gauss(r: Rng): number {
  const u = Math.max(1e-9, rand(r)), v = rand(r);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export function shuffle<T>(r: Rng, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand(r) * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}
/** Weighted pick; weights must be >= 0. Returns -1 if all zero. */
export function weighted(r: Rng, weights: number[]): number {
  let sum = 0; for (const w of weights) sum += w;
  if (sum <= 0) return -1;
  let x = rand(r) * sum;
  for (let i = 0; i < weights.length; i++) { x -= weights[i]; if (x <= 0) return i; }
  return weights.length - 1;
}
/** Stable hash of two ids → [0,1). Used for pair "chemistry" that never changes. */
export function pairHash(a: number, b: number, salt = 0): number {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  let h = Math.imul(lo + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(hi + salt + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 16; h = Math.imul(h, 0x45d9f3b); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
