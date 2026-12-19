# Next 4 — admin items, yellow route line, follow the stranger

Answers `ai/prompt_4.md` / `ai/plan_4.md`. Nothing is committed.

## What was built
- **Admin → Items**: a picker for every item in the game (illegal ones labelled) + quick buttons
  (handgun, taser, lock picks, large backpack, groceries, first aid). `AdminApi.giveItem(id)`.
- **Route line**:
  - Bake (`scripts/mapdata/bake.mjs`): new `routes.bin` per city (Melbourne 18.9k junctions /
    24.4k street segments … Hobart 4.3k / 5.2k), 100–400 KB, all six cities re-baked (other map
    files unchanged in content).
  - `src/world/router.ts`: decode, snap (ignores isolated service-lane stubs — Sydney's spawn
    snapped onto one), A*, polyline helpers.
  - `game.ts`: `setWaypoint` → `updateRoute`; ribbon mesh along the first 900 m on the terrain,
    trimmed as you move, re-routed when >25 m off the line or the target moves; route distance in
    the 📍 prompt; `mapSnapshot().route` for the phone map.
  - Phone map: route drawn in yellow; tap anywhere to set a "Map marker" (or a shop if you tap one).
  - `routes.bin` is fetched lazily (waypoint set, after 22:00, or 10 s after start): first-load
    transfer stays at 116 KB.
- **Stranger leads you**: `lead` state walks the street route to the black-market door, matching
  your pace when you're within 6 m, waiting when you're >12 m behind; lose him (>70 m for 15 s) and
  he tells you the address instead. R beside him: walk the rest together (time passes at a brisk
  walking pace; you arrive at the door facing it). He approaches along the streets now too, and
  spawns on a street behind you.
- Help app mentions following the stranger and the route line.

## Testing
- `npm test`: **48 passing** (new: router snaps to streets; spawn → Flinders Street route follows
  streets, 1–2.2× the straight distance; routes work in all six cities).
- `npm run playtest`: **9/9 personas pass** (against `vite preview`).
  - admin: give item (lock picks), route to the Harbour Bridge 4.5 km (straight line 4.1 km, 111
    points), a tap on the phone map makes a new 518 m route; screenshots of the ribbon in the world
    and the line on the map.
  - night: stranger leads, bot follows on foot then walks the rest with him, arrives facing the
    "Unmarked back door" prompt, then sells/buys as before.
- Perf: TTI 0.42–0.63 s, city playable 1.36–1.41 s, 116 KB transferred (unchanged).

## Notes / known gaps
- Walking with the stranger to a black market 2 km away costs ~6 game hours (1:1 map, 40-min days);
  following him on foot costs the same game time, just slower in real time.
- The route ignores one-way streets and turn restrictions (fine on foot; driving may route the
  wrong way down a one-way street).
- The ribbon only covers the first ~900 m ahead; the rest shows on the map.
- If a dev server was running during the re-bake it may serve HTML for `/maps/...` — restart it.

## Next
Unchanged from next_3: M5 (speed cameras, postie, gossip, good deeds), M6 (uni, housing ladder with
loans), M7/M8 (crime career, laundering, court, playable prison).
