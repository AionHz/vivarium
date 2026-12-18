import * as T from 'three';
import { holiday, minuteOfDay } from '../sim/calendar.ts';
import type { WorldState } from '../sim/types.ts';

// Town fireworks: the Fourth of July show after dark (about 9:30–10 PM) and a short burst at New Year's midnight,
// fired from the park nearest the town hall. Sizes are roughly real: 3-inch shells burst about 100 m wide, 150+ m up. Shells and sparks run on real seconds, so the show plays at any sim speed while
// its window is open, and the finale speeds up near the end. A storm cancels it. Visual only: it never touches w.rng.
const SHELLS = 24, SPARKS = 72, TRAIL = 3, PER = 2 + SPARKS * TRAIL;   // rocket, glow, then each spark and its trail
const RISE = 1.3, BURN = 2.8;
const PALETTE = [0xff5a4e, 0xffd166, 0x6fd3ff, 0xb98cff, 0x7dff9b, 0xffffff, 0xff8ad8];

function showWindow(t: number): number {
  const m = minuteOfDay(t), h = holiday(t);
  if (h === 'Independence Day' && m >= 21 * 60 + 30 && m < 22 * 60) return (m - (21 * 60 + 30)) / 30;
  if (h === "New Year's Eve" && m >= 23 * 60 + 58) return (m - (23 * 60 + 58)) / 14;
  if (h === "New Year's Day" && m < 12) return (m + 2) / 14;
  return -1;
}

export function fireworks(scene: T.Scene, w: WorldState) {
  const count = SHELLS * PER;
  const position = new Float32Array(count * 3), colour = new Float32Array(count * 3), alpha = new Float32Array(count), size = new Float32Array(count);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(position, 3));
  geometry.setAttribute('colour', new T.BufferAttribute(colour, 3));
  geometry.setAttribute('alpha', new T.BufferAttribute(alpha, 1));
  geometry.setAttribute('size', new T.BufferAttribute(size, 1));
  const pixels = { value: 1 };
  const points = new T.Points(geometry, new T.ShaderMaterial({
    uniforms: { pixels }, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    vertexShader: `
      attribute vec3 colour;
      attribute float alpha, size;
      uniform float pixels;
      varying vec3 tint;
      varying float fade;
      void main() {
        tint=colour; fade=alpha;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=alpha>0. ? max(2.,size*pixels) : 0.;
      }
    `,
    fragmentShader: `
      varying vec3 tint;
      varying float fade;
      void main() {
        float d=length(gl_PointCoord-.5);
        float a=fade*(1.-smoothstep(.1,.5,d));
        if(a<.01) discard;
        gl_FragColor=vec4(tint*(1.+.35*(1.-smoothstep(0.,.18,d))),a);
        #include <colorspace_fragment>
      }
    `,
  }));
  points.frustumCulled = false; points.visible = false;
  scene.add(points);

  // spark directions on a sphere, shared by every shell
  const dirs = new Float32Array(SPARKS * 3);
  for (let i = 0; i < SPARKS; i++) {
    const y = 1 - 2 * (i + .5) / SPARKS, r = Math.sqrt(1 - y * y), a = i * 2.39996;
    dirs.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
  }
  type Shell = { born: number; x: number; z: number; height: number; spread: number; c: T.Color; c2: T.Color };
  const shells: (Shell | null)[] = Array(SHELLS).fill(null);
  const site = () => {
    const hall = w.places.find(p => p.kind === 'townhall') ?? { x: 0, z: 0 };
    const park = w.places.filter(p => p.kind === 'park' && !p.vacantLot)
      .sort((a, b) => Math.hypot(a.x - hall.x, a.z - hall.z) - Math.hypot(b.x - hall.x, b.z - hall.z))[0];
    return park ? { x: park.x, z: park.z } : { x: hall.x, z: hall.z };
  };
  let launch: { x: number; z: number } | null = null, clock = 0, next = 0;
  const tmp = new T.Color();

  /** Advances the show; returns how brightly bursts are lighting the town (0–1). */
  return (dt: number, zoom: number): number => {
    const progress = w.weather.storm ? -1 : showWindow(w.t);
    const active = shells.some(Boolean);
    if (progress < 0 && !active) { points.visible = false; launch = null; return 0; }
    let flash = 0;
    launch ??= site();
    clock += dt; pixels.value = zoom;
    if (progress >= 0 && clock >= next) {
      const slot = shells.findIndex(s => !s || clock - s.born > RISE + BURN);
      if (slot >= 0) {
        const c = new T.Color(PALETTE[Math.floor(Math.random() * PALETTE.length)]);
        shells[slot] = { born: clock, x: launch.x + (Math.random() - .5) * 60, z: launch.z + (Math.random() - .5) * 60,
          height: 130 + Math.random() * 60, spread: 38 + Math.random() * 22, c,
          c2: Math.random() < .35 ? new T.Color(PALETTE[Math.floor(Math.random() * PALETTE.length)]) : c };
      }
      const finale = progress > .85 ? 4 : 1;
      next = clock + (.35 + Math.random() * .7) / finale;
    }
    for (let s = 0; s < SHELLS; s++) {
      const shell = shells[s], base = s * PER;
      const age = shell ? clock - shell.born : Infinity;
      if (!shell || age > RISE + BURN) { alpha.fill(0, base, base + PER); shells[s] = null; continue; }
      if (age < RISE) {                       // the rocket climbing, with a little wobble
        const k = age / RISE, y = shell.height * (1 - (1 - k) * (1 - k));
        position.set([shell.x + Math.sin(age * 9) * .4, y, shell.z], base * 3);
        colour.set([1, .82, .55], base * 3); alpha[base] = .9; size[base] = 2.5;
        alpha.fill(0, base + 1, base + PER);
        continue;
      }
      alpha[base] = 0;
      const t = age - RISE, fade = Math.pow(1 - t / BURN, 1.6);
      // a soft glow fills the burst while it is young; it also lights the town below
      const glow = Math.exp(-t * 3);
      position.set([shell.x, shell.height, shell.z], (base + 1) * 3);
      colour.set([shell.c.r, shell.c.g, shell.c.b], (base + 1) * 3);
      alpha[base + 1] = .5 * glow; size[base + 1] = shell.spread * 2.6;
      flash = Math.max(flash, glow);
      for (let k = 0; k < TRAIL; k++) {
        const tk = Math.max(0, t - k * .07), reach = shell.spread * (1 - Math.exp(-tk * 2.2)), drop = 6 * tk * tk;
        for (let i = 0; i < SPARKS; i++) {
          const j = base + 2 + i * TRAIL + k;
          position.set([shell.x + dirs[i * 3] * reach, shell.height + dirs[i * 3 + 1] * reach - drop, shell.z + dirs[i * 3 + 2] * reach], j * 3);
          tmp.copy(i & 1 ? shell.c2 : shell.c);
          colour.set([tmp.r, tmp.g, tmp.b], j * 3);
          const crackle = t > BURN * .55 ? .55 + .45 * Math.sin(clock * 40 + i * 1.7) : 1;   // sparkle as it dies
          alpha[j] = fade * crackle * (1 - k * .32);
          size[j] = (3.4 + (1 - fade) * 1.2) * (1 - k * .22);
        }
      }
    }
    for (const name of ['position', 'colour', 'alpha', 'size']) geometry.getAttribute(name).needsUpdate = true;
    points.visible = true;
    return flash;
  };
}
