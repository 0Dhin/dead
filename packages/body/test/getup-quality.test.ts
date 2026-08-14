import { describe, expect, it } from 'vitest'
import { riseIntent, registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, type OpEnvelope } from '@schizo/engine'
import { Phase } from '../src/behaviors'
import {
  CLIPS, Grip, KNEES_TO_STAND, Lying, PRONE_TO_KNEES, SEATED_TO_STAND,
  SIDE_TO_SEATED, SUPINE_TO_SEATED, classify, mirrorGrip, mirrorPose, routeFor,
  sampleGetup,
} from '../src/getup'
import { dollCrash } from '../src/doll'
import type { DollState, PlayerState } from '../src'

/**
 * The get-up has to end with the body STANDING, from wherever it landed
 * (docs/getup.md).
 *
 * Before this work it did not, and no test noticed, because every test asked
 * only "did `mode` return to 0". It always did — by levitating a horizontal
 * body to standing HEIGHT and teleporting the capsule upright. Measured, the
 * pelvis up-vector at hand-back was 0.05–0.23 where standing is 1.0, and the
 * feet sat 0.68–0.97 m from the centre of mass for the entire sequence.
 *
 * So these assert the two things that were silently false: the body is
 * genuinely upright at hand-back, and its weight is genuinely over its feet.
 */

const PAWN = 2
const PARTS = [
  'pelvis', 'torso', 'head', 'armL', 'armR', 'foreArmL', 'foreArmR',
  'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR',
]

const mk = async (seed: number): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed, localClient: 1 })
  world.setInput(1, neutralInput())
  world.step([
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 1.2, 0], rot: qIdent(), owner: 1 } },
    { seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
  ] as OpEnvelope[])
  for (let t = 0; t < 40; t++) world.step()
  return world
}

/** Pelvis up-vector's world Y: +1 standing, 0 lying, −1 inverted. */
const upOf = (q: readonly number[]): number => 1 - 2 * (q[0] * q[0] + q[2] * q[2])

interface Result {
  up: number
  gap: number
  /** How far a sole travels while touching the floor DURING the rise. */
  slide: number
  ticks: number
  recovered: boolean
  phases: Set<number>
}

const throwAndRise = async (
  vel: [number, number, number], spin: [number, number, number], seed = 7,
): Promise<Result> => {
  const world = await mk(seed)
  const ent = world.entities.get(PAWN)!
  const st = ent.state as unknown as PlayerState
  const rec = (p: string) => world.bodies.get(ent.partIds.get(p)!)!
  ent.ctx.part('body').setVelocity(vel)
  dollCrash(ent.ctx, st)
  ent.ctx.part('pelvis').setAngvel(spin)

  const d = (): DollState => (world.entities.get(PAWN)!.state as { doll: DollState }).doll
  const phases = new Set<number>()
  let ticks = 0
  let slide = 0
  let prev = [...rec('footL').currPos]
  for (let t = 0; t < 900 && d().mode === 1; t++) {
    riseIntent(world, world.entities.get(PAWN)!.state as never)
    world.step()
    phases.add(d().bh.phase)
    ticks = Math.max(ticks, d().ragTicks)
    if (d().bh.phase === Phase.RISE) {
      const f = rec('footL').currPos
      if (f[1] < 0.09) slide += Math.sqrt((f[0] - prev[0]) ** 2 + (f[2] - prev[2]) ** 2)
    }
    prev = [...rec('footL').currPos]
  }
  let m = 0
  let cx = 0
  let cz = 0
  for (const p of PARTS) {
    const w = ent.ctx.part(p).mass()
    const q = rec(p).currPos
    m += w
    cx += q[0] * w
    cz += q[2] * w
  }
  const fx = (rec('footL').currPos[0] + rec('footR').currPos[0]) / 2
  const fz = (rec('footL').currPos[2] + rec('footR').currPos[2]) / 2
  return {
    up: upOf(rec('pelvis').currRot),
    gap: Math.sqrt((cx / m - fx) ** 2 + (cz / m - fz) ** 2),
    slide,
    ticks,
    recovered: d().mode === 0,
    phases,
  }
}

describe('the body actually stands up, from any landing', () => {
  const LANDINGS: [string, [number, number, number], [number, number, number]][] = [
    ['forward dive', [0, 0, -9], [0, 0, 0]],
    ['backward', [0, 0, 9], [0, 0, 0]],
    ['sideways', [9, 0, 0], [0, 0, 0]],
    ['spin + tumble', [6, 2, -6], [0, 14, 0]],
    ['hard vertical', [0, -2, 0], [10, 0, 4]],
  ]

  for (const [name, vel, spin] of LANDINGS) {
    it(`stands up after a ${name}`, async () => {
      const r = await throwAndRise(vel, spin)
      expect(r.recovered).toBe(true)
      // THE assert. This was 0.05–0.23 before — the body handed back lying
      // down and the capsule teleported upright. It now reaches 0.90–0.98.
      expect(r.up).toBeGreaterThan(0.85)
      // …and it is standing over its own feet. 0.68–0.97 m before; a body
      // lying flat has its COM about a leg-length from its soles, so this is
      // the number that says "upright" rather than "lifted".
      expect(r.gap).toBeLessThan(0.5)
      // A sole on the floor must not SKATE. This is the one the eye catches
      // first, and the first cut was hopeless at it: 1.15 m of foot travel
      // across the floor in a single get-up, because the sequence dragged
      // grounded feet toward a target instead of lifting and planting them.
      // Anchoring at the feet (the hips travel, not the feet) and stepping
      // rather than dragging took it to 5–50 cm.
      expect(r.slide).toBeLessThan(0.65)
      // Not rescued by the failsafe (600).
      expect(r.ticks).toBeLessThan(600)
      expect(r.phases.has(Phase.RISE)).toBe(true)
    }, 60_000)
  }

  it('plays an entry before the rise, whichever way it landed', async () => {
    // Two phases, always — the landing picks a transition into a canonical
    // intermediate, and the rise starts from there. The previous shape rolled
    // everything face-down so ONE sequence could serve every landing, which
    // is why every landing looked the same and why a supine body (which has
    // no lever arm to roll with) attempted the push-up on its back.
    for (const v of [[0, 0, 9], [0, 0, -9], [9, 0, 0]] as [number, number, number][]) {
      const r = await throwAndRise(v, [0, 0, 0])
      expect(r.phases.has(Phase.ENTRY), `entry after ${v}`).toBe(true)
      expect(r.phases.has(Phase.RISE), `rise after ${v}`).toBe(true)
    }
  }, 90_000)

  it('a hit halfway up puts the body back down', async () => {
    // Without this the pins and the assist carry the body serenely up
    // through a hit and it walks off unbothered.
    const world = await mk(7)
    const ent = world.entities.get(PAWN)!
    const st = ent.state as unknown as PlayerState
    ent.ctx.part('body').setVelocity([0, 0, -9])
    dollCrash(ent.ctx, st)
    const d = (): DollState => (world.entities.get(PAWN)!.state as { doll: DollState }).doll
    let hit = false
    let tumbledAfterHit = false
    for (let t = 0; t < 900 && d().mode === 1; t++) {
      riseIntent(world, ent.state as never)
      world.step()
      if (!hit && d().bh.phase === Phase.RISE && d().bh.gp > 0.4) {
        ent.ctx.part('torso').applyImpulse([260, 40, 0])
        hit = true
      } else if (hit && d().bh.phase === Phase.TUMBLE) {
        tumbledAfterHit = true
      }
    }
    expect(hit).toBe(true)
    expect(tumbledAfterHit).toBe(true)
    expect(d().mode).toBe(0) // …and it still gets up eventually
  }, 60_000)
})

describe('classification and the sequence, as data', () => {
  it('tells prone from supine from a side', async () => {
    // The signal the old righting torque never looked at: it computed the
    // pelvis up-vector's Y and then discarded it (`void upY`), so it could
    // not tell face-down from face-up and rolled the same way for both.
    const world = await mk(7)
    const ent = world.entities.get(PAWN)!
    const lie = classify(ent.ctx)
    expect(lie.klass).toBe(Lying.UPRIGHT) // standing pawn
    expect(lie.head).toBeGreaterThan(0.9)
  }, 30_000)

  it('routes each landing to its own motion, and shares the rises', () => {
    // Three entries, two exits. This is the shape GTA V's shipped animation
    // table uses, and the reason it is worth the extra clips: the expensive
    // half — the rise — is authored once.
    const r = (k: number) => routeFor({ head: 0, chest: 0, right: 0, klass: k })
    expect(r(Lying.PRONE).entry).toBe(PRONE_TO_KNEES)
    expect(r(Lying.PRONE).exit).toBe(KNEES_TO_STAND)
    expect(r(Lying.SUPINE).entry).toBe(SUPINE_TO_SEATED)
    expect(r(Lying.SUPINE).exit).toBe(SEATED_TO_STAND)
    expect(r(Lying.SIDE_L).entry).toBe(SIDE_TO_SEATED)
    expect(r(Lying.SIDE_R).entry).toBe(SIDE_TO_SEATED)
    // …mirrored, so one authored side clip serves both sides.
    expect(r(Lying.SIDE_L).mirror).toBe(false)
    expect(r(Lying.SIDE_R).mirror).toBe(true)
    // An UPRIGHT landing is ALREADY at the intermediate — no entry at all.
    // That is the whole reason for having intermediates.
    expect(r(Lying.UPRIGHT).entry).toBe(null)
    expect(r(Lying.UPRIGHT).exit).toBe(SEATED_TO_STAND)
  })

  it('the entries hand off to the rises on a matching pose', () => {
    // The seam. Both seated entries must finish where the seated rise starts,
    // or the handoff is a snap — the blend at the top of a clip is 0.12 of
    // its length, which is nowhere near enough to hide a pose change.
    const seam = (a: typeof SUPINE_TO_SEATED, b: typeof SEATED_TO_STAND) => {
      const end = a.keys[a.keys.length - 1]
      const start = b.keys[0]
      for (const k of ['elbowL', 'elbowR', 'kneeL', 'kneeR', 'ankleL', 'ankleR'] as const) {
        expect(Math.abs(end.pose[k] - start.pose[k]), k).toBeLessThan(0.06)
      }
      expect(Math.abs(end.rootUp - start.rootUp)).toBeLessThan(0.05)
      expect(Math.abs(end.chestUp - start.chestUp)).toBeLessThan(0.06)
    }
    seam(SUPINE_TO_SEATED, SEATED_TO_STAND)
    seam(SIDE_TO_SEATED, SEATED_TO_STAND)
    seam(PRONE_TO_KNEES, KNEES_TO_STAND)
  })

  it('each rise is monotone upward and lets go of the floor', () => {
    for (const clip of [SEATED_TO_STAND, KNEES_TO_STAND]) {
      let prev = -1
      for (let p = 0; p <= 1.0001; p += 0.05) {
        const s0 = sampleGetup(clip, p)
        // Non-monotone rootUp told the hips to DROP 12 cm mid-rise once, and
        // it read exactly as badly as it sounds.
        expect(s0.rootUp, `p=${p.toFixed(2)}`).toBeGreaterThanOrEqual(prev - 1e-9)
        prev = s0.rootUp
      }
      const end = sampleGetup(clip, 1)
      expect(end.rootUp).toBeGreaterThan(0.9) // standing height
      expect(end.handL + end.handR).toBe(0) // hands off the floor
      expect(end.upright).toBe(1)
      expect(sampleGetup(clip, 0).upright).toBeLessThan(0.6) // …ramped in
    }
  })

  it('the sit-up lifts the CHEST, and the press lifts the whole body', () => {
    // The distinction the single-sequence version could not express, because
    // the torso rode a constant 0.28 m above the pelvis for every motion.
    //
    // A sit-up leaves the seat on the floor and folds the ribcage toward it;
    // a press-up takes pelvis and chest up together. Those are different
    // shapes, and using the press for a supine landing is what put the body
    // into a backwards shoulder stand.
    const sit = sampleGetup(SUPINE_TO_SEATED, 0.72)
    expect(sit.rootUp).toBeLessThan(0.25) // the seat has not left the floor
    expect(sit.chestUp).toBeGreaterThan(0.4) // …but the chest is well up
    const press = sampleGetup(PRONE_TO_KNEES, 0.62)
    expect(press.rootUp).toBeGreaterThan(0.4) // the hips HAVE left the floor
    expect(press.chestUp).toBeLessThan(0.35)
  })

  it('the sit-up draws the heels IN; the prone press steps a foot OUT', () => {
    // Opposite motions, which is why the step windows had to move onto the
    // clip. One pair of module constants described both, so the feet did the
    // prone thing whichever way the body had landed.
    expect(SUPINE_TO_SEATED.lead!.atTo).toBeLessThan(SUPINE_TO_SEATED.lead!.atFrom)
    expect(PRONE_TO_KNEES.lead!.atTo).toBeGreaterThan(PRONE_TO_KNEES.lead!.atFrom)
  })

  it('a foot is planted or swinging, never dragged', () => {
    // The rule the eye is merciless about. `u` is −1 (planted, full grip, no
    // pin at all) or 0..1 (swinging, lifted, slippery). There is no third
    // state, and the first cut's third state was 1.15 m of skating.
    for (const clip of CLIPS) {
      for (let p = 0; p <= 1.0001; p += 0.02) {
        for (const f of [sampleGetup(clip, p).lead, sampleGetup(clip, p).trail]) {
          expect(f.u === -1 || (f.u >= 0 && f.u <= 1)).toBe(true)
        }
      }
    }
  })


  it('a feet-anchored clip starts its steps AT the anchor', () => {
    // THE bug, as one assertion.
    //
    // The anchor is latched from the feet, so at that instant the feet ARE
    // at 0 by construction. `KNEES_TO_STAND` was feet-anchored and told its
    // lead foot to begin 0.45 m BEHIND the anchor — a yank backwards on a
    // foot that was already there. Measured: the rise started at an up-vector
    // of 0.15 and finished at 0.32, i.e. it never stood, and nothing said so.
    //
    // A pelvis-anchored clip is the opposite case: the feet are genuinely
    // somewhere else when the anchor is latched, so a non-zero start is
    // required — but it has to be behind the hips and within a leg's reach.
    for (const clip of CLIPS) {
      for (const [which, d] of [['lead', clip.lead], ['trail', clip.trail]] as const) {
        if (!d) continue
        const at = `${CLIPS.indexOf(clip)}.${which}`
        if (clip.anchor === 'feet') {
          expect(Math.abs(d.atFrom), `${at} starts at the anchor`).toBeLessThan(0.06)
        } else {
          expect(Math.abs(d.atFrom), `${at} within a leg's reach`).toBeLessThan(0.85)
        }
      }
    }
  })

  it('every rise finishes with the hips over the stance', () => {
    // The other half of the same contract: wherever the anchor is, the root
    // has to END where the feet END, or the body is stood up next to its own
    // feet. Both are expressed in the clip's own ground frame, so this is a
    // pure data check.
    for (const clip of [SEATED_TO_STAND, KNEES_TO_STAND]) {
      const end = clip.keys[clip.keys.length - 1]
      const feet = [clip.lead?.atTo ?? 0, clip.trail?.atTo ?? 0]
      const stance = (feet[0] + feet[1]) / 2
      expect(Math.abs(end.rootFwd - stance)).toBeLessThan(0.12)
    }
  })

  it('contact is authored, and a hand on the floor is a hand bearing weight', () => {
    // Contact used to be implicit — `stepState` returning −1 — which could
    // only ever describe feet. The hands-and-knees intermediate stands on
    // four contacts and three of them were unmanaged, so it slid apart.
    const bearing = (k: { grip: number }, bit: number): boolean => (k.grip & bit) !== 0

    // Hands and knees: all four down, by the end of the press and at the
    // start of the rise from it.
    const knees = PRONE_TO_KNEES.keys[PRONE_TO_KNEES.keys.length - 1]
    for (const b of [Grip.HAND_L, Grip.HAND_R, Grip.KNEE_L, Grip.KNEE_R]) {
      expect(bearing(knees, b)).toBe(true)
    }
    expect(KNEES_TO_STAND.keys[0].grip).toBe(knees.grip) // the seam agrees

    // Flat on your back you are bearing weight on nothing.
    expect(SUPINE_TO_SEATED.keys[0].grip).toBe(0)
    // The side post is ONE hand — the underneath one. Both would press the
    // body face-down, which is what the shared hand weight used to do.
    expect(bearing(SIDE_TO_SEATED.keys[1], Grip.HAND_L)).toBe(true)
    expect(bearing(SIDE_TO_SEATED.keys[1], Grip.HAND_R)).toBe(false)

    // Every clip ends standing on both feet and holding nothing.
    for (const clip of CLIPS) {
      const end = clip.keys[clip.keys.length - 1]
      if (clip.anchor === 'feet' && end.rootUp > 0.9) {
        expect(end.grip).toBe(Grip.FOOT_L | Grip.FOOT_R)
      }
    }
  })


  it('the FOOT grip bits agree with the step windows', () => {
    // Foot contact has two descriptions: the authored Grip.FOOT_* bits, and
    // the step windows that applyPins actually drives the soles from. Two
    // sources of truth for one fact, and nothing forced them to agree — a
    // clip could say a foot was planted while the pin was swinging it, and
    // the only symptom would be a foot that skated with the grip turned up.
    //
    // They are not merged, because they answer for different things: the
    // window owns the ARC, the bit owns the load. This is the seam between
    // them, asserted.
    const swinging = (d: { from: number; to: number } | undefined, p: number): boolean =>
      d !== undefined && p > d.from && p < d.to
    for (const clip of CLIPS) {
      for (const k of clip.keys) {
        const at = `clip ${CLIPS.indexOf(clip)} p=${k.p}`
        // A foot mid-swing is in the air; it cannot be bearing weight.
        if (swinging(clip.lead, k.p)) expect(k.grip & Grip.FOOT_L, `L ${at}`).toBe(0)
        if (swinging(clip.trail, k.p)) expect(k.grip & Grip.FOOT_R, `R ${at}`).toBe(0)
      }
      // And every clip ends with both feet down — a rise that finishes with a
      // foot in the air has not finished.
      const end = clip.keys[clip.keys.length - 1]
      if (end.rootUp > 0.9) {
        expect(end.grip & Grip.FOOT_L).not.toBe(0)
        expect(end.grip & Grip.FOOT_R).not.toBe(0)
      }
    }
  })

  it('a grip mask mirrors as an involution, and pairs with the hand pins', () => {
    expect(mirrorGrip(Grip.HAND_L)).toBe(Grip.HAND_R)
    expect(mirrorGrip(mirrorGrip(Grip.KNEE_L | Grip.FOOT_R))).toBe(Grip.KNEE_L | Grip.FOOT_R)
    // A hand that is pinned to the floor must also be gripping it, or the
    // pin is dragging a frictionless palm across the ground.
    for (const clip of CLIPS) {
      for (const k of clip.keys) {
        const at = `clip ${CLIPS.indexOf(clip)} p=${k.p}`
        if (k.handL > 0.5) expect((k.grip & Grip.HAND_L) !== 0, `L ${at}`).toBe(true)
        if (k.handR > 0.5) expect((k.grip & Grip.HAND_R) !== 0, `R ${at}`).toBe(true)
      }
    }
  })

  it('sampling steps contact rather than ramping it', () => {
    // A hand is on the floor or it is not; a half-gripping hand is not a
    // thing. Every sample must be one of the authored masks.
    const masks = new Set(SIDE_TO_SEATED.keys.map((k) => k.grip))
    for (let p = 0; p <= 1.0001; p += 0.02) {
      expect(masks.has(sampleGetup(SIDE_TO_SEATED, p).grip)).toBe(true)
    }
    // …and mirroring a sample is the same as mirroring the mask.
    expect(sampleGetup(SIDE_TO_SEATED, 0.2, true).grip)
      .toBe(mirrorGrip(sampleGetup(SIDE_TO_SEATED, 0.2, false).grip))
  })

  it('mirroring swaps the sides and reverses twist, not pitch', () => {
    // The push-off-side axis, for free. Pitch (about x) must survive a mirror
    // — an arm reaching forward still reaches forward — while splay and twist
    // reverse, or a mirrored body reaches backwards.
    const k = SIDE_TO_SEATED.keys[1].pose
    const m = mirrorPose(k)
    expect(m.kneeL).toBe(k.kneeR)
    expect(m.kneeR).toBe(k.kneeL)
    expect(m.hipL[0]).toBeCloseTo(k.hipR[0], 9) // x survives
    expect(m.hipL[2]).toBeCloseTo(-k.hipR[2], 9) // z reverses
    expect(mirrorPose(m).kneeL).toBe(k.kneeL) // and it is an involution
  })
})

describe('the hand-back', () => {
  it('leaves INTO motion when the player is already holding a direction', async () => {
    // A get-up that ends in an idle costs the player a beat of dead time
    // before they can move. Shipped convention is the opposite — GTA V's
    // get-ups terminate straight into walk/run starts rather than a stand.
    const run = async (moving: boolean): Promise<number> => {
      const world = await mk(7)
      const ent = world.entities.get(PAWN)!
      const st = ent.state as unknown as PlayerState
      ent.ctx.part('body').setVelocity([0, 0, -9])
      dollCrash(ent.ctx, st)
      const d = (): DollState => (world.entities.get(PAWN)!.state as { doll: DollState }).doll
      for (let t = 0; t < 900 && d().mode === 1; t++) {
        // Hold forward for the whole rise in the moving case.
        world.setInput(1, moving ? { ...neutralInput(), move: [0, 0, -1] } : neutralInput())
        world.step()
      }
      const v = world.bodies.get(ent.partIds.get('body')!)!.rb.linvel()
      return Math.sqrt(v.x * v.x + v.z * v.z)
    }
    const held = await run(true)
    const idle = await run(false)
    expect(held).toBeGreaterThan(1) // it stands up already walking
    expect(idle).toBeLessThan(held) // …and stands still when nothing is held
  }, 60_000)
})
