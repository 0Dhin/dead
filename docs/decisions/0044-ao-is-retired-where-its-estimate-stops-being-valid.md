# 0044 — AO is retired where its estimate stops being valid, not where the fog hides it

**Status:** accepted, 2026-08-24. Branch `dhin`.
`content/world/post.view.ts` (`AO_TEXELS_MIN`/`AO_TEXELS_OK`, `AO_RADIUS`,
`aoTexelsAt`, the `aoResolve` uniform), driven per frame by
`content/world/environment.view.ts`, pinned by `site/test/post.test.ts`.

**Supersedes** the `AO_FADE_NEAR`/`AO_FADE_FAR` metres constants and — this is
the part that matters — the test that pinned them to the mist curve.

## Context

Reported as scan lines in the distance, in the middle of the screen. Measured
off the reporter's own screenshot before touching the game:

- a period of exactly **6.006 px**, with the 5th harmonic present at 1.2 px, so
  thin lines rather than a ripple;
- **purely vertical** — no horizontal component at all;
- period **constant at 6.0** while the local luma gradient swung from +0.18 to
  −0.09 per row. Gradient quantisation would have moved the spacing from 5 px to
  57; it did not, so the period is set by a fixed screen-space grid and not by
  the picture;
- the same rows over the building at ~60 m as over open fog at hundreds, so
  screen-space rather than depth-driven.

Bisected live by feature, with the 6 px amplitude as the metric:

| config | amplitude | period |
|---|---|---|
| `medium` (shipped) | 1.43 | 5.92 px |
| `medium`, ao + volumetric + dust off | 0.44 | none |
| `medium`, **ao only** | **1.53** | 5.90 px |

Ambient occlusion alone reproduces it. 6 screen pixels is **3 texels of the
half-resolution AO buffer**.

## Why GTAO degenerates

GTAO offsets by `radius` metres in VIEW space, projects that offset to the
screen, and reads the depth there. What the estimate is worth therefore depends
on how many texels the radius spans:

    texels(d) = radius · (H_ao / 2) · P₁₁ / d

Below a few texels every one of the 16 samples snaps to the same handful of
texel centres, and the horizon it returns becomes a function of the sub-texel
phase. On a ground plane at a grazing angle that phase advances smoothly with
screen row — so the error is a ramp, not noise, and it prints as bands at the
texel grid's own frequency. That is why it read as *waves* rather than as grain,
which the previous author had already noticed and written down.

Ray-casting the ground per screen row put the artifact at **20–47 m**, where the
radius spans 5.1 down to 2.2 texels.

## The mitigation existed and could not reach the bug

`AO_FADE_NEAR = 30` / `AO_FADE_FAR = 60` was added for this exact symptom —
`post.test.ts` even names it, "the horizon band carried rows of dark dashes".
The fade works: forced to 5/15 it drops the artifact to the floor (0.427 against
0.442 with AO off entirely).

It was aimed at the wrong quantity. The numbers were read off the mist:

> 30 m is already 75 % fog, and by 60 m it is 99.6 % — so nothing is being taken
> away that anyone could still see

That answers *where can we afford to lose AO*. The question is *where does AO
stop being true*. And the test pinned the wrong one:

- `mistFactor(far, 0) > 0.99` requires `far ≥ 55 m`
- `mistFactor(near, 0) > 0.70` requires `near ≥ 28 m`
- the artifact needs the fade **complete by ~25–30 m**

The windows do not overlap. The shipped 30/60 was the *minimum* that passed CI,
the fade lived entirely inside the region it was meant to fix, and tightening it
failed the test. **The mitigation was locked to the criterion that made it
useless.** That is the failure this ADR exists to record: a pin can be precise,
well-argued and load-bearing, and still be pinning the wrong thing.

## Two escapes measured and rejected

- **Full-resolution AO.** Frames collapsed to 71–240 ms (4–14 fps). Not a
  quarter-of-a-millisecond change; not viable.
- **A wider radius**, which fixes the estimate rather than hiding it. `texels`
  is linear in `radius`, so 0.75 m would keep AO honest to ~61 m and make the
  old 30/60 fade valid. Rejected *for now* rather than on measurement: a wider
  radius is a broader, softer occlusion footprint — a ground shadow rather than
  a contact shadow — which is a look change nobody has looked at, and it spreads
  the depth taps over more texels for an unmeasured cost. It stays documented on
  `AO_RADIUS` as the lever that buys distance, with the arithmetic that says how
  much.

## Decision

**Fade AO out by whether its own search radius still resolves.**

    texels = aoResolve / d           // aoResolve = radius · (H_ao/2) · P₁₁
    keep   = smoothstep(AO_TEXELS_MIN, AO_TEXELS_OK, texels)
    occlusion = mix(1, ao, keep)

`AO_TEXELS_OK = 5.5` and `AO_TEXELS_MIN = 3.5` are anchored to the measurement:
banding sets in at 20–25 m with radius 0.25, which is where the span passes
**≈5 texels**.

`aoResolve` is a UNIFORM, not a constant, because every term in it moves without
the graph being rebuilt — the canvas size, the device pixel ratio (which a
graphics preset caps), and the camera's projection. `environment.view.ts` drives
it per frame, being the only place that can see all of them.

**`H_ao` is the CANVAS, not the scene pass**, and the obvious guess is wrong:
`renderScale` shrinks the scene pass, but `GTAONode.updateBefore` sizes itself
off `renderer.getDrawingBufferSize` and applies `resolutionScale` to that. A
first draft multiplied by the tier's `renderScale` and captured it in a closure
for the purpose. That was inert — AO only runs on tiers whose scale is 1 — and
would have been a silent mis-fade the day it was not. It also cost a bug on the
way: the captured `let` sat below the `apply()` that assigns it, and `apply` runs
during setup, so it threw `Cannot access 'renderScale' before initialization` and
booted to a black screen. Headless tests never call `environment(view)` (it needs
three and a `View`), so only running the game found it. Asking the renderer the
same question GTAO asks removed the term, the closure and the trap together.

## Consequences

- **The honest fade is closer than the old one.** On the machine it was measured
  on (2542×1313, DPR 1.067, fov 75) AO now begins fading at **19.4 m** and is
  gone by **30.6 m**, against 30→60 before. AO past ~30 m is not being removed —
  it was never being computed correctly out there; what is removed is the bands.
- **It follows the buffer instead of assuming one.** Halve the resolution and
  the honest distance halves with it. That is the class of bug this codebase has
  already met once, as the volumetric seam that "only shows fullscreen"
  (`volumetric.view.ts`) — a screen-space artifact whose threshold is stated in
  world units is right for exactly one window size.
- **`AO_RADIUS` is now load-bearing and explicit.** It was three's default,
  unstated; the fade is derived from it, so it is set on the pass rather than
  left implicit, and the two cannot drift.
- **The test now pins the relation to the ESTIMATE**, and `mistFactor` is no
  longer coupled to it. Retuning the mist no longer moves the AO fade, which is
  correct: the mist has nothing to do with whether GTAO can measure.
- **The frame cost of the alternative is now written down.** Full-resolution AO
  was measured at 71-240 ms a frame and is recorded beside
  `AO_RESOLUTION_SCALE`, so half res reads as the setting rather than as a
  compromise somebody should revisit.
