import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Buttons, Registry, bodyIdOf, neutralInput } from '@schizo/engine'
import { buildStage, type Scenario } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'
import { pawnPoseClip } from '../../content/pawn/pose-clips.view'
import pawnViewDef from '../../content/pawn/view'
import type { PoseClipCtx } from '@schizo/client/def'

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

/** Typed as the real `PoseClipCtx` rather than re-listing its fields: a field
 *  added to the contract then fails HERE, once, instead of at every call. */
const ctx = (o: Partial<PoseClipCtx> = {}): PoseClipCtx => ({
  // speed 0 by default: these are LANDING tests, and a landing is a body
  // arriving rather than travelling. The pawn's locomotion clips
  // (`gait-clips.view.ts`) write over a moving body, so a test that means to
  // isolate the landing lane has to say it is standing — the ones that are
  // about movement pass their own speed.
  phase: 1.0, idleT: 0, runFrac: 0, speed: 0, fwdFrac: 1, latFrac: 0, crouch: 0, stagger: 0, wield: 0, aim: 0, mount: 0, point: 0, groundDist: 1, mode: 'ground', vy: 0, accel: 0, accelY: 0,
  reload: 0, reloadT: 99, swing: 0, swingT: 99, melee: 0, stance: 0,
  landT: 99, landSev: 0, id: 3, posture: null, turn: 0, lead: 0, state: 0, prevState: 0, stateT: 99, flags: 0, prevFlags: 0, skidT: 99, skidSev: 0, skidDir: 0, pivotT: 99, pivotSev: 0, pivotDir: 0, ...o,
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
    // Past the window the LANDING lane contributes nothing. Asked as "the pose
    // is the same as if it had never landed" rather than "no bone is written",
    // because a standing body wears the idle posture either way.
    const after = angles()
    pawnPoseClip.apply(after, ctx({ landT: 0.47, landSev: 1 }))
    const never = angles()
    pawnPoseClip.apply(never, ctx())
    expect(Object.keys(after).sort()).toEqual(Object.keys(never).sort())
    for (const [bone, e] of Object.entries(after)) expect(e, bone).toEqual(never[bone])
  })
})

describe('the gates', () => {
  it('never landed, or too soft to read — the landing lane stays out', () => {
    // Both compared against a body that has simply been standing: a curb step
    // below the read floor must leave the pose exactly as it found it.
    const base = angles()
    pawnPoseClip.apply(base, ctx()) // landT 99: a fresh body
    const curb = angles()
    pawnPoseClip.apply(curb, ctx({ landT: 0.1, landSev: 0.01 }))
    expect(Object.keys(curb).sort()).toEqual(Object.keys(base).sort())
    for (const [bone, e] of Object.entries(curb)) expect(e, bone).toEqual(base[bone])
  })

  it('airborne again — the landing envelope is not consulted at all', () => {
    // A bunny-hop leaves `landT`/`landSev` hot while the body is already back
    // in the air, and the air path must not read them. Stated as "the air pose
    // is the same either way" rather than "nothing is written": since the
    // torso is clip-owned for the whole flight (see the header), the air path
    // legitimately writes belly/chest/neck/head here.
    const air = (o: object): Angles => {
      const t = angles()
      pawnPoseClip.apply(t, ctx({ mode: 'air', vy: -2, ...o }))
      return t
    }
    const hot = air({ landT: 0.1, landSev: 1 })
    const cold = air({})
    expect(Object.keys(hot).sort()).toEqual(Object.keys(cold).sort())
    for (const [bone, e] of Object.entries(hot)) expect(e, bone).toEqual(cold[bone])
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

  it('the flight is kick → tuck → hold: legs authored the whole way', () => {
    // ADR 0082 gave the legs to the clips at every speed; ADR 0083 moved the
    // anticipation crouch to the GROUND (the sim's wind-up), so the airborne
    // arc enters at the KICK — extended legs, fresh off the push — and
    // GATHERS as it rises. A launch that out-crouched the rise here would be
    // the old defect back: a body crouching in mid-air.
    const kick = Math.abs(shinAt(5.5))
    const tuck = Math.abs(shinAt(0.5))
    expect(tuck, 'the rise gathers from the kick into the tuck').toBeGreaterThan(kick)
    // …and the legs stay authored through the rise, the apex and the fall.
    // `groundDist` defaults to 1 in ctx(), so the brace would strip a fast
    // fall — Infinity says "air below".
    for (const vy of [2.0, 0.3, 0, -0.3, -1.5, -4]) {
      const t = angles()
      pawnPoseClip.apply(t, ctx({ mode: 'air', vy, groundDist: Infinity }))
      expect(t.shinL, `legs authored at vy=${vy}`).toBeDefined()
      expect(Math.abs(t.shinL!.x!), `a real tuck at vy=${vy}`).toBeGreaterThan(0.3)
    }
  })

  it('the WIND draws the gather on the ground — spine and arms, legs to the fold', () => {
    // The push-off intention (ADR 0083): during the sim's wind-up the clip
    // contributes what the crouch fold cannot — the spine curl and the arm
    // swing-back that loads the throw. The legs are deliberately NOT the
    // clip's here: the rig's fold + foot IK make the dip with the feet still
    // planted, where absolute clip legs would drag them through the floor.
    const wound = angles()
    pawnPoseClip.apply(wound, ctx({ mode: 'wind' }))
    const standing = angles()
    pawnPoseClip.apply(standing, ctx())
    expect(wound.chest, 'the gather curls the spine').toBeDefined()
    expect(wound.armL, 'the gather loads the arms').toBeDefined()
    expect(wound.chest!.x!, 'a different chest than standing').not.toBeCloseTo(standing.chest?.x ?? 0, 3)
    // …and the landing lane stands down for it: a buffered bunny-hop press
    // winds while landT is hot, and two gathers at once doubled the crouch.
    const bunny = angles()
    pawnPoseClip.apply(bunny, ctx({ mode: 'wind', landT: 0.1, landSev: 1 }))
    for (const [bone, e] of Object.entries(bunny)) expect(e, `${bone} matches the pure wind`).toEqual(wound[bone])
  })

  it('the scissor cannot read through — leg authority holds at speed', () => {
    // THE COMPLAINT this whole change answers: "we don't like our forward jump
    // and side jumps where we are moving our legs like that at all." The
    // framework's stride leap is golden-pinned, so it is OVERRIDDEN rather
    // than removed — this pins how much of it can survive. Influence-probed
    // like the torso test above: seed a thigh, and the seed's survival is
    // exactly 1 − authority, whatever the clip sampled.
    const legAuthorityAt = (vy: number, speed: number): number => {
      const run = (seed: number): number => {
        const t = angles()
        t.thighL = { x: seed }
        pawnPoseClip.apply(t, ctx({ mode: 'air', vy, speed, groundDist: Infinity }))
        return t.thighL!.x!
      }
      return 1 - (run(1) - run(0))
    }
    // Rising, apex, falling — at a sprint and at a strafe pace alike.
    for (const vy of [4, 0.5, -2]) {
      for (const speed of [4, 7]) {
        expect(legAuthorityAt(vy, speed), `split suppressed at vy=${vy} speed=${speed}`).toBeGreaterThan(0.85)
      }
    }
  })

  it('the TORSO has one owner for the whole flight — the tilt, pinned', () => {
    // THE BUG: "the upper body tilts forward and back while jumping". Both air
    // clips curl the torso FORWARD while the procedural air pose leans it BACK
    // (+0.14 rad chest at a running jump), so every fade of clip authority swung
    // the torso across that gap — and there were four in one jump: in at launch,
    // out at the apex, in for the fall, out again as the fall sped up. Measured
    // on the drawn body: 13.5° forward → 7.8° back → 11.5° forward in 0.45 s.
    //
    // The fix is the ARMS lesson on the other bone group — one owner, no fades —
    // so what this pins is the AUTHORITY, not the pose. Measured by INFLUENCE:
    // seed the same bone with two values and the gap between the results is
    // exactly 1 − authority, whatever the clip happens to be sampling.
    const authorityAt = (vy: number, speed = 0.5): number => {
      const run = (seed: number): number => {
        const t = angles()
        t.chest = { x: seed }
        pawnPoseClip.apply(t, ctx({ mode: 'air', vy, speed }))
        return t.chest!.x!
      }
      return 1 - (run(1) - run(0))
    }
    // The whole flight of a jump off a tower: launch, apex, and a fall fast
    // enough that the old fast-fall release would have handed the torso back.
    const sweep = [5.6, 4, 2.4, 1.2, 0.4, 0, -0.4, -1.2, -2.4, -3.4, -5.2, -8, -12, -16]
    const at = sweep.map((vy) => authorityAt(vy))
    for (let i = 0; i < sweep.length; i++) {
      expect(at[i], `torso authority at vy=${sweep[i]}`).toBeGreaterThan(0.5)
      // …and not merely non-zero: CONSTANT. The crossfade compensates its second
      // blend so the procedural share stays put through the handover — the
      // 0.58-vs-0.7 sag of two naive sequential lerps is a small version of the
      // very rock this test exists to prevent.
      expect(at[i], `constant across the flight (vy=${sweep[i]})`).toBeCloseTo(at[0], 2)
    }
    // A running jump keeps it too — the curl is direction-agnostic, which is
    // the whole reason the torso (unlike the legs) does not fade with speed.
    for (const vy of [4, 0, -4]) expect(authorityAt(vy, 7)).toBeCloseTo(at[0], 2)
  })



  it('a sprint jump poses like a standing one — legs authored, curl intact', () => {
    // Speed no longer changes who owns the legs. The directional read is the
    // spine lean plus the ~tenth of the split that survives the authority.
    const standing = shinAt(4, 0.5)
    const sprinting = shinAt(4, 7)
    expect(Math.abs(standing)).toBeGreaterThan(0.5)
    expect(sprinting, 'same authored legs at a sprint').toBeCloseTo(standing, 2)
    const t = angles()
    pawnPoseClip.apply(t, ctx({ mode: 'air', vy: 4, speed: 7 }))
    expect(Math.abs(t.chest?.x ?? 0), 'the takeoff curl still reads at a sprint').toBeGreaterThan(0.05)
  })

  it('the brace hands the legs back before the ground arrives', () => {
    // The one unfold of the flight: the tuck releases into the procedural
    // landing reach on seconds-to-impact, the same clock the dive brakes on.
    // 0.1 s out at landing speed, the leg lanes are silent again.
    const t = angles()
    pawnPoseClip.apply(t, ctx({ mode: 'air', vy: -4, groundDist: 0.4 }))
    expect(t.shinL, 'legs released to the landing reach').toBeUndefined()
    expect(t.thighL, 'legs released to the landing reach').toBeUndefined()
  })

  /**
   * The dive's weight, read as INFLUENCE on a FOREARM.
   *
   * The legs used to be the clean value-probe (`legW: 0` everywhere while
   * falling); ADR 0082 gives the fall the hold's legs, so a thigh now carries
   * two signals. The forearm carries exactly one: during a fall the spine
   * passes zero `armW`, the leg passes zero everything else, and the arm
   * temper rewrites the upper arms only — so the dive is the sole blender of
   * `foreArmL`, and seeding it measures the dive's authority alone, exactly
   * proportional to weight × brace whatever the clip's forearm samples to.
   */
  const authorityAtFore = (vy: number, groundDist: number): number => {
    const run = (seed: number): number => {
      const t = angles()
      t.foreArmL = { x: seed }
      pawnPoseClip.apply(t, ctx({ mode: 'air', vy, groundDist }))
      return t.foreArmL!.x!
    }
    return 1 - (run(1) - run(0))
  }
  // The forearm temper (a constant lerp, every air frame) now shares the bone,
  // so the dive is read as the authority DELTA from the −6 baseline. The two
  // compose multiplicatively — 1 − (1−k)(1−d) — so the delta is (1−k)·d:
  // still exactly proportional to the dive's weight × brace, still zero when
  // the dive is out, and the ratio tests below cancel the (1−k) verbatim.
  const diveAt = (vy: number, groundDist = Infinity): number =>
    authorityAtFore(vy, groundDist) - authorityAtFore(-6, Infinity)

  it('settles into a DIVE once a fall has been going on, and not before', () => {
    // `airTargets` saturates its fall weight at vy −6, half a second into any
    // drop, and then nothing moves: a 60 m fall drew ONE pose for 170 straight
    // frames. The dive is the shape a falling body actually makes. −6 IS the
    // baseline here, so the first assertion is the definition holding.
    expect(diveAt(-6), 'a hop off a crate never reaches it').toBe(0)
    expect(diveAt(-12), 'a middling drop leans into it').toBeGreaterThan(0.02)
    expect(diveAt(-18), '…and a long one commits').toBeGreaterThan(diveAt(-12))
  })

  it('comes OUT of the dive as the ground arrives — the brace', () => {
    // A dive held into the floor is worse than no dive: the pose belongs to the
    // part of a fall with air under it. `groundDist` is the probe the rig casts
    // while airborne, and it is the only driver that can tell 60 m up from 2 m
    // up — `vy` reports the same number for both.
    const high = diveAt(-20)
    expect(high, 'a long fall is diving').toBeGreaterThan(0.05)
    expect(diveAt(-20, 20), 'a second out: still diving').toBeCloseTo(high, 4)
    expect(diveAt(-20, 3), 'a sixth of a second out: handed back').toBe(0)
  })

  it('braces on TIME to impact, not on distance', () => {
    // The same 4 m is 0.14 s at 28 m/s and 0.66 s at 6 — far too late at one
    // speed, early at the other. One number in time is right at both, so equal
    // ratios must give equal poses however fast the body is falling.
    expect(diveAt(-20, 6)).toBeCloseTo(diveAt(-20, 6), 6)
    const slowRatio = diveAt(-20, 6) / Math.max(diveAt(-20), 1e-9)
    const fastRatio = diveAt(-30, 9) / Math.max(diveAt(-30), 1e-9)
    expect(slowRatio, 'same seconds-to-impact, same share of the dive').toBeCloseTo(fastRatio, 6)
    // …and at a SHARED distance the faster body is further into its brace,
    // because it has less time — which is the whole point of stating it so.
    expect(diveAt(-30, 6) / Math.max(diveAt(-30), 1e-9))
      .toBeLessThan(diveAt(-20, 6) / Math.max(diveAt(-20), 1e-9))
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
    // Toward the hold's near-neutral, from both sides.
    expect(temper(-1.3, 3), 'a deep backswing is pulled forward').toBeGreaterThan(-1.3)
    expect(temper(0.4, 3), 'an arm ahead of the hold is pulled back').toBeLessThan(0.4)
    // Order preserved ⇒ monotone curves stay monotone.
    expect(temper(-1.3, 3)).toBeLessThan(temper(-0.5, 3))
    // The forearms are tempered too now (the hold's bent elbow) — same fixed
    // lerp, same monotone argument, and the same vy-independence.
    const fore = (seed: number, vy: number): number => {
      const t = angles()
      t.foreArmR = { x: seed }
      pawnPoseClip.apply(t, ctx({ mode: 'air', vy, speed: 0.5 }))
      return t.foreArmR.x!
    }
    expect(fore(0.5, 3), 'pulled toward the bend, deterministically').toBeCloseTo(fore(0.5, -2), 6)
    expect(fore(0.0, 3), 'a straight elbow gains bend').toBeGreaterThan(0)
    // …and the SPREAD: z is pulled outward, sign per side.
    const t = angles()
    t.armL = { x: 0, z: 0 }
    t.armR = { x: 0, z: 0 }
    pawnPoseClip.apply(t, ctx({ mode: 'air', vy: 3, speed: 0.5 }))
    expect(t.armL.z!, 'left arm spreads out').toBeLessThan(-0.3)
    expect(t.armR.z!, 'right arm spreads out').toBeGreaterThan(0.3)
  })

  it('a hover plays its own stance and nothing from the other lanes', () => {
    // The hover used to get nothing; it has an authored float now
    // (`gait-clips.view.ts`) over what was a single static pose table. What
    // still must not reach it is the AIR and LANDING lanes — a hover is off the
    // ground, and an envelope left hot by the last touchdown would drag that
    // recovery into a body hanging in the air.
    const hot = angles()
    pawnPoseClip.apply(hot, ctx({ mode: 'hover', vy: 0.2, landT: 0.1, landSev: 1 }))
    const cold = angles()
    pawnPoseClip.apply(cold, ctx({ mode: 'hover', vy: 0.2 }))
    expect(Object.keys(hot).length, 'the hover stance writes').toBeGreaterThan(0)
    expect(Object.keys(hot).sort()).toEqual(Object.keys(cold).sort())
    for (const [bone, e] of Object.entries(hot)) expect(e, bone).toEqual(cold[bone])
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
    const run = (seed: number, landing: boolean): number => {
      const t = angles()
      t.shinL = { x: seed }
      pawnPoseClip.apply(t, landing ? ctx({ landT: 0.06, landSev: 1 }) : ctx())
      return t.shinL.x!
    }
    // Against the standing body's own share, not against nothing: a pawn that
    // has just landed is also a pawn standing, and the idle posture takes a
    // little of the same bone.
    const gap = run(1, true) - run(0, true)
    const idleGap = run(1, false) - run(0, false)
    expect(gap, 'the seed reads through at 1 − authority').toBeGreaterThan(0.1)
    expect(gap, '…and the landing still takes most of it').toBeLessThan(idleGap * 0.7)
  })

  it('is wired into the shipped pawn, at content altitude', () => {
    // The goldens pin `pawnView()`'s own pipeline; content's poseClip rides on
    // top and is outside all three suites — same pattern as the zombie's walk.
    expect(pawnViewDef.rig?.poseClip).toBe(pawnPoseClip)
  })
})

/**
 * …and the same claim on a REAL timeline, with the live pawn.
 *
 * The unit tests above pin the mechanism (who owns the torso, and how much).
 * This pins the SYMPTOM: what the drawn back actually does across a flight,
 * composed out of the procedural air pose, the clips, the overlays and the
 * per-frame easing — none of which the unit tests can see.
 */
describe('the jump, composed (live pawn on a real timeline)', () => {
  // Spawn high and running: one long FALL, then a running JUMP once settled.
  const scenario: Scenario = {
    name: 'fall, then a running jump',
    group: 'Air',
    ticks: 260,
    spawnPos: [0, 8, 0],
    input: (t) => {
      const fr = neutralInput()
      fr.move = [0, 0, -1]
      if (t === 180) fr.buttons = Buttons.JUMP
      return fr
    },
  }

  /** The BACK: the pelvis→head line's tilt off vertical, + when the head is
   *  forward of the hips. What a player reads as "the upper body tilting". */
  const backDeg = (bones: ReadonlyMap<string, THREE.Matrix4>): number => {
    const p = new THREE.Vector3()
    const q = new THREE.Quaternion()
    const s = new THREE.Vector3()
    bones.get('pelvis')!.decompose(p, q, s)
    const hips = p.clone()
    bones.get('head')!.decompose(p, q, s)
    const back = p.clone().sub(hips)
    return (Math.atan2(-back.z, back.y) * 180) / Math.PI
  }

  /** Monotone runs of a series, as signed amplitudes — one entry per change of
   *  direction. A clean flight is a couple of big arcs; a wobble is many. */
  const runs = (series: number[]): number[] => {
    const out: number[] = []
    let dir = 0
    let acc = 0
    for (let i = 1; i < series.length; i++) {
      const d = series[i] - series[i - 1]
      if (d === 0) continue
      const s = d > 0 ? 1 : -1
      if (s !== dir) {
        if (dir !== 0) out.push(acc)
        dir = s
        acc = d
      } else acc += d
    }
    if (dir !== 0) out.push(acc)
    return out
  }

  it('one arc per flight — the torso never tilts forward, back, and forward again', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    registry.register('player', defs.pawn)
    const stage = await buildStage(scenario, new THREE.Scene(), {
      registry,
      views: { ...views, player: views.pawn },
    })
    const y: number[] = []
    const lean: number[] = []
    for (let t = 0; t <= scenario.ticks; t++) {
      stage.stepOne(t)
      const bones = stage.rig.boneWorldOf(stage.pawnId)
      y.push(stage.world.bodies.get(bodyIdOf(stage.pawnId, 0))!.rb.translation().y)
      lean.push(bones ? backDeg(bones) : 0)
    }
    stage.dispose()

    // Airborne windows, from the physics rather than a rig internal: settled
    // height is where the capsule sits at the end of the run.
    const restY = y[y.length - 1]
    const flights: number[][] = []
    let open: number[] | null = null
    for (let t = 0; t < y.length; t++) {
      if (y[t] > restY + 0.06) (open ??= flights[flights.push([]) - 1]).push(t)
      else open = null
    }
    expect(flights.length, 'a fall and a jump').toBe(2)
    const [fall, jump] = flights
    expect(fall.length, 'a long fall').toBeGreaterThan(45)
    expect(jump.length, 'a real jump').toBeGreaterThan(15)

    // THE JUMP. The authored leap is an arc: the push-off extends the body
    // (the torso opens), then it gathers forward and holds. That is two runs,
    // and the third — the one that used to come from the apex handoff — is the
    // tilt this pins. Before the fix: four runs and a 20° swing back.
    const jumpRuns = runs(jump.slice(3).map((t) => lean[t])).filter((r) => Math.abs(r) > 4)
    expect(jumpRuns.length, `torso arcs in one jump (${jumpRuns.map((r) => r.toFixed(1))})`).toBeLessThanOrEqual(2)
    for (const r of jumpRuns) expect(Math.abs(r), 'no arc bigger than the leap itself').toBeLessThan(14)

    // THE FALL. Nothing physical happens in the middle of a drop, so the back
    // should be still: settled by ~0.4 s in, and steady until the landing
    // begins. The old fast-fall release rocked it 20° back for no reason at all.
    const mid = fall.slice(25, -6).map((t) => lean[t])
    const travel = mid.reduce((sum, v, i) => (i === 0 ? 0 : sum + Math.abs(v - mid[i - 1])), 0)
    expect(travel, 'the back is still through the middle of a fall').toBeLessThan(4)
  })
})
