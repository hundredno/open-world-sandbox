# Plan 4 — admin "give any item", yellow route line, follow the stranger

Answers `ai/prompt_4.md`.

1. **Admin: give any item.** Item picker in the admin panel listing every item in `ITEMS` (illegal
   ones marked), plus quick buttons (handgun, taser, lock picks, big backpack, groceries, first aid).
   Items go where they belong: backpacks are equipped, groceries go in the fridge, outfits are put on,
   food eaten on the spot; everything else goes in the bag (bag is enlarged if full), weapons straight
   into your hand.
2. **Yellow route line.**
   - The game only streams roads near you, but destinations can be km away, so the map bake now also
     writes a city-wide street graph (`routes.bin`: every junction, road geometry between them,
     roads + footpaths, no private/tunnel ways). 100–400 KB per city, fetched lazily (when a waypoint
     is set, late at night, or 10 s after start) so first load is unaffected.
   - `src/world/router.ts`: decode, snap to the nearest street on the main connected network, A*
     with a mild preference for proper roads over footpaths.
   - In the world: a flat yellow ribbon laid on the ground along the first ~900 m of the route
     (wider while driving), drawn over the road. It is trimmed as you walk and re-routed if you
     wander >25 m off it. Distance shown in the waypoint prompt is the route distance.
   - On the phone map: the whole route drawn in yellow. Tapping anywhere on the map now sets a
     marker (tapping a shop icon still picks that shop).
3. **Follow the stranger.** If you've done crime, the stranger says "Follow me" and walks the street
   route to the black market's back door, keeping pace with you (walking or running) and stopping to
   wait if you fall behind ("Keep up."). A beam over him and the yellow line lead back to him if you
   lose him; lose him for long and he just tells you where it is. Beside him, R = walk the rest of
   the way together (fade, game time passes as if walked). At the door he says "knock twice" and
   leaves; the black market is then known and revisitable as before. He now also approaches along
   the streets instead of getting stuck behind buildings.
4. Tests: router unit tests on the real baked graphs of all six cities; admin bot (give item,
   route to a landmark, tap on the map) and night bot (follow, walk with him, arrive at the door).
