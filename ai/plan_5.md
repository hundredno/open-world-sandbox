# Plan 5 — M5: law, mail and reputation ("the world responds")

Answers `ai/prompt_5.md` ("continue with the plan"). Next milestone in `plan_0.md` §10 is **M5**
(law + mail + reputation); offences, police, witnesses and fines already exist from rounds 1–3.
This round builds the rest of M5, plus the good deeds that the reputation system needs to be
playable in both directions (pulled forward from M7).

## 1. The city remembers: population, gossip, speech bubbles (§4.12, §4.15)
- `src/core/people.ts`: an abstract population of 3,000 residents per city (homes spread over the
  map, denser in the centre; ~5 friends each, mostly neighbours plus one long tie). Each holds an
  opinion of you (−127…127) or "never heard of you". Deterministic from the save seed, so only the
  opinions (3 KB) and active rumours are saved.
- Every witnessed deed creates a **rumour** {deed, Δopinion, embarrassing, where, when}. The
  residents nearest the event hear it first; it then spreads hour by hour through friends,
  weakening and exaggerating with each hop ("punched a postie" → "punched two posties" → "beat up
  the whole post office"), until it dies out (a few days). Embarrassing things spread fastest.
- Opinions drift back towards neutral over weeks.
- `reputation.score` = mean opinion of those who know you; `fame` = share of the city who know you.
  The hidden tiers (Idol … Villain) are unchanged; they're now earned through the city.
- What you notice (never a number):
  - **Speech bubbles** from passers-by: rumours about you ("Isn't that the one who fell asleep at
    the bank?"), greetings by tier ("G'day!", "Ugh, them again.", "Run!").
  - A social **feed app** ("Chirp") on the phone: locals posting about what they saw/heard.
  - Reactions: Idol/Angel get shop discounts, Bad Person+ pay a markup; customer-facing jobs
    turn down Criminals and most legit jobs turn down Evil; at Evil/Villain people flee and some
    call the police on sight.
- Embarrassing deeds: crashing a car, failing the driving test, being knocked out in public,
  getting fired, being arrested in public.

## 2. Fines with teeth: notices, demerit points, warrants (§4.8, §4.9)
- Every fine is a **notice** with a due date (28 days). Unpaid → reminder + late fee (14 days) →
  enforcement order: licence suspended + fee (14 days) → **warrant**.
- **Speed cameras**: fixed cameras on real arterial roads (poles visible in the world). Passing one
  over the limit (+2 km/h tolerance) flashes; an infringement notice arrives by post a few days
  later with the Australian-style fine bands and **demerit points** (1/3/4/6/8).
- Demerit limit 5 on a provisional licence, 12 on a full one → licence suspended 28 days.
  Provisional → full after 28 days without a suspension. Driving while suspended is an offence
  (caught by cameras and police).
- **Warrant / on the run**: while a warrant is out, patrols may spot you outdoors (likelier at
  worse reputation, less likely in a balaclava). Arrested on a warrant: owed fines are taken from
  your account; whatever you can't pay becomes community service hours.

## 3. The postie (§4.10)
- On mornings with mail for you, if you're near home, a postie in hi-vis walks the streets to
  your letterbox (route graph) and drops the letters in. Otherwise mail arrives as before.
- **Interception**: punch the postie before he gets there and the letters are lost. It's assault
  (witnesses, police, a juicy rumour). Lost official letters come back later as a **FINAL NOTICE**
  with a late fee; lost junk is just gone.

## 4. Basic court (§4.9, M5 scope)
- Arrest for a serious offence (severity ≥3) → night in the watch-house → bail → **court
  attendance notice** for a hearing 2 days later at the city's real courthouse (09:00–13:00).
  Armed robbery / murder: bail refused, straight to court in custody.
- Court: choose **legal aid** (free if you have under Z$5,000), a private lawyer (3 tiers) or
  represent yourself (good with a Law degree); plead **guilty** (25% discount, certain
  conviction) or **not guilty** (trial odds from evidence vs lawyer; acquittal clears the
  charges).
- Sentences: fine, **good-behaviour bond**, **community service** hours, or prison (interim
  time-skip as before; full prison is M8). Character: Good Person or better gets leniency; prior
  convictions make it worse.
- Miss the hearing → failure-to-appear warrant.
- **Community service** is playable: report to the court, then pick up litter around the area
  (each piece is time served).

## 5. Good deeds and odd jobs (§4.13, pulled forward from M7)
- Random world events near you in the daytime:
  - **Lost wallet** on the footpath: return it to the owner's door (route line shows the way;
    reward + good rumour) or keep the cash (V; theft if seen).
  - **Litter**: pick it up and bin it.
  - **Someone trips over**: help them up (R) — or take their phone (V).
  - **Lost tourist**: "which way to the …?" — face the right way and point (R).
- **Odd Jobs app**: gigs near you — deliver groceries, courier documents (pick up → drop off with
  the route line), mow a lawn, help someone move (time passes). Pay + a small good word.
- **Volunteer** at a soup kitchen (real places of worship), **donate** in the Bank app.

## 6. Tests
- Unit: rumour spread/exaggeration/decay and score/fame; fine escalation to warrant; demerit
  bands and suspension; P → full; court sentencing (plea discount, lawyer, priors, acquittal);
  warrant arrest converts unpaid fines to community hours.
- Playtest persona **citizen**: speed camera flash → notice; postie punched → final notice;
  escalation → warrant → arrested; charged → court (legal aid, guilty) → community service litter;
  wallet returned, someone helped up, tourist pointed the right way, volunteering → reputation
  rises, feed posts and speech bubbles appear; an odd-jobs delivery.
