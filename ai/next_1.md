# Next 1 — implementation summary and what to work on next

Answers `ai/prompt_1.md` / `ai/plan_1.md`. Nothing is committed; the user commits.

## What was built

### Admin mode
- **How to unlock:** on the Esc pause screen, type `iam100yearsold`. Touch devices enter it in Settings → Code. The **🛠 Admin** tab then appears, and the unlock is saved in the save file (`flags.admin`). Implemented in `src/ui/admin.ts` and the `AdminApi` in `src/game/game.ts`.
- **Tools:**
  - **Movement:** fly / noclip (WASD, Space up, Shift down, double-tap W fast). Teleport to home, work, landmarks, suburbs, the nearest supermarket, mall, hospital, police station, university or station, owned properties, the map waypoint, or x/y coordinates. If you land somewhere not yet loaded, you hover until the ground streams in.
  - **Money:** +1k / +10k / +100k / +1M, or zero.
  - **Property:** grant a housing-ladder tier (1–11) on the nearest suitable real building, with optional move-in. Owned homes stop rent and get their own interior.
  - **Reputation and law:** hidden reputation score + fame sliders with the live tier. Wanted level 1–3, which calls the police. Clear wanted, record and fines.
  - **Body and time:** fill needs, god mode, set hour, +1 day, +1 week, time speed 1/10/60×.
  - **Career:** give any job (requirements filled in), any qualification, or a licence.
  - **World:** pedestrian density, plus a debug readout (position, fps, chunks, pedestrians, reputation, police, time, quality).

### More realistic people (`src/render/body.ts`)
- A new shared body with:
  - capsule limbs, hands, and a head with jaw, nose, ears, eyes (whites + pupils), brows and lips;
  - seven hair styles, including a police cap;
  - shoes with soles, short or long sleeves, and body-width and height variation.
- A single pose function drives the walk/run/crouch/jump/wave/hands-up animation. The player avatar, creator preview, interior NPCs and police all use it.
- **Pedestrian crowd** (`src/game/crowd.ts`):
  - People walk the real sidewalks (offset both sides of every street) and footpaths. They randomise skin, hair, clothes, build and height, stop to idle or look around, and flee from crimes.
  - Each body part is one InstancedMesh for everybody, about 20 draw calls in total.
  - Count by tier: 14 / 32 / 56.

### Walk-in buildings (`src/world/interiors.ts`, entrances in `src/world/chunkMesh.ts`)
- **Entrances:** every building with a real shop POI, every tower and every home gets an entrance on the wall that faces the nearest street, with glass doors, a coloured awning and a sign for businesses, or a wooden front door with a step for homes.
  - Ground-floor shops in towers are always walk-in shops.
  - Plain OSM `building=yes` blocks count as homes or apartment blocks.
  - Entrance labels prefer, in order, mall, then department store, then supermarket, then other shops.
- **Shops** (fictional brands such as FreshWay, Burger Barn, Bean There, CarePlus Chemist and Thread & Co):
  - Supermarkets have stocked shelves (one instanced mesh of products), fridges and three checkouts.
  - Fast food, cafés, bakeries, restaurants and pubs have counters, menu boards with prices, tables and customers.
  - Clothing stores have racks and change rooms; there are also pharmacies, convenience stores, servos and sports stores.
  - Staff wear brand uniforms, and shoppers browse.
  - You take items off shelves (F) and pay at the checkout. Q puts an item back; holding Q puts everything back. The checkout also serves you over the counter.
- **Shopping centre:** a concourse of eight branded shopfronts (each opens that shop), a food court, an escalator, planters, a security guard and shoppers.
- **Office towers:** a lobby with reception, lifts and a guard. The lift goes to office floors (desks, screens, workers) or back down. Without a pass you're trespassing.
- **Houses / apartments:** knock (R) or break in (V). Inside are a living room (TV), kitchen (cash tin), bedroom (jewellery) and study (laptop). Your own property gets bed, fridge, shower and TV spots instead.
- **Opening hours:** shops 7–22 (servos and convenience stores 24 h), malls 8–21, towers 6–20. When closed, the door shows "closed" and V breaks in, setting off an alarm.

### Crime → police (`src/core/law.ts`, `src/game/police.ts`, `Sim.commitOffence/arrest/payFines`)
- **Offences:** littering, trespass, shoplifting, break and enter, theft, evading police, each with a fine, severity, reputation cost and wanted level.
- **Detection:**
  - Pedestrians who can see you (line-of-sight raycast) report with a chance based on severity and your reputation.
  - Shop staff, CCTV cameras and security gates catch shoplifting; sneaking (Shift) lowers the odds.
  - A resident at home notices you after about 1.2 s and screams.
  - Staff and guards warn you in staff-only areas, then call the police.
  - Business alarms almost always bring the police.
- **Response:**
  - A dispatch delay that shortens with the wanted level, then 2–3 uniformed officers arrive on nearby sidewalks (or at the door if you're inside).
  - Foot chase: break line of sight for about 22 s and get more than 45 m away to lose them.
  - Caught: arrested with hands up, a night in the watch-house, a penalty notice by post, a criminal record, stolen goods confiscated, and a reputation hit.
  - Fines can be paid in the Bank app.
- **HUD:** a wanted banner with stars and police status (on the way with ETA / searching / chasing).
- **Hidden reputation** (`state.reputation`): a score and fame mapped to the nine plan tiers. It's the base for the M5 gossip system and is visible only in admin mode.

### More realistic maps
- Street lamps along real streets that glow at night (emissive driven by the day/night uniform).
- Parked cars along residential and tertiary streets.
- Cornices and parapets on flat roofs, plus rooftop plant and water tanks.
- Subtler, smaller window patterns, and door/awning/sign details on businesses.

### Also
- **New state:** law, reputation, properties, unpaid shop items and admin, with save migration for old saves.
- **Housing ladder data:** `src/core/data/housing.ts`.
- **New items:** shelf goods, plus stolen `hot_*` goods for the future fence.

## Testing
- **Unit tests:** `npm test` gives **36 passing** (new `tests/law.test.ts`: reputation tiers, reporting, arrest, fines and confiscation, shelf → checkout, put back / walk out, property move-in, save migration).
- **Playtest bots** (`npm run playtest`), all **7 personas pass** (worker, slacker, **shopper**, **burglar**, **admin**, mobile, offline):
  - **shopper:** about 14 pedestrians on the street, enters FreshWay, takes milk off the shelf, pays Z$3.20 at the checkout, then pockets something and gets caught (wanted 1).
  - **burglar:** at 23:00 forces a front door, pedestrians witness it and report it, steals the TV, three officers arrive and arrest them, fines are 2,500 and reputation drops to −20.
  - **admin:** types the code on the Esc screen, the Admin tab appears, +10,000, flies to the Opera House, grants a Family house 32 m from home and moves in, sets reputation to Idol.
- **Perf:** time to interactive is 0.41–0.91 s and the city is playable about 1.5 s after Start (CPU 4×, 50 / 10 Mbps). Boot JS is 14.6 KB gz and the game chunk 56 KB gz.
- **Bugs found by the bots and fixed:**
  - Generic `building=yes` homes had no doors.
  - Shops at the base of towers became office lobbies.
  - The cashier counter overlapped the checkout.
  - Pedestrians spawned too slowly.
  - Property grants failed in the CBD.

## Known gaps / issues
- **Pedestrians:** they don't avoid each other, parked cars or the player, and cross streets only where footpaths do. No traffic yet.
- **Police pathfinding:** police move in straight lines with wall sliding, so they can get stuck behind a building block. That's acceptable as a "you lost them" outcome, but needs road-graph pathing with cars (M4).
- **Interiors:** they're generated per entrance from a seed (the same building gives the same layout), not from the real floor plan. Apartment blocks reuse the house layout.
- **Unsettled design choices:**
  - The theft and witness model is a first slice: no investigations yet (M8), and shoplifted goods aren't flagged as "hot" for the fence.
  - Reputation changes only through witnessed crimes and arrests. Good deeds, gossip spread and NPC reactions to tiers are M5.
- **Testing limits:**
  - Real-GPU frame rate still isn't measured (headless SwiftShader only).
  - The crowd (InstancedMesh per part) and street furniture add geometry; Low tier needs a real-device check.

## What to work on next
1. **M4 Driving + health:**
   - Driveable cars (the parked cars could become stealable), car yard and licence test.
   - R to exit at low speed vs Q to bail out with crash prediction.
   - Traffic on the road graph with left-hand driving, and police cars for chases.
   - Injuries, ambulance, public (Medicare) vs private hospital stays with the one-day skip, medical bills by mail.
2. **M5 rest:**
   - The postie NPC delivering letters, with interception.
   - Gossip over an abstract resident population, NPC reactions to reputation tiers, good deeds and errands.
   - Speed cameras.
3. **Real-device pass:** tune crowd counts, street-furniture density and ground-texture size per tier on a real iGPU laptop and an entry-level phone.
4. **Then** M6 (study and the housing ladder with loans, building on `housing.ts` and the admin property grant), M7 crime career (fence for `hot_*` goods), M8 justice and prison, M9 countryside, M10 politics and Canberra.
