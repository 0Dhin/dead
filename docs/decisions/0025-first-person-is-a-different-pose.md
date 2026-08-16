# 0025 — First person is a different pose, not a corrected one

**Status:** accepted, 2026-08-16
**Where:** `WieldSpec.viewmodel` / `WieldViewmodel` (`packages/engine/src/entity/def.ts`),
`RigRenderer.viewmodelWeapon` + `FirstPersonView` (`packages/client/src/render/rig.ts`),
`FP_SUPPORT_BONES` (`packages/client/src/render/rig/tuning.ts`)
**Pinned by:** `site/test/first-person.test.ts`
**Follows:** [0024](0024-a-weapon-seats-on-the-body.md) (a weapon seats on the
body), [0014](0014-the-drawn-gun-rides-the-drawn-hand.md)

## The problem

ADR 0024 gave a weapon a seat on the body and measured it correct from every
angle a third-person camera can take. Then the camera moved into the head, and
every one of those numbers stopped meaning anything. Measured, aimed:

| | rifle | pistol |
|---|---|---|
| nearest weapon geometry from the eye | **0.038 m** | 0.45 m |
| …against the camera's 0.05 m near plane | **inside it** | fine |
| horizontal extent (screen edge = 1) | **4.85** | 0.06 |
| on the crosshair? | no | **yes — x −0.03…0.03** |
| arms drawn | right only | right only |

The rifle's own stock sat inside the near plane because the mount seats the
buttplate in the shoulder pocket and in first person **the shoulder pocket is
where the camera is**. The pistol was worse in the way that matters: it landed
squarely on the crosshair, covering the thing being aimed at, because the
isoceles puts it under the shooting eye and it has no sights to look through.

Neither is the mount misbehaving. Both are the mount working exactly as designed
for a camera it was not designed for.

## The decision

A weapon carries a **third** placement, in CAMERA space:

```ts
viewmodel: {
  pos: V3        // at the ready
  aimPos?: V3    // …and aiming; blended by the aim, so it rises into frame
  rot?: Q4       //  (camera-aligned by default)
  aimRot?: Q4
  hideSupport?: boolean
}
```

`viewmodelWeapon` applies it where the seat is applied — mutating the sampled
weapon pose before any grip or support solve reads it — so both hands and ADR
0014's static conform follow it for nothing. When it takes the weapon, the
**seat is skipped**: a seat is a body relationship, and there is no body in view
to seat against.

The camera reaches the rig as a `FirstPersonView` handed to `frame()`, because
the rig cannot ask and only one entity per client is ever in there. The app
builds it from THIS frame's eye and look angles even though the first-person
MODE is one frame stale — the mode flips only when the zoom crosses a threshold,
which nobody can see a frame of, while a viewmodel placed off a frame-old camera
swims on every fast turn.

## What it cost, and what that taught

**Distance is not a free parameter, because the arms have to reach it.** These
are the character's real arms, IK'd from real shoulders — not the separate
viewmodel mesh a shipped FPS would use, and that difference is load-bearing.
Placed too close, the shoulders bob under a camera-anchored gun and the arms
cannot fold to it: the hands measured 2.4 cm from the lens on a walking aim.
Out at 0.52 m (pistol) and 0.72 m (rifle) they resolve, with the screen offsets
scaled by the distance to keep the framing.

**The off hand must be told where the weapon IS.** The support pass predicts the
drawn gun by replaying the lead arm's chain and inverting the grip socket, which
is exactly right when the gun is glued to that hand (ADR 0014) and wrong when it
is anchored to the camera instead — any clamp in the lead chain then sends the
off hand somewhere the weapon is not.

**Two hands on one grip is a modelling problem before it is a pose problem.**
This kit's hands are boxes, and boxes at the same place cannot interlock; they
intersect. At two metres that reads as "hands together". At viewmodel range the
pistol's two sockets are 4.5 cm apart and the pair read as a knot of overlapping
wedges with the grip lost inside it. Hence `hideSupport`, and hence the rule for
it: it is for weapons whose hands are too close to draw as two — the rifle's are
16 cm apart and keep both. Third person is untouched either way.

**A free off hand belongs to a body the camera is standing inside.** Drawn
unconditionally it hangs around the lens (3 mm from the near plane on the
pistol's one-handed ready), which is why `FP_SUPPORT_BONES` is its own set and
draws only while the hand is genuinely on the weapon.

## What was rejected

- **Fixing the third-person pose to also work in first person.** There is no
  such pose: a stock in the shoulder is a stock at the camera, and the geometry
  that makes a rifle read well from outside is the geometry that ruins it from
  inside. Every shooter treats these as two poses; the reason is this one.
- **A separate viewmodel mesh and skeleton**, which is what a AAA FPS ships.
  It would remove the reach constraint above outright. It is also a second rig
  to pose, animate and keep in step with the first, and this kit's whole
  animation position is that there is one pose pipeline.

## Not done, and it is the half that stops a weapon poking through a wall

A **viewmodel FOV** and a **depth scale** — the weapon is placed in front of the
CAMERA and nothing yet keeps it in front of the WORLD. Current practice favours
a per-vertex scale in the material over a second render pass, and
`ViewDef.partMaterial` is the seam. First person also gets **no weapon inertia**
at all right now: the lag lives in `mountWeapon`, which the viewmodel
short-circuits — and first person is where inertia is most visible. See
[docs/weapon-hold.md](../weapon-hold.md).
