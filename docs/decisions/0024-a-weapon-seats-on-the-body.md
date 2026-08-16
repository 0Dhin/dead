# 0024 — A weapon seats on the body, not on the capsule

**Status:** accepted, 2026-08-16
**Where:** `WieldSpec.mount` / `WieldMount` (`packages/engine/src/entity/def.ts`),
`RigRenderer.mountWeapon` + the lead-arm pass in
`packages/client/src/render/rig.ts`, `aimStanceOverlay`
(`packages/client/src/render/rig/overlays.ts`), and the rifle's own aim frame
(`content/weapons/rifle/entity.ts`)
**Pinned by:** `site/test/gun-mount.test.ts`
**Follows:** [0014](0014-the-drawn-gun-rides-the-drawn-hand.md) (the drawn gun
rides the drawn hand), [0007](0007-bodies-come-in-sizes.md) (every metre
belongs to a body)

## The problem

Everything a wielded weapon knows about the wielder is a constant offset from
the capsule centre, in the yaw frame. That is exactly right for a hip carry,
where the weapon hangs in space beside the body and nothing has to touch. It is
wrong for anything held *against* the body, and the shouldered rifle was wrong
in every way it could be. Measured through the live rifle and the live pawn rig,
aimed and standing:

| | measured | wanted |
|---|---|---|
| buttplate, body frame | `[0.17, 0.56, −0.005]` | on the front of the shoulder |
| …vs the chest's front face (z = −0.12) | **11.5 cm inside the chest** | touching |
| firing hand ← shoulder joint (arm = 0.58 m) | **0.20 m** → elbow at 154° | ~0.45 m, elbow ~80° |
| forend ← support shoulder | **1.30 × the arm** | inside it |
| off hand ← the forend it "grips" | **18 cm** | on the wood |
| shooting eye ← the sight line | **11–16 cm** | on it |
| drawn muzzle ← the look, crouch-walking | **41.9°** | on it |

Two of those deserve calling out. `WieldSpec.supportRest: 1` declared the ready
carry two-handed, and the *carry* honoured it — but nobody had measured the
**aimed** pose, where the off hand simply hung 18 cm away from a rifle it was
supposed to be holding. And the 42° crouch-walk break had been shipping
silently, because `fireShot` converges on the crosshair from the sim pin: the
bullets went exactly where the player asked while the weapon pointed at the sky.
Nothing that only a player can see was under test.

The common cause is one sentence: **the yaw frame cannot see the shoulder.** The
drawn shoulder bobs with the gait, leans with momentum, blades with the aim
stance, folds with the crouch, and — with an avatar bound — sits somewhere else
entirely (0.30 m at the chest on the stock VRM). A pocket authored against the
capsule misses by the sum of all of it, and ADR 0014 then faithfully glues the
weapon to whatever the arm managed, so the miss becomes weapon motion.

## The decision

A weapon declares the **seat** it wants, and the rig places it there:

```ts
mount: {
  butt: V3      // the weapon-local point that touches — a rifle's buttplate
  pocket: V3    // …and where it sits, in the wielder's CHEST frame
  blade?: number      // the torso twist the stance asks for
  weldPitch?: number  // …and how far the head comes down onto the comb
  weldRoll?: number
}
```

`mountWeapon` moves the weapon so `butt` lands on `pocket` transformed by the
**drawn chest matrix**, at the aim weight, before any grip or support solve
reads it. Being in the chest frame is the entire point: the seat now rides the
bob, the lean, the blade and the crouch fold for free, because those are all
things that happen to the chest.

One of the five is NOT free, and it should be said plainly: the chest here is
the **prim** chest. With a VRM bound, ADR 0014 rigidly remaps the drawn gun onto
the avatar's hand afterwards, so the plate lands wherever that hand does rather
than in the avatar's own shoulder. The mount still improves it — the prim pose
it starts from is now right — but closing the gap means the pocket riding
`avatarBones` the way the hand already does. The avatar is off by default in
this tree, so the debt sits with the rest of the VRM work.

The sim pin keeps everything ADR 0014 left it: the weapon's **orientation** end
to end (aim sway, recoil, the reload roll, the cant), its ballistics, its
replicated body. This decides where the thing *touches*, and nothing else.

### The blade is per-weapon, and its sign is the whole field

`aimStanceOverlay` used to blade the torso one fixed way — +0.3 rad, opening the
firing shoulder toward the target. For a pistol pushed out square that is right.
For a long gun it is backwards, and not as a matter of taste: it pushes the
**support** shoulder 6.5 cm further from a forend that was already out of reach.
Leading with the support shoulder instead moves that shoulder forward and the
pocket back — the swing is what turns an unreachable forend into a reachable
one. (Written at −0.7, which bought the reach and read as the rifle being
hugged across the chest; the shipped rifle is at −0.45 with the support hand
moved back to the magwell to pay for it. See the addendum.)

So the weapon names it. A weapon knows what stance it demands; the wielder does
not know what it is holding.

### The cheek weld

A rifle seated in the shoulder puts its sight line ~16 cm below a standing eye.
Real shooters close that at the neck, not by floating the rifle up under a level
eye, so `weldPitch`/`weldRoll` tip the head down and roll it onto the comb — and
the rifle pays its share as stock geometry: a raised comb, a heel that drops
away, and taller sights.

## What this cost elsewhere

Three clamps in the arm pass were correct for a free hand and wrong for a hand
holding a mounted weapon. Each was found by the buttplate lifting back out of
the pocket the mount had just put it in:

- **The midline guard** (`MIDLINE_HAND`, 0.05) — a bladed stance turns the chest
  40° off the target, which puts a rifle seated on the *right* shoulder LEFT of
  the *chest's* midline. Clamping there shoved the whole weapon 15 cm outboard.
  Relaxed by the mount weight to `MIDLINE_HAND_MOUNTED`.
- **The lead arm's inward roll bound** (−0.3 rad) — the same reach needs −0.62.
  Clamped, the chain stopped 15 cm short. The support arm has had its own wide
  bound (2.1) since ADR 0014, for the same reason in the other direction.
- **`solveTwoBone`'s approximate pitch/roll split** — worst exactly where a
  mounted weapon puts the lead hand, across the midline: 7 cm short. The lead
  arm now gets the one refinement pass the support arm already had.

All three are blended by the mount weight and multiply by an exact 1 when it is
zero, so an unmounted grip is byte-identical and the goldens did not move.

## What was rejected

- **Moving the sim pin to track the drawn shoulder** — S1, still. The sim must
  not read the view, and ADR 0014 already settled that the render side is where
  a drawn/streamed divergence belongs.
- **Publishing the blade as a shared sim↔render constant** so the sim pin could
  reproduce the seat exactly. The sim pin approximates it (the rifle applies its
  own `AIM_BLADE` to its yaw-frame anchor, so the two stay within a few cm and
  the pose reads sanely in isolation), but chasing exactness there means
  re-deriving the bob, the fold and the momentum lean in the determinism domain
  to place something nobody draws.
- **An elbow pole vector in `solveTwoBone`.** Deferred here, and shipped the
  same day once the pose was looked at — see the addendum.

## Not verified — and then it was

Headless measurement only, at the time of writing. Every number came from the
stage harness, and the cheek-weld amount, the cant and how much blade reads as
a stance rather than a contortion were called out as feel questions a test
cannot take. That turned out to be the important sentence in the document.

---

## Addendum, same day: what looking at it changed

Every invariant above passed and **the pose was still wrong**. Read in the
studio (`rifle hold`, first time any weapon could be staged there at all):

- the head **lolled off its neck** — 0.35 rad of cheek-weld roll is
  anatomically right and unreadable on a cube with two dot eyes. Cut to 0.07:
  the DOWN is what says "aiming", the roll is a garnish. General lesson for a
  stylised character — keep the component of a real pose that survives being
  reduced to rectangles.
- the 40° blade read as the rifle being **hugged diagonally across the chest**.
  It existed only to buy support-hand reach, so the reach was bought somewhere
  else instead: the off hand moved back to the **magwell**, which lands the
  same hand at 26° and gives the stance its shoulders back.
- and `eyeOffSight` **was not constraining anything**. It measures perpendicular
  distance to the *infinite line* through the sights, which a head floating a
  metre behind the weapon satisfies exactly. It needed `eyeBehindRearSight`
  beside it. When a number passes and the picture is wrong, suspect the number.

### The elbow pole shipped

Rejected above as polish; looking at it promoted it. A two-bone chain has a
whole CIRCLE of valid elbow positions and `roll = asin(x/d)` was picking one by
accident — which is fine for a hand reaching at something and useless for a
hand holding something, where the elbow is most of what the pose says.

`solveTwoBone` takes a **`swivel`**: rotate the target back by it about Y,
solve as normal, hand the angle out as the upper bone's own y-euler. The chain
lands on the same world point with the elbow swung around the axis. Zero — the
default — is bit for bit the solve that shipped before, and `blendAngle` only
writes the twist when a caller passes one, so nothing else in the rig moved.

Two findings from sweeping it. The firing elbow's arc runs from tucked at −1.0
to flared at +1.5 with its LOWEST point around +0.5, so "out" and "down" are
different swivels and the one that reads as a shooter is between them (0.9).
And a **near-straight limb has no swivel to spend** — the support arm at
0.85–0.96 of its length moved three centimetres across the entire sweep before
the rotated solve hit the roll clamp and started pulling the hand off the
weapon. Swivel is a knob for bent limbs.

### And the weapon got mass

A mounted weapon now lags the look and settles into it (`MOUNT_LAG_*`), by
easing a shadow of the replicated aim direction and rotating the weapon about
its own seat — so the stock stays in the shoulder and the muzzle trails, which
is what a pinned butt makes happen. Derived on every replica, nothing streamed.
Bounded by `gun-mount` from both sides: a still weapon sits exactly on its pin,
a turning one trails between 3° and 12°. The lower bound is the one that
matters — without it the suite would happily pin a gun welded to the camera.

The studio also caught the bug in it: the eased shadow ACCUMULATED past ±π
instead of wrapping, so a spinning character drove it to 4.7 rad and climbing,
and the single-wrap correction only survives while the two stay within one turn
of each other.

**What is still unlooked-at** is now written down where it belongs, in
[docs/weapon-hold.md](../weapon-hold.md), along with the loop that found all of
the above.
