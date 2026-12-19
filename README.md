# Open World Sandbox

A low-poly 3D life sandbox in the browser, set in **real Australian cities** (Sydney, Melbourne,
Perth, Adelaide, Hobart; Canberra unlocks later). Type your name, pick your looks and a city, and
start with 1,000 dollarz in a run-down apartment. Get a job, turn up to your shifts (or don't),
pay rent, shop, and live whatever life you like.

The plan is in `ai/plan_0.md`; the latest progress summary is in `ai/next_0.md`.

## Setup and run

```bash
npm install
npm run dev            # http://localhost:5173
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Web build (`dist/`) + single-file offline build (`dist/open-world-sandbox.html`) |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit tests (sim rules, baked map format) + balance simulation |
| `npm run balance` | Headless balance simulation only (prints a weekly money table per play style) |
| `npm run playtest -- [worker slacker shopper burglar admin driver night citizen mobile offline]` | Bots play through the real UI; video + screenshots + reports in `recordings/` (gitignored). Needs a running dev/preview server and `npx playwright install ffmpeg` once |
| `npm run perf -- [url]` | Time-to-interactive under throttled network/CPU (spec: ≤ 3 s) against a preview server |
| `npm run bake -- [city…]` | Re-bake the real-world maps (see below) |
| `npm run deploy` | Build and deploy to Cloudflare (Workers static assets, `preview_urls: false`) |

## Admin mode (testing)

Press **Esc** in game and type `iam100yearsold` on the pause screen (touch devices: Settings →
Code). An **Admin** tab appears (saved with the game): fly / noclip, teleport (home, work,
landmarks, suburbs, nearest places, coordinates, map waypoint), add money, grant and move into
property, set the hidden reputation and fame, set or clear the wanted level and criminal record,
fill needs / god mode, set the hour / skip days / time speed, give any job, qualification or
licence, give any item in the game, pedestrian density, law tools (fine notice, demerits, warrant,
court case, community service, send the postie now), spawn good-deed events, and a debug readout.

## Maps

City maps are baked offline from **OpenStreetMap** and **Copernicus GLO-30** elevation by
`scripts/mapdata/bake.mjs` into compact binary chunks under `public/maps/<city>/` (committed, so
builds are deterministic and need no network). Regional extracts are downloaded once into
`.cache/` (BBBike city extracts; openstreetmap.fr state extracts for Sydney and Hobart). City
centres and hand-modelled landmarks are configured in `src/world/cities/geo.json`.

Map data © OpenStreetMap contributors, available under the ODbL. Elevation: Copernicus GLO-30
(© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS
by the European Union and ESA). All businesses, universities and brands in the game are fictional.

## Deploy

```bash
npx wrangler login
npm run deploy
```

The version label in the corner shows `v.<first 4 chars of the deployed commit>` (from
`WORKERS_CI_COMMIT_SHA` / `CF_PAGES_COMMIT_SHA` / `GITHUB_SHA`, else `git rev-parse HEAD`).

## Initial setup (template)

```bash
npm create vite@latest . -- --template vanilla
claude --dangerously-skip-permissions
```

## Backed by

Man & Bot

Web games,
browse and play on [Maize.Live](https://maize.live),
watch on YouTube [@RadWebGame](https://www.youtube.com/@RadWebGame),
latest on X [RadWebGame](https://x.com/RadWebGame).
