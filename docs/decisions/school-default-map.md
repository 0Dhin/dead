# School as the default local map

User requested replacing the old world behind the existing menu and Play flow
with School, for local review before any GitHub push. Retain the compressed
School assets, Dead avatar/controller, menu, modes and weapons.

The site already owns bootstrap selection and title seeding. Updating those
existing seams in site/main.ts is necessary to make the requested default
apply to both menu and play; map content alone cannot remove the old explicit
School title bypass. Selection, population and camera composition remain in
content. No engine or networking changes are needed. Simulation changes must
pass the determinism/CONTENT gate, and title/direct-play need the same seeder.

School is the fallback; `?map=arena` keeps the previous map available for
comparison. The ordinary URL shows the title; explicit play/mode/horde links
retain the existing direct-play contract. Title boot seeds only the ground.
Play adds the selected mode's population once, without rebuilding School.

School population uses the existing mode implementations with roof footprint
exclusions and low ground heights derived from School's collision boxes, so
the old terrain height recipe is never used to place its sandbox crowd.
Survival keeps its existing ground queries and wave director.

The arena's hand-placed Sandbox gallery is explicitly omitted on School;
the existing procedural field supplies its requested count instead. Arena
callers retain the default gallery behavior. Collision data now lives in
the scenery category and is re-exported by the School entity, keeping one
geometry source shared by placement and collision without crossing an entity
folder boundary.

Verification: 79 tests across School integration, lighting, scooter animation,
default-map selection, title and game modes pass. TypeScript, determinism,
isolation, CONTENT and production build checks pass. Browser checks on the
plain local URL show School behind the Play/Settings/Account menu in daylight,
and selecting Play then Survival enters School with the Wave 1 HUD. The
scooter's former explicit-map-only loading guard was also updated and its
model is visible on the final title. Earlier scooter errors in retained
browser logs belong to the pre-fix bundle. Broader wave pathfinding throughout
the multi-floor school was not evaluated in this map/menu change.

Preview: http://127.0.0.1:5215/
Source: `D:/Radk0/Vibecoding/Codex/dead-school-fast-load`.
Production output: `../dead-diagnostics/school-main-0915/`.
Compatibility stamp: `8b96ac38176adc1f`.

Follow-up: School also skips construction of the arena terrain renderer,
grass and field insects, press/culling/ripple fields, and water renderer.
There are no arena water reflection views to warm in School. Shared sky,
lighting, quality settings, fog/post effects and corpse flies remain; the
explicit arena option still constructs its landscape normally. Registry
entries for arena scenery are factories, not extra spawned map instances.

The entrance test kit is now distributed around School: three flat axes on
teacher desks (3-A, 2-B and 1-D), pistols on the gym basketball court, rifle
on the soccer pitch, jetpack on the main roof and scooter beside the entrance
wall. These are fixed scattered placements, identical across modes, using
the existing pickup/vehicle systems. Placement supports a full quaternion
for flat items, while existing yaw-only placements are unchanged.

Follow-up checks: 87 tests across seven targeted suites pass, including a
180-tick physics check that the pickups remain supported by their intended
surfaces and scooter mounting/dismounting beside the entrance. The existing
terrain/water tier suites also pass. TypeScript and production build pass.
No new before/after timing result is claimed for this cleanup.

The user approved pushing this reviewed School build to Dead on 2026-09-15.

Menu and pickup presentation follow-up: the School title stages the pawn's
input facing toward the camera, with the opposite camera yaw preserving the
facade composition. It restores the pre-title look when play begins. The
title uses the existing relaxed idle loop instead of cycling standing poses.
Browser checks confirm the front-facing arms-down pose in both title menus
and the return to normal facing in Survival, with no reported runtime errors.

School's seven staged weapons/gear opt into a shared pickup display wrapper
in the sim manifest. The wrapper lifts each initial position by 0.30 m and
turns it about world Y once per 1,200 ticks (20 seconds). It moves the physical
body, so the pickup ray and rendered object agree. Wielding, carry/gear pins
or displacement from the display release it; subsequent drops use ordinary
physics. The scooter and unflagged spawns retain ordinary physics throughout.
The engine and base equipment definitions remain unchanged. The jetpack's
scriptless-base assertion now checks its base definition rather than the
site's display wrapper; its flight and gear tests still pass.

Validation: 126 tests across six targeted suites pass across the verification
runs. The final School/jetpack run passes 48 tests, including a full 360-degree
revolution without position drift and wear/drop release. Title, camera-book,
pawn-gait and scooter-animation passed in the preceding run. TypeScript, CONTENT/isolation/determinism checks
and production build pass. Pickup placement/rotation is checked in the real
physics world; the browser visual check covers menu and gameplay presentation.

Startup stutter follow-up: School now uses the existing full-scene `warm()`
before revealing either entry path. The previous visible-only preparation
left off-screen materials until a camera turn. Arena retains visible-only
preparation; no client engine behavior or loading-map content was changed.

Validation: 62 tests across the client warm/batching/render-pass/crowd suites
and site preparation/title/default-map suites pass. TypeScript, CONTENT
checks, production build and diff whitespace checks pass. In the local
Low-preset browser run, arena compute preparation remained zero dispatches.
Full preparation took 96,768 ms (723 scene pipelines plus 544 shadow/post
pipelines), and subsequent Survival mode preparation logged 1 ms. This trades
a longer loading cover for less deferred graphics work during gameplay; it
is not a controlled before/after frame-rate benchmark. Survival visibly
opened with Wave 1 and no captured hitch events or runtime errors. Browser
automation did not produce mouse-look movement, so first-turn smoothness
still needs a manual check; no claim of stutter-free camera motion is made.

Pre-push validation found that the manifest registration test compared wrapper
identity directly to the original entity export. Pickup composition now keeps
its source in a WeakMap, allowing that test to resolve the original definition
without accepting unrelated or unregistered entities. This metadata does not
change pickup behavior. The full run passed all other tests (2,263 total),
with 17 intentional skips. After the correction, all 52 tests in the
registration and affected pickup suites pass, as do site types, CONTENT and
the production build (2,264 unique passing tests across the validation runs).
