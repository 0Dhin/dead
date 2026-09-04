# 0104 — A vehicle is framed by its own size, and centred

**Status:** accepted, 2026-09-02 (branch `akuma`). Client render only —
determinism domain untouched, CONTENT stamp unmoved, no golden scenario drives
a vehicle. Pinned by `packages/client/test/chase-cam.test.ts` (the framing, on
the real `OrbitCamera`) and `site/test/chase-distance.test.ts` (the distance,
on the real spawned truck). **Not felt yet.**

**Where:** `OrbitCamera.shoulder` and the framing solve in
`packages/client/src/render/camera.ts`, `chaseDistance` in
`packages/client/src/render/chase.ts`, `CameraFrame.shoulder` in
`packages/client/src/api.ts`, and the drive branch of `createApp.ts`.

## The report

*"Going into the vehicle the camera is too zoomed in, we can't even see the
back of the vehicle. I've also noticed that the vehicle isn't central to
screen when inside — it's almost to the left and offset, giving the vehicle an
odd angle while driving."*

Two symptoms, two different constants, both of them on-foot numbers that were
never re-asked for a vehicle.

## Too zoomed in: a length where a proportion belonged

The orbit's vehicle floor was `minDist = 3.5`, a flat metre value. Measured
against the vehicle the game actually ships: the truck's chassis is 5.0 m long
and its body panels reach z = ±2.7, so the hull is ~5.5 m end to end. A camera
3.5 m from the hull CENTRE therefore sits 0.7 m past the tailgate — over the
bed, with the back of the truck out of frame. The report is not a taste
disagreement; the number was wrong for this vehicle and would have been wrong
for any vehicle bigger than the one it was guessed against.

`chaseDistance` measures the thing instead: the largest
`|localPos| + geomBoundRadius` over the entity's own parts, times
`CHASE_RADII`, floored at `CHASE_MIN` so a small vehicle cannot talk the camera
back inside itself. The truck measures 3.77 and lands at **7.54 m** — 3.9 m of
clear air behind even the conservative tail measure. The trailer measures 5.81.
Content adding a longer vehicle gets a correct camera with no camera tuning at
all, which is the actual point: this is the class of bug that comes back every
time a new vehicle lands, and a proportion cannot go stale the way a length
does.

It is measured ONCE on entry, not per frame — a hundred-part sweep is not a
frame loop, and the answer cannot change while you sit in it.

`geomBoundRadius` is the largest half-extent, so a wide flat bumper reports its
width rather than its depth and the measure over-reports. That is why the
multiplier is 2 rather than the ~2.5 the geometry would suggest: the constant
is tuned against the conservative bound, and the docstring says so, because
the alternative is somebody later "fixing" the measure and doubling every
camera distance in the game.

## Off to the left: an aim offset in a mode with no aim

The shoulder cam shifts the camera up and right so the pawn reads lower-left of
the crosshair, fading to centred between `FRAME_NEAR` 3 and `FRAME_FAR` 8.5. At
the old 3.5 m the fade had barely started — 98 % strength — so the camera sat
**0.89 m right of the vehicle's centreline**, on a truck 2 m wide. Hence "almost
to the left", and hence the odd angle: the vehicle was being viewed from off its
own axis.

`camera.ts` already contained the argument for the fix. Its own comment splits
the two offsets: the lateral is the one that *"skews yaw and parallax"* and must
reach zero at range, and the vertical is *"pure composition"*. So the lateral is
the aim number, and a mode with no crosshair should not pay it. `CameraFrame`
gains `shoulder`, a scale on the LATERAL only — 1 on foot, 0 driving. The
vertical keeps its far-zoom floor, because riding a touch low to see the road
ahead is wanted in every mode.

Note that the distance fix alone would have hidden most of this: at 7.5 m the
fade has run to 8.7 % and the shift drops to 0.17 m. That is exactly why both
are fixed. A symptom that shrinks below noticing is not a symptom that was
understood, and it would have come back the first time somebody zoomed in.

## What is owed

`CHASE_RADII = 2` is a framing judgement — 7.5 m on this truck is a chase
camera rather than a bumper cam or a drone, and only driving it says whether
that is the right register. The floor is now binding on nothing the game ships.
Neither number has been felt.
