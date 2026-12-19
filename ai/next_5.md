# Next 5 — M5: law, mail and reputation ("the world responds")

Answers `ai/prompt_5.md` / `ai/plan_5.md`. Nothing is committed.

## What was built
### The city remembers — `src/core/people.ts`
- 3,000 residents per city (deterministic from the save seed; homes denser towards the centre),
  ~5 friends each (neighbours + one long tie). Each has an opinion of you or "never heard of you".
  Saved as 3 KB of opinions + active rumours (+ the feed).
- Every witnessed deed starts a **rumour** at that spot (`Sim.rumour(deed, witnesses, x, y)`); it
  spreads hourly through friends, weakens and gets **exaggerated** per retelling ("punched the
  postie" → "punched two posties" → "beat up the whole post office"), dies out within a week.
  Embarrassing deeds (crash, knocked out, failed test, fired, arrested, community service) spread
  furthest. Opinions drift back to neutral over weeks.
- `reputation.score/fame` are now derived (mean opinion of those who know you / share who know
  you). You start known (neutrally) to ~60 neighbours. Admin "set reputation" rewrites opinions.
- **What you notice**:
  - speech bubbles from passers-by who recognise you (rumours, or greetings by tier) —
    `src/game/chatter.ts`.
  - the **Chirp** phone app (locals posting as rumours take off).
  - shop prices (Idol −10% … Evil/Villain +15%), job applications (Bad Person 15% … Villain 95%
    refused), and at Evil/Villain people scatter and may call the police if you're wanted.

### Fines with teeth — `src/core/justice.ts`, `Sim`
- Every fine is a notice with a due date (28 days). Then:
  1. **Reminder** + Z$30 late fee (14 days to pay).
  2. **Enforcement order** + Z$70: licence suspended until it's paid (14 days).
  3. **Warrant**.

  Paying (Bank app, oldest first) lifts the suspension and withdraws a fines warrant.
- **Speed cameras**: grey poles with a yellow band, deterministic per chunk on real arterial roads
  (≤1 per 256 m chunk, ~3% of long segments). They flash (white screen) when you pass over the limit
  +2 km/h. The notice comes by post 3 days later. Bands: 240/1 pt, 400/3, 640/4, 900/6, 1600/8 +
  immediate suspension. In a stolen car the fine goes to the real owner.
- **Demerit points**: P plates have a limit of 5 and a full licence 12; reaching it means a 28-day
  suspension. P plates come off after 28 days without a suspension. Driving while suspended is an
  offence. The speedo shows P / SUSPENDED.
- **Warrants**:
  - While one is out, patrols may recognise you outdoors (rarer in a balaclava, likelier with a bad name).
  - You can hand yourself in at any police station (🚓 marker).
  - When you're arrested on a warrant, owed fines are seized; what you can't pay becomes
    community service (Z$40/h).

### The postie — `src/game/postie.ts`
- **Delivery:** on mornings with mail due (9:15–10:25), if you're outdoors within 350 m of home, a
  postie in hi-vis with a red bag walks the real streets (route graph) to your letterbox and drops
  the letters in. Otherwise mail arrives as before.
- **Punching:** V near the postie (or LMB) is assault ("punched the postie" rumour). The letters are
  lost; official ones come back 3 days later as a **FINAL NOTICE** with a Z$40 late fee.

### Basic court
- **Arrest outcome:**
  - Severity ≤2: penalty notice as before.
  - Severity 3: charged and bailed, with a hearing in 2 days, 9:00–13:00, at the nearest real courthouse
    (⚖️ marker, court attendance notice in the mail app).
  - Armed robbery / murder / a missed hearing: bail refused, court next morning.
- **The court panel:**
  - Lawyer: legal aid (free under Z$5,000), three private tiers (Z$1.5k/4k/12k), or represent
    yourself (decent with a Law degree).
  - Plea: guilty (−25%) or not guilty (trial; acquittal clears it).
  - Sentence: fine, good-behaviour bond (first offence + good name), community service hours, or
    prison (the interim time-skip).
- **Factors:** priors make it worse and Good Person+ gets leniency.
- **Missing the hearing:** a warrant plus "failure to appear".
- **Community service** is playable. Report to a court (7–18) and pick up 6 pieces of litter
  around it; each is 20 minutes served. Not done in 28 days means a warrant.

### Good deeds and odd jobs — `src/game/deeds.ts`
- **Random daytime events near you:**
  - **Lost wallet:** return it to the owner's real front door (yellow route line; reward + big good
    rumour) or V keep the cash (theft if seen).
  - **Litter:** pick it up and bin it.
  - **Someone trips:** help them up, or V take their phone.
  - **Lost tourist:** "which way to <real place>?" Face it and point.
  - On sparse crowds (low tier) the event brings a pedestrian onto a nearby footpath.
- **Volunteering:** at a soup kitchen (real places of worship, 10–15, 3 h).
- **Donations:** in the Bank app (Z$20/200/1000).
- **Odd Jobs app:** deliver groceries (supermarket → house), courier documents, mow a lawn
  (1.5 h), help someone move (3 h). The route line leads the way.

### Also
- Admin:
  - Law: fine notice, +4 demerits, issue warrant, "charge me (court now)", 2 h community
    service, postie now.
  - Good deeds: spawn wallet / litter / trip / tourist.
- Help app and Bank app updated: notices with their stage, warrant, community service, court date,
  donations.
- The Driving app shows demerits, suspension and the speed-camera hint.

## Testing
- **Unit tests:** `npm test` gives **64 passing**.
  - New: `tests/people.test.ts` (spread, embarrassing vs bad, good deeds climbing tiers, exaggeration,
    force + save/load, feed/gossip) and `tests/justice.test.ts` (speed bands, camera → notice →
    P-plate suspension, stolen-car fines, P → full, escalation to warrant and withdrawal on payment,
    warrant arrest → community hours, bail/missed hearing/custody, sentencing, legal-aid eligibility,
    community service).
  - Updated: law tests, because break-and-enter now goes to court and murder is sentenced in court.
- **Playtest bots:** `npm run playtest` gives **10/10 personas passing** against `vite preview`. The new
  **citizen** bot covers:
  - Good deeds: wallet returned, someone helped up, tourist pointed the right way, volunteering.
  - Gossip: rumours reached 100–300 residents, score 5 (Do-Gooder), a passer-by said "That's them —
    the one who returned a wallet full of cash! 🙌", and the Chirp feed filled up.
  - Speed camera: 79 in a 40 zone → Z$900 notice, 6 points, P-plate suspension.
  - Postie: punched, 1 letter lost → FINAL NOTICE queued; the next morning they delivered to the letterbox.
  - Fines: 60 days unpaid → warrant → handed in at a police station → fines seized + community hours.
  - Court: charged → hearing at a real courthouse → legal aid, guilty → 15 h community service + fine.
  - Community service: a litter session served 2 h.
  - Odd jobs: a grocery delivery completed.
- **Bot fixes:** the "Jobs" button locator (the new "Odd Jobs" app also matched), and the burglar bot
  now expects a court case. Other bots set `flags.noDeeds` so random events don't steal their R key.
- **Note:** running debug scripts at the same time as the suite starves the SwiftShader bots of CPU.
  Night/citizen/driver timing then fails, so run the suite alone.
- **Perf:**
  - Load times: TTI 0.41–0.64 s, city playable 1.41–1.47 s, 116 KB transferred (unchanged).
  - Bundle: the game chunk is 101.6 KB gz (was 79), loaded after the title screen; the boot chunk is 16.9 KB gz.

## Known gaps
- **Investigations** (detected-but-not-caught crimes building evidence over days, interview
  letters, raids), **bail conditions**, and the trial dialogue mini-game are M8. Court here is a
  single panel.
- **Prison** is still the interim time-skip (M8: playable prison, parole, escapes).
- **Rumours and NPCs**:
  - Rumours aren't yet tied to specific named NPCs you can talk to (friends, neighbours).
  - There's no "blunt feedback from friends", local newspaper or opinion poll yet (M10 for the poll).
  - The balaclava only lowers the warrant-spotting chance, not witness recognition.
- **Renting:** landlords don't refuse Criminals yet (there's no "rent a new place" flow until M6
  housing).
- **Speed:** cameras ignore travel direction, and there are no mobile camera vans or
  police speed checks.
- **Postie:** only on foot (no scooter), and only visible if you're within 350 m of home when
  the round starts.
- **Test-only shortcuts:** the playtest bot forces events (wallet, trip, tourist, postie) with
  debug hooks and warps the postie to the last 12 m of the second round, because headless
  frame rates make a 300 m walk take minutes. The first round shows the full walk.

## Next
1. M6: study (TAFE, per-city universities with fields/prestige/entry), degree-gated jobs; bank,
   credit cards; housing ladder with listings, inspections, mortgages, equity, repossession (also
   lets landlords react to reputation).
2. M7: crime career (crew jobs, laundering the dirty cash, crime rank), more errands.
3. M8: investigations + evidence, bail conditions, trial mini-game, playable prison and escapes.
