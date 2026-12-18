# Vivarium — agents guide
Bird's-eye 3D town simulator for observing human (and animal) behaviour. Not a game. Owner wants minimal text, visuals first.

- Stack: Vite + TypeScript + Three.js. No backend. Deploys to GitHub Pages via `.github/workflows/pages.yml` on push to `main`.
- `src/sim/` is pure, deterministic (seeded RNG), no DOM/Three imports — testable in Node (`npm test`).
- `src/render/` Three.js scene; `src/render/assets.ts` is the procedural asset kit (contract at top of file).
- `src/ui/` DOM overlay (inline SVG icons, no raster icons).
- Realism numbers + sources: `research/realism.md`.
- Checks: `npm run typecheck && npm test && npm run build`.
- Units: 1 unit = 1 m; sim time step = 1 sim-minute. Start date: Thu 17 Dec 2026 06:00.
