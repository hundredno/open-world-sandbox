# Next 0 — implementation summary and what to work on next

Answers `ai/prompt_0.md` / `ai/plan_0.md`. This pass delivered milestones **M0–M2** and most of
**M3** (life core). Nothing is committed; the user commits.

## What was built

### M0 — Scaffold
- **Build and tests:** Vite 8 + TypeScript 7 (strict), three.js 0.187, Vitest, and Playwright using the system Chrome.
- **Builds:** `npm run build` produces the web build plus the single-file offline build `dist/open-world-sandbox.html`. The offline file is 13.7 MB and contains all baked maps (gzip+base64 via the `virtual:offline-maps` plugin).
- **Deploy:** `wrangler.jsonc` sets static assets from `dist/` and `preview_urls: false`. `wrangler deploy --dry-run` passes with 3496 files. `public/_headers` sets the cache policy.
- **Version label:** shows `v.<4 chars of commit>` in the bottom-left corner.
- **Required links:** "Fork me on GitHub" (ribbon + link), "More games on Maize.Live" and "Download for offline play" appear on the boot spinner, title, loading and pause screens. The download link is hidden inside the offline build itself.
- **Device probe → quality preset** (`src/boot/quality.ts`):
  - Detects WebGL2, the renderer string (software renderers too), cores, memory, and mobile vs desktop.
  - Picks one of three presets (Low/Medium/High) or Custom, editable in Settings.
  - Sets the tier from a 6-second FPS sample after load, plus dynamic resolution.
- **Mobile:** full-screen `visualViewport` sizing, pinch/double-tap zoom blocked, safe-area insets. A portrait→landscape→portrait rotation mid-game was tested (bot).

### M1 — Real-world walkable city
- **Map bake** (`scripts/mapdata/`), from OSM + Copernicus GLO-30:
  - A custom PBF reader (`pbf.mjs`) reads BBBike city extracts. Sydney uses the openstreetmap.fr NSW extract and Hobart the Tasmania extract.
  - Elevation: a DSM→ground filter with a building mask, and 8 m terrain.
  - Water: 4 m cells. Coastline flood fill, inland water levels taken from the DEM, and big sea-level water treated as sea.
  - Bridge deck heights.
  - Output: 256 m binary chunks (576 per city), a 24 km far terrain, skyline boxes, POIs, suburbs, street names, landmark placement/replacement/tints, and a spawn building with its door.
- **Bake results:**

  | City | Buildings | Size (raw) | Sea |
  |---|---|---|---|
  | Melbourne | 36k | 4.1 MB | none |
  | Sydney | 17k | 3.2 MB | 31% (harbour) |
  | Perth | — | 2.8 MB | 20% (Swan River) |
  | Adelaide | — | 3.1 MB | none |
  | Hobart | — | 2.8 MB | 33% |
  | Canberra | — | 2.7 MB | lake at 557 m |

  The committed `public/maps` is 26 MB.
- **Runtime world** (`src/world/`):
  - Streams chunks by view distance within a per-frame build budget.
  - Each chunk has a canvas-painted ground texture (areas, roads with sidewalks, lane markings, tram/rail lines, water, fake AO).
  - Buildings are extruded with hipped roofs for houses and a procedural window shader that lights windows at night.
  - Also: bridges with piers, water planes plus a global sea plane, and OSM street trees plus procedural park trees.
  - Two render passes: far terrain, skyline and sky first, then a depth clear, then the near scene.
- **Landmarks** (`src/world/landmarks/landmarks.ts`), hand-modelled low-poly:
  - Harbour Bridge (aligned to the OSM way), Opera House (aligned to its footprint), Sydney Tower, Central clock tower.
  - Flinders St dome and clock tower, Arts Centre spire, MCG, Shrine, Exhibition Building, Eureka crown.
  - Perth Bell Tower, war memorial and stadium; Adelaide Oval.
  - Canberra flag mast, Cook jet and Black Mountain Tower.
  - Melbourne and Sydney were checked visually (screenshots); the other cities' landmarks were not.
- **Player and camera:** walk/sprint (double-tap W)/sneak/jump/swim. Collision uses real building footprints (edge grid) and tree trunks. Bridge decks are walkable. The orbit camera avoids walls.
- **Input:** one bindings table (`src/input/bindings.ts`) that matches the plan exactly. Keyboard + mouse uses pointer lock; touch has a stick, look area and contextual buttons; gamepad is supported. Esc opens the title/pause screen with Controls, Settings and Fullscreen.
- **Day/night:** southern-hemisphere sun path, sky dome, and fog matched across both passes.

### M2 — Character and start flow
- **Creator:** name, body, height, skin, hair style and colour, top, pants, shoes. The 3D rotating preview loads lazily.
- **City picker:** cards show the per-city fictional universities with stars and fields, rent and countryside.
- **Save/load:** localStorage autosave every 60 s, on pause and when the tab is hidden. JSON export/import.

### M3 — Life core (mostly)
- **Sim core** (`src/core/`, pure TS):
  - Clock: decided 40 min per day, 0.6 game-minutes per real second.
  - Needs, health, money ledger, weekly rent and bills with an arrears letter, and mail with delivery at 10:30.
  - Inventory: 3 pocket slots plus backpacks.
  - Items and shops mapped to real POI kinds.
  - Jobs catalogue (entry → expert, degree-gated): roster, clock-in window, late >30 min = ½ strike, no-show = 1 strike.
  - Escalation: verbal warning, then a written warning letter (non-casual), then fired with a termination letter. Strikes expire after 28 days. Sick days, references after firing, and pay rises.
- **Apartment interior:** run-down furniture, with bed (sleep), fridge (cook), shower, TV and door.
- **HUD:** money as Z$, clock, needs bars, street · suburb · city, prompts, toasts and fades.
- **Phone:** Bank, Jobs (apply, roster, call in sick, quit, route to work), Mail, Map (real streets, shops, waypoint), Goals and Help.
- **World interactions:** shop doors computed from real building footprints facing the street, the workplace, the home door and letterbox, plus map markers and a waypoint beam.

### Testing done
- **Unit tests:** `npm test` gives 26 passing, covering sim rules, the baked format for all 6 cities, and balance.
- **Playtest bots** (`npm run playtest`), all passing:
  - **worker:** a week of real-UI play — applies via the phone, walks to work, clocks in, works, buys groceries, cooks and sleeps.
  - **slacker:** warned, then fired, then the letter is read from the letterbox.
  - **mobile:** Pixel 7 emulation with rotations.
  - **offline:** `file://` single file.
- **Recordings and smoke test:** video, screenshots and reports go to `recordings/` (gitignored). `scripts/playtest/smoke.mjs` visits landmarks.
- **Perf** (`npm run perf`, production preview, CPU 4× throttle):
  - Time to interactive is 0.4–0.75 s on both the 50 Mbps and 10 Mbps profiles.
  - The city is playable about 1.4 s after Start.
  - The boot path is about 15 KB gz; three.js is 141 KB gz and the game is 38 KB gz, both prefetched.
- **Bugs the bots found and fixed:**
  - A full-screen overlay swallowed all clicks (`pointer-events`).
  - Teleport/spawn landed on top of nearby bridge decks.
  - The bot's own scheduling exposed the shop-before-shift trap.

## Known gaps / issues
- **Real-GPU frame rate isn't measured.** Only headless SwiftShader was available (~12 fps software). It needs checks on a real iGPU laptop and an entry-level phone, then preset tuning. The ground-texture size (128/256/512) is the biggest memory lever.
- **The city is empty:** no NPC pedestrians, traffic or postie yet (M4/M5). This is the most visible gap for "fun".
- **Placeholder controls:** `V` (bad action), `Q`-hold (abandon) and throw are bound and shown but have no gameplay until M5.
- **Shared doors:** at your own workplace the shop prompt is hidden by the work prompt.
- **Bridges:** overlapping OSM ways on one bridge still render several decks (the structure is now drawn once). The Harbour Bridge deck override matches ways named "Sydney Harbour Bridge"; verify the deck sits under the arch.
- **Approximate terrain and heights:**
  - Building heights are estimated when OSM has no tags.
  - The DSM→ground filter can lower steep hilltops a little.
  - Far terrain inside the core uses 187 m samples.
- **Balance / pacing:** with sleep and shift skips, one game week is about 2 real hours. A fast-food worker saves about 400 dollarz/week in Melbourne (≈280 Sydney, ≈450 Hobart); a labourer about 850.
  - The plan's "first car in 1–2 h of play" needs a cheap entry car (~800–1,500 dollarz beater) or a revised target. Decide in M4.
  - Unemployed players starve to 0 health with no consequence until the hospital (M4).
- **Overpass is unusable from here** (overloaded/504s), so the bake depends on regional extracts. Re-bakes reuse `.cache/` downloads (~600 MB, gitignored).

## What to work on next (proposed order)
1. **Real-device pass:** run on a real iGPU laptop and an entry-level phone, tune presets, fix any visual issues in Perth, Adelaide, Hobart and Canberra (landmark placement and water), and improve the touch controls after hands-on testing.
2. **Ambient life:** instanced NPC pedestrians on footways and simple traffic on the road graph (left-hand driving), scaled by tier. Also the start of the abstract resident population for M5.
3. **M4 Driving + health:** cars and car yard (with a cheap beater car per the balance note), licence test, R exit at low speed vs Q bail-out with crash prediction, speed cameras feeding M5. Health/injury, ambulance, public (Medicare) vs private hospital with the one-day skip, medical bills by mail, private health insurance.
4. **M5 Law + mail + reputation:** postie NPC delivering the existing letters (interception), offences and detection, the `V` contextual bad actions, police, fines, warrants. Hidden reputation and gossip over the resident population.
5. **M6–M11** as per the plan:
   - M6: study and per-city universities (data already in `src/core/data/cities.ts`), finance and the housing ladder.
   - M7: errands and crime.
   - M8: justice and prison.
   - M9: countryside (rural zone bake).
   - M10: politics and Canberra (map already baked).
   - M11: trade and polish.
