# Next 3 — night life, the stranger, black market, fighting, weapons, banks, hospital

Answers `ai/prompt_3.md` / `ai/plan_3.md`. Nothing is committed.

## What was built
- **Night**:
  - `streetLife(hour)` scales pedestrians and traffic: 100% in the day, 55% in the evening, 10% late at night.
  - Pedestrians beyond the target walk to the nearest real front door (`World.homesNear`) and go inside.
- **Punching** (left click, empty hand): punches go where the camera looks.
  - **Pedestrians:** 2 hits knocks them down; they lie down, get up after about 12 s and flee.
  - **Indoors:** people inside (staff, residents) can be punched too.
  - **The stranger:** 3 hits and he scrambles away.
  - **Police officers:** 4 hits. Each punch staggers them and resets the arrest timer, so a fist fight is winnable.
  - Witnesses report assault. The first hit on police is "Assaulting police" (wanted 3).
- **Weapons:** hold with F, aim with right click (crosshair, arm raised).
  - **Aiming:** people in front put their hands up ("Threatening with a weapon").
  - **Firing** (left click): the taser (7 m) drops someone for about 12 s. A handgun shot (40 m) badly injures; a second shot kills (murder). Gunfire sends everyone running.
  - **Presentation:** non-graphic. The fallen lie down, and the dead fade out ("an ambulance takes them away").
- **Police:**
  - In a car chase, officers get out and walk to you once you stop near them, or as soon as you're on foot.
  - Knocked-out officers can be looted with V ("Take the officer's gear") for a taser or handgun (counts as theft).
  - Officers tase armed suspects, or anyone at wanted level 4+.
- **Hooded stranger:**
  - Appears from behind you between 23:00 and 04:30, when you're on foot outdoors, on about 40% of nights (always while you're a crook who hasn't met him).
  - **If you're a crook** (any record, stolen goods or stolen car): he names the street/suburb of the black market and sets a waypoint and a 🕶️ marker.
  - **Otherwise:** "Wrong street to be walking at night…", then you're beaten up off-screen and wake in hospital.
- **Black market:**
  - One per city, at the back door of a real pawn shop about 1.5 km from the centre. Revisitable.
  - **Selling:** the fence buys stolen `hot_*` goods at 45%, illegal items at 50% and anything else at 30%. Cash is tracked as dirty cash.
  - **Buying:** balaclava, lock picks, taser, handgun. Buying a weapon is recorded unreported; on arrest it's "Illegal firearm possession" and the weapon is confiscated.
- **Banks** (real banks get a "Southern Cross Bank" entrance; open 9–17):
  - **Inside:** tellers behind glass (they open the Bank app), a guard, customers and a vault.
  - **Armed robbery:** V at a teller while holding a weapon. Everyone puts their hands up and you get Z$6,000–18,000 (wanted 4).
  - **After hours:** break in and crack the vault (needs lock picks, 6 s) for Z$20,000–45,000.
- **Hospital** (`Sim.hospitalise/restInHospital/discharge`, `buildHospital`):
  - **Admission:** health reaching 0 (starving, crashes, bail-outs) or being beaten up means an ambulance to the nearest real hospital, with an ambulance bill of Z$950 by post (free in Hobart). Public treatment is covered by Medicare.
  - **The stay** is in a ward interior: 4 h / 1 day / 3 days / 10 days by severity. Rest in bed (skips up to a day), get discharged at the nurse station, or ask twice to leave against advice. You can't walk out undischarged.
- **Laws and sentences:**
  - New offences: assault, assaulting police, threatening with a weapon, armed assault, armed robbery, illegal firearm, murder.
  - **Interim jail** until the full prison update: severity 4 means 14 days, murder means 90 days. The days pass, the job is lost and `prisonRecord` is set.
- **Controls text and Help app** updated: left click punch / use / fire, right click aim, the V actions, and the night stranger.

## Testing
- **Unit tests:** `npm test` gives **45 passing** (new: jail days, assaulting police vs assault, fence and gun confiscation, an honest player isn't "crooked", hospital stay / ambulance fee / Hobart / discharge, street life at night).
- **Playtest bots:** `npm run playtest` runs **9 personas, all passing**. The new **night** persona plays through:
  - Pedestrians drop off at night.
  - An honest player meets the stranger and wakes in hospital, then rests, is discharged and leaves.
  - Steals a car and later meets the stranger, who reveals the black market.
  - Sells a stolen laptop, then buys a handgun and taser.
  - Punches a pedestrian (assault).
  - Knocks out a police officer and takes their gear.
  - Aims at people, who put their hands up.
  - Robs a bank (Z$9,000–14,000, wanted 4).
- **Perf:** time to interactive 0.41–0.63 s. The game chunk is 75 KB gz.
- **Balance fixes from the bots:**
  - An honest worker walking home at 22:00 was being beaten up every night. The stranger now only appears from 23:00, on about 40% of nights.
  - The arrest timer was faster than you could punch, so officers now stagger when hit.
  - Tasers had made fist fights unwinnable, so they're now reserved for armed suspects or wanted 4+.
  - Health 0 now really means hospital, which surfaced that the old bots never ate properly. The bots now live realistically.

## Known gaps
- Hurt NPCs don't fight back; the stranger's beating is scripted.
- Police don't shoot. Officers only tase.
- No ambulance or police-car arrival animation for downed NPCs.
- The balaclava is cosmetic for now; it should lower recognition and reporting in the M5 gossip system.
- Prison is an interim time-skip. The full playable prison, court and lawyers are plan M8.
- Dirty cash is tracked but there's no laundering yet (M7).

## Next
1. M5: speed cameras and fines by post, the postie NPC (interception), gossip and reactions to reputation tiers, good deeds and errands.
2. M6: study (per-city universities) and the housing ladder with loans and debt.
3. M7/M8: crime career (crew jobs, laundering the dirty cash), then justice (investigations, court, lawyers) and a playable prison with escapes.
