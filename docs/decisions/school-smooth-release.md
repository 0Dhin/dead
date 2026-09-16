# School smooth release — 2026-09-16

The user approved the saved `school-smooth-0916` preview for main, including
desktop and mobile, and explicitly retained the main menu before gameplay.
The release was assembled in a separate worktree so later shadow experiments,
contact patches, combat timing overlays and scooter experiments stay local.
Before changing startup defaults, every generated JavaScript chunk filename
matched the saved preview's content-hashed filenames.

## Default behavior

- A normal visit opens the existing title menu with the avatar facing camera.
- Play starts School in the existing selected solo mode with a 12-zombie
  population ceiling. `?horde=N` remains an explicit playtest override.
- School defaults to the tested smooth renderer: static GPU bundles enabled;
  real-time shadows, fog, volumetrics and god rays disabled.
- The graphics fallback is Low (Off on devices classified for Off). School
  uses its own saved graphics key, `gfx.school.smooth`, so an old arena High
  preference does not silently undo this default. Subsequent choices persist.
- Daylight remains the existing default, and the Time setting still works.
- Phones automatically use the texture-reduced School asset and opening-view
  shader preparation. Desktop retains full textures and whole-scene preparation.
- `?schoolPerf=original` retains the older renderer for explicit comparisons;
  `?map=arena` retains the old arena. Neither is loaded as School's scenery.

## Included optimizations

Static spatial batching, native instance merging, shared exact materials,
instanced moving window frames, frozen static transforms and culled cached
WebGPU bundles retain the authored furniture and trees. Cached bundles are
invalidated during asynchronous preparation and on relevant render changes;
transparent items and layered clocks stay on their normal paths. Model
binding settles before graphics warmup. Mobile textures retain geometry,
collision and interactive nodes while reducing texture memory.

The desktop user reported close to 60 FPS in the no-shadow scenery test;
shooting nearby zombie groups can still approach 40 FPS. This is not a
guaranteed-60 release or a claim that combat performance is solved. Mobile
has a public test link; no on-device FPS result was supplied.

Production build and full green passed, including type checks, determinism,
mobile asset integrity and all six test suites (2,286 tests passed; 17 skipped).
A browser check of the production build at the plain root URL confirmed the
School title menu, camera-facing idle avatar and Low setting before gameplay.
A push to main triggers the repository's existing
Cloudflare deployment pipeline; no manual production deploy is used.
