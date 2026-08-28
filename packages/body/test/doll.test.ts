import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { AnimFlags, Registry, SimWorld, neutralInput, qIdent, qRel, type InputFrame, type OpEnvelope } from '@schizo/engine'
import { impactPart } from '../src/doll'
import { dollParts } from '../src/muscle'
import type { DollState } from '../src/doll'

/**
 * The standing doll (schizo ADR 0026, R2). Pins the MECHANISM — the ghosted doll
 * tracks the walking carrier, a sequenced hit produces a real physical
 * deviation in the struck region, tone recovers to EXACTLY 1 (the render
 * blend must die completely — that is the goldens' precondition), and the
 * doll never intercepts a ray meant for the capsule. Like the R1 behavior
 * suite, these assert motion FACTS, not poses: poses are feel, tuned at the
 * wheel.
 */

const PAWN = 2

const mk = async (possess = true): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 9, localClient: 1 })
  world.setInput(1, neutralInput())
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 0.9, 0], rot: qIdent(), owner: 1 } },
  ]
  if (possess) ops.push({ seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } })
  world.step(ops)
  for (let t = 0; t < 70; t++) world.step() // settle + spawn ragdoll grace
  return world
}

const partPos = (world: SimWorld, part: string): [number, number, number] => {
  const p = world.bodies.get(world.entities.get(PAWN)!.partIds.get(part)!)!.currPos
  return [p[0], p[1], p[2]]
}

/** Angle (rad) between two of the pawn's parts' rotations (rest = aligned). */
const relAngle = (world: SimWorld, a: string, b: string): number => {
  const ent = world.entities.get(PAWN)!
  const ra = world.bodies.get(ent.partIds.get(a)!)!.currRot
  const rb = world.bodies.get(ent.partIds.get(b)!)!.currRot
  const rel = qRel(ra, rb)
  return 2 * Math.acos(Math.min(1, Math.abs(rel[3])))
}

const doll = (world: SimWorld): DollState => (world.entities.get(PAWN)!.state as { doll: DollState }).doll

const walk = (): InputFrame => ({ ...neutralInput(), move: [0, 0, -1] })

const hit = (seq: number, point: [number, number, number], impulse = 12): OpEnvelope => ({
  seq,
  op: {
    t: 'hit', target: PAWN, part: 'body', point,
    dir: [0, 0, -1], amount: 5, impulse, kind: 'bullet', source: 99,
  },
})

describe('standing doll (R2)', () => {
  it('tracks the walking carrier: pelvis pinned, body upright, limbs along', async () => {
    const world = await mk()
    world.setInput(1, walk())
    for (let t = 0; t < 120; t++) {
      world.step()
      const body = partPos(world, 'body')
      const pelvis = partPos(world, 'pelvis')
      const head = partPos(world, 'head')
      // Pelvis rides the capsule (pin target = center + 0.085 up); one-tick
      // lag at ~7 m/s is ~0.12 m, so the band is generous but real.
      const d = Math.hypot(pelvis[0] - body[0], pelvis[1] - (body[1] + 0.085), pelvis[2] - body[2])
      expect(d).toBeLessThan(0.2)
      // Muscles hold the body UP while moving (head ~0.71 above the pelvis at rest).
      expect(head[1] - pelvis[1]).toBeGreaterThan(0.5)
    }
    // And it actually traveled with the pawn.
    expect(Math.abs(partPos(world, 'pelvis')[2])).toBeGreaterThan(5)
  }, 30_000)

  it('a chest hit deviates the torso physically, dips tone, and recovers to EXACTLY 1', async () => {
    const world = await mk()
    const restLean = relAngle(world, 'body', 'torso')
    expect(restLean).toBeLessThan(0.05) // tracking rest: aligned with the capsule
    expect(doll(world).tone.spine).toBe(1)

    const chest = partPos(world, 'body')
    // Mid-chest height (ly 0.4 → zone 1), where a chest shot actually lands —
    // capsule-center height is the waist, right at the spine anchor's dead spot.
    world.step([hit(50, [chest[0], chest[1] + 0.35, chest[2] + 0.3])])
    // The op applies at the boundary (dip 0.25), then the same step's
    // driveDoll adds one recovery increment — read through that.
    expect(doll(world).tone.spine).toBeLessThanOrEqual(0.25 + 1 / 27 + 1e-9)
    let peak = 0
    for (let t = 0; t < 30; t++) {
      world.step()
      peak = Math.max(peak, relAngle(world, 'body', 'torso'))
    }
    expect(peak).toBeGreaterThan(0.1) // a real, visible jerk — not FK theater
    for (let t = 0; t < 120; t++) world.step()
    const tone = doll(world).tone
    for (const k of ['head', 'spine', 'armL', 'armR', 'legL', 'legR'] as const) {
      expect(tone[k]).toBe(1) // exact — the blend gate reads === 0 off (1 − tone)
    }
    expect(relAngle(world, 'body', 'torso')).toBeLessThan(0.06) // stood back to rest
  }, 30_000)

  it('a head hit snaps the head hardest — zone-true reactions', async () => {
    const world = await mk()
    // Re-baselined for ADR 0069: the struck part is GEOMETRIC now — the old
    // aim point (capsule centre + 0.6) was inside the height band but below
    // the actual head box, which honest selection reads as upper torso. Aim
    // at the head part itself; the dir [0,0,-1] ray crosses it.
    const h = partPos(world, 'head')
    // Impulse 10 = DIP_REF_IMPULSE: at the reference the dip is exactly its
    // table value (weapon identity scales it either side — an 8 would land
    // shallower now, which is the dial working, not the table moving).
    world.step([hit(50, [h[0], h[1], h[2] + 0.2], 10)])
    expect(doll(world).tone.head).toBeLessThanOrEqual(0.08 + 1 / 27 + 1e-9)
    let headPeak = 0
    let legPeak = 0
    for (let t = 0; t < 30; t++) {
      world.step()
      headPeak = Math.max(headPeak, relAngle(world, 'torso', 'head'))
      legPeak = Math.max(legPeak, relAngle(world, 'pelvis', 'thighL'))
    }
    expect(headPeak).toBeGreaterThan(0.12)
    expect(headPeak).toBeGreaterThan(legPeak * 2) // the reaction lives where the hit did
  }, 30_000)

  it('the doll is ray-invisible: shots and probes land on the capsule', async () => {
    const world = await mk()
    // Straight through torso height from the front — the torso box (half
    // depth 0.115) sits INSIDE the capsule (r 0.32): the ray must report the
    // capsule, and must not stop early on a doll box.
    const c = partPos(world, 'body')
    const ray = world.raycast([c[0], c[1] + 0.3, c[2] - 3], [0, 0, 1], 6)
    expect(ray).not.toBeNull()
    expect(ray!.ref.entityId).toBe(PAWN)
    expect(ray!.ref.part).toBe('body')
  }, 30_000)

  it('a PARKED pawn still reacts: the hit restarts the silent doll and it recovers', async () => {
    const world = await mk(false) // never possessed — the plaza NPC case
    for (let t = 0; t < 150; t++) world.step() // well past the settle window: doll silent
    const c = partPos(world, 'body')
    world.step([hit(50, [c[0], c[1] + 0.35, c[2] + 0.3])])
    let peak = 0
    for (let t = 0; t < 30; t++) {
      world.step()
      peak = Math.max(peak, relAngle(world, 'body', 'torso'))
    }
    // It reacted despite being parked. Slightly under the possessed case's
    // peak: a silent doll's motors hold their LAST (tone-1, stiff) config
    // for the one tick between the op landing and driveDoll's next write.
    expect(peak).toBeGreaterThan(0.07)
    for (let t = 0; t < 120; t++) world.step()
    expect(doll(world).tone.spine).toBe(1) // …and the restarted window recovered it
    expect(relAngle(world, 'body', 'torso')).toBeLessThan(0.06)
  }, 30_000)

  it('a shove staggers (R3): tones capped, upper body collides, then it all lets go', async () => {
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    const rec = (part: string) => world.bodies.get(ent.partIds.get(part)!)!
    // Upright at rest: the doll is fully ghosted.
    expect(rec('torso').ghosted).toBe(true)
    expect(rec('shinL').ghosted).toBe(true)
    // A sideways shove: Δv 5 m/s in one tick — the middle shelf (no static
    // wall along the stopped direction; an unexplained jolt IS a shove).
    ent.ctx.part('body').applyImpulse([400, 0, 0])
    world.step()
    world.step()
    expect(doll(world).stagger).toBeGreaterThan(0)
    expect(ent.animFlags & AnimFlags.STAGGER).not.toBe(0) // replicas get told
    expect(doll(world).tone.spine).toBeLessThanOrEqual(0.45 + 1 / 27) // the §4.3 band
    expect(doll(world).tone.legL).toBeGreaterThanOrEqual(0.6) // legs stay firmer
    // The STAGGER regime: upper body collides, legs + locked pelvis never.
    expect(rec('torso').ghosted).toBe(false)
    expect(rec('armL').ghosted).toBe(false)
    expect(rec('shinL').ghosted).toBe(true)
    expect(rec('pelvis').ghosted).toBe(true)
    // The window ends: everything re-ghosts, tones return to EXACTLY 1.
    for (let t = 0; t < 120; t++) world.step()
    expect(doll(world).stagger).toBe(0)
    expect(ent.animFlags & AnimFlags.STAGGER).toBe(0)
    expect(rec('torso').ghosted).toBe(true)
    expect(doll(world).tone.spine).toBe(1)
  }, 30_000)

  it('escalation shelves (R3): bullets flinch, shove-impulses stagger, a crash swaps with FRESH velocity', async () => {
    const world = await mk()
    // Shelf 1 — a deagle-class hit (impulse 12 < STAGGER_IMPULSE): flinch only.
    const c1 = partPos(world, 'body')
    world.step([hit(50, [c1[0], c1[1] + 0.35, c1[2] + 0.3], 12)])
    expect(doll(world).stagger).toBe(0)
    for (let t = 0; t < 80; t++) world.step() // recover fully
    // Shelf 2 — a melee/charge-class hit (impulse 60): staggers on top.
    const c2 = partPos(world, 'body')
    world.step([hit(51, [c2[0], c2[1] + 0.35, c2[2] + 0.3], 60)])
    expect(doll(world).stagger).toBeGreaterThan(0)
    for (let t = 0; t < 160; t++) world.step()
    expect(doll(world).stagger).toBe(0)
    // Shelf 3 — a crash-grade jolt: the pawn's OWN doll takes the body over
    // (schizo ADR 0027, mode 1), and the jolt is CARRIED into it — the pelvis
    // leaves at the crash velocity, not the doll's stale pre-impact one.
    let swapAsked = false
    world.reconfigure({ onLocalRagdoll: () => (swapAsked = true) })
    const ent = world.entities.get(PAWN)!
    ent.ctx.part('body').applyImpulse([1100, 0, 0]) // Δv ≈ 13.75 > RAGDOLL_DV
    world.step()
    world.step()
    expect(swapAsked).toBe(false) // nothing rides the op lane anymore
    expect(doll(world).mode).toBe(1)
    const pv = ent.ctx.part('pelvis').velocity()
    expect(Math.abs(pv[0])).toBeGreaterThan(8) // the jolt reached the body
  }, 30_000)

  it('NPC parity (R4/0027): a PARKED pawn CRASHES for real — ragdoll, get-up, zero ops', async () => {
    const world = await mk(false) // the plaza-NPC case
    let swapAsked = false
    world.reconfigure({ onLocalRagdoll: () => (swapAsked = true) })
    for (let t = 0; t < 150; t++) world.step() // doll gone silent
    const ent = world.entities.get(PAWN)!
    // A crash-grade jolt (Δv ≈ 13.75 > RAGDOLL_DV): since schizo ADR 0027 a parked
    // pawn ragdolls exactly like a player — the doll is local physics, no
    // ops, deterministic on every replica. The truck can flatten an NPC.
    ent.ctx.part('body').applyImpulse([1100, 0, 0])
    world.step()
    world.step()
    expect(swapAsked).toBe(false) // still nothing on the op lane
    expect(doll(world).mode).toBe(1)
    const torso = world.bodies.get(ent.partIds.get('torso')!)!
    const capsule = world.bodies.get(ent.partIds.get('body')!)!
    expect(torso.ghosted).toBe(false) // the doll is the tangible body now…
    expect(capsule.ghosted).toBe(true) // …and the capsule is the ghost
    // The whole arc plays out neutrally: tumble → settle → get-up → standing.
    for (let t = 0; t < 900 && doll(world).mode === 1; t++) world.step()
    expect(doll(world).mode).toBe(0)
    expect(torso.ghosted).toBe(true)
    expect(capsule.ghosted).toBe(false)
    expect(capsule.currPos[1]).toBeGreaterThan(0.7) // standing again
  }, 30_000)

  it('grabForSupport (R4): a wall within reach firms the near arm and halves the stumble', async () => {
    const run = async (withWall: boolean): Promise<{ armPeakTone: number; drainTicks: number }> => {
      const world = await mk()
      if (withWall) {
        // A frozen crate face ~0.9 m to the pawn's right — reachable support.
        world.step([
          { seq: 40, op: { t: 'spawn', id: 30, def: 'crate', pos: [2.2, 1.3, 0], rot: qIdent(), owner: 0, params: { size: 2.6 } } },
          { seq: 41, op: { t: 'freeze', id: 30, on: true } },
        ])
        for (let t = 0; t < 10; t++) world.step()
      }
      const ent = world.entities.get(PAWN)!
      ent.ctx.part('body').applyImpulse([400, 0, 0]) // shoved toward the wall side
      world.step()
      let armPeakTone = 0
      let drainTicks = 0
      for (let t = 0; t < 200; t++) {
        world.step()
        const d = doll(world)
        if (d.stagger > 0) {
          drainTicks++
          // Sample the FIRST half of the window only: by the tail the caps
          // lift toward 1 in both runs (recovery working as designed) — the
          // support floor only separates them while the caps still bite.
          if (d.stagger > d.staggerMax * 0.5) armPeakTone = Math.max(armPeakTone, d.tone.armR)
        }
      }
      return { armPeakTone, drainTicks }
    }
    const flail = await run(false)
    const held = await run(true)
    // The grabbing arm firmed up over the stagger caps…
    expect(held.armPeakTone).toBeGreaterThanOrEqual(0.9)
    expect(flail.armPeakTone).toBeLessThan(0.9)
    // …and the supported stumble drained roughly twice as fast.
    expect(held.drainTicks).toBeLessThan(flail.drainTicks * 0.65)
  }, 30_000)

  it('doll + hit reactions are bit-deterministic', async () => {
    const run = async (): Promise<string> => {
      const world = await mk()
      world.setInput(1, walk())
      for (let t = 0; t < 40; t++) world.step()
      const c = partPos(world, 'body')
      world.step([hit(60, [c[0], c[1] + 0.1, c[2] + 0.3])])
      for (let t = 0; t < 100; t++) world.step()
      // …and a stagger-shelf shove mid-walk (R3): the whole window replays.
      world.entities.get(PAWN)!.ctx.part('body').applyImpulse([0, 0, 420])
      for (let t = 0; t < 100; t++) world.step()
      return world.hash()
    }
    const a = await run()
    const b = await run()
    expect(a).toEqual(b)
  }, 30_000)
})

describe('arm hits find the arm (2026-08 review follow-up)', () => {
  it('a shot to the arm throws the ARM, not the torso', async () => {
    // The reported bug: "shoot someone in the arm and their arm doesn't move."
    // The wire carries three zones (head/chest/legs) because that is what
    // scales damage, and zone 1 put its impulse on the TORSO — so a shot arm
    // got a tone dip and nothing to push it. Measured 5.9 cm of arm travel,
    // all of it the whole body being shoved, against 60 cm for a leg shot
    // (which does land its impulse on the limb it hit).
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    const c = partPos(world, 'body')
    const arm0 = partPos(world, 'foreArmR')
    const torso0 = partPos(world, 'torso')
    // Side-on, at the arm's own lateral offset: outside the torso's 0.18
    // half-width, so the hit point itself says "arm".
    world.step([
      { seq: 900, op: {
        t: 'hit', target: PAWN, part: 'body',
        point: [c[0] + 0.3, c[1] + 0.1, c[2] - 0.15], dir: [-1, 0, 0],
        amount: 5, impulse: 14, kind: 'bullet', source: 99,
      } },
    ])
    let arm = 0
    let torso = 0
    // Tone recovers in DOLL_RECOVER_TICKS (27), so sample the FLOOR as it
    // happens rather than reading a value that has already climbed back.
    let minR = 1
    let minL = 1
    for (let t = 0; t < 45; t++) {
      world.step()
      const a = partPos(world, 'foreArmR')
      const b = partPos(world, 'torso')
      arm = Math.max(arm, Math.hypot(a[0] - arm0[0], a[1] - arm0[1], a[2] - arm0[2]))
      torso = Math.max(torso, Math.hypot(b[0] - torso0[0], b[1] - torso0[1], b[2] - torso0[2]))
      minR = Math.min(minR, doll(world).tone.armR)
      minL = Math.min(minL, doll(world).tone.armL)
    }
    expect(arm).toBeGreaterThan(0.15) // the arm really moves now
    expect(arm).toBeGreaterThan(torso * 5) // …and the body stays composed
    // The struck arm goes slack; the far one stays firmer.
    expect(minR).toBeLessThan(0.2)
    expect(minL).toBeGreaterThan(minR)
    void ent
  }, 30_000)

  it('a chest shot drives the torso; the arm REACHES, never whips', async () => {
    // The control: the arm branch keys off the hit point's lateral offset, so
    // a frontal chest hit must not take the arm-whip path. The arm DOES move
    // now — the wound clutch deliberately brings the near hand to the chest —
    // so the discriminator is SPEED, not stillness: a whip is the impulse
    // flinging a slack limb (capped at 8 m/s, ~0.13 m/tick), a clutch is a
    // muscle carrying a firm one (~2 m/s). The old assert (arm < 0.08 m total)
    // was really 'no whip'; this is the same claim stated against the thing
    // that distinguishes them.
    const world = await mk()
    const c = partPos(world, 'body')
    const torso0 = partPos(world, 'torso')
    world.step([hit(900, [c[0], c[1] + 0.3, c[2] + 0.3])])
    let prev = partPos(world, 'foreArmR')
    let armStep = 0
    let torso = 0
    let minSpine = 1
    for (let t = 0; t < 45; t++) {
      world.step()
      const a = partPos(world, 'foreArmR')
      const b = partPos(world, 'torso')
      armStep = Math.max(armStep, Math.hypot(a[0] - prev[0], a[1] - prev[1], a[2] - prev[2]))
      prev = a
      torso = Math.max(torso, Math.hypot(b[0] - torso0[0], b[1] - torso0[1], b[2] - torso0[2]))
      minSpine = Math.min(minSpine, doll(world).tone.spine)
    }
    expect(torso).toBeGreaterThan(0.01)
    expect(armStep).toBeLessThan(0.06) // ~3.6 m/s: a reach, not the 8 m/s whip
    expect(minSpine).toBeLessThan(0.2) // the CHEST is what sags
  }, 30_000)

  it('a light limb cannot be launched: the flinch velocity cap holds', async () => {
    // A fixed impulse on a 1.5 kg forearm is 37 m/s — the hand travelled 97 cm
    // off one pistol round before the cap. Heavy segments must not notice the
    // cap at all, which is what keeps the older reactions bit-identical.
    const world = await mk()
    const c = partPos(world, 'body')
    const arm0 = partPos(world, 'foreArmR')
    world.step([
      { seq: 900, op: {
        t: 'hit', target: PAWN, part: 'body',
        point: [c[0] + 0.3, c[1] + 0.1, c[2] - 0.15], dir: [-1, 0, 0],
        amount: 5, impulse: 400, kind: 'bullet', source: 99, // absurd on purpose
      } },
    ])
    let arm = 0
    for (let t = 0; t < 45; t++) {
      world.step()
      const a = partPos(world, 'foreArmR')
      arm = Math.max(arm, Math.hypot(a[0] - arm0[0], a[1] - arm0[1], a[2] - arm0[2]))
    }
    // A 30× impulse must not produce a 30× throw — the cap, not the input,
    // decides. (Uncapped this reaches several metres.)
    expect(arm).toBeLessThan(1.2)
  }, 30_000)
})

describe('impactPart: which limb a hit found', () => {
  // Pure routing, tested without physics on purpose: joints redistribute an
  // impulse across a whole limb within one tick, so observing which part
  // MOVES after a step cannot tell you which part was hit (measured: a foot
  // shot leaves the thigh faster than the foot one tick later).
  const at = (x: number, y: number): [number, number, number] => [x, y, -0.15]

  it('separates arm from chest by lateral offset', () => {
    expect(impactPart(1, at(0, 0.3))).toBe('torso') // frontal chest
    expect(impactPart(1, at(0.1, 0.3))).toBe('torso') // still inside the torso
    expect(impactPart(1, at(0.3, 0.3))).toBe('armR') // out at the arm
    expect(impactPart(1, at(-0.3, 0.3))).toBe('armL')
  })

  it('picks the segment within a limb by height', () => {
    expect(impactPart(1, at(0.3, 0.4))).toBe('armR') // above the elbow
    expect(impactPart(1, at(0.3, -0.05))).toBe('foreArmR') // below it
    expect(impactPart(2, at(0.1, -0.25))).toBe('thighR') // above the knee
    expect(impactPart(2, at(0.1, -0.6))).toBe('shinR') // knee → ankle
    expect(impactPart(2, at(0.1, -0.84))).toBe('footR') // below the ankle
    expect(impactPart(2, at(-0.1, -0.84))).toBe('footL')
  })

  it('a head-zone hit is always the head', () => {
    expect(impactPart(0, at(0, 0.6))).toBe('head')
    expect(impactPart(0, at(0.3, 0.6))).toBe('head') // even out at the shoulder
  })

  it('every part it can name actually exists on the doll', () => {
    // The router builds names by string concatenation, so a typo or a renamed
    // part would surface as a silent `ctx.part(undefined)` at the impulse.
    const parts = dollParts()
    for (const zone of [0, 1, 2]) {
      for (const x of [-0.35, -0.1, 0, 0.1, 0.35]) {
        for (const y of [0.62, 0.4, 0.1, -0.05, -0.25, -0.6, -0.9]) {
          expect(parts[impactPart(zone, at(x, y))], `zone ${zone} at ${x},${y}`).toBeDefined()
        }
      }
    }
  })
})

describe('the stumble points somewhere (STAGGER, 2026-08 follow-up)', () => {
  /** Peak shoulder deflection per side, plus the spine's twist, over a window. */
  const stumble = async (jolt: [number, number, number]) => {
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    const { dollStagger } = await import('../src/doll')
    dollStagger((ent.state as { doll: DollState }).doll, 150, jolt)
    let armL = 0
    let armR = 0
    let twist = 0
    let sumAv = 0
    for (let t = 0; t < 170; t++) {
      world.step()
      armL = Math.max(armL, relAngle(world, 'torso', 'armL'))
      armR = Math.max(armR, relAngle(world, 'torso', 'armR'))
      twist = Math.max(twist, relAngle(world, 'pelvis', 'torso'))
      for (const p of ['armL', 'armR', 'torso', 'head']) {
        const av = world.bodies.get(ent.partIds.get(p)!)!.rb.angvel()
        sumAv = Math.max(sumAv, Math.hypot(av.x, av.y, av.z))
      }
    }
    return { armL, armR, twist, peakAv: sumAv }
  }

  it('a sideways shove reaches with the NEAR arm and twists the spine', async () => {
    // The stumble used to be one canned symmetric shape — both arms forward
    // by the same amount, for the whole 1.25–2.5 s window, whatever had hit
    // you and from wherever. The jolt direction existed but only
    // grabForSupport's probe read it. Two hands doing the identical thing,
    // unrelated to the shove, is what "waving your hands around" was.
    const right = await stumble([1, 0, 0])
    const left = await stumble([-1, 0, 0])
    expect(right.armR).toBeGreaterThan(right.armL * 1.4) // reach with the near arm
    expect(left.armL).toBeGreaterThan(left.armR * 1.4) // …and mirrored
    expect(right.twist).toBeGreaterThan(0.2) // the torso winds into the fall
    // Mirror symmetry is the cheapest proof the direction is really read and
    // not, say, a constant that happens to favour one side.
    expect(right.armR).toBeCloseTo(left.armL, 1)
    expect(right.armL).toBeCloseTo(left.armR, 1)
  }, 60_000)

  it('a head-on shove stays symmetric, and a backward one lifts less', async () => {
    const fwd = await stumble([0, 0, -1])
    const back = await stumble([0, 0, 1])
    expect(Math.abs(fwd.armL - fwd.armR)).toBeLessThan(0.05) // nothing to favour
    expect(fwd.twist).toBeLessThan(0.2) // …and nothing to twist toward
    // Shoved backwards the arms windmill BACK rather than reaching forward,
    // so the shoulder sees less deflection from rest, not more.
    expect(back.armL).toBeLessThan(fwd.armL)
  }, 60_000)
})
