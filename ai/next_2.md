# Next 2 — cars: steal, drive, licence, buy

Answers `ai/prompt_2.md` / `ai/plan_2.md`. Nothing is committed.

## What was built
- **Stealable parked cars:**
  - The bake still places cars along residential and tertiary streets, but they're now data (`BuiltChunk.parked`) drawn by an instanced `CarFleet`.
  - They block movement.
  - **V** steals one ("smash the window"). Witnesses can report car theft (severity 3, wanted 2). The car becomes a stolen vehicle in the save, and its parking spot stays empty (`flags['parked:x,y']`).
- **Driving** (`src/game/vehicles.ts` `DrivenCar`):
  - **Model and controls:** arcade physics per model (acceleration, top speed, grip), handbrake, chase camera, terrain pitch, and bridges and water (the car sinks).
  - **Getting out:** **R** under 15 km/h; **Q** bails out at speed (health −min(60, speed×1.6), the car rolls on and parks itself). A crash look-ahead raycast flashes "BAIL OUT!" (touch: pulsing button) with 0.7 s of slow motion.
  - **Consequences:** crashes hurt you and the car. Pedestrians jump out of the way. Driving 30+ km/h over the limit in front of people can be reported as dangerous driving.
  - **HUD:** a speedometer with the street's real OSM speed limit and your licence status (none / L / P).
- **Traffic** (`Traffic`):
  - Cars drive the real road graph on the left, in lane, at about 80–95% of the limit (max 17 m/s). They turn onto connected streets at the ends of roads (U-turn at dead ends), and queue and brake for cars, you and pedestrians.
  - Counts: 6 / 12 / 22 by tier.
  - Your car collides with them.
- **Cars to buy** (`src/core/data/cars.ts`): beater (Z$1,200), used sedan, ute, van, SUV, sports coupe, luxury sedan.
  - **Car yards:** real dealers (OSM `shop=car`: 27 in Melbourne … 5 in Hobart) get a walk-in showroom ("Westside Motors") with display cars, price signs and a salesperson. Buying parks the car outside with a waypoint.
  - **Phone → Driving → Classifieds:** cheaper used cars delivered to your street (works in Canberra, which has no dealers).
  - **My cars:** "Find" sets a waypoint.
- **Licence:**
  - Phone → Driving → learner knowledge test: 3 random road-rule questions out of 8, all must be right, Z$45.
  - Then book a driving test (Z$80): a white L-plate car appears on the nearest street. Drive to three checkpoints on real streets within 150 s without crashing or speeding. Pass → provisional (P) licence.
  - Driving without one adds "Driving unlicensed" when you're arrested in a car.
- **Police drive too:** if you're in a car when they arrive, a marked car with a flashing light bar pursues you. Being boxed in at low speed means arrest. If you get out, the officers jump out and chase on foot.
- **Bug fix found by the bots:** a locked parked car next to your door / letterbox / workplace stole the R key. R, V and F now each pick their own nearest valid spot.

## Testing
- **Unit tests:** `npm test` gives 39 passing (new: knowledge test, driving test → P licence, buying a car + plate, car theft).
- **Playtest bots:** `npm run playtest` runs **8 personas, all passing**, including the new **driver**:
  - Traffic is moving.
  - V steals a parked car and a witness reports it.
  - Driving reaches 33 km/h in 3.5 s.
  - Q bails out at speed and costs health.
  - The quiz and driving test give a P licence.
  - The bot walks into a real car yard, buys a sedan at the counter and drives it.
- **Perf:** time to interactive 0.41–0.91 s; the game chunk is 67 KB gz.

## Known gaps
- No traffic lights or stop signs (not in the baked data). Traffic doesn't yield at intersections and can pass through other cars at junctions.
- Police cars steer straight at you (no road pathing). They get stuck on buildings and back off.
- No fuel, rego or mechanic yet. Car condition is tracked but there's no repair.
- No speed cameras or fine letters yet (M5).
- Learner drivers can drive alone (treated as unlicensed only if caught).

## Next
1. Health + hospitals (rest of M4): injuries from crashes and bail-outs, ambulance, public (Medicare) vs private hospital, bills by mail.
2. M5: speed cameras → fine letters → postie delivery / interception; gossip and reputation reactions.
3. Real-device pass for traffic and parked-car counts per tier.
