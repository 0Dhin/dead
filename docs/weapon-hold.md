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
npm run dev            →  localhost:5173/studio/anim/  →  scenario "rifle hold"
```

The scenario parks in each stance long enough to orbit: low port, shouldered,
walking, crouched, crouch-walking, steep up and down, a full turnaround under a
held aim, then a burst. Beats on the timeline jump to each.

The studio exposes `globalThis.studio = { transport, orbit, view }`, which is
the whole tuning rig:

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
Then paste the numbers into `content/weapons/rifle/entity.ts` — the same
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
centimetres — then started pulling the hand off the weapon. Swivel is a knob
for bent limbs.

## Where the pieces are

| | |
|---|---|
| The seat, blade and cheek | `WieldSpec.mount` (`engine/entity/def.ts`), applied by `RigRenderer.mountWeapon` |
| The elbows | `solveTwoBone`'s `swivel` (`rig/ik.ts`), asked for by `mount.leadSwivel` / `supportSwivel` |
| The stance the body takes | `aimStanceOverlay` (`rig/overlays.ts`) |
| Weapon inertia | `MOUNT_LAG_*` (`rig/tuning.ts`), applied in `mountWeapon` |
| This rifle's numbers | `content/weapons/rifle/entity.ts` — all of them, with why-comments |
| The floor | `site/test/gun-mount.test.ts` |
| The window | `site/studio/anim/`, scenario `rifle hold` |

## Still owed

Ordered by what a player would notice first.

- **Breathing that starts in the body.** The aimed weapon wanders on a
  `dSin` applied to the GUN (`AIM_SWAY`). It should be a slow chest rise the
  weapon follows, now that the seat rides the chest — which means moving the
  wander from the sim to a render overlay and cutting `AIM_SWAY` to match, a
  sim↔render pair worth its own pass rather than a second wobble stacked on the
  first.
- **The raise is a lerp.** `mountBlend` eases linearly into the shoulder. A
  weapon coming up should overshoot slightly and settle.
- **The weapon's own moving parts.** `ACTION_FIRE` and `ACTION_RELOAD` still
  drive audio and nothing else; the `bolt`, `knob` and `mag` bones never move,
  and the off hand never leaves the weapon to fetch a magazine. This needs the
  rifle's view to become a `pose: 'custom'` driver — which would also be that
  hook's first consumer anywhere in the repo.
- **Nobody shifts their weight.** Legs are straight and parallel in every
  stance. Contrapposto is the cheapest remaining win on the whole figure and it
  is not weapon-specific.
- **The head floats.** The neck box does not fill the gap between head and
  chest at aim angles. A rig-shape problem, not a pose one.
- **The avatar case.** The seat is computed on the PRIM chest; with a VRM bound
  the weapon is remapped onto the avatar's hand afterward and the plate lands
  wherever that hand does (ADR 0024).
