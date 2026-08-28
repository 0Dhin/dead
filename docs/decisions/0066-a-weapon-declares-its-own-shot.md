# 0066 — A weapon declares its own shot

**Status:** accepted, 2026-08-27
**Where:** `ViewDef.shot` (`client/def.ts`), `WieldSpec.fireAction`
(`engine/entity/def.ts`), `ShotFX.shot(spec)` + the muzzle light
(`client/render/fx.ts`), `CameraJuice.firePunch` (`client/render/camera.ts`),
`Rumble.shot(now, effect)` (`client/input/rumble.ts`), the local/remote shot
blocks + the kill watch (`client/createApp.ts`), the fire-action recoil edge
(`client/render/rig.ts`), `HudState.spread`/`dealt` (`client/api.ts`),
`WeaponStateView.spread`/`shotRef` (`client/pawn-state.ts`), and the content
that speaks through all of it: the guns' `spread`/`shotRef` publication +
`fireAction` declarations, and the crosshair's live brackets + `DealtMarker`
(`content/ui/hud/crosshair.view.ts`).
**Pinned by:** `site/test/shot-feedback.test.ts` (declarations, per-tick
spread honesty, shotRef); the goldens moved **zero bytes** — every render
addition is invisible to `sampleBones`, and the sim edits draw no new rng.

## The problem

The shot's feedback was the one place this otherwise rigorously seam-ed
codebase hardcoded content in the framework. `createApp.ts` owned one block
that flashed, traced, kicked (`addLook(±0.003, 0.017)`), and rumbled every
gun **identically** — the .50AE and the carbine were the same event on
screen, in the hand, and in the pad. Meanwhile `docs/combat-feel.md`'s whole
Part 1 backlog (muzzle light, per-weapon camera, hitmarker, honest bloom)
collided with that block: each item meant another framework edit, forever.

Three adjacent facts made it worse:

- **A teammate's gun did not kick.** The rig's recoil read the holder's
  script `shotTick`, which never rides the wire.
- **A teammate's reload drew a tracer.** The remote-shot scanner treated
  *every* action-seq bump on a wieldable as a shot, because no framework file
  could know which per-def id meant FIRE.
- **Dealing damage had zero feedback.** `shotHit` was computed every shot and
  thrown away before the HUD; the crosshair's spread was a per-state
  constant while the real deterministic cone sat unread in sim state.

## The decision

**A weapon announces a shot; the weapon also declares what a shot looks,
sounds through the pad, and feels like.** Framework renders; content speaks.
Four small seams, all the same shape as `audio`/`lamps`/`reloadFlag`:

1. **`ViewDef.shot` (ShotSpec)** — flash size/tint, muzzle light, camera
   kick (pitch / yaw jitter / FOV punch), rumble. Absent fields keep the
   pre-seam constants, so a def that declares nothing renders as before.
2. **`WieldSpec.fireAction`** — the weapon names its `ACTION_FIRE`
   (`reloadFlag`'s exact shape). The rig's recoil now edge-detects the
   *replicated* action lane when it is declared — a teammate's gun kicks,
   the holder's timing is bit-identical (both edges land the same sim tick)
   — and the remote scanner ignores bumps that aren't the fire value.
3. **Per-tick spread publication** — each gun computes its cone every tick
   into `st.spread` and fires with that same value, so the crosshair blooms
   with the truth and shot-vs-reticle cannot disagree. No rng moves: the
   draw still happens only inside `fireShot`, only when `cone > 0`.
4. **The dealing-side handoff** — `HudState.dealt` pulses `'hit'` on a local
   flesh hit and `'kill'` when a **kill watch** sees a target that was alive
   at the shot reach 0 health (or despawn) inside a short window. The watch
   exists because a hit op is fire-and-forget (ADR 0037): nothing ever
   answers the shooter, so the shooter's HUD learns of the kill by watching
   the entity it hit (`st.shotRef`, recorded from the shot ray).

## Consequences

- A new gun's entire feedback identity is data in its own folder: sim
  numbers in `entity.ts`, chord numbers in `view.ts`. No framework edits.
- The kill confirm is render-side inference, deliberately: sub-window
  ambiguity (another shooter's round landing inside our watch) awards a
  cosmetic marker, never damage — acceptable for a HUD beat, and solo (the
  shipped mode, ADR 0053) it is exact.
- Hitstop stays rejected (combat-feel.md): the kill-confirm chord is its
  substitute, and this ADR builds the chord's UI half.
- The FOV punch rides `CameraJuice`'s existing fast-in/slow-out spring, so
  full-auto stacks toward a sustained widen rather than strobing — and aim
  is orientation-based, so no punch can move the crosshair.
- **None of this has been seen on real hardware yet.** Every number in the
  guns' `shot` blocks is a reasoned first pass and says so; the studio loop
  (weapon-hold.md) is the acceptance test, not this ADR.

## Addendum (same day): the learnable pattern lives on the camera

`ShotSpec.kick.pattern` — a `[pitch, yaw]` sequence the camera walks per
consecutive shot of a burst (index reset after a 350 ms pause or a weapon
swap), replacing the pitch+jitter pair when declared. The rifle declares a
12-step path: four rounds of hard climb, a drift right, a pull back left, a
settled S the tail clamps on.

Deliberately CAMERA-side, not sim-side. Counter-Strike's pattern displaces
the bullets; ours may not — ADR 0014 makes the crosshair the truth, and ADR
0019 refused bullet magnetism for exactly that reason. Displacing the view
instead keeps the promise both ways: bullets go where the crosshair points,
and the pattern is still learnable because it is the crosshair the pattern
moves — the player's counter-drag is aim, not memory of a lie. Render-only,
so the goldens and the CONTENT stamp never saw it.

Beside it, the first-person viewmodel got its missing inertia (`VM_*`,
`rig/tuning.ts`): turn-rate lag + counter-rotation, a speed-driven figure-8
bob, ADS calming most of it — computed once per frame in the driver because
`viewmodelWeapon` runs twice (lead + support passes) and easing there would
double-integrate. Third person already had its inertia (`MOUNT_LAG_*`).
Still owed from ADR 0025's list: viewmodel FOV/depth scale (the wall-clip
fix) — it needs the static composition to learn a scale, and eyes.

Later the same day the dealing chord got its sound half: `ShotSpec.confirm` —
per-weapon hit/kill one-shots played FLAT on the listener (feedback for the
shooter's ear, not an event in the world, hence not a positional emitter),
pulsing off the same `HudState.dealt` edge the marker draws from so ear and
eye cannot disagree. The combat pistol's long-orphaned `SFXHit.mp3` is its
first customer (ASSETS.md's "no hit-audio lane" note retires). Buffers warm
at startup — a lane that loads on first use makes the first kill of every
session the silent one.
