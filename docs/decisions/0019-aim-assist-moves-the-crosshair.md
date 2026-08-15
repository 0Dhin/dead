# 0019 — Aim assist moves the crosshair, never the bullet

**Status:** accepted · 2026-08-15

## Context

A twin-stick player in a shooter is strictly worse off than a mouse player,
and no amount of deadzone, curve or sensitivity tuning closes that gap — those
make a stick *comfortable*, not *accurate*. Every shipped console shooter
answers it with aim assist. dead had none, and the gap was not on the backlog:
it had never been considered, so it read as "controller support is complete"
right up until somebody asked what a pad player could not do.

The feature is also the one place in the input layer where the standard
industry implementation is **wrong for this game**, which is why it gets an ADR
rather than a tuning constant.

## The three techniques, and the one we cannot have

| | What it does | Verdict |
|---|---|---|
| **Slowdown** (friction / sticky aim) | Look rate drops while the reticle is near a target | **Taken** |
| **Pull** (rotational magnetism) | Aim rotates toward the target, scaled by player stick input | **Taken** |
| **Adhesion** | Reticle tracks a moving target while the stick is at rest | Rejected — design |
| **Bullet magnetism** | Widen the hit test, or bend the shot, so a near-miss lands | **Rejected — three ways** |

**Bullet magnetism is the industry default and it is unavailable to us.**
[ADR 0014](0014-the-drawn-gun-rides-the-drawn-hand.md) is built on *"the
crosshair is truth; the weapon is theatre"* — ballistics fire along the
crosshair ray and the drawn gun is bent to match, not the other way round. A
fat hit cone inverts exactly that: you would hit something you were not
pointing at, and the crosshair would become the thing that lies. It is also
sim code, so it would enter the determinism domain, move the CONTENT stamp,
and have to be bit-identical on the hub — a third-party technique landing in
the one layer this repo protects hardest.

So the rule is: **everything moves the actual crosshair.** What you see remains
what you hit. Both accepted techniques do something the player could in
principle have done with their own thumb; neither changes what a shot does once
fired.

**Adhesion is rejected on design rather than architecture.** It is the one that
genuinely aims for you — with the stick at rest the reticle follows a body
across the screen. That is a different game from the one ADR 0014 describes,
and it is the technique players mean when they say aim assist feels like
cheating. Slowdown plus input-gated pull is the honest pair.

## It cannot desync, and that is structural

The same argument [ADR 0018](0018-bindings-are-client-side-and-contextual.md)
makes for rebinding. The assist shapes `yaw`/`pitch` on the local client
*before* `InputController.sample()` builds the frame, so what crosses the wire
is a look angle exactly as if the player had pushed the stick that far. The hub
replays the frame it is sent. Nothing in the sim can tell the difference, no
replica computes the assist, and `npm run check` reporting an unmoved CONTENT
stamp is the proof rather than the claim.

## The gate the feature lives on

**Pull is proportional to how hard the player is already pushing the stick.**
At rest it is exactly zero. This is the whole difference between an assist that
feels like an accurate stick and one that feels like a possessed camera, and it
is the property most likely to be lost in a later refactor — so it is a test,
in three places: the pure function, the class, and the resting-stick case
asserted against a target it *is* locked onto (so it cannot pass by being
inert).

The pull is also **proportional to the remaining error** rather than a fixed
rate. That is not a tuning choice: a fixed rate has to be tuned against `dt`
and oscillates around the target when a frame runs long — and a frame running
long is precisely what a horde does. Proportional makes overshoot
*unrepresentable*, and it produces the right curve for free (zero pull at the
cone edge, zero on target, a peak in between).

## Target selection is where dead differs from every other shooter

Normal shooters pick "the target nearest the crosshair" and stop. This game
puts **forty overlapping bodies inside the cone**, several within a fraction of
a degree of each other, re-sorting every frame as the crowd shuffles. Naive
selection hands the lock around every frame and the pull tears the reticle
between candidates — worse than no assist, and visible only in a crowd, which
is to say never while testing and always while playing.

Three answers, all of them shaped by the horde:

- **Hysteresis** (`STICKY`): the held target competes at a discount, so a rival
  must be meaningfully better to steal the lock.
- **A cone that is an angular SIZE rather than an angle.** The first ship used
  a flat ~7° half-angle, which sounds neutral and is quietly backwards: a
  body's angular size falls off with distance, so a fixed cone covers eight
  body-widths at 25 m and barely one at 4 m — most generous where it is least
  needed and tightest in the knife fight this game is mostly made of. It
  measured, in a hand, as *"it could be a little more helpful"*, which is what
  a too-tight cone feels like from the inside: nothing looks broken, you just
  keep missing. The cone is now `CONE_MARGIN` body-radii of angular slop
  (floored and capped): ~16° at 4 m, ~6° at 20 m.

  **That normalization turned out to be the crowd fix as well**, free.
  Candidates rank by `error / cone` rather than raw error, so a body 8°
  off-axis at 3 m beats one 3° off-axis at 25 m — the near one wins despite
  being further from the crosshair. Right twice over: it is the body you can
  actually see, and the one your bullet reaches first.
- **One raycast, for the winner only.** A ray per candidate is exactly the
  per-body wasm cost [docs/horde.md](../horde.md) spent two phases removing;
  re-introducing it on the render thread would be the same mistake facing the
  other way.

**A target is a def SHAPE, not a name** — `def.onHit !== undefined`, which is
the engine's own `BodyCap.hittable()` test. Anything a world makes shootable is
assisted for free and the framework never learns what a zombie is
([ADR 0010](0010-creature-lod-is-distance-not-capability.md) made the same move
for creature LOD). Bodies already ragdolling are skipped: `AnimState.RAGDOLL`
replicates, and without that filter the assist drags the reticle to the floor
mid-fight, which in a game where a kill leaves a body lying there for ten
seconds would be the most infuriating thing it could do.

## Consequences

- **Pad only.** A mouse has none of the problem this solves and assist under
  one is felt as the cursor sticking. The gate is structural — the assist is
  consulted inside the `pad.touched` branch — rather than a device check
  somebody could forget to write.
- **It exposed an older bug.** `sensScale` (the aim-down-sights tighten) was
  written every frame by the app and read only by the mousemove handler, so
  **ADS did nothing at all on a pad**. Same shape as the four settings that had
  a reader and no call site: a writer with only one of its two consumers, and
  nothing in a position to notice.
- **Three independent ways to be silent** — disabled, no weapon out, nothing in
  the cone — and on screen all three look like a stick that is hard to aim. The
  dev panel therefore reports what the assist is currently helping with, and
  `null` when it is helping with nothing.
- **The numbers are unheld.** Cone, friction depth, pull gain and stickiness
  are first guesses with stated shapes. They want a hand on a controller in a
  crowd, which is the only place the selection problem exists.
