# 0114 — The camera is a stack of shots, and the look has one owner

**Status:** accepted, 2026-09-05 (branch `dhin`). Client render only — the
determinism domain is untouched, the CONTENT stamp is unmoved, no golden
scenario reads the camera. Framework: `packages/client/src/render/shots.ts`
(the `Shot`, the `ShotBook`, the `CameraBrain`, the field-of-view policy), the
orbit's per-shot composition, distance override and pitch curve
(`render/camera.ts`), `CameraSubject`/`CameraUpdate` on the composition API
(`api.ts`), the app's subject and handback (`createApp.ts`), safe-area insets
on the UI surface (`packages/ui`). Content: the game's book
(`content/world/camera.view.ts`), the bars in the post stack and the focus
override (`post.view.ts`, `environment.view.ts`), the menu rig wrapping the
brain, the HUD's safe-area probe. Studio: the play camera on the anim bench
and the orbit in the URL. Pinned by `packages/client/test/camera-brain.test.ts`,
`site/test/camera-book.test.ts`, `site/test/safe-insets.test.ts`.
**Looked at as stills; not felt** — see "What is owed".

## The ask

*"We want amazing and artistic camera angles and a coherent system the game
can use consistently. Good cinematics. Mobile views as well as desktop. A
complete camera with good views and angles that makes the game look amazing
while we are playing it."*

## What there was

One orbit with knobs pushed into it from the app loop: a shoulder framing that
fades with distance, zoom to first person, collision pull-in, an aim pull, an
FOV that was one vertical number, and juice derived from the pawn's velocity.
The vehicle camera had already made the one decision everything here rests on
([ADR 0103](0103-the-camera-comes-home-behind-the-vehicle.md)): on foot the
camera's centre ray IS the aim ray, so a camera that moves on its own is
taking the gun off the player, and the chase therefore nudges the player's
look rather than owning a second angle.

Every framing the game wanted — a hang that shows the wall above the hands, a
climb that looks at the crest, a death that pulls back, a phone that keeps the
pawn out from under a thumb — was another knob on the same orbit, or another
`if` in the app loop, with no rule about which of them could turn the camera.

## The decision

### 1. A shot is a record, a book is a table, the brain runs the winner

A `Shot` is what a framing wants: a horizontal field of view, a distance (or
the player's own zoom), a composition (where the subject sits in the half-
viewport), lead room (seconds of travel the focus runs ahead, capped), a pitch
curve (distance grows looking down, shrinks looking up), a vertical follow
rate, how much of the movement juice it admits (the FOV punches and the
dip/shake separately), a roll scale, a letterbox, a focus rule, and its LOOK
OWNER. A `ShotBook` picks one per frame off the `CameraSubject` the app
derives (state, flags, driving, dead, velocity, facing). The `CameraBrain`
sits in the composition API's camera slot, runs the winner, and blends across
a change.

The kit ships `stockBook()`, four shots that reproduce the old default rig
exactly at 16:9, so a site that never writes a book gets the camera it had.
The game's book is content, beside the world's other tables.

### 2. The look has one owner, and the shot names it

Every shot says whether the look is the `player`'s or the `camera`'s.

A **player** shot renders from `InputController.yaw/pitch` on every frame,
including the frames a shot change is easing through — a switch between two
player shots eases each parameter inside the orbit (distance, composition,
FOV) and the orientation is aim-true throughout. The test holds the quaternion
to 1e-6 across a switch that moves the camera metres.

A **camera** shot computes its own angles, and is allowed to only in a state
where nothing can be aimed — which is the book's responsibility, and in this
game is exactly one state: dead. Entering one snapshots the pose (relative to
the focus, so it keeps following) and blends into the shot's own solve. On
the way out the brain returns a `handback` — the angles the camera ended on —
and the app writes them into the look accumulator through `addLook`, the same
sanctioned path recoil and the chase use. The orbit resumes from those angles
on the very frame of the switch, so the player comes back facing where the
camera was and nothing snaps. The look keeps one owner; the camera borrows it
and gives it back.

The ownership table, as shipped:

| state | shot | look | what changes |
|---|---|---|---|
| on foot | `foot` | player | the composed shoulder orbit, a tenth of a second of lead, the pitch curve |
| aiming | `aim` | player | the narrow lens, no punches |
| hanging | `hang` | player | a step back, composed low so the wall above the hands is in frame |
| mantle / vault | `climb` | player | the slow vertical follow, composed high at the crest |
| wall run / climb | `wallrun` | player | wider lens, lead room, the tilt |
| flying | `fly` | player | widest lens, most lead, furthest back |
| swimming | `swim` | player | higher over the water |
| driving | `drive` | player | centred (ADR 0104), lead room; the chase still nudges |
| ragdoll, alive | `tumble` | player | far, centred, no juice, no roll |
| dead | `death` | **camera** | a slow circling pull-back from a little above, bars, focus on the body |
| the menu's HOME tab | the portrait rig wraps the brain | — | never over a camera-owned shot |

### 3. A change of shot is a takeover, and a takeover has a clock

The first build changed shot by pointing each parameter at its new value and
letting the orbit's own eases carry it. Every ease is an exponential, and an
exponential is *fastest at the start*: the camera stepped into the new framing
at full speed. Worse, one composition number — the `shoulder` — was applied
raw, with no ease at all.

Measured on the jetpack, which is what the report was about:

| entering flight, at 60 Hz | before | after |
|---|---|---|
| worst single frame | **55.1 cm** | 3.2 cm |
| first frame | 55.1 cm | 0.0 cm |
| leaving flight, worst frame | 43.8 cm | 5.5 cm |

55 cm in one frame is 33 m/s. That is not a fast move, it is a **cut** — 0.6
of a 0.88 m shoulder offset arriving at once, because entering flight drops
the shoulder 1 → 0.4. It had never shown before shots existed, because
`shoulder` only ever changed on mounting a vehicle, where the focus jumps to
the hull on the same frame and hides it.

So: **every change of shot snapshots the pose and slides into the new solve on
a smoothstep** — zero velocity at both ends — and the lens rides the same
clock, because a lens that finished early while the camera was still moving is
half the lurch on its own. Three things make it hold up:

- **The snapshot lives in the LOOK's frame**, not the world's, so turning
  through a takeover carries it round rather than leaving it behind.
- **Orientation is blended only across a change of look owner.** Two player
  shots share one orientation — the input's — and easing toward a stale copy
  of it would lag the aim, which is the one thing a player shot may never do.
- **The duration is the longest of three**: the incoming shot's `blend`, the
  outgoing shot's at `LETGO` (0.6) of its own, and the dolly divided by
  `MAX_DOLLY` (6 m/s). The first is the feel number. The second exists because
  a framing has more say in how it is entered than in how it is left — without
  it, every return to the on-foot shot would inherit the slowest exit in the
  book and un-aiming would wallow. The third is the backstop: a shot's blend is
  chosen against the framing it describes, and says nothing about how far the
  camera happens to be standing when it is called for.

The same sweep found a second defect, which is why it sweeps every ordered
pair rather than the one transition that was complained about: leaving the
death shot jumped **4.4 m** on the frame after the handback. The snapshot was
held against the look yaw, and a handback *renumbers* that yaw without the
view having turned at all — it is bookkeeping, the camera is exactly where it
was — so the snapshot swung round the body by the whole difference. The orbit
and the snapshot read one `lookYaw` now.

Worst single frame over all 90 ordered pairs, on both profiles: **15.9 cm**,
with no step changing by more than 3.1 cm from the one before it. Pinned by
`site/test/camera-book.test.ts`.

### 4. Field of view is a policy

A shot states a HORIZONTAL angle. The vertical one three wants is derived per
aspect ratio and clamped to 50–95°. The old 75° vertical was one number for
every screen, and one number is a different picture per aspect:

| viewport | aspect | horizontal at 75° vertical | now, at `HFOV_FOOT` (107.5°) |
|---|---|---|---|
| desktop | 16:9 | 107.5° | 75° vertical — unchanged |
| phone, landscape | 20:9 | 120° | 63° vertical |
| ultrawide | 21:9 | 124° | 61° vertical |
| portrait window | 9:16 | 49° | clamped to 95° vertical |

`HFOV_FOOT` and `HFOV_AIM` are the old 75° and 58° stated in the new unit, so
16:9 reproduces the previous picture to the degree.

### 5. A phone is not a small desktop

The move thumb owns the left 45 % of a handheld screen and the desktop
composition puts the pawn LOW-LEFT of the crosshair — under that thumb. The
handheld PROFILE recomposes every shot at construction: the lateral offset cut
to 35 %, the vertical raised, distances a quarter further back, and the juice,
roll and lead at 45 %. Two settings rows, `Camera motion` (Full / Reduced /
Still) and `Field of view` (Narrow / Standard / Wide), let a player on either
device move either way; a phone ships on Reduced. `?cam=handheld` forces the
profile on a desk, which is the only place anyone looks at it.

The HUD's edge-anchored readouts land inside the safe area: a hidden element
padded by `env(safe-area-inset-*)` is read back on every resize and the UI
surface anchors to the inset frame. `viewport-fit=cover` had put the canvas
under the notch on purpose; the health readout had followed it there.

### 6. Authoring on the bench

The anim tool's `game cam` toggle (`?gamecam=1`) swaps the studio's tripod for
the play camera's brain over the same shot book, reading the pawn's real
state off the stage. "Does the hang shot show the wall?" is
`?scenario=hang%20%2B%20mantle&t=140&gamecam=1`, and the orbit — yaw, pitch,
distance, a parked target, first person — is in every anim and clip URL now,
so a camera angle can be put in an ADR. The `shot dead` scenario deals the
pawn a killing hit at its thirtieth tick for the one camera-owned shot.

## What was tried and refused

- **A rig of its own per state.** The obvious shape, and the one ADR 0103
  already rejected for the vehicle: two owners for the look angle, and a snap
  on every hand-over. The shot record keeps one orbit and one accumulator.
- **Dead zones on the player camera.** Cinemachine's composer lets a subject
  drift inside a screen-space zone before the camera follows. On an aim-true
  camera that is the pawn drifting relative to the crosshair, which changes
  what the crosshair means. The composition is exact by construction; the
  damping lives in the distance, the lead and the vertical follow instead.
- **Cinematic cues from the director's wave beats.** The player can shoot
  during a wave start, so the camera may not move; a post beat (a letterbox
  pulse) would be honest, and is owed rather than built.
- **Whisker rays around occluders.** Instant pull-in is right for an aim
  camera; steering around a corner is a cinematic want, and the one
  camera-owned shot pulls in like the orbit does. Owed.

## Not verified

Looked at as stills on real hardware from the anim bench with `game cam` on:
the on-foot composition, the hang, the climb, the wall run, and the death
pull-back; the handheld profile at a phone's aspect on a desk. **Not felt**:
nobody has played with the lead room, the pitch curve or the reduced-motion
profile in their hands, and the death blend has been watched on a bench, not
died through, and the takeover is measured rather than felt — 16 cm a frame is
smooth arithmetic, and whether 1.15 s is the right length for a jetpack is a
question only hands answer. **Still a cut, on purpose**: mounting a vehicle.
The focus teleports from the eye to the hull, metres away, and the takeover is
focus-relative — blending across it would drag the camera through the world
rather than arriving at the truck. A mount is a scene change and cuts like
one. **Not on a phone**: the safe-area probe and the handheld
composition have been exercised in a resized desktop window, which has no
notch and no thumb. PLAN lists the looks.
