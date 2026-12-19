# Plan 2 — cars you can steal, drive, license and buy

Answers `ai/prompt_2.md`. The reported problems were real: parked cars were baked scenery, V only
worked at house doors / shelves / valuables, and driving + traffic (plan milestone M4) did not exist.

1. Parked cars become data (not baked geometry): rendered with an instanced fleet, solid for
   collision, and stealable with **V** ("smash the window") — witnesses can report car theft.
2. Driving (plan §4.8): W/S throttle/brake/reverse, A/D steer, Space handbrake, chase camera,
   collisions, bridges, water; **R** to get out under 15 km/h, **Q** to bail out through the window
   at speed (health hit, the car rolls on), crash prediction with a flashing BAIL OUT prompt and a
   moment of slow motion; speedometer with the real OSM speed limit.
3. Traffic on the real street network, driving on the left, in lane, at the speed limits, turning
   at intersections, queueing and braking for people.
4. Licence: phone **Driving** app → learner knowledge test (road-rule quiz) → driving test with an
   examiner car and three checkpoints → provisional (P) licence. Driving unlicensed is an offence
   if the police catch you.
5. Buying: real car yards (OSM `shop=car`, 🚗 markers) with a walk-in showroom + salesperson, and
   used-car classifieds in the phone delivered to your street. Cheap "beater" at Z$1,200.
6. Police chase drivers in a marked car with a light bar; box you in to arrest; get out and they
   chase on foot.
7. Tests + a `driver` playtest persona covering all of the above.

Health/hospital (the rest of M4) follows next.
