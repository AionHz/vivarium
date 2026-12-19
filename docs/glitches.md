# NYC map and walk audit · 19 December 2026

Compared the renderer at `48ca0b0` with the working copy. The local evidence folder is `/tmp/vivarium4408/`. Look up each filename below in both `before/` and `after/`. JPEGs are reduced to at most 1,000 px. They are local QA artifacts, outside the shipped app. The map data is unchanged.

## Findings

| Place and symptom | Evidence | Cause and disposition |
| --- | --- | --- |
| Park Slope sometimes opens on blank pavement or inside a lot | `cold-end.jpg`, `bench-arrival.jpg` | **Fixed.** A cold “Right here” walk picked a location before the streets and walls loaded. The camera now waits for the local tile and any adjoining tile within 60 m, then snaps to a sidewalk. |
| Harlem and the Financial District open facing a wall | `harlem-walk-day.jpg`, `fidi-walk-night.jpg` | **Fixed.** The road direction could point straight into the next building. Check the first 8 m, reverse if blocked and find a clear bearing if necessary. Walk collisions use ground-level footprints across tile boundaries in place of 4 m centre samples. |
| Coney Island starts between two tree trunks | `coney-walk-day.jpg` | **Fixed.** Trunks weren't obstacles. The landing search and subsequent steps now check the rendered trunk locations and sizes. |
| Trees growing in Prospect Park Lake | `extra-lake.jpg`, `slope-4-day.jpg` | **Fixed for the reproduced lake.** Tile planting now excludes local water, playing fields, playgrounds, tracks and sand. Walkers are also blocked by mapped water. Features stored in different tiles can still overlap at seams. |
| Queensboro Bridge runs into solid buildings | `extra-queens.jpg`, `queensboro-30-day.jpg` | **Fixed.** Four 110 m tower envelopes were extruded like offices. Open steel frames now follow those footprints with clearance through the middle. |
| Brooklyn Bridge appears split in two and its towers have office windows | `extra-bridge.jpg`, `brooklyn-30-day.jpg` | **Fixed.** The promenade and cycleway had generic viaduct elevations. They now follow the crossing's ramp and deck. Masonry uses a solid finish, with the tower openings aligned to the promenade. |
| Blank lower-right corner at 4× in Park Slope | `extra-edge.jpg`, `slope-4-day.jpg` | **Fixed at this framing.** Ranking by centre distance wasted slots outside the rotated map. Selection now accounts for the visible rectangle, with a small preference for resident tiles. |
| Zooming back out rebuilds the same blocks | `return-4.jpg`, `settled-4.jpg` | **Fixed on the repeated zoom.** Recently seen neighbours remain available until needed for another tile or more than 8.5 km away. The caps remain 14 on desktop and six for coarse pointers. |
| Hitches on arrival in Park Slope | `bench-arrival.jpg`, `bench-slope.jpg`, `bench.jsonl` | **Fixed in the timed run.** Yield between building batches and publish complete tiles. Index coastline edges in 100 m bands for borough lookups. Split Manhattan road paint into 2 km batches, so an 831,042-triangle mesh no longer draws in every street view. |
| Missing or detached shadows on newly loaded blocks | `shadows.jpg`, `shadow-slope.jpg` | **Fixed.** Newly added casters refresh the shadow map even when time and camera are stationary. Depth bias now scales with the shadow texel size. |
| The full-city view has a hard boundary around the loaded area | `pan-6-late.jpg` | **Open.** The camera covers more than the tile budget at 1×. An accurate low-detail overview would need a separate lightweight representation. Long jumps still reveal tiles as they arrive. |
| Cars look suspended over the road in the Bronx | `concourse-walk-day.jpg` | **Reported to street life.** Wheel contact is hard to read without contact shadows. This is a visual observation, not a measured height error. |
| St. George walk opens alongside a ramp girder | `george-walk-day.jpg` | **Open.** The mapped approach is elevated while walking stays at ground level. The dedicated harbour drop gives an unobstructed view in `drop-harbor.jpg`. |

## Coverage

The script sampled 4×, 12×, 30× and “Right here” walks at noon and 22:00. It held the weather and initial world seed constant. Crowds and cars move between captures. Most frames hide the overlay to expose geometry. The six-step pan and zoom travels from Queensboro through LIC and Williamsburg to Park Slope, then zooms out to the city. The four named walk drops were recorded separately.

| Borough | Screenshot prefixes and camera targets in local metres (x east, z south) |
| --- | --- |
| Manhattan | `midtown` (0, 0), `fidi` (−2015, 5729), `harlem` (3150, −5650), `central` (1600, −2576) |
| Brooklyn | `williamsburg` (2430, 4680), `slope` (600, 9600), `coney` (525, 20330), `brooklyn` bridge (−950, 5760) |
| Queens | `astoria` (5700, −850), `flushing` (13050, −230), `lic` (2400, 1300), `queensboro` bridge (2480, −140) |
| Bronx | `concourse` (5850, −8050), `riverdale` (6760, −15800) |
| Staten Island | `george` (−7429, 12691), `kills` (−14240, 23040) |

