# 0048 — A parked vehicle sleeps

**Status: ACCEPTED** (2026-08-24). Engine: the MotorCap identical-write
latch (`world.ts`, persisted through snapshots). Content: the auto-hold's
creep floor and `parkAssembly` (`content/vehicles/kit.ts`), wired by the
trailer. Pinned by `site/test/vehicle-sleep.test.ts` end-to-end and
`vehicles.test.ts` (the car still starts, rides and drifts);
`motor-track.test.ts`'s round-trip is what shaped the persistence.

## The find

Chasing a live 15–30 fps report: at horde-300 the frame was sim-bound, and
inside the sim Rapier's step was 3.6 ms — with 269 of 300 zombies phantom
(ADR 0047). Bisecting an EMPTY field found the floor: **a parked, unmanned
truck cost ~1.05 ms/tick and the trailer another ~0.33, forever.** Three
independent wakers, each defeating the sleep the code already believed in
(the kit's comments promise "parked cars sleep to zero cost" twice):

1. **The motor wake fired on every re-assert.** Vehicle scripts re-assert
   suspension preload and steer center every tick (regime doctrine), and the
   `targetAngle` cap woke the joint's bodies on every nonzero target — so
   the suspension write alone kept the assembly hot.
2. **The auto-hold's impulse is a wake**, even at zero magnitude, and it
   fired every idle tick past the debounce.
3. **The trailer's 34-part weld lattice rings** at 1–6.5 cm/s indefinitely —
   below anything visible, above Rapier's sleep threshold. No script waker;
   the solver itself never lets it settle.

## The fixes

1. **Identical motor writes are silent.** The MotorCap latches the last
   values written per joint (velocity, targetAngle, trackRotation); an
   exact re-assert skips the wasm configure AND the wake. Any change writes
   and wakes exactly as before — the first throttle press still starts the
   car, which is what the wake exists for. The latch **rides the snapshot**
   (per-joint on `jointHandles`), because Rapier's snapshot preserves motor
   config bit-exactly (probed) — a resumed world with a dropped latch would
   fire one wake its uninterrupted twin never did, and the motor-track
   round-trip test caught precisely that divergence. Keyed by joint object
   otherwise: fresh joints, fresh latch, first write real.
   *Accepted edge:* a body that fell asleep physically jammed under an
   unchanged nonzero target stays asleep until the target moves.
2. **The hold only fires with creep to kill** (`HOLD_MIN_CREEP`, 2 cm/s).
3. **`parkAssembly`**: a settled, unhitched assembly is zeroed and slept by
   hand (the kill-floor's gesture), re-asserted on a slow clock; any real
   disturbance wakes it through Rapier and the park stands down. A
   deadzone on the suspension's compress/rebound pick was tried alongside
   and REVERTED — it broke the spring-stance and drift feel tests, and
   measurement showed it was never needed.

## Measured (same sitting, paired runs)

- Empty parked field: Rapier step **1.59 → 0.27 ms/tick**; awake set is the
  warehouse fans and the player's own doll, both by design.
- rest-300: 6.5–7.0 → **4.9–5.3 ms** (−25 %). rest-800: 11.48 → **9.05**
  (−21 %). crush-400 and driving: flat (13.27→13.06, 5.37→5.38).
- Cross-session numbers drifted +40 % machine-wide during this work — every
  claim above is from an adjacent stash pair, and the same-sitting rule is
  the reason the regression hunt didn't chase ghosts.
