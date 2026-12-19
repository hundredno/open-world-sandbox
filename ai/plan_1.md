# Plan 1 — realism, walk-in buildings, break-ins + police, admin mode

Answers `ai/prompt_1.md`. Builds on `ai/next_0.md`.

## Priorities (in order)
1. **Admin mode** — on the Esc screen, typing `iam100yearsold` (or entering it in Settings → Code on
   touch devices) unlocks an **Admin** tab, saved with the game. Tools: fly / noclip, teleport
   (landmarks, home, work, shops, coordinates, map waypoint), add money, add/own property (housing
   ladder tiers) and move in, set hidden reputation + fame, set/clear wanted level and criminal
   record, fill needs / god mode, set time / skip days / time scale, give any job / qualification /
   licence, spawn police, debug overlay.
2. **More realistic people** — new avatar (rounded limbs, hands, face features, hair, clothing
   details). **Pedestrian crowds** walking the real sidewalks and footpaths, rendered with one
   instanced mesh per body part (≈15 draw calls for all NPCs), count scaled by quality tier.
3. **Walk-in buildings** — every shop POI building and every tall tower gets a visible entrance
   (glass doors, awning, sign) on the street-facing side. R at the door enters an interior:
   - shops by kind (supermarket, fast food, café, bakery, clothing, pharmacy, convenience, servo,
     pub, restaurant, sports, department store): shelves with products, counter/checkout, staff.
     Buy at the counter, or pick items off shelves (F) and pay at the checkout.
   - towers: **office** (reception, security guard, lifts, office floors) or **shopping centre**
     (concourse with several shops) when the building contains a mall/department-store POI.
   - houses / terraces / apartment blocks: front doors you can knock on (R) or break into (V).
4. **Crime → police** (first slice of the M5 law system):
   - offences: trespassing (staff-only office floors, closed shops, someone's house), break and
     enter, theft of valuables, shoplifting (walking out with unpaid items), littering.
   - detection: residents at home (time-of-day probability), shop staff + cameras, office
     security, and pedestrian witnesses with line of sight.
   - response: someone **calls the cops** → wanted level → police officers arrive and chase on
     foot; lose them by breaking line of sight, or get caught → arrest, fine letter by post,
     criminal record, reputation drop, night in the watch-house.
   - hidden reputation (score + fame) as the base for the plan's gossip system.
5. **More realistic maps** — street lamps that glow at night, parked cars along residential
   streets, shop awnings, rooftop plant on flat roofs, parapets/cornices, better ground colours.
6. Tests: law/reputation unit tests, playtest personas `burglar` and `admin`; update docs +
   `ai/next_1.md`.

Driving + health (M4) stays next after this; the crowd/police movement code is written so cars
and traffic can reuse the road graph.
