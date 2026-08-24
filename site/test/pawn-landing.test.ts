import { describe, expect, it } from 'vitest'
import { pawnPoseClip } from '../../content/pawn/pose-clips.view'
import pawnViewDef from '../../content/pawn/view'

/**
 * THE PAWN'S LANDING — the REACTION pattern's first consumer.
 *
 * A landing rides its own physical envelope (`landT`/`landSev`), not a stride
 * and not a wall clock. The interesting failures are the ones that read as feel
 * problems and are really mapping bugs: a landing that plays at the clip's
 * authored mud-slow pace, a hop that carries its recovery into the next jump,
 * a reaction clip that quietly hijacks the walk's stride.
 */

type Angles = Record<string, Partial<{ x: number; y: number; z: number }>>
const angles = (): Angles => ({})

type Mode = 'ground' | 'air' | 'hover'
const ctx = (o: Partial<{ landT: number; landSev: number; mode: Mode; vy: number; speed: number }> = {}) => ({
  phase: 1.0, idleT: 0, runFrac: 0, speed: 1.0, mode: 'ground' as Mode, vy: 0,
  landT: 99, landSev: 0, id: 3, ...o,
})

const kneeAt = (landT: number, landSev = 1): number => {
  const t = angles()
  pawnPoseClip.apply(t, ctx({ landT, landSev }))
  return t.shinL?.x ?? 0
}

describe('the time warp — the game keeps its timing, the clip keeps its shape', () => {
  it('bottoms the absorb at the game\'s compress, not the clip\'s authored pace', () => {
    // The clip bottoms ~0.3 s in at its authored rate — five times the game's
    // 0.06 s. Played at face value a landing reads as mud; the map has to put
    // the deepest knee AT the compress point.
    const atTouch = Math.abs(kneeAt(0.001))
    const atDeep = Math.abs(kneeAt(0.06))
    const atLate = Math.abs(kneeAt(0.35))
    expect(atDeep, 'deepest at the compress point').toBeGreaterThan(atTouch)
    expect(atDeep, 'recovering after it').toBeGreaterThan(atLate)
    // …and the deep knee is a real crouch, not a wobble: the clip carries
    // −119° at its deepest and the map must reach well into it.
    expect(atDeep, 'a genuine absorb').toBeGreaterThan(0.8)
  })

  it('hands back smoothly and is silent after the window', () => {
    // The tail eases out (a pose releasing on a step is the failure), and past
    // compress+recover the clip contributes nothing at all.
    const nearEnd = Math.abs(kneeAt(0.44))
    expect(nearEnd, 'the tail is nearly handed back').toBeLessThan(0.35)
    const t = angles()
    pawnPoseClip.apply(t, ctx({ landT: 0.47, landSev: 1 }))
    expect(Object.keys(t).length, 'past the window: not a single bone written').toBe(0)
  })
})

describe('the gates', () => {
  it('never landed, too soft, or airborne again — all no-ops', () => {
    for (const c of [
      ctx(), // landT 99: a fresh body
      ctx({ landT: 0.1, landSev: 0.01 }), // a curb step below the read floor
      ctx({ landT: 0.1, landSev: 1, mode: 'air' }), // bunny-hop: airborne again
    ]) {
      const t = angles()
      pawnPoseClip.apply(t, c)
      expect(Object.keys(t).length).toBe(0)
    }
  })

  it('scales with severity — a hop reads lighter than a crash', () => {
    const soft = Math.abs(kneeAt(0.06, 0.15))
    const hard = Math.abs(kneeAt(0.06, 1))
    expect(hard).toBeGreaterThan(soft)
    expect(soft, 'a soft landing still reads a little').toBeGreaterThan(0.1)
  })
})

describe('the ascent and the fall', () => {
  const shinAt = (vy: number, speed = 0.5): number => {
    const t = angles()
    pawnPoseClip.apply(t, ctx({ mode: 'air', vy, speed }))
    return t.shinL?.x ?? 0
  }

  it('the legs play ONLY the push-off: crouch-flash, extension, then released', () => {
    // The anticipation beat is the launch instant itself — the clip's crouch
    // frame flashes as the body leaves the ground, the kick extends out of it,
    // and the legs hand to the procedural curve BEFORE the clip's deep tuck.
    // Riding the clip legs all the way to −131° meant an 80° unfold across the
    // apex handoff and a refold for the fall — the leg pump this replaces.
    const atLaunch = Math.abs(shinAt(5.5)) // the crouch flash
    const kick = Math.abs(shinAt(4.6)) // extending out of it
    expect(atLaunch, 'launch gathers — the anticipation').toBeGreaterThan(kick)
    const t = angles()
    pawnPoseClip.apply(t, ctx({ mode: 'air', vy: 2.0, speed: 0.5 }))
    expect(t.shinL, 'released to the procedural curve before the tuck').toBeUndefined()
  })

  it('the fall never touches the legs — the other half of the pump', () => {
    // The hold's knees measured barely apart from the procedural reach
    // (−0.5 vs −0.45 rad live), yet ramping them in and out added two more
    // micro-folds. The fall keeps the spine curl only.
    for (const vy of [-1.5, -2.5, -4]) {
      const t = angles()
      pawnPoseClip.apply(t, ctx({ mode: 'air', vy, speed: 0.5 }))
      expect(t.shinL, `legs procedural at vy=${vy}`).toBeUndefined()
      expect(t.thighL, `legs procedural at vy=${vy}`).toBeUndefined()
    }
  })

  it('hands the APEX to the procedural tuck — both clips near-silent at vy 0', () => {
    // The apex hang (the sim's own APEX_HANG beat) is the good part of
    // airTargets, and fading both clips through it is also what makes the
    // ascent→fall handover continuous without the clips agreeing at the seam.
    for (const vy of [0.3, 0, -0.3]) {
      const t = angles()
      pawnPoseClip.apply(t, ctx({ mode: 'air', vy }))
      // Per-bone max, not a sum over 14 bones — a sum scales with the skeleton
      // and calls a 6% blend loud.
      const worst = Math.max(0, ...Object.values(t).map((e) => Math.abs(e.x ?? 0)))
      expect(worst, `near-silent at vy=${vy}`).toBeLessThan(0.16)
    }
  })



  it('legs yield to the stride leap; the spine curl stays — the forward jump', () => {
    // airTargets poses a moving jump ALONG THE TRAVEL DIRECTION (a strafe jump
    // reads as a sideways vault), so the clip's symmetric LEGS fade with
    // ground speed. The SPINE gather is direction-agnostic and is exactly what
    // a running jump can take without losing that read — the bank holds no
    // real run-leap clip, so this is the forward jump's share of the authored
    // effort.
    const standing = Math.abs(shinAt(4, 0.5))
    expect(standing).toBeGreaterThan(0.5)
    const t = angles()
    pawnPoseClip.apply(t, ctx({ mode: 'air', vy: 4, speed: 4.0 }))
    expect(t.shinL, 'sprint legs stay procedural').toBeUndefined()
    expect(Math.abs(t.chest?.x ?? 0), 'the takeoff curl still reads at a sprint').toBeGreaterThan(0.05)
  })

  it('arms are TEMPERED, never clip-driven — the flap, pinned', () => {
    // Two invariants replace "untouched". First: the arm result depends only
    // on what the procedural pose wrote, never on vy — a clip's sample moves
    // with vy, so identical results across vy prove no clip arm content leaks
    // through. Second: the temper is a fixed lerp toward a constant, which
    // preserves order — a monotone curve stays monotone, so the flap (four
    // direction reversals per jump, measured) cannot come back.
    const temper = (seed: number, vy: number): number => {
      const t = angles()
      t.armL = { x: seed }
      pawnPoseClip.apply(t, ctx({ mode: 'air', vy, speed: 0.5 }))
      return t.armL.x!
    }
    const across = [5.4, 3, 1, 0.2, -0.5, -2, -4].map((vy) => temper(-0.9, vy))
    expect(new Set(across.map((v) => v.toFixed(6))).size, 'independent of vy').toBe(1)
    // Toward the mild raise, from both sides — the "arms too far back" fix.
    expect(temper(-1.3, 3), 'a deep backswing is pulled forward').toBeGreaterThan(-1.3)
    expect(temper(-0.1, 3), 'an idle-ish arm is pulled back toward ready').toBeLessThan(-0.1)
    // Order preserved ⇒ monotone curves stay monotone.
    expect(temper(-1.3, 3)).toBeLessThan(temper(-0.5, 3))
    // Forearms and untouched bones stay untouched.
    const t = angles()
    t.foreArmR = { x: 0.5 }
    pawnPoseClip.apply(t, ctx({ mode: 'air', vy: 3, speed: 0.5 }))
    expect(t.foreArmR.x).toBe(0.5)
  })

  it('a hover gets nothing at all — it owns its own pose', () => {
    const t = angles()
    pawnPoseClip.apply(t, ctx({ mode: 'hover', vy: 0.2 }))
    expect(Object.keys(t).length).toBe(0)
  })
})

describe('what it must not touch', () => {
  it('declares NO stride — a reaction clip must not hijack locomotion', () => {
    // The rig only overrides its procedural stride when a poseClip declares
    // one. The pawn's landing declaring a stride would change how far the walk
    // covers per gait cycle — a locomotion change smuggled in by a reaction.
    expect(pawnPoseClip.stride).toBeUndefined()
  })

  it('blends OVER the procedural pose rather than replacing it', () => {
    // Authority tops out at 0.85 so the procedural catch reads through — and
    // the seeded value must still be in the blend, not wiped.
    // Measured by INFLUENCE: two different seeds must land a seed-share apart,
    // which is what a lerp at authority w produces and a wipe produces not.
    const run = (seed: number): number => {
      const t = angles()
      t.shinL = { x: seed }
      pawnPoseClip.apply(t, ctx({ landT: 0.06, landSev: 1 }))
      return t.shinL.x!
    }
    const gap = run(1) - run(0)
    expect(gap, 'the seed reads through at 1 − authority').toBeGreaterThan(0.1)
    expect(gap, '…and the clip still takes most of it').toBeLessThan(0.4)
  })

  it('is wired into the shipped pawn, at content altitude', () => {
    // The goldens pin `pawnView()`'s own pipeline; content's poseClip rides on
    // top and is outside all three suites — same pattern as the zombie's walk.
    expect(pawnViewDef.rig?.poseClip).toBe(pawnPoseClip)
  })
})
