# 0034 — A local teleport snaps the render window

**Status:** accepted, 2026-08-17. Branch `dev`. Four lines in `world.ts`'s
post-step sync, pinned by `packages/engine/test/teleport-snap.test.ts`.

## Context

A live report: *"we are seeing floating limbs in the air very very briefly
— they might be arms — something flickering in and out that looks out of
place."*

`sampleBodyPose` (`client/src/render/pools.ts`) is the ONE interpolation
convention the instanced pools and the rig share, and it is a raw `prev →
curr` lerp. That window is a **claim that the body travelled between those two
points during the tick.** A script that *sets* a transform makes the claim
false: nothing moved, a value was assigned — but the renderer still sweeps the
body along the segment, drawing it strung out across the gap for that tick's
frames.

The engine already knows this. `PART_SNAP_M` (= 1 m) exists with the comment:

> A puppet PART whose own prev→curr segment exceeds this snapped, never
> interpolated … the hub-side relays this exists to catch (**dollCrash's
> stale-doll re-lay, the get-up SNAP**) move parts metres.

It names the exact call sites. But it was only ever applied inside
`applyEntityState` — the **puppet** lane, for bodies driven by someone else's
stream. Every LOCAL placement went on sweeping, and **solo has no puppets at
all**, so solo had no guard whatsoever.

The scripts that place doll parts do it constantly: `layoutDoll` (the pin's
`SNAP_DIST` re-lay, `dollCrash`'s relay, `exitRag`'s), `dollRespawn`, the
get-up's pins.

**Measured**, six zombies and a player in a running fight, 2600 ticks,
counting every tick a doll part's own segment exceeded 0.35 m and weighting it
by the blend factor the rig would actually draw it at:

| | before | after |
|---|---|---|
| drawn limb sweeps, upright regime | **167** | **18** |
| worst drawn sweep | **18.80 m** (`foreArmL`) | **0.28 m** (`armL`) |
| of which are teleports rather than motion | most | **none** |

The dominant source is **the doll LOD's wake**. A hibernating doll parks its
parts where they slept (`driveDoll`'s hibernate branch returns before the pin)
while the capsule keeps walking — tens of metres for a zombie crossing the
map. When it wakes inside `wakeDist`, the pin's `SNAP_DIST` check re-lays the
whole doll in one tick, and the renderer draws thirteen parts crossing that
whole distance.

**It reads as arms because of the tone blend.** The rig lerps each bone toward
its doll part by `f = 1 − tone`. A walking zombie holds `SLACK_ARMS = 0.55`
permanently, so its arms sit at `f = 0.45` at all times, while spine, legs and
head are at tone 1 (`f = 0`) and draw nothing. Only the arms are listening
when the teleport happens — hence "they might be arms", and hence one tick
(~16 ms) of it, which is exactly "very very briefly".

## Decision

**Snap the render window on any body whose own one-tick segment exceeds
`PART_SNAP_M`** — the same constant, the same rule, in the post-step sync
where `prev`/`curr` are maintained:

```ts
if (jx * jx + jy * jy + jz * jz > PART_SNAP_M * PART_SNAP_M) {
  rec.prevPos = rec.currPos          // (component-wise)
  rec.prevRot = rec.currRot
}
```

`prev == curr` means every `alpha` samples the same point: the body is drawn
at where it *is*, for the whole tick, instead of somewhere it never was.

**Why a distance gate and not a "was placed" flag.** The doll pin calls
`setPosition` on the pelvis *every single tick* — that is how the standing
doll rides its carrier. A flag set by `setPosition` would snap that too and
cost the whole doll its interpolation, juddering every body at tick rate
against the frame rate. The gate is what separates "was carried a centimetre"
from "was put somewhere else", and it is the distinction `PART_SNAP_M` was
already drawing.

**Why 1 m, and where it is imperfect.** 1 m in one tick is 60 m/s (216 km/h).
No *body* travels that here — not a pawn, not the truck, and bullets are
hitscan with no body at all. `teleport-snap.test.ts` pins both halves: a 40 m
placement leaves no window, and an ordinary 6 m/s shove keeps its window
intact.

But a LIMB is not a body. Measured on a deliberately violent scenario — two
zombies dropped from 40 and 60 m, one slammed sideways at the truck's 21 m/s —
with the gate disabled so everything is visible:

| one-tick jumps over 1 m | count | worst |
|---|---|---|
| teleports (correctly snapped) | 30 | 3.74 m |
| **honest motion (wrongly snapped)** | **16** | **1.45 m** (`foreArmR`) |

So the gate does misfire, on whipping extremities of ballistic bodies. The
cost is one tick of lost smoothing on a limb already moving 60–87 m/s, which
is not a visible artifact — against 167 sweeps up to 18.8 m that were. Taken
knowingly, not by accident.

**This is the same misfire that was open against `PART_SNAP_M`'s
other call site**, where it is worse: on the 20 Hz puppet lane, 1 m per 50 ms
sample is only 20 m/s, which a truck-launched body clears easily and
routinely — hence "strobes ballistic ragdolls". That item's prescribed fix is
to classify on the part's motion **relative to the root** (a limb the script
re-laid moves while its root does not; a flying body moves *with* its root),
and that fix is correct for THIS lane too. It should be done once, for both
call sites, rather than growing a second heuristic here — which is why this
ADR deliberately does not invent one.

> **Done, 2026-08-18.** Exactly that: `PART_SNAP_M` is judged relative to the
> root on both call sites, and the gate scales with the body
> ([ADR 0007](0007-bodies-come-in-sizes.md)'s `heightFactor`), so a giant's
> limbs stop reading as teleports for being big. Four cases in
> `teleport-snap.test.ts`, each verified against the old classifier.

## Consequences

- **Render-only.** `prevPos`/`currPos`/`prevRot`/`currRot` are the render
  interpolation buffer: `world.hash()` reads Rapier directly (`world.ts`
  `hash()`), and the state lane encodes live transforms, so nothing here is
  hashed, streamed, or replicated. A test asserts it.
- In the determinism domain's file closure, so the CONTENT stamp moves.
- The goldens are untouched — nothing in `scenarios.ts` places a body more
  than a metre in a tick.
- Cost is three subtractions and a compare per moving body per tick, on a loop
  that already reads the transform.

## What this does NOT fix

Two things the same instrumentation surfaced, both left alone deliberately:

- **18 sub-metre relays survive** in the upright regime, worst 0.28 m drawn.
  They are under the gate by construction. A 28 cm arm hitch is well below the
  reported artifact and lowering `PART_SNAP_M` to chase it would start eating
  honest fast motion.
- **Corpse limbs still move up to ~0.9 m in a tick** (≈54 m/s) once bodies
  pile on each other — real motion with the velocity to match, so it
  interpolates correctly and is not this bug. It is the same family as
  [ADR 0033](0033-a-headshot-death-may-not-go-to-zero-tone.md)'s solver pop,
  surviving at a smaller scale in the multi-corpse case that ADR's
  single-body sweep never exercised. Worth its own look.

## Addendum, 2026-08-18 — the classifier is root-relative now

This ADR shipped `PART_SNAP_M` as an ABSOLUTE per-part length and said so
knowingly: *"16 honest ballistic jumps over the gate, worst 1.45 m … the cost
is one tick of smoothing on a limb already doing 87 m/s."* It also asked that
the fix, when it came, land on **both** call sites as one change rather than
growing a second heuristic. It has, and it did.

**What changed.** A part is judged on its segment RELATIVE to its root's, not
on its own length. A limb the hub re-laid moves while its root does not; a
body in flight moves WITH its root. The residual separates them; an absolute
length cannot. Both lanes now read the same way:

| Lane | Root test | Part test |
|---|---|---|
| Puppet (`deriveRemoteState`) | `teleport`, > 2 m root jump per sample | residual > `PART_SNAP_M × heightFactor` |
| Local (post-step sync) | root's own absolute jump > the same gate | same residual test |

**And the gate scales with the body** (ADR 0007). It is metres on a character,
so `partSnapDist2` multiplies by `heightFactor` — a giant's limbs sweep
proportionally further per sample and must not read as teleports for being
big. Every factor is exactly 1 on the canonical body, so a default character
is untouched and the goldens cannot move.

**Where the win actually lands, because the two lanes differ.** The puppet
lane gains the most: its root bound is 2 m per 50 ms sample and a ballistic
body at ~21 m/s stays under it, so the residual now saves every limb that the
absolute form was snapping — remote ragdolls interpolate again. The local lane
gains less, and this is worth writing down so nobody re-derives it: at 60 Hz a
body flying fast enough for its LIMBS to clear the gate usually has a ROOT
over it too, and a root teleport still condemns the whole assembly (it must —
otherwise a placed body's limbs, whose residual is ~zero, would sweep the
entire distance). What the local lane gains is the narrower case of a part
outrunning its own root, plus the body scaling. ADR 0034's accepted cost
survives, unchanged and still accepted.

**Structure.** Local-lane classification moved out of the per-body loop into
`classifySnaps`, because the residual needs the root's window to be current
and that depends on `bodies` iteration order. The hot loop now does one
compare against `PART_SNAP_MIN_SQ` — the smallest gate any body size can ask
for — and only bodies that clear it are judged. The candidate list is reused,
not reallocated. The verdict is order-independent: a root that already snapped
reports a zero window, so a limb judged after it measures its full jump as the
residual, and that jump already cleared the gate.

**Pinned by** four cases in `teleport-snap.test.ts`, each verified to FAIL
against the absolute classifier: a limb outrunning its root keeps its window,
a re-laid limb under a still root still snaps, a placed root takes its whole
assembly, and the gate scales with the morph. The determinism canary and the
goldens are unmoved; the CONTENT stamp is not (sim-domain sources changed).

**Not watched on hardware.** Same standing caveat as the original: this is a
render-window change, and whether it reads is a thing for eyes.
