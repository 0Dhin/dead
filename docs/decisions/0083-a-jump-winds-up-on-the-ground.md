# 0083 — A jump winds up on the ground

**Status:** accepted, 2026-08-31 (branch `dhin`)
**Extends** [0082](0082-the-air-belongs-to-the-clips.md) (the authored air
legs) with the beat that was still missing, and adds `AnimState.WIND`
(the same free-u8-slot argument as FALL's 7 and FLY's 6).

**Where:** `AnimState.WIND` (`engine/src/entity/def.ts`),
`PlayerState.jumpWind` + `PawnTuning.JUMP_WIND_TICKS` + the liftoff split
(`packages/body`), `PoseClipCtx.mode: 'wind'` (`client`), the grounded gather
+ the kick entry + the calmer arm temper (`content/pawn/pose-clips.view.ts`).

**Pinned by:** `site/test/pawn-landing.test.ts` (the kick-to-tuck ordering,
the grounded gather, the landing lane standing down for a bunny-hop wind),
`packages/body/test/golden-parity.test.ts` (wind neutralised at
`JUMP_WIND_TICKS: 0`, the `AUTO_PICKUP_RANGE: 0` clause a second time).

## The problem

Reported after ADR 0082: *"it's almost like we are pumping our legs wrong —
our legs should be pumping us off the ground"*, and the upper body/arms read
awkward.

The legs-wrong diagnosis is exact. The sim applied jump velocity on the press,
so the anticipation crouch could only ever play AIRBORNE — the old comment
said so in as many words ("the sim applies jump velocity instantly so the
anticipation can never play"). A body that leaves the ground and THEN crouches
is pumping its legs the wrong way round, literally. No amount of pose tuning
fixes a beat that happens on the wrong side of the liftoff.

## The decision

**Press → gather → liftoff.** A jump WINDS UP for `JUMP_WIND_TICKS` (4 ticks,
67 ms) on the ground before the velocity lands. Platformers spend 3–5 frames
here; it is the price of the push-off reading as one, and it is a tunable —
`0` restores the instant jump, and is what the parity suite runs.

- **The press commits.** Buffer and coyote are spent at the press; the count
  runs down even if the ground disappears mid-wind (a ledge walked off) — a
  jump that silently vanished because the gather outlived the floor would
  read as an eaten input. `rideVel` is read at LIFTOFF, so a rising
  platform's lift is the platform's lift at the moment that matters.
- **The gather is drawn by machinery that already exists.** The sim publishes
  `AnimState.WIND` and borrows the CROUCH flag for the window: the rig's
  crouch fold sinks the hips with the feet still planted (a real push-off,
  via the fold + foot IK), and both are replicated, so a remote pawn gathers
  too. Content adds what the fold cannot — `jumpStart` p0's spine curl and
  the arm swing-back that loads the throw — with `legW: 0`, because absolute
  clip legs would drag the planted feet through the floor.
- **The airborne arc enters at the KICK** (`ASCENT_CLIP_P0` 0 → 0.09):
  extended legs at the instant of liftoff, which is what a body that was just
  launched by its own legs looks like. Entering at the crouch would crouch a
  second time, in the air — the reported defect verbatim.
- **The landing lane stands down during a wind.** A buffered bunny-hop press
  starts winding while `landT` is still hot, and drawing both gathers doubled
  the crouch.

**The arms**, separately: the procedural throw swept them to −57° behind even
after the old temper, which read as awkward against the new symmetric tuck.
`ARM_SOFTEN` 0.4 → 0.65 and `ARM_AIR_X` −0.45 → −0.35 — still a scaled
monotone curve toward a constant, so the no-flap guarantee holds.

### The charge variant, deliberately not taken

"Charge up the pump to jump full height" was floated. Not built, for a reason
worth recording: max jump height is load-bearing (the ledge-catch window, the
vault and hang engagements, the parkour suites all assume the current apex),
and the existing hold-for-height mechanic already differentiates tap from
hold. A charge that gated FULL height behind a longer crouch would change the
movement meta, not just the look — that is the owner's call to make on feel,
and PLAN carries it as an open option rather than this ADR smuggling it in.

## The traps hit

- `JUMP_WIND_TICKS: 0` first meant "a wind of zero pending" — a jump that
  never fires. Zero is special-cased to liftoff on the press tick.
- Golden parity failed on 'jump arc' AND 'wallrun R' (it jumps onto the
  wall). The suite's own contract names the cure: neutralise the behaviour
  delta in one tuning line so the POSE pipeline stays compared tick-for-tick
  — the `AUTO_PICKUP_RANGE: 0` clause, exercised a second time.

## Watched

Studio, `?scenario=jump arc&t=N`: t154 the body is grounded and dipped at the
end of the wind; t157 it is off the ground with legs extended down-back — the
kick; t167 a gathered apex with calm guard arms. The pump arc is on screen:
run → dip → kick → tuck → reach → land.

**Not watched: the 67 ms in a real hand.** The wind is input latency on every
jump, chosen deliberately; if it reads laggy the knob is one number.


---

## Addendum (2026-08-31) — the arms went to the clips' own numbers

The −0.35 temper target above was superseded the same day, and by measurement
rather than taste. Asked for arms "more bent, in front, more spread", the
baked table was probed for what the AUTHORED hold actually does:
`jumpLoop@0.3` puts the arms at x ≈ 0 (neither behind nor forward), spread to
z −1.24/+1.31, with elbows bent 0.34/0.61 — the balancing spread, and the
opposite of the procedural throw's x −1.35 / z ∓0.12 diver's sweep.

Playing clip arms directly stays banned (the four-reversal flap). The measured
hold is encoded as temper CONSTANTS instead — `ARM_AIR_X` −0.05, `ARM_AIR_Z`
±1.05, `FOREARM_AIR_X` 0.5, at the same 0.65 fraction across all three
channels — so the procedural curve still owns the motion and the clip owns the
destination. Monotone-toward-a-constant, so the no-flap guarantee survives.

The forearm temper took the dive probe's private bone
(`site/test/pawn-landing.test.ts` read the dive as forearm influence). The
probe now reads the authority DELTA from the vy −6 baseline: the temper and
the dive compose multiplicatively, so the delta is (1−k)·d — still exactly
proportional to the dive's weight × brace, and the ratio tests cancel the
(1−k) verbatim.
