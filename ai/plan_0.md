# Plan 0 — "Open World Sandbox" (life-sim in an Australian city)

Answers `ai/prompt_0.md`. Nothing is implemented yet; this is the build plan.

## 1. Product summary

A browser-based, third-person, low-poly 3D life sandbox. The player creates a
character (name + appearance), picks a starting city (Sydney, Melbourne, Perth,
Adelaide, Hobart), and starts in a run-down apartment with **1000 dollarz** (the in-game currency) and basic
furniture. From there they can work, study, invest, shop, drive, farm, trade, and break
laws. The world reacts through systemic rules, not scripts. For example, a speed camera
records an offence → a fine letter is generated → a postie NPC physically walks it to the
player's letterbox → the player can intercept (punch) the postie so the letter never
arrives → that itself is an offence if witnessed, and the fine is re-sent later with a late
fee.

The cities are built from **real-world map data**, so Sydney, Melbourne, Perth, Adelaide,
Hobart (and later Canberra) look basically like the real places. Housing is a full
**property ladder**: from a shack to a mansion, financed with home loans, with debt that can
pile up.

Every life path is open. The player can be a model citizen, a slacker who gets fired, a
career criminal, or a public figure. A **hidden reputation** tracks what the city's people
think of the player (Idol → Villain). NPCs **gossip** about what they saw, especially
embarrassing moments. Reputation matters most in the late game: a player who wants to **become
Prime Minister** first has to win a **seat in parliament**. Only that unlocks the move to
**Canberra**. From there they become party leader and win a national election.

Crimes have real consequences. Getting caught, or being investigated, leads to **court**.
The player can hire a lawyer, burn evidence, confess, or go on the run. A **prison
sentence** goes on a **permanent record** that bars jobs like teaching and aged care. The
player lives out the full sentence in a playable prison, or tries to escape.

Content guardrails ("nothing inappropriate"): the violence is cartoonish only (a punch
knocks an NPC down; they get up dazed, there's no blood, and nobody can be killed). There are
no drugs, alcohol abuse, gambling, sexual content or weapons beyond fists. A full criminal
career is possible (§4.14), but it stays non-violent and heist-movie/slapstick in tone:
speeding, running red lights, parking, shoplifting, pickpocketing, car theft, fencing stolen
goods, counterfeit merch, vandalism/graffiti, assault (punch), trespass, break-ins, stealth
heists, fare evasion, tax evasion, money laundering, evading police, mail interference. There
is no robbing people by force.

## 2. Technology decisions

| Concern | Choice | Why |
|---|---|---|
| Build | **Vite + TypeScript** (vanilla, no UI framework) | Matches the repo's Vite template; TS keeps a large, systems-heavy sim maintainable. No runtime cost. |
| 3D | **three.js** (tree-shaken imports) | Per spec. Roughly 130–160 KB gz for what we use. |
| Physics | **Custom lightweight physics, no engine** | Rapier/Ammo WASM adds 0.5–2 MB and startup cost, which threatens the 1–3 s load budget. What we need is simple: a capsule character controller against AABBs/heightfield, an arcade car (raycast wheels on a heightfield plus AABB building collision), and simple NPC knockback. A spatial hash grid gives cheap broadphase. We'd revisit only if we add rich dynamic objects. |
| UI | HTML/CSS overlay plus a diegetic **in-game smartphone** for bank, jobs, study, stocks, map, mail, marketplace | DOM UI is cheap, accessible, responsive, and touch-friendly. |
| Assets | **Procedural**: geometry built from primitives/instanced meshes, textures drawn to canvas at runtime, audio via WebAudio synth | Near-zero download weight for everything except the maps. |
| Map data | **Real-world maps baked offline** from OpenStreetMap (ODbL) + open elevation data (Copernicus GLO-30 / Geoscience Australia) into compact binary chunks (§4.2) | Real street layout, coastline, terrain and building footprints. Chunks are small and stream by distance, so the load budget holds. |
| Save | IndexedDB (fallback localStorage), autosave plus manual save, JSON export/import | |
| Tests | Vitest (pure sim logic), Playwright (playtest bots, load-time checks, recordings) | |
| Deploy | Cloudflare Workers static assets via **wrangler**, `preview_urls: false` | Per spec. |
| Multiplayer | None (single-player). p3p2 kept as a future option. | |

**Initial-load budget:** the JS for the first interactive screen (title + character
creator) is ≤ 250 KB gz. The game-world chunk (three.js + world code) is ≤ 450 KB gz and is
prefetched while the player is on the creator screen. The **map chunks around the spawn
point** (~9 chunks, about 150–300 KB brotli) are also prefetched once the city is picked.
Total transfer before control is about 1 MB. On a ~50 Mbps link that's well under 1 s of
transfer, which leaves the budget for parse and mesh building. The rest of the city (2–5 MB
per city) streams in progressively by distance and is never needed all at once.

## 3. Architecture

Strict separation between a deterministic **simulation core** and its **presentation**, so
the economy and law systems can be tested and balance-simulated headlessly in Node at
1000× speed.

```
src/
  main.ts                 boot: device probe → title screen → lazy-import game
  boot/                   device-capability probe, quality presets, loading screen
  core/                   PURE TS, no three.js/DOM
    rng.ts                seeded RNG (world seed + save seed)
    clock.ts              game time (decided: 1 in-game day = 40 real min; sleep/skip)
    events.ts             typed event bus (sim ↔ presentation)
    state.ts              GameState (serialisable) + save/load/migrations
    player.ts             stats: money, needs (energy/hunger/hygiene/fun), health, skills, reputation
    health/               injuries + severity, ambulance, public (Medicare) vs private hospitals, stays, bills, private health insurance, recovery
    economy/              prices, inflation-lite, central-bank rate cycles, bank (accounts, mortgages, offset/redraw, credit cards, BNPL, personal loans, credit score, arrears → repossession, bankruptcy), tax (annual return, stamp duty, land tax)
    jobs/                 job catalogue + qualification tiers, applications, rosters, attendance strikes/warnings, performance, promotions, firing, references
    education/            TAFE Cert III/IV/Diploma, per-city universities (Bachelor/Master/PhD); enrolment, entry, fees/HECS-style debt, attendance, exams
    reputation/           hidden opinion model, tiers (Idol…Villain), deed catalogue, NPC reaction rules
    gossip/               resident social graph, rumour creation/spread/exaggeration/decay, social-feed app
    errands/              legit gig/odd-jobs app, neighbour favours, good-deed world events, volunteering
    crime/                underworld contacts, crime errands, fence, heists, crime rank, dirty cash/laundering
    politics/             council election → preselection → win a federal seat (unlocks Canberra) → MP career → party leadership → national election; polls, debates, scandals, PM policies
    investing/            share market (sector random walk + events), term deposits, property, crypto-lite
    property/             housing ladder (shack → mansion), listings, auctions, inspections, buy/sell, renting/leases, landlord + tenants, renovations, running costs, break-ins, rural land, furniture placement
    law/                  offence catalogue, detection model, police, fines, demerit points, licence suspension, warrants
    justice/              investigations + evidence, bail, lawyers, court/trial, sentencing, spent vs permanent record
    prison/               prison routine, inmate/guard NPCs, behaviour + parole, outside-world upkeep while inside, escape
    mail/                 letter queue → postie delivery jobs → letterbox
    commerce/             shops, inventory, clothing, vehicles, marketplace (buy low/sell high), pawn shop
    farm/                 crops, livestock-lite, seasons, produce market
    npc/                  schedules, needs-lite, witnesses, police AI states (patrol/chase/arrest)
    achievements.ts       life goals / milestones (fun loop)
  world/
    cities/               per-city config: map bbox, landmark list, real-site mapping for game places, transit lines, facade styles, weather/climate, universities, price multipliers — 5 start cities + Canberra, each with a rural zone
    mapdata/              decoder for baked chunks (OSM + elevation), building extrusion, facades/roofs, road + water + terrain meshes
    landmarks/            hand-modelled low-poly landmark builders (Harbour Bridge, Opera House, Flinders St Station, …)
    procgen/              interiors (homes by tier, shops, workplaces), street props, vegetation fill, farm plots
    chunks.ts             streaming chunk manager (load/build/dispose by distance)
  render/
    renderer.ts           three.js setup, quality tier application, dynamic resolution
    materials.ts          shared materials, canvas textures, vertex-colour palettes
    instancing.ts         instanced buildings/trees/props/cars
    sky.ts                day/night cycle, cheap fog, sun light, optional shadows
    characters.ts         modular low-poly avatars from appearance config
    vehicles.ts
  physics/                spatial hash, capsule controller, arcade car, raycasts
  input/                  keyboard/mouse, gamepad, touch (virtual stick + look pad + context buttons)
  ui/                     HUD, phone apps, menus, dialogs, character creator, pause, settings
  audio/                  WebAudio synth sfx + ambient
  debug/                  window.__game test API (only exposed when ?debug or in test builds)
scripts/
  mapdata/                offline bake: OSM extract + elevation → simplified, quantised, chunked binary + manifest (outputs committed)
  playtest/               Playwright bot personas, recorder, metrics report
  balance/                headless Node economy simulation
  perf/                   load-time + FPS measurement under throttling
```

## 4. Gameplay systems (MVP scope → later)

### 4.1 Start flow
1. **Loading/title screen**: has the "Fork me on GitHub" ribbon (→
   `https://github.com/hundredno/open-world-sandbox`), "More games on
   [Maize.Live](https://maize.live)", and "Download for offline play" (single HTML).
2. **Character creator**: name field, body type, height, skin tone, hair style/colour, face
   presets, starter outfit colours, with a live 3D preview (rotating).
3. **City picker**: five cities with a short blurb each, which also lists **that city's
   universities and their courses** (the choice limits which degrees are possible). This
   sets the city config and seed.
4. Spawn inside a run-down apartment (worn sofa, mattress, kitchenette, TV) with 1000 dollarz,
   a phone, and the letterbox in the lobby. A short contextual tutorial (eat, sleep, phone,
   find a job) is skippable.

### 4.2 Cities (real-world maps)
The cities should **look basically like the real things**. The goal is that a local
recognises where they are. That means the real street layout, coastline and rivers,
terrain, parks, building footprints and heights, and the famous landmarks in their real
positions. The art style stays low-poly, because that's what keeps it fast on phones and
integrated GPUs.

- **Data sources** (baked offline, never fetched at runtime):
  - **OpenStreetMap** (ODbL):
    - Roads, with lanes, one-ways, roundabouts and traffic signals. Real **speed limits**
      (`maxspeed`) become the speed zones the law system enforces (§4.9).
    - Train, tram and ferry routes.
    - Building footprints with `height` / `building:levels`.
    - Land use (parks, residential, commercial, industrial, farmland), water and
      coastline, and trees.
  - **Elevation**: Copernicus GLO-30 or Geoscience Australia DEM, converted to per-chunk
    heightfields. This gives harbour slopes, the kunanyi/Mt Wellington backdrop, Capital
    Hill, and the hills around each rural zone.
- **Bake pipeline** (`scripts/mapdata/`). It's run manually, and the outputs are committed
  so builds are deterministic and work offline:
  1. Clip an OSM extract to each city's bounding box (Geofabrik Australia + osmium, or
     Overpass for small areas), and fetch the elevation tiles.
  2. Project to local metres around the city centre, simplify footprints, and classify
     buildings. Missing building heights are estimated from the zone type.
  3. **Strip shop and brand names**: every business gets a fictional name. Real street
     and suburb names are kept.
  4. Quantise to Int16 and split into 256 m chunks. Each chunk becomes a compact binary
     file, listed in a JSON manifest. Target ≤ 40 KB per CBD chunk after brotli, and much
     less for suburbs.
- **Runtime**:
  - Chunks stream in by distance, spawn area first.
  - Buildings are extruded from the real footprints, with procedural low-poly facades and
    roofs styled by zone and era. Styles include sandstone CBD buildings, glass towers,
    Victorian terraces, weatherboard houses, Federation brick, and beach shacks.
  - Everything sits on the real elevation.
  - Distant chunks collapse to merged skyline impostors, so each CBD skyline is
    recognisable from far away.
- **Hand-modelled landmarks** (low-poly, recognisable silhouettes) sit at their real
  positions.
- **Play area** (decided): the real city core at **1:1 scale**, about 5–6 km across. It covers the
  CBD, inner suburbs, waterfront, and the main university campus area. Water, hills and
  highway exits form natural edges. Highway exits fast-travel to the rural zone.
- **Drive on the left**: traffic AI and road rules follow Australian practice, and cars are
  right-hand drive.
- **Getting around 1:1 distances**:
  - Walk or sprint, bike or e-scooter, the player's own car, and taxis/rideshare.
  - Rideable **public transport on the real routes**: Sydney ferries, light rail and
    trains; Melbourne trams with the CBD free zone; Perth trains and ferry; Adelaide's
    Glenelg tram; the Hobart ferry; Canberra light rail.
  - Transit can be ridden in real time or time-skipped to the stop. Fare evasion is an
    offence (§4.9).

| City | Play area (real places) | Hand-modelled landmarks | Rural zone (2nd map) | Flavour |
|---|---|---|---|---|
| **Sydney** | CBD, The Rocks, Circular Quay, Barangaroo, Darling Harbour, Pyrmont, Ultimo, Surry Hills, Darlinghurst, Woolloomooloo, Potts Point, Elizabeth Bay, Glebe/Camperdown, and Milsons Point + North Sydney across the bridge | Harbour Bridge, Opera House, Sydney Tower, Central Station clock tower, Royal Botanic Garden, ferries | Hawkesbury | most expensive; humid summers |
| **Melbourne** | Hoddle Grid CBD + laneways, Southbank, Docklands, Carlton, Parkville, Fitzroy, Collingwood, East Melbourne, Richmond, Kings Domain | Flinders Street Station, Federation Square, MCG, Eureka Tower, Shrine of Remembrance, Royal Exhibition Building, Princes Bridge, trams | Yarra Valley | changeable "four seasons in a day" weather |
| **Perth** | CBD, Northbridge, East Perth, Elizabeth Quay, West Perth, Kings Park, Crawley, South Perth foreshore | Elizabeth Quay + its bridge, Bell Tower, Kings Park + State War Memorial, Narrows Bridge, Perth Stadium (generic name) | Swan Valley | hot and sunny; mining jobs |
| **Adelaide** | CBD grid with its five squares, North Adelaide, the Park Lands ring, River Torrens, the North Terrace cultural strip | Adelaide Oval, Victoria Square, Adelaide Railway Station, Torrens footbridge, Rundle Mall | Adelaide Hills | cheaper living; tidy grid |
| **Hobart** | CBD, Salamanca Place, Battery Point, Sullivans Cove + Constitution Dock, Sandy Bay, North Hobart, West Hobart | kunanyi/Mt Wellington (terrain backdrop), Salamanca sandstone warehouses, Constitution Dock, Tasman Bridge (in view) | Huon Valley | cheapest; cold; free ambulance (§4.17) |
| **Canberra** (unlocks only after winning a seat in parliament, §4.16) | Civic, Braddon, Acton, Lake Burley Griffin, the Parliamentary Triangle, Capital Hill, Barton, Kingston | Parliament House, Old Parliament House, Captain Cook Memorial Jet, Black Mountain Tower, Anzac Parade vista, lots of roundabouts | — | planned city; Prime Minister's residence |

- **Rural zone**: each city has a second map of a real farming area near it, baked the same
  way. It has real roads, terrain and paddock boundaries (OSM farmland).
  - The player gets there by driving out on the real highway (a compressed highway segment)
    or by train/coach (fast travel).
  - It contains farms (§4.11), a country town, a caravan park, and bush shacks (the
    cheapest homes, §4.18).
- **Game places on the real map**: each city config maps the game's places to real sites.
  - Universities sit on the real main campus sites but keep their fictional names
    (§4.5).
  - Hospitals use real hospital sites, the post office uses the GPO, and police HQ and
    courts use their real sites.
  - Shops, workplaces and homes are assigned to real buildings by their OSM tags.
  - Real prisons are outside the play areas, so the **prison** is its own small map,
    reached by prison van. An escape comes out at the edge of the city or the rural zone.
  - The **starting run-down apartment** is an older walk-up block in an inner suburb, picked
    from OSM residential buildings. The game never labels any real suburb as "bad".
- **Attribution**: "© OpenStreetMap contributors" appears in the map app and the credits.
  The baked data is published under ODbL, with a `DATA_LICENSE` note next to it.

### 4.3 Core loop and needs
- Needs: energy, hunger, hygiene, fun. Low needs reduce work performance and mood. Sleeping
  skips time.
- Money flows: wages, sales, dividends/interest, rent and bills (weekly), tax (annual), fines.
- **Life goals/milestones** give direction in a sandbox, e.g. "first car", "get a degree",
  "own a home", "own a mansion", "debt-free", "100k dollarz net worth", "start a farm", "PhD", "clean record for a year", "evade
  police for 7 days", "become an Idol", "become Kingpin", "win a council seat", "win a seat in
  parliament", "become Prime Minister".

### 4.4 Jobs
- **Qualification tiers gate pay.** The well-paid jobs require a **university degree in a
  matching field**. Without one, promotions cap at shift supervisor or store manager.
  Indicative pay (to be tuned by the balance sim):

  | Tier | Examples | Requirement | Pay (dollarz/hr) |
  |---|---|---|---|
  | Entry | fast food, retail, cleaner, labourer, courier/rideshare (own car) | none | 25–30 |
  | Skilled | electrician, mechanic, chef, aged care, office admin | TAFE cert/diploma | 35–50 |
  | Professional | nurse, teacher, programmer, accountant, engineer | Bachelor (matching field) | 50–80 |
  | Senior | doctor, lawyer, senior engineer, manager | Master/professional degree + experience | 80–150 |
  | Expert | professor, research scientist, surgeon | PhD | 150–300 |

  City specials: Perth mining (Mining & Geology degree, or a labourer role without one),
  Hobart fishing/marine science. The university's **prestige** multiplies hiring odds and
  starting pay (×0.9–1.25).
- Non-salaried routes (business, investing, farming, crime) can still make the player rich.
  The degree requirement only applies to the top *salaried* careers.
- Apply through the phone. Requirements are qualifications, licence, clean record (for
  police-check jobs), outfit, references, and reputation (§4.15).
- **A permanent record (any prison sentence, §4.9) bars these jobs for life**: teacher,
  childcare, aged care, nursing, disability support, police officer, security guard, and
  lawyer. Those jobs need a working-with-children/vulnerable-people check or bar admission.
  Other police-check employers still hire, at a large penalty.
- **Roster & attendance.** Each job has a weekly roster shown in the phone calendar, with a
  reminder notification before each shift. A shift is a short interactive mini-task
  (lightweight timing or sorting mini-game) with an optional "auto-work" time skip.
  Performance drives promotions and raises.
- **Skipping work gets you fired.** Every shift is logged as on time, late, or no-show
  (more than 30 minutes late counts as half a no-show). Strikes escalate within a rolling
  4-week window:
  1. First no-show: the boss phones or texts with a verbal warning.
  2. Second: a **written warning letter** arrives through the mail system. Punching the
     postie doesn't help; the boss already knows.
  3. Third: **fired**. A termination letter arrives with final pay. Casual entry jobs fire
     on the second strike; professional jobs allow three.
  - Strikes expire after 4 weeks of full attendance.
  - Calling in sick before a shift is allowed from a limited sick-leave balance. If a
    co-worker sees the player out and about that day, they gossip (§4.15), the boss finds
    out, and it counts as a strike plus a reputation hit.
  - A **hospital stay** (§4.17) is never a strike. The hospital sends the boss a medical
    certificate. It uses up sick leave first, and the rest is unpaid. Casual jobs may give
    the shifts away during a long stay.
  - Being fired is recorded in the employment history. That lowers reference checks for
    similar jobs for a while, and it's an *embarrassing event* that feeds gossip. Quitting
    with notice keeps a good reference.
  - Other ways to get fired: conviction for a police-check job, a prison sentence (the
    player can't turn up), stealing from the workplace, punching the boss or co-workers, or
    sustained poor performance.
- Self-employment: sell farm produce, flip items on the marketplace, start a small business
  (later phase; a business can also serve as a laundering front, §4.14).

### 4.5 Education
- TAFE (every city): Cert III → Cert IV → Diploma (weeks of game time), plus city-flavoured
  trades.
- University: Bachelor → Master → PhD, in a **field**. A degree only unlocks jobs in its
  field.
- **The universities available depend on the chosen city.** Each city has its own fictional
  universities with different prestige and course lists, so some careers are easier, or only
  possible, in certain cities:

  | City | University (fictional) | Prestige | Fields offered |
  |---|---|---|---|
  | Sydney | Harbour University | ★★★★★ | Law, Medicine, Business, Politics & Economics |
  | Sydney | Western Plains Institute of Technology | ★★★ | IT, Engineering, Design, Nursing |
  | Melbourne | Yarra University | ★★★★★ | Medicine, Law, Science, Arts |
  | Melbourne | Docklands Institute of Technology | ★★★ | Engineering, IT, Business, Teaching |
  | Perth | Swan River University | ★★★★ | Mining & Geology, Engineering, Science |
  | Perth | Sunset Coast University | ★★ | Nursing, Teaching, Business |
  | Adelaide | Parklands University | ★★★★ | Agriculture & Wine Science, Aerospace Engineering, Medicine |
  | Adelaide | Gulf College | ★★ | Teaching, Nursing, Business |
  | Hobart | University of the Southern Isle | ★★★ | Marine & Antarctic Science, Agriculture, Teaching, Arts |
  | Canberra (after winning a seat) | National Capital University | ★★★★★ | Politics & Public Policy, Law, International Relations, Science |

  For example, Medicine is only available in Sydney, Melbourne or Adelaide. A Politics
  degree (Sydney, or later Canberra) helps a run for Prime Minister. Mining pays best out of
  Perth. All names are placeholders and must stay fictional.
- Entry: high-prestige universities need an entry score. It can come from a TAFE Diploma,
  a previous degree, or a "mature-age entry exam" (a quiz mini-game). Low-prestige
  universities accept everyone.
- Fees can be paid upfront or deferred to a study-loan debt repaid via tax.
- Attend classes at campus during scheduled hours (time skip in lecture hall), plus exams
  (a short quiz/mini-game). Skipped classes lower grades, and failing repeats the semester.
  A PhD unlocks a "Dr" title prefix (a small reputation and fame boost).

### 4.6 Investing and finance
- **Currency: dollarz.** It's written as "1,000 dollarz", with **Z$1,000** as the short
  form in the HUD and phone apps. Prices are modelled loosely on AUD.
- Bank: everyday + savings accounts, term deposits, personal and car loans, credit cards,
  buy-now-pay-later, mortgages, credit score. All debt lives in one model (§4.18).
- Share market: about 12 fictional companies across sectors with a seeded random walk,
  sector news events, dividends; buy and sell in the phone app.
- Property: the full housing ladder, home loans, landlord play and debt are in §4.18.

### 4.7 Commerce
- Clothing shops (appearance changes apply to the avatar, and some jobs require attire).
- Furniture store (place items in your home on a simple grid, which also raises home comfort).
- Car yard (new/used cars with differing speed/handling/price) and a mechanic.
- **Inventory = pockets + backpack.**
  - Without a backpack, the player has only a few pocket slots plus whatever is held in
    their hands.
  - Backpacks (small/medium/large hiking pack) are bought at shops and add slots. They're
    opened with **E**.
  - Prison confiscates the backpack, which is returned on release.
- Marketplace app + pawn shop + garage sales: buy low / sell high, with price spread by
  location and time.

### 4.8 Driving
- Arcade car physics, enter any owned car (stealing cars is an offence). Fuel, rego
  renewal letters, damage.
- **Getting out of a car** works the same in every car: your own, a stolen one, or a getaway
  car.
  - **Low speed** (≤ ~15 km/h): **R** brings the car to a full stop and the player gets out
    normally through the door. Above that speed, R is greyed out with "slow down to get
    out".
  - **High speed, or about to crash**: **Q** makes the player **abandon the car and dive
    out through the window**.
    - A slapstick tumble and roll with knock-down/dazed time, plus a health and energy hit
      scaled by speed. A hard landing can cause an injury and a **hospital stay** (§4.17).
      The player can never die (content guardrails).
    - The empty car keeps rolling and crashes on its own.
    - A short look-ahead raycast detects an imminent collision (< ~1 s). A flashing
      **"[Q] BAIL OUT!"** prompt and a brief slow-motion moment then give the player the
      chance.
  - Consequences of bailing out:
    - The car takes crash damage. The player's own car needs repairs or an insurance
      claim.
    - An abandoned stolen or getaway car becomes **evidence** at the scene (fingerprints,
      number plate) for the investigation (§4.9).
    - Bailing out of a moving car where people can see is a dangerous-driving offence.
    - During a chase it's a getaway tactic: dive out, then sneak or hide on foot (Shift)
      while police chase the empty car, or chase the player on foot.
- Needs a learner → provisional → full licence (driving test at the transport office).
  Driving unlicensed is an offence.
- Road rules: speed zones with signs, red lights, fixed and mobile speed cameras, police
  patrols.

### 4.9 Law and consequences (the "world responds" pillar)
- **Offence catalogue** with fine amount, demerit points, and a severity → warrant/prison
  threshold.
- **Detection model**: an offence is only recorded if detected, by camera coverage, police
  line-of-sight, or NPC witnesses who may report with some probability and delay. Fewer
  witnesses means a lower chance of being caught.
- **Outcomes**:
  - Camera offences → **infringement letter by mail** (generated, enters the mail system,
    delivered days later).
  - Caught in the act by police → on-the-spot fine, or arrest if severe or resisting.
  - Unpaid fine → reminder letter + late fee → licence suspension → warrant.
  - Detected but not caught in the act → a police **investigation** (see below).
  - Warrant/wanted level → police actively look for you. You can **go on the run** (avoid
    home, change outfit to reduce recognition, leave for rural zone, cash only because bank
    use is traceable). Getting caught leads to arrest and court.
- Criminal record affects job applications (police-check jobs), loans, and political
  party leadership (§4.16).
- The **criminal record** (official, from convictions only) is separate from
  **reputation** (what people think, from anything witnessed or gossiped, §4.15). An
  undetected crime leaves no record. A crime that was witnessed but never prosecuted leaves
  no record either, but it still costs reputation.

#### Investigations and evidence
- A detected crime that wasn't caught in the act opens a case. Detectives build an
  **evidence score** over in-game days from several sources:
  - CCTV footage, and witness statements (from the gossip/witness system).
  - The clothes the player wore on camera, and the car's number plate.
  - Fingerprints (wearing gloves reduces these), phone location data, and stolen goods
    found at home or in the car.
- **How the player finds out**: a "please attend an interview" letter by mail, a detective
  knocking on the door, or a friend's tip-off via gossip. Punching the postie doesn't stop
  an investigation.
- **Player options** while under investigation:
  - **Burn evidence**: clothes and documents in a backyard fire drum.
  - **Dump or sell stolen goods**, or **ditch the car** at a chop shop.
  - **Ask a friend for an alibi**: only friends with a high opinion of the player agree,
    and a false alibi is a risk for both.
  - **Lawyer up early**: a lawyer present at the police interview lowers the evidence gain.
  - **Stay quiet / say nothing** in the interview.
  - **Confess** by handing yourself in. This gives a big sentencing discount and costs less
    reputation, because honesty is respected.
  - **Go on the run**: this immediately triggers a warrant.
- **Destroying evidence is itself a crime** ("perverting the course of justice"):
  - If the player is seen doing it, or police find traces (ashes, a freshly resprayed car),
    it's a new charge that's often worse than the original.
  - A **search warrant raid** on the player's home can happen once the evidence score is
    high enough.
- Resolution:
  - If the evidence score stays under the threshold for N days, the case is **dropped**.
  - Above it, the player is **charged**: either arrested, or a **court summons** arrives
    by mail.
  - Missing court, including "I never got the letter", → a failure-to-appear warrant.

#### Arrest, bail and court
- **Arrest** → a night in the watch-house (cells) → a **bail hearing**.
  - Bail may be granted with conditions (report to the station, curfew, surrender
    licence) or refused (remand in prison until trial).
  - Breaching bail or skipping court → a warrant plus an extra charge.
- **Lawyer choice**:

  | Option | Cost | Effect |
  |---|---|---|
  | Legal aid | free, only if the player's savings are low | weakest defence, limited prep time |
  | Private lawyer (3 tiers) | rising fees | better conviction odds, more trial dialogue options and hints, better plea deals |
  | Represent yourself | free | weak, unless the player has a **Law degree** (§4.5) |

- **Plea**:
  - **Guilty/confess**: ~25% sentence discount, plus an extra discount for confessing
    before being charged.
  - **Not guilty** → **trial**.
- **Trial** (a dialogue/evidence mini-game):
  - The prosecution presents evidence items one at a time. The defence picks responses:
    challenge the evidence, call alibi witnesses, use character references, or object.
  - The lawyer's skill unlocks better options. A judge or jury verdict probability
    combines evidence strength against the defence.
- **Sentencing factors**: offence severity, prior record, plea, evidence strength, lawyer
  quality, **character references** (NPCs with a high opinion of the player testify, which
  ties into reputation), remorse dialogue, and some randomness.
- **Sentence types**:
  - Fine, licence disqualification, good-behaviour bond.
  - **Community service**: playable hours of litter pick-up and graffiti removal.
  - **Home detention**: an ankle monitor, and leaving the home zone is a breach.
  - Suspended sentence.
  - **Prison** (a number of in-game days).
- **Records**:
  - Non-prison convictions are **spent** after N in-game years, after which most employers
    no longer see them.
  - **Any prison sentence goes on the permanent record**, which is never spent. It
    permanently bars the jobs listed in §4.4, makes loans and rentals harder, and is
    guaranteed scandal material in politics.

#### Prison life
- The sentence is **lived out in full** on the game clock inside a playable prison zone.
  The player can't skip out of it; only parole or escape ends it early.
- **Daily routine**:
  - Wake-up and roll call, meals.
  - A **prison job**: laundry, kitchen or garden, paying a tiny wage.
  - Yard and gym (fitness stat), and the library. The library offers TAFE courses or a
    correspondence Bachelor, which is a redemption path.
  - Visits from friends with a high opinion of the player, then lights out.
  - Needs still apply. Inmates and guards are NPCs with their own opinions and gossip.
- **Pacing**:
  - Sleeping skips nights and routine blocks auto-advance time.
  - **Decided: a one-day skip.** A "serve the day" button advances exactly one in-game day
    per press. There's no skip for the whole sentence, and the player can also just play
    days normally. Each press goes to the next morning's roll call and runs that day's
    routine. This keeps long sentences to minutes or hours of real play while still
    passing every day.
  - The skip is unavailable while the player is in solitary or mid-escape, and it shows a
    day counter ("Day 12 of 40").
- **Behaviour score**:
  - Good behaviour → **parole** after ~2/3 of the sentence, with parole conditions; a
    breach means returning to prison.
  - Fights, rule-breaking or contraband (snacks, phones) → solitary days and sentence
    extensions.
- **The outside world keeps running** while the player is inside:
  - Rent and bills keep coming. They're auto-paid from the bank while money lasts, then
    debt and collection letters pile up.
  - Unpaid rent ends in eviction, and belongings go to paid storage or are lost.
  - The player's job is lost. University enrolment is suspended. A car left on the street
    is impounded.
  - Farm crops die and animals are sold off, unless the player hired a farmhand.
  - Investments keep moving, mail piles up, and gossip about "the jailbird" spreads.

#### Prison escape
- **Planning** (optional, over many in-game days):
  - Learn guard patrol routes and camera blind spots.
  - Collect tools: a spoon to dig, a bedsheet rope, a stolen guard or laundry uniform.
  - Recruit a cellmate (needs their trust).
  - Pick a route: the laundry truck, a tunnel dug over many nights, or the fence during a
    storm or blackout.
- **Attempt**: a stealth sequence.
  - **Caught**: added sentence, a move to the maximum-security wing (much harder to
    escape), and parole is lost.
  - **Success**: **escaped prisoner** status:
    - The top wanted level and a city-wide manhunt.
    - The player's face is on the news (fame ↑, reputation ↓).
    - Bank and ID are frozen, so the player must survive on cash, disguises, hiding in the
      rural zone, and underworld help.
- Escaped-prisoner status ends with:
  - **Recapture**: the remaining sentence plus an escape charge.
  - **Handing yourself in**: a reduced penalty.

### 4.10 Mail system
- Letters (fines, bills, bank statements, job offers, uni acceptances, rego renewals, tax
  notices) are queued with a delivery day.
- A **postie NPC** (on foot/scooter) follows a route and physically deposits letters at the
  player's letterbox. The player opens mail at the letterbox and it then appears in the
  phone's mail app.
- Interception: punching the postie before delivery makes the letter "lost". This is assault,
  so a witness check applies, and if detected it becomes a bigger penalty than the original
  fine. Lost **official** letters are reissued later ("final notice") with a late fee, so it
  delays but doesn't erase consequences. Lost non-critical mail (ads, statements) is just gone.
  This gives a funny emergent outcome while keeping the economy honest.

### 4.11 Farming
- Buy or lease rural land on the farm ladder (bush block with a shack → hobby farm →
  working farm → large rural estate, financed with the same loans as homes, §4.18). Buy
  seeds, equipment and a ute. Plant, water, and harvest seasonal crops
  on a tile grid, plus a few livestock (chickens/sheep) with simple care needs.
- Sell at the farmers' market or to wholesale. Weather and season (southern-hemisphere
  calendar) affect yield. Drought and flood events are possible.

### 4.12 NPCs
- **Two layers**:
  1. An **abstract resident population** of about 3,000 lightweight records per city. Each
     has a home, workplace, a few friends (a social graph seeded by neighbourhood and
     workplace), and an opinion of the player stored as one byte. This is what the city
     "thinks", and it costs almost nothing to simulate in the core.
  2. **Embodied NPCs**: the residents currently near the player, drawn with instanced
     low-poly models. They follow daily schedules (work/home/shop) and steer along
     sidewalks/roads with a navmesh-lite derived from the road graph.
- Roles: postie, police, shopkeepers, boss/co-workers, lecturers, neighbours, journalists,
  underworld contacts. **R** opens the interaction menu (talk, ask directions, trade,
  help). Bad actions (punch, pickpocket) are on **V** (§6).
- NPCs react to the player's reputation (§4.15) and gossip about the player.
- The embodied NPC count scales with the quality tier. The abstract population size does
  not, so the simulation stays the same on every device.

### 4.13 Errands, odd jobs and good deeds
- **Gig/errands app** for flexible, low-to-modest pay without a boss or roster: deliver
  groceries, walk dogs, mow lawns, help someone move house, courier documents, tutoring
  (needs a degree), car washing.
- **Neighbour favours**: generated requests from residents who know the player ("can you
  pick up my parcel?"). They improve that resident's opinion and spread positive gossip.
- **Good-deed world events** spawn near the player: a lost wallet to return or keep, a cat
  in a tree, an NPC who tripped, a broken-down car, litter, someone lost and asking for
  directions.
- **Volunteering** (soup kitchen, beach clean-up, animal shelter) and **donations** to
  charity. These are the main way to climb to Angel or Idol.

### 4.14 Criminal career
The player can choose crime as a full career path, alongside or instead of legit work.
It stays within the content guardrails.
- **Solo petty crime** (available from day 1):
  - Shoplifting and pickpocketing via the **V** contextual bad action (§6):
    - Success depends on sneaking (**Shift**), approaching from behind, the victim's
      awareness cone, and witnesses.
    - Harder targets add a quick timing mini-game.
    - If the player is noticed, the victim shouts and police are called. The player can
      run before they arrive, or be arrested if caught.
  - Car theft / joyriding, vandalism and graffiti, fare evasion.
  - Break-ins on empty homes (check the resident's schedule, lockpick mini-game, grab TVs
    and electronics), and punch-ups.
- **Stolen goods are "hot"** for N days:
  - Sell them to a **fence** or a dodgy pawn shop at 30–50% of value.
  - Selling hot items to normal shops or on the marketplace risks being reported.
- **Underworld contacts** are found in a pub back room, a car-park meet, or a chop shop.
  - They only deal with players they trust: a low reputation (Bad Person or below) or a
    referral.
  - A player with a squeaky-clean reputation risks the contact being an undercover cop.
- **Crime errands** (missions from contacts):
  - Deliver unmarked parcels (counterfeit designer goods), getaway driving (timed
    route + police chase, where bailing out of the car with Q is a legitimate escape
    tactic, §4.8), and lookout duty.
  - Steal a specific car model to order, or sell counterfeit merch at markets.
- **Stealth heists** (later phase): multi-step and non-violent. Case the target, buy gear
  (lockpicks, disguises, a fast car), recruit an NPC crew, then execute with stealth. An
  alarm leads to escape and a chase.
- **Crime rank**: Small-timer → Hustler → Crew Member → Lieutenant → Kingpin.
  - Rank is earned from successful jobs and is separate from reputation.
  - Witnessed crimes still drag reputation down.
- **Dirty cash**:
  - Crime pays in cash, and depositing large amounts triggers bank questions or a
    tax-audit letter.
  - Buying a front business (laundromat, café) launders it over time, which is itself an
    offence if audited.
- **Risk vs reward**: crime pays more per hour in the short term. Investigations, court, fines,
  prison time (lived out in full), the permanent record, lost jobs, reputation damage and
  warrants make its *expected* value lower
  than a good legit career. The balance sim enforces this (§9).
- **Double life**: a player who is never caught can be a Kingpin with an Angel
  reputation. Their hidden crimes then become scandal fuel in politics (§4.16).

### 4.15 Hidden reputation and gossip
**Reputation is what other people think of the player.** It is **hidden**: no meter on the
HUD.
- **Model**:
  - Each resident in the abstract population (§4.12) holds an opinion of the player
    (−127…+127), or "never heard of you".
  - **Reputation score** is the mean opinion of the residents who know the player.
  - **Fame** is the fraction of residents who know the player.
  - Opinions change through **direct witnessing** and through **gossip**.
- **Tiers** (best → worst):

  | Tier | Rule (tunable) | How the world treats the player |
  |---|---|---|
  | **Idol** | score ≥ +70% **and** high fame | strangers wave, ask for selfies; shop discounts; doors open; huge election boost |
  | **Angel** | ≥ +50% | warm greetings, free favours, landlords and bosses prefer the player |
  | **Good Person** | ≥ +20% | trusted; better hiring odds and loan rates; can stand for party leader / PM |
  | **Do-Gooder** ("does good deeds") | ≥ +5% | friendly nods, small hiring bonus |
  | **Neutral** | −5%…+5% | default; start of game |
  | **Bad Person** | ≤ −5% | cold responses, small price markups, underworld contacts start talking to the player |
  | **Criminal** | ≤ −20% | NPCs avoid the player, landlords refuse, police stop the player more often (higher detection); underworld trusts the player |
  | **Evil** | ≤ −50% | NPCs flee or call police on sight; most legit jobs refuse; best crime errands |
  | **Villain** | ≤ −70% **and** high fame | city-wide notoriety; the player's face is on the news; police actively hunt any warrant; Kingpin-only jobs |

  An extreme score without high fame stays at Angel or Evil. Idol and Villain require
  being widely known.
- **What moves opinion**:
  - **Good deeds**: help, volunteer, donate, return a wallet, pay fines on time, give a
    neighbour a lift.
  - **Bad deeds**: punching, witnessed thefts, rudeness in dialogue, dangerous driving,
    littering, breaking promises to neighbours, being arrested in public.
  - **Embarrassing events**: falling into a fountain, crashing a car, failing the driving
    test, losing a fist fight, getting fired, being evicted, wearing pyjamas to work,
    failing an exam, a terrible karaoke night.
    - These cost a little opinion but generate **lots of gossip** (high fame gain).
- **Gossip**:
  1. A witnessed event creates a **rumour** {subject, deed, severity, embarrassing?,
     time, location}.
  2. Rumours spread through the social graph when residents' schedules overlap.
  3. They **exaggerate** a little with each hop ("punched *two* posties"), the topic
     stays the same, and they decay over in-game weeks.
  4. Opinion changes as each resident hears the rumour, so reputation shifts locally first
     and then spreads across the city.
- **How the player perceives it** (indirect signals, never a number):
  - Speech bubbles from passing NPCs ("Is that the one who fell in the fountain?"), NPCs
    pointing and laughing, and changes in greetings and body language.
  - Posts in a fictional social-feed app on the in-game phone.
  - Local newspaper stories at high fame, and blunt feedback from friends ("honestly?
    people think you're a bit dodgy").
  - Job and landlord responses.
  - A paid opinion poll, during campaigns only, gives an approximate band.
- **Moving city**: reputation carries over scaled by fame. Locals of the new city know only
  what made the news.

### 4.16 Politics, becoming Prime Minister, and Canberra
Late-game aspiration. **Reputation is the central factor.** The structure is a simplified
Australian parliamentary system. The player wins a seat as a Member of Parliament (MP),
becomes leader of their party, and becomes Prime Minister when that party wins a majority.

**Canberra rule: the player can only move to Canberra after winning a seat in parliament.**
Before that, Canberra is locked: no listings, no travel, no enrolment at its university.
Everything up to and including the seat election happens in the home city.

1. **Local councillor** (optional stepping stone):
   - A council election runs in the home city each in-game year.
   - Votes depend mostly on local reputation and fame, plus door-knocking and flyers.
2. **Join or found a party**:
   - Join one of the fictional national parties, or found your own (costs more and starts
     with low national support).
   - Win **preselection** for a federal seat (electorate) in the home city.
   - Preselection needs all of:
     - **Reputation ≥ Good Person**. Because reputation is hidden, the party tells the
       player "you don't have enough public support yet" instead.
     - No convictions in the last N in-game years, and not an **undischarged bankrupt**
       (§4.18).
     - **A prison record** isn't a legal bar, but the party then demands **Angel or above**
       (a redemption arc), and the record is guaranteed to surface as a scandal. An escaped
       prisoner can't stand at all.
     - One of: a council term, a Politics/Law degree, or Idol-level fame (celebrity
       shortcut).
3. **Win the seat** at a federal election (the local campaign, in the home city):
   - Door-knocking and handshakes (embodied NPCs), local rallies, a debate against the other
     local candidates, flyers and ads.
   - Votes come mostly from **local** reputation and fame among residents of the
     electorate. Scandals apply (step 7).
   - **Win → the player becomes an MP and Canberra unlocks.** Lose → the player stays home
     and can try again at the next election.
4. **Move to Canberra** (now allowed):
   - Parliament is in Canberra, so the player relocates there.
   - Home-city property can be kept (rented out) or sold. Money, car and possessions come
     with the player.
   - The world regenerates with the Canberra map, and the home-city state is kept.
   - MPs can **fly back to their electorate** between sitting weeks. This reloads the
     home-city map using the same city-switch tech. Keeping local reputation up there is
     how the player holds the seat at the next election.
5. **MP career** (a job with a salary and a roster, like §4.4):
   - **Sitting weeks** in Parliament House: question time (a dialogue mini-game), speeches,
     and votes. There's also committee work.
   - **Skipping sitting days** works like skipping shifts: the party whip warns, then
     formally reprimands, then the party threatens to **drop the player's preselection**.
   - **Party-room standing**: fellow MPs are a small sub-population with their own opinion
     of the player. Loyalty, question-time performance, reputation and relevant degrees
     raise it.
6. **Become party leader** through a party-room vote among the party's MPs. It requires:
   - Enough party-room support (step 5).
   - Still meeting the preselection rules above (reputation, convictions, bankruptcy).
   - A campaign fund for the national campaign (~250k dollarz, tunable).
7. **National election campaign** as leader (several in-game weeks, run from Canberra with
   trips around the country):
   - Rallies (speech mini-game), leaders' debates against AI rivals (dialogue choices),
     handshakes, and paid ads.
   - Endorsements from VIP NPCs the player helped earlier.
   - A platform of game-mechanical policies.
   - The player's home is part of their image. A modest home earns an "in touch" bonus,
     and a mansion can be spun either way.
   - Polls show the party's approximate standing and the player's personal approval.
   - **Scandals**:
     - Every undetected crime and embarrassing event leaves an evidence trail.
     - During any campaign (seat or national), journalists and rival opposition research
       roll to uncover it → a headline → a reputation and poll drop.
     - Hiring a PR firm reduces the damage. Covering things up illegally is a crime with
       its own detection risk.
     - A secret Kingpin can win, but it's a gamble.
8. **Election result**:
   - National vote share = f(leader's reputation tier, fame, campaign spend, debate score,
     policy appeal, scandals, randomness), converted into seats.
   - The player needs to hold their own seat **and** have the party win a majority. A close
     result can be rescued with crossbench deals (a dialogue mini-game).
9. **Prime Minister**:
   - The player lives in the Prime Minister's residence (fictional).
   - **Policies change the simulation**: income tax rate, speed limits, public transport
     fares, university fees, police funding (detection rates), farm subsidies, minimum
     wage.
   - An **approval rating** has reputation as its baseline. An election comes every ~3
     in-game years.
   - Losing office:
     - If approval collapses, the party calls a **leadership spill** (a party-room vote
       the player can lose).
     - A criminal conviction forces resignation.
     - If the party loses an election but the player holds their seat, they stay in
       Canberra as Opposition Leader.
- **Losing the seat** (at any election, by resigning, or through bankruptcy or conviction
  disqualification) ends the Canberra stay:
  - The player moves back to their home city.
  - Canberra property can be kept as an investment.
  - Canberra stays locked until they win a seat again.
- Politics stays non-partisan: fictional parties, no real politicians, and policies are game
  levers, not real-world ideology.

### 4.17 Health, injuries and hospitals
- **Health** (0–100) drops from:
  - Crashes (as driver, passenger, or bailing out, §4.8), being hit by a car as a
    pedestrian, and falls from height.
  - Losing fist fights (repeated knock-downs), farm accidents.
  - Severe neglect of needs (starving, exhaustion).

  It regenerates slowly with food and sleep. A first-aid kit (left click to use) or a GP
  visit treats small knocks.
- **Hospitalisation triggers**:
  - **Any serious crash**, regardless of remaining health.
  - **Health reaching 0**: the player is knocked out, an ambulance arrives, and the player
    wakes up in hospital.

  The player can never die. Injuries are cartoon-styled (casts, slings, bandages,
  crutches) with no gore.
- **Severity sets the length of stay** (tunable):

  | Severity | Typical cause | Stay | After discharge |
  |---|---|---|---|
  | Minor | low-speed bump, lost a scuffle | a few hours in the emergency dept (ED), then home | none |
  | Moderate | medium crash, bad fall | 1–2 days | sling: no heavy-lifting jobs for a few days |
  | Serious | high-speed crash, bail-out at speed, hit by a car | 3–7 days | cast/crutches: slower movement, **no driving** for N days (driving anyway is an offence and voids insurance), physio appointments |
  | Critical | health hit 0 in a big crash | 1–3 weeks incl. rehab | long recovery debuffs, physio course |

- **Public vs private hospital**:

  | | Public hospital (Medicare) | Private hospital |
  |---|---|---|
  | Treatment cost | **free** (Medicare) | **medical bill** (scales with severity and stay), unless covered by private health insurance |
  | ED wait | can be long (time passes while waiting) | short |
  | Room | shared ward | private room |
  | Stay length | standard | ~20–30% shorter (faster recovery) |
  | Elective follow-ups (e.g. physio, surgery to remove a recovery debuff early) | waiting list | booked quickly |

  - **Who chooses**:
    - A conscious player (minor or moderate injury) chooses at the ambulance or ED.
    - An unconscious player goes to the nearest public hospital, or to the private one if
      they hold private health insurance.
  - **Ambulance**: it's billed separately unless the player has ambulance cover (included
    in insurance). **Hobart** residents get free ambulance, a city flavour detail.
  - **Private health insurance**: bought through the phone (bank/insurance app) in Basic,
    Silver and Gold tiers.
    - It costs a monthly premium, with a waiting period of ~2 in-game months before claims
      and an excess per admission.
    - Higher earners without it pay a small extra tax (Medicare levy surcharge) at tax
      time, which ties into the economy.
- **Bills**:
  - Private hospital and ambulance bills arrive **by mail** (§4.10). Punching the postie
    only delays them; they're reissued with a late fee.
  - Unpaid bills → reminder → debt collector letters → a lower credit score (loans, renting).
- **The hospital stay is lived out** like prison (§4.9), with the same pacing:
  - A playable ward: bed, corridor, vending machine, and phone use. The player can manage
    investments, reply to mail, and apply for jobs from bed.
  - Sleeping skips nights, and a **one-day skip** ("rest a day") advances one day per press.
  - Friends with a high opinion of the player visit and bring flowers. A dumb-looking
    injury (e.g. a bail-out in front of a crowd) is an *embarrassing event* that feeds
    gossip (§4.15).
  - **Discharge against medical advice** is allowed. Recovery debuffs then last longer and
    there's a risk of re-injury.
- **The outside world keeps running**: rent, bills and the farm continue as in prison. Uni
  gets an automatic medical deferral. The employer is notified (§4.4).
- **Interactions with other systems**:
  - **On the run / escaped prisoner**: hospital admission uses the player's Medicare ID,
    so police are alerted. A guard posted at the bed means discharge-against-advice becomes
    an escape attempt. Private hospitals paid in cash are less traceable.
  - **Prison**: injuries are treated in the prison clinic, or a guarded public-hospital bed
    for serious ones. That time still counts toward the sentence.
  - **Careers**: doctors, nurses and admin staff work at these hospitals. A player with a
    Medicine degree could be treated by colleagues.

### 4.18 Housing ladder, home loans and debt
The player can climb **from a shack to a mansion**. Every home is a real building on the city
map (§4.2), with a procedurally generated interior that matches its tier.

- **The ladder**. Prices are indicative and in dollarz, for Melbourne (1.0×). City
  multipliers: Sydney 1.4, Canberra 1.05, Melbourne 1.0, Perth 0.9, Adelaide 0.85, Hobart
  0.75. All prices are tuned by the balance sim.

  | Tier | Home | Typical location | Buy | Rent/wk | What it adds |
  |---|---|---|---|---|---|
  | 1 | **Shack** / caravan | caravan park or bush block in the rural zone | 40k | 120 | a roof; outdoor shower; no garage |
  | 2 | Run-down apartment (**start**, rented) | older walk-up, inner suburb | 180k | 250 | basic furniture; letterbox in the lobby |
  | 3 | Studio apartment | inner city | 300k | 350 | own bathroom; better sleep |
  | 4 | 1-bedroom unit | inner suburbs | 450k | 450 | more furniture slots; a desk (study bonus) |
  | 5 | 2-bedroom apartment | near transit | 650k | 600 | balcony; guest room (visitors, parties); car space |
  | 6 | Townhouse | middle suburbs | 900k | 750 | courtyard; single garage; small garden |
  | 7 | Family house (3-bed) | suburbs or a rural town | 1.2M | 900 | backyard; double garage; workshop |
  | 8 | Renovated terrace / heritage home | inner city | 1.8M | 1,200 | character home; high comfort; prestige |
  | 9 | Luxury apartment / penthouse | CBD tower or waterfront | 3M | 2,000 | city views; concierge; building gym and pool |
  | 10 | Waterfront house | harbour, river or beachfront | 6M | 3,500 | private jetty or beach access; pool |
  | 11 | **Mansion** | the most prestigious waterfront/hillside streets in the play area | 12M+ | — | pool, home gym, cinema, 6-car garage, staff quarters, security gate; a party venue |

- **Why upgrade** (each tier gives tangible benefits, not just looks):
  - **Comfort**: needs recover faster (sleep quality, hygiene, fun), and being well rested
    gives a work-performance bonus.
  - **Space**: more furniture slots, storage, garage spaces for a car collection, and a
    workshop for repairing and reselling items.
  - **Status**: hosting house-warmings and parties raises guests' opinion and the player's
    fame (§4.15).
  - **Location**: shorter commutes, transit access, and nearby jobs and shops.
- **Buying**:
  - Find homes through a real-estate phone app and "For Sale" signs on real buildings.
    Inspect by walking through the generated interior.
  - Make an offer, or bid at an **auction** (NPC bidders, a bidding mini-game).
  - **Upfront costs**:
    - The deposit and **stamp duty**. First-home buyers get a concession under a price cap
      plus a one-off first home owner grant.
    - A conveyancing fee.
    - An optional building inspection. Skipping it risks hidden defects (termites, roof
      leaks) and repair bills.
  - **Settlement** takes a few in-game days. On moving day, the player carries furniture
    themselves (**F** to hold boxes; a ute or van helps) or hires removalists.
- **Home loans (mortgages)**:
  - **Borrowing power** = f(income, job type and probation, existing debts, living costs,
    credit score, criminal record).
    - Casual, new, gig or cash income borrows less.
    - Dirty cash can't be used until it's laundered (§4.14).
  - **Deposit**: 20% standard. A 5–10% deposit is allowed with lenders mortgage insurance,
    a one-off fee added to the loan.
  - **Interest rates**:
    - Variable rates follow the central bank's rate decisions (economic events).
    - Fixed rates lock for 1–5 years, with break fees.
  - **Repayment types**: principal & interest or interest-only. Extra repayments, an
    **offset account**, redraw, and refinancing to a cheaper lender are all available.
  - Repayments auto-debit monthly, and a statement letter arrives by mail.
- **Climbing with equity**:
  - **Equity** builds from three sources:
    - Capital growth by area tier.
    - Market cycles: booms, slumps, and interest-rate shocks.
    - **Renovations**: buy a fixer-upper, renovate room by room (a mini-game), and raise
      its value.
  - **Upgrading**: either **sell and buy** (agent fees and stamp duty again, plus a
    bridging loan if the timing overlaps), or **keep and rent out**.
  - Renting out makes the player a **landlord**. Tenants pay rent, but there are
    vacancies, maintenance requests, bad tenants, landlord insurance, and land tax. Each
    property's equity can fund the next deposit, building a portfolio.
  - **Negative equity** in a slump: selling at a loss leaves debt behind.
- **Debt build-up and consequences**:
  - All debt is shown in the phone banking app: mortgage, car loan, personal loan, credit
    card (high interest, minimum repayments), buy-now-pay-later, study debt (repaid via tax,
    §4.5), unpaid bills and fines, and medical bills (§4.17).
  - Interest compounds on the game clock. A **debt-to-income** stat drives borrowing power
    and stress (it lowers the fun need and sleep quality).
  - **Missing repayments** escalates:
    1. A reminder letter and a late fee.
    2. Arrears notices and a falling credit score.
    3. A default notice.
    4. **Repossession**: the bank forces a sale, the player is evicted, and belongings go to
       storage.
    5. Any shortfall stays as debt and goes to debt collectors.
  - **Hardship options**: a limited repayment pause from the bank, selling assets,
    downsizing, or taking in an NPC flatmate who pays rent.
  - **Bankruptcy** is the last resort:
    - Most assets are sold, and credit is wrecked for N in-game years.
    - Finance and company-director jobs are refused.
    - An undischarged bankrupt **can't run for parliament** (§4.16).
    - It's an embarrassing event that feeds gossip.
- **Running costs scale with the tier**:
  - Council rates, strata fees (apartments), utilities, home and contents insurance, and
    maintenance (things break, and bigger homes break more).
  - Mansions can add optional staff: a cleaner, a gardener, security.
  - An unaffordable mansion is a real way to go broke.
- **Break-ins against the player**: NPC burglars target valuable, empty homes, mirroring the
  player's own crime options in §4.14.
  - Locks, alarms, cameras and a security gate reduce the risk.
  - Home and contents insurance pays out.
  - A reported theft opens a police investigation with the player as the victim.
- **Renting** exists at every tier:
  - Rental applications check income, references, reputation and record.
  - Renters pay a bond (4 weeks' rent) and sign a lease with set terms.
  - There are rent increases and inspections, and eviction for unpaid rent.
  - Rent vs buy is a real choice.

## 5. Rendering, device tiers and performance

- **Boot-time probe** (before loading three.js): WebGL2 availability,
  `UNMASKED_RENDERER_WEBGL` string (detect software renderers and known iGPUs/mobile GPUs),
  `hardwareConcurrency`, `deviceMemory`, screen size × DPR, touch/mobile, and battery-saver
  hints. After the world is up, a **3 s FPS sample** confirms or adjusts the tier.
- **Presets**: Low / Medium / High (+ Custom), exposed in Settings with
  "auto-recommended" shown:
  - Pixel ratio cap (Low 0.75–1.0, Med 1.25, High min(DPR, 2))
  - View distance / fog distance / chunk radius
  - Shadows (off / single cascade 1024 / 2048), antialiasing
  - NPC & traffic density, prop density, vegetation
  - Post FX (none on Low/Med; optional bloom/SSAO-lite on High only)
- **Dynamic resolution**: lower the render scale when frame time exceeds budget, raise it when
  there's headroom.
- Real-map buildings: footprints are extruded into one merged mesh per chunk with a single
  shared atlas material. LOD by distance goes: full facade → plain box → merged skyline
  impostor. Low tier also shortens view distance and drops building detail. The perf gate
  benchmarks the **worst case, the Sydney CBD** (densest chunks).
- Techniques: InstancedMesh for trees/props/cars/NPCs, merged static geometry per chunk,
  vertex colours instead of textures, frustum culling, distance-based LOD (impostor boxes for
  far buildings), shared materials, no per-frame allocations, sim tick fixed at 20 Hz with
  render interpolation.
- Targets: 60 fps on a 5-year-old iGPU laptop at Medium. 30+ fps on an entry-level 2021+
  phone at Low.

## 6. Responsive, mobile and input

- Fullscreen canvas sized from `visualViewport`, with `resize`/`orientationchange` handlers
  that recompute aspect, renderer size, and UI layout (CSS uses `dvh`/`svh` and
  safe-area insets). Test the portrait↔landscape switch mid-game in Playwright with device
  emulation.
- Prevent unwanted zoom: `<meta name="viewport" content="width=device-width,
  initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">`, `touch-action:
  none` on the canvas/HUD, block `gesturestart` and double-tap zoom, and add
  `overscroll-behavior: none`.
- UI uses a portrait and a landscape layout. The phone UI goes full-screen on small screens.

### Desktop controls (keyboard + mouse, pointer lock)

| Input | Action |
|---|---|
| **W A S D** | Move (mouse looks around) |
| **Shift** | Sneak (hold: crouch-walk, quieter, smaller NPC awareness cones). Near a hiding spot (bush, bin, wardrobe, under a bed, a crowd) press it to **hide** or leave hiding. |
| **Space** | Jump |
| **E** | Open/close **backpack** (inventory). With no backpack, it shows pocket slots only (§4.7). |
| **Left click** | **Use** the item in hand: eat, drink, phone, tool, spray can, seeds, watering can… While aiming (right click held), it **throws** the held item. |
| **Right click** (hold) | **Aim**: over-the-shoulder zoom, used for throwing and the phone camera. Placement preview for furniture and crops. |
| **Q** | **Drop / abandon**: drops the item in hand. Near a bin, it puts rubbish in the bin. Anywhere else, dropping rubbish is **littering**: a small bad deed, and a fine if a police officer sees it. **Hold Q** to abandon the current activity (cancel an errand or crime job, leave a queue). **In a car at speed**, Q bails out: the player dives out through the window (§4.8). |
| **V** | **Bad action** (optional, contextual): only active near something bad to do. The prompt shows it in red, e.g. "[V] Steal wallet", "[V] Punch", "[V] Shoplift", "[V] Break in", "[V] Graffiti", "[V] Steal car". Tap does the highlighted action. When several are available (e.g. pickpocket vs punch), hold V for a small radial choice. Outcomes go through detection (§4.9): witnesses shout, police are called, and the player can run before they arrive or get arrested. |
| **F** | **Hold**: pick up and hold the nearby item, or take one from the backpack. Press again to stow it in the backpack/pockets. Also for carrying boxes and furniture when moving house. |
| **R** | **Interact**: talk, open doors, enter/exit car, shop counter, letterbox, sit, sleep, use computer, apply for a job, pay a fine… |
| **Tab** / **M** | Phone / map (extra keys, not in the requested set) |
| **Esc** | Pause → **title screen** (below) |

- **Driving**: W/S throttle and brake/reverse, A/D steer, **Space** handbrake, left click
  horn.
  - **R** stops the car and gets out, but only at low speed (≤ ~15 km/h).
  - **Q** bails out through the window at speed, or when a crash is imminent (a flashing
    "[Q] BAIL OUT!" prompt with a brief slow-motion moment).
  - **V** is available for bad actions next to cars (steal) but not while driving.
- **Context prompts** float above the target showing the key glyph. Normal prompts are
  white; V prompts are red, so a bad deed is always a deliberate choice.
- **Sprint**: double-tap and hold W (there's no dedicated key).
- **Implementation**:
  - All bindings live in one `input/bindings.ts` table. The UI prompts, the controls screen
    and the playtest bots all read it.
  - `contextmenu` is blocked on the canvas so right-click can aim.
  - Browsers swallow the Esc keypress that releases pointer lock and fullscreen, so the
    pause screen is opened from `pointerlockchange`/`fullscreenchange` as well as `keydown`.
  - Key rebinding in Settings comes later.

### Esc → title screen (paused)
- The game pauses and shows the title screen over the frozen world, with these sections:
  - **Resume**, **Save / Load**, **Settings** (graphics tier etc.).
  - **Controls**: the full table above, plus the touch and gamepad layouts.
  - **Fullscreen** toggle (Fullscreen API). The button is hidden where unsupported (iPhone
    Safari); there, the screen suggests "Add to Home Screen" for a full-screen standalone app.
  - The GitHub / Maize.Live / offline-download links (§7).
- Fullscreen is **optional**. The game never forces it, and the toggle is also on the first
  title screen.

### Touch controls (same actions)
- Left virtual joystick = WASD (pushed fully = sprint). Right-side drag = look.
- Buttons:
  - **Always shown**: Jump, Sneak/Hide, Backpack, and a ☰ pause button in the top
    corner, since phones have no Esc. Pause opens the same title screen with controls and
    the fullscreen toggle.
  - **Contextual** (shown only when relevant, to save screen space): Use, Aim (toggle),
    Hold, Interact, Drop (long-press = abandon), and a red **Bad action** button.
- Car mode: steer, accelerate, brake, handbrake. One exit button changes with speed: at
  low speed it's **Get out** (R), and at speed or before a crash it turns into a red,
  pulsing **Bail out!** (Q).
- The phone button opens the phone UI.

### Gamepad
Left stick move, right stick look. A jump, B sneak/hide, X interact, Y backpack, RT use, LT
aim, RB hold, LB drop (hold = abandon), D-pad down bad action, Start pause. In a car: X gets
out (low speed only), LB bails out.

## 7. Required chrome

- **Version label** in an unused corner (bottom-left, small, semi-transparent): `v.<first 4
  chars of commit>`. Injected at build time through Vite `define`, sourced from
  `WORKERS_CI_COMMIT_SHA` / `CF_PAGES_COMMIT_SHA` / `GITHUB_SHA` env, falling back to `git
  rev-parse HEAD`, and to `dev` if neither is available.
- **Loading screen and pause screen** both show the GitHub fork link, the Maize.Live link,
  and the offline download link. The pause screen is the Esc title screen, which also shows
  the controls and the optional fullscreen toggle (§6).
- **Credits / attribution** ("Map data © OpenStreetMap contributors", elevation data
  credit) on the title screen and in the map app.

## 8. Build, offline single-file, deploy

- `npm run build` runs two Vite builds:
  1. Normal build → `dist/` (code-split, lazy world chunk, hashed assets).
  2. Single-file build using `vite-plugin-singlefile` (all JS/CSS inlined, no dynamic chunks)
     → `dist/open-world-sandbox.html`.
- The "Download for offline play" link points to `/open-world-sandbox.html` with the
  `download` attribute. Because every asset is procedural apart from the baked map data,
  this works fully offline. The single file embeds all the baked map data (all six cities +
  rural zones; an estimated 20–35 MB). If that proves too large, the fallback is one offline
  file per city. Saves in
  offline mode use the same IndexedDB API (keyed per origin, i.e. `file://`), and JSON
  export/import lets players move saves between the two versions.
- `wrangler.jsonc`:
  ```jsonc
  {
    "name": "open-world-sandbox",
    "compatibility_date": "2026-12-01",
    "assets": { "directory": "./dist", "not_found_handling": "single-page-application" },
    "preview_urls": false
  }
  ```
- Scripts: `dev`, `build`, `preview`, `deploy` (`npm run build && wrangler deploy`),
  `test`, `playtest`, `balance`, `perf`.
- Long-cache headers for hashed assets via `dist/_headers`, and no-cache for `index.html`.

## 9. Automated "human" playtesting and balancing

1. **Debug API** (`window.__game`, enabled with `?debug=1` or in the test build): read state
   (money, needs, position, wanted level, mail queue), teleport, set time scale, plus
   high-level intents (`goTo(place)`, `interact(id)`).
2. **Playwright bots** play through real input wherever practical (keyboard/mouse through the
   §6 bindings, e.g. sneak up behind someone and press V; touch in mobile emulation) and use the debug API only for observation and navigation targets.
   Personas:
   - *Worker*: gets a fast-food job → saves → buys a car.
   - *Student*: TAFE → uni → PhD, with a part-time job.
   - *Investor*: savings → shares → property.
   - *Property ladder*: rents → buys a shack → renovates and flips → uses equity → becomes a
     landlord → upgrades tier by tier to a mansion.
   - *Over-leveraged*: maxes out loans and credit cards, then loses their job. Asserts that
     the arrears letters → repossession → bankruptcy sequence happens in order, and that the
     run for parliament is blocked while bankrupt.
   - *Tourist*: walks, drives and rides transit past every landmark in each city. It
     screenshots them against reference views for a "does it look like the real place"
     review, and checks that no chunk has holes or floating buildings.
   - *Law-breaker*: speeds, shoplifts, punches the postie, goes on the run, gets caught.
   - *Defendant*: gets investigated → burns evidence (sometimes witnessed) → hires each
     lawyer tier → pleads guilty vs goes to trial. Asserts that outcomes differ
     meaningfully.
   - *Jailbird*: gets a prison sentence and lives the routine to parole. Branches attempt
     escape (both fail and succeed paths) and life as an escapee. Asserts that the outside
     world kept running (bills, eviction, lost job) and that applications for
     teaching/aged-care jobs are refused afterwards.
   - *Daredevil*: crashes, bails out at speed, and is hit by cars. Runs both a public
     (Medicare) and a private hospital stay, with and without insurance. Asserts that
     stay length scales with severity, bills arrive by mail, the employer gets a medical
     certificate (no strike), and the no-driving restriction is enforced.
   - *Farmer*: moves to rural zone, plants, sells.
   - *Slacker*: skips shifts and fakes sick days. Asserts that a warning call, a warning
     letter, then a firing happen in order, and that co-worker gossip catches the fake sick
     day.
   - *Career criminal*: petty crime → fence → underworld errands → crime rank-up → dirty
     cash laundering.
   - *Saint*: errands, good deeds, volunteering. Asserts the reputation tier climbs
     Neutral → Idol through gossip spread.
   - *Politician*: degree → council seat → preselection → wins a federal seat → moves to
     Canberra → MP sitting weeks → party leadership → national election. Asserts that
     Canberra is locked before the seat is won, and that losing the seat sends the player
     home. Also runs a "secret Kingpin" variant to exercise scandals.
   - *Mobile*: same as Worker in a phone viewport, with rotations mid-game.
3. **Recordings**: Playwright `recordVideo` + traces + periodic screenshots go to
   `recordings/` (gitignored). A per-run JSON metrics report (net worth curve, time-to-milestone,
   deaths/stuck events, FPS, console errors).
4. **Headless balance sim** (`scripts/balance/`): runs the pure core for 5–20 in-game years
   across thousands of seeded strategies. It checks targets such as:
   - First job within 1 in-game day.
   - First car in about 1–2 hours of real play.
   - A degree takes 3–5 hours of play for a full-time student.
   - No dominant strategy (e.g. crime pays less than work on expectation).
   - The 1000-dollarz start is tight but survivable (rent due in week 1 forces a job).
   - Degree-holders out-earn non-degree salaried paths by about 2× within 10 in-game years.
     City choice changes which degree careers are reachable, but no city is strictly
     best.
   - Missing one shift is recoverable. Missing three in a month almost always means being
     fired.
   - Reputation: Neutral → Good Person in about 3–5 hours of deliberate good play. Idol and
     Villain are rare late-game states. A single embarrassing event is noticed but doesn't
     dominate.
   - Gossip reaches about 30% of residents within an in-game week for a notable public
     event.
   - Becoming Prime Minister is achievable in about 15–25 hours of focused play.
   - Housing:
     - First purchase (a shack or studio) takes about 3–5 hours of play for a steady
       worker, and a family house about 10–15 hours.
     - A **mansion** is a late-game goal (~25–40 hours). It's realistically reached by
       combining a top career with property investing or a business (or crime).
     - An over-leveraged player who stops paying can lose the home within ~2 in-game months.
   - First minor offences mostly end in fines or community service. Prison is reserved for
     serious or repeat crime.
   - A typical prison sentence takes about 20–60 real minutes to serve with skips.
   - A well-planned escape succeeds about 30% of the time.
   - A top lawyer roughly halves conviction odds compared with legal aid, on medium
     evidence.
   - Burning evidence helps on average but backfires often enough to be a real gamble.
   - Hospital: Medicare keeps public care free, so an injury never bankrupts a player.
     Private care is a noticeable but affordable luxury for mid-career players. Insurance
     pays for itself only for frequent "daredevils". A serious stay takes about 5–15 real
     minutes with skips.
5. **Stuck/bug detectors**: position unchanged while moving, falling below the world, NaN
   checks, console errors, and frame-time spikes. Any of these fails the run.
6. **Perf script**: Playwright + CDP network throttling (~10 Mbps/40 ms and ~50 Mbps/20 ms
   profiles) plus CPU throttling (4×). It asserts time-to-interactive (character creator
   usable) ≤ 3 s, and ≤ 4 s on the worst profile.

Iterate: run bots → read reports and videos → tune `core/**/balance.ts` constants and fix bugs
→ repeat.

## 10. Milestones

| # | Milestone | Done when |
|---|---|---|
| M0 | Scaffold | Vite+TS, lint, Vitest, Playwright, wrangler config, version label, loading/pause links, single-file build, device probe + presets, responsive fullscreen + anti-zoom. Deployable empty shell under 1 s. |
| M1 | Walkable city | Map bake pipeline + one real city first (Melbourne; the simplest grid), landmarks, chunk streaming, character controller, camera, touch/desktop/gamepad input with the §6 bindings, Esc title screen with controls + fullscreen toggle, day/night, apartment interior. |
| M2 | Character & start flow | Creator with 3D preview, all 5 real cities baked + city picker, save/load. |
| M3 | Life core | Clock, needs, money, rent/bills, phone UI, shops (food, clothes, furniture), jobs v1 with rosters, attendance strikes, warnings and firing. |
| M4 | Driving | Cars, car yard, licence, traffic, road rules, low-speed exit (R) vs bail-out through the window (Q) with crash prediction. Health/injuries, ambulance, public (Medicare) vs private hospital stays with one-day skip, medical bills by mail, private health insurance. |
| M5 | Law + mail + reputation | Offences, detection, police AI, fines, postie delivery & interception, warrants, on-the-run, basic court (plea, legal aid, fines/community service). Abstract resident population, hidden reputation tiers, gossip spread + speech bubbles (shares the witness system with law). |
| M6 | Study & finance | TAFE, per-city universities with fields/prestige/entry, degree-gated job tiers, bank, credit cards, share market. Housing ladder (shack → mansion): listings, inspections, auctions, mortgages, equity, renovations, landlord/tenants, running costs, debt → repossession → bankruptcy. |
| M7 | Errands & crime | Gig/errands app, good-deed events, volunteering. Fence, underworld contacts, crime errands, crime rank, dirty cash/laundering. Heists later. |
| M8 | Justice & prison | Investigations + evidence, burning evidence, search raids, bail, lawyer tiers, trial mini-game, sentencing, spent vs permanent record + job bars, playable prison (routine, parole, outside-world upkeep), escape + escapee manhunt. |
| M9 | Countryside | Real rural-zone maps per city, highway/train fast travel, farming + farm ladder, produce markets. |
| M10 | Politics & Canberra | Council election, preselection, local seat campaign (unlocks Canberra), city-move tech + electorate flights, real Canberra map, MP career (sitting weeks, whip, party room), party leadership, national campaign, scandals, PM policies feeding the sim. |
| M11 | Trade & polish | Marketplace flipping, milestones, audio, tutorial, settings polish. |
| M12 | Playtest & balance | Bot personas, recordings, balance sim, perf gates. These run continuously from M3 onward and get a dedicated tuning pass here. |

Each milestone ends with: unit tests green, the bots relevant to that milestone passing, the
perf gate passing, and an `ai/next_N.md` summary.

## 11. Risks and mitigations

- **Scope is enormous ("do anything").** Build every system as data-driven catalogues on a
  shared event/offence/letter framework so breadth comes from data, not bespoke code. The MVP
  is M0–M5, which already delivers the signature "speeding → letter → punch postie" moment.
- **Load-time budget vs real-map data.** Procedural assets otherwise, a lazy world chunk,
  only the spawn-area map chunks before control, the rest streamed, strict per-chunk byte
  budgets, and a perf gate in CI scripts.
- **Real-map density on weak devices.** Merged per-chunk meshes, aggressive LOD and skyline
  impostors, and a Sydney-CBD worst-case benchmark in the perf gate.
- **Mobile GPU/thermal limits.** Conservative Low tier, dynamic resolution, NPC caps, no
  shadows on Low.
- **Real cities, landmarks and brands.**
  - Real geography and street/suburb names, and real landmarks as low-poly models.
  - Every business, company, university and brand is fictional. Shop names are stripped
    in the bake, and sponsored venue names are replaced with generic ones.
  - No real suburb is labelled as bad.
  - ODbL attribution and data licence.
  - Before public release, do a legal check on landmarks with image-use rules (e.g. the
    Opera House).
- **Appropriateness.** Slapstick knockdowns only, no lethal outcomes, no weapons, and no
  robbing people by force. The criminal career is non-violent and caper-toned.
- **Prison tone and pacing.** Prison stays light-hearted: no gangs or abuse themes, no
  violence beyond slapstick scuffles, and contraband is snacks and phones. Long sentences
  must not become boring. Routine time-skips and meaningful activities (study, fitness,
  escape planning) are tuned with the Jailbird bot.
- **Politics.** Fictional parties and candidates, game-mechanical policies, and no real-world
  figures or ideology.
- **Reputation being hidden feels opaque.** Use generous indirect feedback (gossip bubbles,
  reactions, the social feed, friends' remarks) and verify with playtest bots that tier
  changes produce visible behaviour changes within a few minutes.
- **Gossip simulation cost.** Run it on the abstract population at a coarse tick (every
  in-game 10 min) using typed arrays. It stays cheap on mobile.

## 12. Decisions and open questions

### Decided (by the user during planning)
- **Time scale**: 1 in-game day = **40 real minutes**, with sleep/skip.
- **Map scale**: real city cores at **1:1**.
- **Head of government**: **Prime Minister**, not President (§4.16).
- **Currency**: **dollarz** (short form Z$).
- **Canberra**: the player can only move there **after winning a seat in parliament**
  (§4.16).
- **Prison pacing**: a **one-day skip** per press, with no skip for the whole sentence
  (§4.9). Hospital stays use the same skip (§4.17).

### Open (defaults assumed unless you say otherwise)
1. **TypeScript** vs plain JS: defaulting to TypeScript.
2. **Moving between cities** mid-game: the only city moves are to Canberra after winning a
   seat, plus an MP's flights back to their electorate. Moving between the five starting
   cities is out of scope, but the city-switch tech would make it cheap later. Add it?
3. **Mini-game shifts** vs pure time-skip work: plan is both (mini-game optional).
4. **Tier label "do good deeds"**: displayed in-game as **"Do-Gooder"**. OK?
5. **Fully hidden reputation**: no numeric display anywhere, including settings. Option: an
   accessibility toggle that shows the tier name. Default is fully hidden.
