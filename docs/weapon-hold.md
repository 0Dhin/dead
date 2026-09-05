# The weapon hold — making a gun pose look good

*[combat-feel.md](combat-feel.md) is about the SHOT: the eight-layer chord that
lands on the frame you pull the trigger. This is about the other 99% of the
time, when the character is just holding the thing. Nothing covered that until
2026-08-16, and it showed.*

## The thing this document exists to say

**Correct is not the same as good, and our tests only ever measured correct.**

[ADR 0024](decisions/0024-a-weapon-seats-on-the-body.md) fixed the rifle's
geometry off headless numbers: buttplate out of the ribcage, both hands on the
weapon, muzzle on the look in every stance. Every invariant passed. Then the
studio was pointed at it for the first time and the pose was still wrong —
head lolling off its neck, rifle hugged diagonally across the chest, elbows
wherever the solver's `asin(x/d)` happened to leave them.

None of that is measurable as a distance. All of it is obvious in one frame.

So the loop is: **measure what must not break, look at everything else.** The
measured half lives in `site/test/gun-mount.test.ts` and is a floor, not a
target — it stops you tuning the stock back through the ribs while chasing a
silhouette. The looking half is the studio, and it is not optional.

## The loop

```
npm run dev   →  localhost:5173/studio/anim/  →  "rifle hold" / "deagle hold"
```

Each scenario parks in one stance at a time, long enough to orbit: the ready
carry, the raised hold, walking, crouched, crouch-walking, steep up and down, a
full turnaround under a held aim, then a burst. Beats on the timeline jump to
each, and the worst cases come last so a regression reads as "it was fine and
then it wasn't".

Since 2026-08-29 there is a shorter path than sweeping a constant: the anim
tool's **Pose** tab lets you click a handle and drag it — the weapon, the elbow,
or a spine bone — and copy a block back into the code
([docs/studio.md](studio.md), "The pose editor"). Reach for it when the question
is "where should this actually BE"; the sweep below is still the answer when the
question is "which of these two is better", because a sweep measures and an eye
does not. The axe's charge cost a day of learning that the other way round: a
lift swept to 1.55 rad measured best on every metric and was, on screen, a
straight arm holding an axe at the sky.

The studio exposes `globalThis.studio = { transport, orbit, view, pose }`, which
is the whole tuning rig:

```js
// park the camera off the body, not on it
studio.orbit.follow = false
studio.orbit.target.set(x, y + 0.42, z); studio.orbit.yaw = 3.95; studio.orbit.dist = 2.1

// live-edit the mount and re-scrub — the def object IS what the rig reads
const gun = [...studio.transport.stage.world.entities.values()].find(e => e.def.wieldable)
Object.assign(gun.def.wieldable.mount, { blade: -0.45, weldRoll: 0.07 })
studio.transport.seek(300)
```

Sweep a value, read the elbow off the shoulder, look, keep the one that reads.
Then paste the numbers into the weapon's own `entity.ts` — the same
tune-live-then-paste idiom the get-up key editor and `npm run check`'s CONTENT
stamp already use. **This is how every number in the mount was chosen.**

> The studio staged `packages/engine/test/fixtures` and nothing else until
> 2026-08-16, which meant `deagle` was not even a registered def and no weapon
> could be looked at in it at all. If a tool for looking at poses cannot load
> the pose, the poses get authored blind — which is exactly what happened.

## The acceptance test, and it is your eyes

Four angles, one still each: front, front-3/4 on the weapon side, profile,
rear-3/4. For each, in this order:

1. **Silhouette.** Fill the character solid black in your head. Can you still
   read "rifle at the shoulder"? If the arms merge into the torso and the gun
   merges into both, there is no negative space and the pose is mush — which is
   the standing risk on a blocky character, where every limb is the same
   rectangle.
2. **Twinning.** Are the two elbows at the same height and angle? That is the
   single loudest tell of procedural work. A real hold has a firing elbow out
   and down and a support elbow tucked under; never a matched pair.
3. **Line of action.** One continuous curve through the body, or three
   disconnected boxes stacked up?
4. **Contact.** Does the stock *touch* the shoulder and the cheek *touch* the
   comb — or are they merely near each other? Contact is what a hold is, and a
   two-centimetre gap reads as floating from every angle.
5. **Weight.** Is the weight on one leg, hips counter to shoulders? Ours is
   not, yet — see below.
6. **Where is it pointed?** The muzzle should agree with the head, and both
   with the crosshair.

## What we learned doing it

**A cheek weld is mostly roll on a person and mostly wrong on a cube.** 0.35 rad
of head roll is anatomically right and read as a head falling off its neck,
because you cannot see a cheek meet wood on a box with two dot eyes. Cut to
0.07. The DOWN is what says "aiming"; the roll is a garnish. Generalise: on a
stylised character, prefer the component of a real-world pose that survives
being reduced to rectangles.

**A measurement can be satisfied and mean nothing.** `eyeOffSight` measures the
perpendicular distance from the eye to the *infinite line* through the sights —
which a head floating a metre behind the weapon satisfies perfectly. It needed
`eyeBehindRearSight` beside it before it constrained anything. When a number
passes and the picture is still wrong, suspect the number.

**Reach and read fight each other, and reach wins by default.** The 40° torso
blade existed because the off hand could not otherwise touch the forend. It
measured perfect and read as the rifle being hugged across the chest. The fix
was not to accept the trade but to change what was being reached FOR — moving
the support hand back to the magwell bought the reach at 26°, and the stance
got its shoulders back.

**The elbow is most of what a hold says, and a two-bone solve does not have an
opinion about it.** A two-bone chain has a whole circle of valid elbow
positions; `solveTwoBone` picked one as a by-product of its euler
decomposition. `swivel` is that circle made askable — and the sweep is the
tool: step it from −1 to +1.5 and read the elbow's offset from its own
shoulder. The firing elbow's lowest point and its most outboard point are at
different swivels, and the one that reads as a shooter is between them.

**A near-straight limb has no swivel to spend.** The support arm sits at
0.85–0.96 of its length, and the entire sweep moved that elbow three
centimetres. Swivel is a knob for bent limbs.

**Sweep it; do not reason about it.** The first `swivel` rotated the target
about bone-space Y, which is a rotation about the LIMB only when the limb
happens to lie near Y. On a hanging rifle arm it did; on an extended pistol arm
it did not, and it swung the whole chain sideways instead — three centimetres
of elbow and 21 cm of weapon drift. It is a real pole now (Rodrigues about the
shoulder→wrist axis), **and fixing it flipped the sign of the useful direction
on the rifle**. A value tuned against a broken mechanism is not a value; the
sweep is what tells you which, and it costs one tool call.

**A pistol is not a small rifle.** The whole read lives in the arms — nothing
touches the body, and the off hand only joins as the aim comes up. Two things
follow. Its aim must pivot near the STERNUM, not the firing shoulder, or the
support arm crosses the chest and locks straight while the firing arm folds
(measured 0.99 against 0.73 — one arm reaching, one along for the ride). And
the default torso blade is backwards for it too: it leads with the firing
shoulder, which is the one doing the stretching.

**Not every difference is a defect.** A pistol's eye-to-barrel offset opens up
while walking and a rifle's does not, because a rifle is bolted to a shoulder
and bobs with the body while a pistol is held out in front of a body bobbing
underneath it. That is what stabilising looks like. Before "fixing" a number
that differs between two weapons, check whether the weapons differ.

## First person is a different pose, and we do not have one

**2026-08-16, measured and looked at.** Third person is where the work above
went; first person was never touched, and it does not survive being looked at.
The studio can now show it (`studio.orbit.fp = true` — see the loop above),
which is how these were taken.

What is on screen today, aimed, in first person:

| | rifle | pistol |
|---|---|---|
| nearest weapon geometry from the eye | **0.038 m** | 0.45 m |
| …against the camera's near plane | **0.05 — it is INSIDE it** | fine |
| horizontal extent | **4.85 half-widths** (screen edge is 1) | 0.06 |
| vertical extent | 5.8 half-heights | 0.63 |
| arms drawn | right forearm + hand only | right forearm + hand only |

The rifle fills the right half of the screen at a wild angle with nothing
under the crosshair, because a shoulder-seated weapon in first person puts its
stock **at the camera** — that is not a bug in the mount, it is the mount
working exactly as designed for the view it was designed for. The pistol is
better (it is already out in front of the face) but reads small and distant at
the world's 75° FOV, and only one arm draws, so a two-handed isoceles is a
one-handed pose with a floating slab of forearm.

**Every shooter treats these as two separate poses**, and the reason is this
one: the third-person hold is authored against the body, and first person is
authored against the CAMERA. The pieces the industry uses, in the order they
matter here:

1. **A viewmodel transform** — SHIPPED, `WieldSpec.viewmodel`. The weapon is
   placed at an authored offset in CAMERA space, not at its world pin: a ready
   placement and an aimed one, blended by the aim. Both weapons now clear the
   near plane by 5–8× (rifle 0.246 m aimed, against 0.038 before) and leave the
   crosshair unobstructed in every stance. Pinned by
   `site/test/first-person.test.ts`.
2. **A separate viewmodel FOV.** First-person weapons are rendered at a
   narrower FOV (typically 55–70 against a world 75–90) so they read solid
   rather than distant and do not distort when the player changes FOV. Two
   implementations are current: a second render pass with its own camera, or a
   per-vertex scale toward the camera in the material — the second is now
   preferred, being one node rather than a render target
   ([Epic](https://dev.epicgames.com/documentation/unreal-engine/first-person-rendering),
   [Sahil Dhanju](https://sahildhanju.com/posts/render-first-person-fov/)). Our
   `ViewDef.partMaterial` seam is the hook.
3. **Depth scale, which is also the wall-clipping fix.** Scaling first-person
   geometry toward the camera keeps it off the near plane AND stops it
   intersecting the world, which is why weapons in shipped games do not poke
   through walls. One mechanism, two problems.
4. **Both arms** — SHIPPED, `FP_SUPPORT_BONES`. Its own set because it has to
   be CONDITIONAL: a free off hand belongs to a body the camera is standing
   inside, so drawn unconditionally it hangs around the lens (measured 3 mm
   from the near plane on the pistol's one-handed ready). It draws only while
   it is actually on the weapon.
5. **First-person sway and bob, at their own amplitudes.** Third person wants a
   weapon that looks stable; first person wants one that has weight
   ([MoCap Online](https://mocaponline.com/blogs/mocap-news/first-person-animation-guide)).
   The inertia we have is tuned to be nearly invisible at third-person scale.

**What shipped: 1, 4 and 5** ([ADR 0025](decisions/0025-first-person-is-a-different-pose.md);
5 landed 2026-08-27 as the `VM_*` sway — turn-rate lag + counter-rotation + a
speed-driven figure-8 bob, ADS calming most of it, computed once per frame in
the driver and applied in `viewmodelWeapon` ([ADR 0066](decisions/0066-a-weapon-declares-its-own-shot.md)
addendum) — **unwatched**; the amplitudes are a reasoned first pass).
2 and 3 are still owed, and they are the ones that stop the weapon poking
through a wall — the viewmodel is placed in front of the camera but nothing yet
keeps it in front of the WORLD.

Two things learned tuning it, both the same shape as the third-person lessons:

**Distance is not a free parameter, because the arms have to reach it.** These
are the character's real arms, IK'd from real shoulders — not a separate
viewmodel mesh, which is what a shipped FPS would use. Place the weapon too
close and the arms cannot fold tightly enough: the shoulders bob under a
camera-anchored gun and the hands ended up 2.4 cm from the lens. Pushed out to
0.52 m (pistol) and 0.72 m (rifle) they resolve, and the screen offsets scale
with the distance to keep the framing.

**The off hand must be told where the weapon IS.** The support pass predicts
the drawn gun by replaying the lead arm's chain and inverting the grip socket
(ADR 0014) — correct when the gun is glued to that hand, and wrong when it is
anchored to the camera instead, where any clamp in the lead chain sends the off
hand somewhere the weapon is not.

**Two hands on one grip is a MODELLING problem before it is a pose problem.**
This kit's hands are boxes, and boxes at the same place cannot interlock — they
intersect. At two metres that reads as "hands together"; at the 0.4 m a
viewmodel sits at, the pistol's two sockets are 4.5 cm apart and the pair became
an unreadable knot of overlapping wedges with the grip lost inside it. The
rifle's are 16 cm apart and read as two hands, which is the whole rule:
`WieldViewmodel.hideSupport` is for weapons whose hands are too close to draw as
two, and a one-handed pistol in first person is a look shooters ship anyway.
Third person is untouched — the weapon is still held with both hands there, and
still measured that way.

## Where the pieces are

| | |
|---|---|
| The seat, blade and cheek | `WieldSpec.mount` (`engine/entity/def.ts`), applied by `RigRenderer.mountWeapon` |
| The elbows | `solveTwoBone`'s `swivel` (`rig/ik.ts`), asked for by `mount.leadSwivel` / `supportSwivel` |
| The stance the body takes | `aimStanceOverlay` (`rig/overlays.ts`) |
| Weapon inertia | `MOUNT_LAG_*` (`rig/tuning.ts`), applied in `mountWeapon` |
| The raise, and its settle | `MOUNT_SPRING`/`MOUNT_DAMP` (`rig/tuning.ts`), the branch in `pose()` |
| An UNSEATED weapon's sight line | `WieldMount.follow` + `buildFollowDelta` ([ADR 0059](decisions/0059-the-sight-line-is-the-contact-point.md)) |
| The point-shoot stance | `WieldSpec.pointFlag` + `pointStanceOverlay` (`POINT_*` in `rig/tuning.ts`) |
| What aiming costs | `PawnTuning.AIM_SPEED_MULT` — sim, and it is most of why an armed walk reads |
| The recoil, per joint | `RECOIL_ENV` + `RECOIL_LEAD_*`/`RECOIL_SUPPORT_*` (`rig/tuning.ts`) — measured off `VRM|PistolShoot` |
| The reload's off hand | `content/pawn/gun-clips.view.ts`, on `PoseClipCtx.reload`/`reloadT` |
| The gun's own moving parts | `RigDef.partMotion` + `content/weapons/kit.view.ts` |
| Each weapon's numbers | `content/weapons/*/entity.ts` — all of them, with why-comments |
| The floor, rifle side | `site/test/gun-mount.test.ts` |
| The floor, pistol side | `site/test/pistol-hold.test.ts` |
| The window | `site/studio/anim/`, scenarios `rifle hold` / `deagle hold` |
| The gun-anim floors | `site/test/gun-anim.test.ts`, and the fetch in `gun-pose.test.ts` |

## Still owed

Ordered by what a player would notice first.

- **Breathing that starts in the body.** The aimed weapon wanders on a
  `dSin` applied to the GUN (`AIM_SWAY`). It should be a slow chest rise the
  weapon follows, now that the seat rides the chest — which means moving the
  wander from the sim to a render overlay and cutting `AIM_SWAY` to match, a
  sim↔render pair worth its own pass rather than a second wobble stacked on the
  first.
- ~~**The raise is a lerp.**~~ DONE ([ADR 0058](decisions/0058-a-reload-is-the-window-a-clip-fits-through.md)):
  it is a damped spring, overshooting ~5.7% past the seat at 0.25 s and settled
  by 0.52. One note for whoever tunes it — the spring has to stay engaged while
  its VELOCITY is still positive, not merely while the target exceeds the
  weight, or it hands over to the ease on the frame it crosses the seat and the
  overshoot is one step wide.
- ~~**The weapon's own moving parts.**~~ DONE ([ADR 0058](decisions/0058-a-reload-is-the-window-a-clip-fits-through.md)),
  and **not** the way this paragraph proposed. `pose: 'custom'` would have
  broken ADR 0014: custom rigs pose in the FIRST pass of `frame()` and static
  skins in a SECOND pass that runs after, and the second pass exists precisely
  so a wielded weapon can read its holder's already-posed hand — moving a gun to
  `custom` moves it out of the pass that glues it to the palm. The seam is
  `RigDef.partMotion`, a translation-only driver INSIDE the static branch.
  The off hand's magazine fetch landed with it, on `VRM|PistolReload`.
- ~~**A pistol is held above the eye.**~~ DONE ([ADR 0059](decisions/0059-the-sight-line-is-the-contact-point.md)).
  It was 4.8 cm above the shooting eye standing and 23.6 crouch-walking,
  because a weapon with no seat stayed pinned to the rigid capsule while the
  eye rode the drawn head. `WieldMount.follow` closed it: under 5 cm of spread
  across every stance now, and the gun sits *below* the eye in four of five.
- ~~**Hip fire has no body.**~~ DONE, same ADR: `pointStanceOverlay`.
- ~~**An armed walk splays.**~~ DONE, and it was not an animation bug — there
  was no aim-down-sights movement penalty at all, so the pawn walked 4.9 m/s
  with a rifle shouldered. `PawnTuning.AIM_SPEED_MULT`.
- **Nobody shifts their weight.** Legs are straight and parallel in every
  stance. Contrapposto is the cheapest remaining win on the whole figure and it
  is not weapon-specific.
- **The head floats.** The neck box does not fill the gap between head and
  chest at aim angles. A rig-shape problem, not a pose one.
- **The avatar case.** The seat is computed on the PRIM chest; with a VRM bound
  the weapon is remapped onto the avatar's hand afterward and the plate lands
  wherever that hand does (ADR 0024).
- **First-person inertia landed** (the `VM_*` sway, unwatched) — what remains
  from that list is viewmodel FOV/depth scale, the wall-clip pair.
- **The one-handed pistol carry has had no pass at all.** `deagle hold` shows
  it (t 200–240) and only the AIMED pose was worked on. The off hand hangs free
  there by design (`supportRest` is unset), which is right, but nothing has
  looked at what the free arm is doing.
- **A teammate's gun does not kick.** The recoil reads the wielder's own
  `shotTick` — holder-only script state. The fix is symmetric with
  `WieldSpec.reloadFlag`: a `fireAction` the rig edge-detects on the replicated
  action lane. Left undone because multiplayer is parked and it cannot be
  watched. The reload and the moving parts both ride replicated lanes already.
- **Two box hands still cannot interlock.** They read as two now (13–14.5 cm
  apart, up from 9.5) by sitting the support hand down and left of the grip
  rather than wrapped around it, which is a compromise with the modelling
  rather than a solution to it. `WieldViewmodel.hideSupport` remains the
  first-person answer.
- ~~**Both guns' fingers are the same four numbers.**~~ DONE
  ([ADR 0113](decisions/0113-a-gun-is-drawn-from-its-blueprint-and-held-from-the-bank.md)):
  `WieldSpec.hand`/`supportHand` name each grip's curl — the rifle's support
  hand wraps the magwell, a pistol's cups the firing hand.
- **The models are drawn from blueprints now** (same ADR): the rifle is an
  AKM and the deagle a Mark XIX, built from `profile` prims — outlines
  extruded to a thickness — where a box lied about the silhouette. The bench
  (`/studio/model/?def=rifle`) hides the magazine under its ground plane; judge
  the guns in the hold scenarios.
- **The pistol's isoceles is the bank's** (same ADR): `pistolAimNeutral`
  holds the gun at arm's length with the support arm the more bent, and ours
  extended to match (`AIM_EXTEND` 0.56, the off hand back along the grip).
  The clip's gun-at-chest-height with the head turned onto it was NOT taken —
  the barrel stays under the eye by budget.
- **The armed walk keeps its stride** (same ADR): the gait and idle clips
  stand down for a weapon UP, not one carried, and the draw turns the body to
  the holster for a beat.
