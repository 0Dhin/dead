# The camera

How the game frames what you see, why the shape is what it is, and how to add
a framing. [ADR 0114](decisions/0114-the-camera-is-a-stack-of-shots-and-the-look-has-one-owner.md)
is the decision; this is the working guide.

## The shape in one paragraph

The camera slot of the composition API (`CameraRig`, `packages/client/src/api.ts`)
holds a **`CameraBrain`** (`packages/client/src/render/shots.ts`). Every frame
the brain asks the game's **shot book** (`content/world/camera.view.ts`) for
one **`Shot`** — a small record of what a framing wants — and runs it: a
`player` shot through the orbit (`render/camera.ts`) from the input's own
yaw/pitch, a `camera` shot through its own solver. A change of shot name is a
change of camera, and the brain blends across it. The old rig is the same
brain over `stockBook()`.

```
InputController.yaw/pitch ─┐
createApp: CameraSubject ──┼─▸ ShotBook.pick(frame) ─▸ Shot ─▸ CameraBrain ─▸ camera
  (state, flags, driving,  │        (content)                    │
   dead, velocity, facing) │                                     ├─▸ report → post (bars, focus)
                           └─▸ handback ◂───────────────────────┘
```

## The one rule: the look has one owner

On foot the centre ray IS the aim ray. A shot therefore names its look owner:

- **`player`** — the orbit renders from the input on every frame, including
  the frames a change is easing through. The shot may change distance,
  composition, lens, damping, roll and the post. Never the angles.
- **`camera`** — the shot computes its own angles. Allowed only where nothing
  can be aimed; in this game that is `death`, and since
  [ADR 0119](decisions/0119-the-game-opens-on-the-world-and-play-seeds-it.md)
  the `title` — the HUD feeds the sim neutral frames under it, so the body
  stands and there is no gun to take. On exit the brain hands the angles back
  through `CameraUpdate.handback`, and the app writes them into the look, so
  you come back facing where the camera was. Leaving the title IS the start
  of play: the takeover slides the orbit into the shoulder camera.

If you find yourself wanting a camera-owned shot in a state where the player
can shoot, the answer is a post beat (bars, focus, a lens change), not a
camera move. The vehicle's recentre is the model for the third case: a
**nudge** to the player's look through `addLook` (ADR 0103).

## What a shot can say

| field | unit | what it does |
|---|---|---|
| `hfov` | degrees, horizontal | the lens. The vertical angle is derived per aspect and clamped 50–95° (`vfovFor`) |
| `dist` | m at body scale 1, or null | an orbit distance override; null keeps the player's zoom. Never applied in first person |
| `minDist` | m | a floor (the app passes the vehicle's measured one) |
| `shoulder` | 0–1 | scale on the lateral over-shoulder offset (0 centres, ADR 0104); eased, like the rest of the composition |
| `frame` | half-viewport fractions | where the subject sits at close zoom; eased inside the orbit |
| `lead` | s, m | lead room: the focus runs `time` seconds ahead along the velocity, capped |
| `pitchDist` | fractions | the pitch curve: distance +`down` at full look-down, −`up` at full look-up |
| `followY` | 1/s | vertical follow rate: 40 glued, 6.5 the climb's lag |
| `juice` | 0–1 ×2 | how much of the FOV punches and of the dip/shake the shot admits |
| `roll` | 0–1 | scale on the wall-run tilt / drift lean |
| `letterbox` | fraction of height | bars, top and bottom, eased |
| `focus` | `auto` / `subject` | depth of field on the crosshair's world, or on the subject |
| `blend` | s | how long this shot takes to TAKE OVER — the camera slides into it on a smoothstep. See below |
| `camera` | `OwnedSpec` | for a `camera` shot: entry yaw (look / facing / travel), orbit rate, pitch, a dolly from/to over time, target height, a lateral `shift` in the camera's own frame (the subject off-centre at every angle — the title's composition), damping |

## Transitions

Every change of shot is a **takeover**: the camera snapshots where it is and
slides into the new solve on a smoothstep, so a change starts and ends at
rest. The lens rides the same clock. The duration is the longest of three —
the incoming shot's `blend`, the outgoing shot's at 0.6 of its own, and the
distance to travel divided by `MAX_DOLLY` (6 m/s, the backstop for a short
blend called from a long way away).

Orientation is blended **only** across a change of look owner: two player
shots share the input's orientation, and easing toward a stale copy of it
would lag the aim. If you are tuning a transition, `blend` on the shot being
ENTERED is the knob — flight states the longest in the book at 1.15 s, because
entering it is a metre of pull-back and 8° of lens at once.
`site/test/camera-book.test.ts` holds the whole book to 18 cm per frame across
every ordered pair, which is the test that would have caught the 55 cm the
jetpack used to jump.

The one thing that still cuts is mounting a vehicle, deliberately: the focus
teleports to the hull, and blending across that would drag the camera through
the world.

## Adding a framing

1. Add a row to `buildShots` in `content/world/camera.view.ts` and a case in
   `pick`. State your numbers for the desktop profile at body scale 1; the
   profile and the settings fold in.
2. Add its line to the ownership table in `site/test/camera-book.test.ts`.
   If it owns the look, the test that says "death is the only shot that owns
   the look" will tell you to argue for it in an ADR.
3. Look at it: `/studio/anim/?scenario=…&t=…&gamecam=1` runs the real brain
   over the real book on the bench (below).

## Two devices

The handheld profile (`HANDHELD`) recomposes every shot: the pawn moves out
from under the move thumb (lateral ×0.35, vertical raised), a quarter further
back, and the juice/roll/lead at 45 %. `isHandheld()` picks it; `?cam=handheld`
forces it on a desk. Two settings rows, `Camera motion` and `Field of view`,
are the player's overrides and live in the world's settings beside Graphics.

The HUD's edge readouts sit inside the safe area: `safeInsets()`
(`content/ui/layout/hud.view.ts`) reads `env(safe-area-inset-*)` back from a
padded probe and `UiSurface.resize` anchors to the inset frame.

The field of view is the same book on every device — the aspect policy is
what changes the picture. At 16:9 the numbers are the old ones exactly.

## Authoring in the studio

The anim tool's **game cam** toggle swaps its tripod for the play camera:
the same brain, the same book, picking the shot off the pawn's real state on
the stage. Drag steers the look, the wheel zooms, and every anim and clip URL
now carries `yaw`, `pitch`, `dist` (and `tx/ty/tz` for a parked camera, `fp`
for first person), so a frame AND an angle fit in one link. `studio.gameCam`
on the console is the brain (`.report` says which shot, `.debug()` the
orbit's internals).

Scenarios worth a look with it on: `hang + mantle` (the hang and the climb),
`wallrun R`, `fly forward`, `shot dead` (the one camera-owned shot), and any
of the knockdowns (`tumble`).

## What is owed

- A feel pass in the hands: the lead room, the pitch curve, the reduced-motion
  profile, the death blend from inside a death.
- A phone with a notch: the profile and the safe area were exercised in a
  resized window.
- Post beats for the director's wave start and clear (a letterbox pulse, a
  lens change) — the player can shoot through them, so no camera move.
- Whisker rays that steer the death shot around a corner instead of pulling in.
- Authored dolly shots (a spline and a look-at) for cutscenes, when there are
  cutscenes: the `OwnedSpec` is the seam, and the studio URL is the notation.
