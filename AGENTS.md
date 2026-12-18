# Vivarium — agents guide
A bird's-eye 3D city simulation (Millbrook, about 4000 people) for watching human behaviour: psychology and philosophy seen from above. It is not a game. The owner wants minimal text and visuals first.

- Stack: Vite + TypeScript + Three.js, with no backend. Deploys to GitHub Pages via `.github/workflows/pages.yml` on every push to `main`.
- `src/sim/` is pure and deterministic (seeded RNG in world state, `fork()` = `structuredClone`), with no DOM or Three imports, so it runs in Node.
- `src/render/` holds the Three.js scene. `src/render/assets.ts` is the procedural asset kit (its contract is at the top of the file). `gallery.html` previews every asset.
- `src/ui/` is the DOM overlay. Icons are inline SVG, never raster.
- Realism numbers and sources: `research/realism.md`.
- Checks: `npm run typecheck && npm test && npm run build`.
- Realism audit (time use against the American Time Use Survey): `node --experimental-strip-types scripts/audit.ts 7 4000 16`. The `16` skips the holiday weeks and measures an ordinary January week.
- Known limit: there is no job churn. After calibration the town has no open jobs, so people laid off stay jobless unless a scenario creates openings (for example with `buildPlace`).
- Child care: under-12s with no free carer aged 13+ go to an after-school program until 18:00. Parents book a sitter ($20/h) for work and dates. A test checks that 5–7-year-olds are rarely home alone.
- Units: 1 unit = 1 m; 1 step = 1 sim-minute. t=0 is Fri 18 Dec 2026 00:00, and the world starts at 06:00.

## Observe-only: change the world only in code
The app has no buttons that change the simulation. That is deliberate (owner rule): it must not feel like a game.
To run an experiment, edit `src/scenarios.ts`:

```ts
export const SCENARIOS: Scenario[] = [
  ...EXAMPLES.layoffs,                                          // a ready-made example
  { at: at(5, 9), name: 'Rent hike', icon: '🏠', run: (w) => { /* change w directly */ } },
];
```

- `at(day, hour, minute)` gives sim time (day 0 = Fri 18 Dec).
- At that moment the app forks an untouched copy. The trend charts then show "with" (solid) against "without" (dashed); set `compare: false` to skip this.
- One run is one sample: after the change, chance plays out differently in each copy. To measure an effect, use `node --experimental-strip-types scripts/experiment.ts <example> [seeds] [hours]`, which pairs runs over many seeds and reports the gap next to a placebo (one extra random draw).
- Building blocks live in `src/sim/interventions.ts`: `startEvent`, `addProduct`, `addGroup`, `buildPlace`.
- `SCENARIOS` ships empty: the default run is the baseline. A test (`tests/sim.test.ts`) checks this and runs every example.
- Every scenario should ask a question, and gimmicks get cut (owner rule). Write the question as a comment above it.
