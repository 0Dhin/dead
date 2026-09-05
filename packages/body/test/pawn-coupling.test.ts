import { describe, expect, it } from 'vitest'
import { DT } from '@schizo/engine'
import { DEFAULT_PAWN_TUNING, pawnAppOptions } from '../src/index'
import { CLIMB_HANG, CLIMB_IN, CROUCH_DROP, VAULT_DUR } from '../../client/src/render/rig/tuning'

const { CAPSULE_HEIGHT, CROUCH_HEIGHT, HANG_DROP, MANTLE_IN, VAULT_TICKS } = DEFAULT_PAWN_TUNING
// The eye heights (and capsule halves) became PawnOptions params in the M2
// port — the pawn machinery supplies them via pawnAppOptions, so the coupling
// is asserted through that surface (what the client actually consumes).
const opts = pawnAppOptions(DEFAULT_PAWN_TUNING)

/**
 * Cross-layer constant couplings that today are held only by "keep in sync"
 * comments (pawn tuning.ts ↔ rig/tuning.ts). The sim OWNS the geometry; the rig
 * mirrors it so a hang looks like the pinned body, a vault pose spans the
 * scripted curve, and a crouched pelvis drops by exactly what the collider
 * sinks + the extra fold. A silent drift here decouples the pose from the
 * physics — this test turns those prose comments into a build failure.
 *
 * NOTE these are DIFFERENT tuning.ts files: the pawn's (`@schizo/body`
 * src/tuning.ts, the determinism domain) and the rig's (client
 * render/rig/tuning.ts, render-only). The relationship is the contract.
 */
describe('pawn ↔ rig constant coupling', () => {
  it('the hang pose sits the body where the pin drops it (HANG_DROP = CLIMB_HANG)', () => {
    // rig/tuning.ts: "CLIMB_HANG mirrors the pawn tuning's HANG_DROP".
    expect(HANG_DROP).toBe(CLIMB_HANG)
  })

  it('the mantle stands up over the walk the sim lands it with (MANTLE_IN = CLIMB_IN)', () => {
    // ADR 0112: the climb's stand-up unfolds over the hips' walk in, and the
    // rig measures that walk against the distance the sim lands the body at.
    expect(MANTLE_IN).toBe(CLIMB_IN)
  })

  it('the vault pose spans the scripted vault curve (VAULT_TICKS·DT ≈ VAULT_DUR)', () => {
    // rig/tuning.ts: "keep it ≈ the pawn's VAULT_TICKS·DT so the pose
    // spans the whole vault". Both resolve to 0.5s — assert exactly.
    expect(Math.abs(VAULT_TICKS * DT - VAULT_DUR)).toBeLessThan(1e-9)
  })

  it('the crouched pelvis drops by the collider sink PLUS the rig fold (~0.38m)', () => {
    // The body CENTER sinks by (CAPSULE_HEIGHT − CROUCH_HEIGHT)/2 with the
    // crouch collider; the rig folds CROUCH_DROP MORE at the pelvis. The eye
    // offset reduction (EYE_HEIGHT − EYE_HEIGHT_CROUCHED) tracks that same
    // extra fold so the eye lands at the collapsed height — that coupling is
    // the one both layers must agree on.
    const centerSink = (CAPSULE_HEIGHT - CROUCH_HEIGHT) / 2 // ~0.275m
    const eyeOffsetDrop = opts.eyeHeight - opts.eyeHeightCrouched // 0.105m — the extra eye dip
    // The pawn's eye-offset reduction equals the rig's extra pelvis fold…
    expect(Math.abs(eyeOffsetDrop - CROUCH_DROP)).toBeLessThan(1e-9)
    // …and the documented total pelvis drop lands near ~0.38m.
    expect(Math.abs(centerSink + CROUCH_DROP - 0.38)).toBeLessThan(0.01)
  })

  it('pawnAppOptions hands the client exactly the tuning values (eye heights, capsule halves)', () => {
    // The M2 driver params must be the SAME numbers the sim def is built from
    // — pawnAppOptions is the one bridge, so pin it against the tuning.
    expect(opts.eyeHeight).toBe(DEFAULT_PAWN_TUNING.EYE_HEIGHT)
    expect(opts.eyeHeightCrouched).toBe(DEFAULT_PAWN_TUNING.EYE_HEIGHT_CROUCHED)
    expect(opts.capsuleHalf).toBe(CAPSULE_HEIGHT / 2)
    expect(opts.capsuleHalfCrouched).toBe(CROUCH_HEIGHT / 2)
  })
})
