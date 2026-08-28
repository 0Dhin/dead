import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, type OpEnvelope, type V3 } from '@schizo/engine'
import type { DollState, PlayerState } from '../src'

/**
 * Combat-feel 4/5, three claims:
 *  - WEAPON IDENTITY: dip depth rides the hit's impulse — the rifle's light
 *    rounds pepper where the deagle's slam, from numbers content already has.
 *  - SHOT WHILE DOWN: a settled body presses a new wound (the death clutch's
 *    gesture, alive) instead of ignoring it.
 *  - HEADSHOT IS INSTANT: no press, no drain beat — body wounds keep both.
 */

const PAWN = 2

/** Every part of the doll — the launch can surface on any of them, and it
 *  lands on whichever is furthest down the longest joint chain. */
const DOLL_PARTS = [
  'pelvis', 'torso', 'head', 'armL', 'armR', 'foreArmL', 'foreArmR',
  'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR',
]

const mk = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 17, localClient: 1 })
  world.setInput(1, neutralInput())
  world.step([
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 1.2, 0], rot: qIdent(), owner: 1 } },
    { seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
  ] as OpEnvelope[])
  for (let t = 0; t < 90; t++) world.step()
  return world
}

const hitOp = (seq: number, point: V3, impulse: number, amount = 5) => ({
  seq,
  op: {
    t: 'hit' as const, target: PAWN, part: 'body',
    point, dir: [0, 0, -1] as V3, amount, impulse, kind: 'bullet', source: 99,
  },
})

const doll = (w: SimWorld): DollState => (w.entities.get(PAWN)!.state as { doll: DollState }).doll

describe('weapon reaction identity', () => {
  it('a light round dips less than the reference; a heavy one dips more', async () => {
    const at = async (impulse: number): Promise<number> => {
      const world = await mk()
      const c = world.bodies.get(world.entities.get(PAWN)!.partIds.get('body')!)!.currPos
      world.step([hitOp(900, [c[0], c[1] + 0.35, c[2] + 0.3], impulse)])
      return doll(world).tone.spine
    }
    const rifle = await at(4) // rifle-CLASS: a light round, well under the reference
    const deagle = await at(10) // the reference — the authored table exactly
    const heavy = await at(25) // a future shotgun-class round
    // The read happens after one driveDoll recovery tick (+1/27) — the same
    // allowance doll.test.ts makes. At the reference the dip is the table.
    expect(deagle).toBeGreaterThanOrEqual(0.08)
    expect(deagle).toBeLessThanOrEqual(0.08 + 1 / 27 + 1e-9)
    expect(rifle, 'light rounds pepper').toBeGreaterThan(deagle + 0.2)
    expect(heavy, 'heavy rounds slam').toBeLessThan(deagle)
  }, 60_000)
})

describe('shot while down', () => {
  it('a hit on a downed body latches the wound for the behaviors', async () => {
    // The PLUMBING claim: dollImpact runs in every mode, the clutch latches
    // the struck part, ragdollTick resolves it to the behaviors' zone and
    // decays it. The visible press is a separate, currently-open problem —
    // measured, NO behavior motor moves a settled body more than ~9 mm
    // (ragdoll.md §11) — so asserting drawn motion here would pin a number
    // that is really the motor-authority bug's, not the plumbing's.
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    const st = ent.state as unknown as PlayerState & { doll: { clutch: number; clutchPart: string } }
    ent.ctx.part('body').setVelocity([0, 0.5, 14])
    for (let t = 0; t < 120 && (st.doll.mode !== 1 || st.doll.bh.phase !== 2); t++) world.step()
    expect(st.doll.mode, 'downed').toBe(1)
    expect(st.doll.clutch, 'no stale clutch from the knockdown').toBe(0)

    // Aim through the capsule's own frame: the zone/part routing works in it,
    // and a world-frame offset that used to land on the chest lands on
    // whatever limb today's tumble left there (the air-composure change moved
    // the settle pose and this test with it).
    const cap = world.bodies.get(ent.partIds.get('body')!)!
    world.step([hitOp(901, [cap.currPos[0], cap.currPos[1], cap.currPos[2] + 0.1], 10)])
    expect(st.doll.clutchPart, 'the downed hit latched its part').toBe('torso')
    expect(st.doll.clutch).toBeGreaterThan(50)
    const before = st.doll.clutch
    for (let t = 0; t < 20; t++) world.step()
    expect(st.doll.clutch, 'the hold decays while down').toBeLessThan(before - 15)
  }, 120_000)
})

describe('mortal collapse', () => {
  it('a body-shot corpse keeps a wound-press beat; a headshot goes instantly limp', async () => {
    const armReach = async (point: (c: V3) => V3): Promise<number> => {
      const world = await mk()
      const ent = world.entities.get(PAWN)!
      const c0 = world.bodies.get(ent.partIds.get('body')!)!.currPos
      const c: V3 = [c0[0], c0[1], c0[2]]
      // A killing hit (amount ≥ MAX_HEALTH after zone multipliers).
      world.step([hitOp(902, point(c), 10, 500)])
      // How far the pressing shoulder travels from rest over the death beat.
      const sh0 = world.bodies.get(ent.partIds.get('foreArmR')!)!.currPos.slice() as unknown as V3
      let reach = 0
      for (let t = 0; t < 60; t++) {
        world.step()
        const p = world.bodies.get(ent.partIds.get('foreArmR')!)!.currPos
        reach = Math.max(reach, Math.hypot(p[0] - sh0[0], p[1] - sh0[1], p[2] - sh0[2]))
      }
      return reach
    }
    const chest = await armReach((c) => [c[0], c[1] + 0.35, c[2] + 0.3])
    const head = await armReach((c) => [c[0], c[1] + 0.7, c[2] + 0.1])
    // The chest death PRESSES (the arm deliberately travels); the headshot
    // does not reach — whatever motion its arm has is the fall itself, so it
    // must come in clearly under the press.
    expect(chest, 'the mortal beat presses the wound').toBeGreaterThan(0.35)
    expect(head, 'a headshot is let go, not acted').toBeLessThan(chest * 0.75)
  }, 60_000)

  it('a MOVING body killed by a headshot collapses — it does not launch', async () => {
    // The bug HEADSHOT_DRAIN exists for. A head-zone death used to drop the
    // drain to a literal 0, which takes world.ts's `relax` path (stiffness
    // 1e-9, damping 0) and frees every joint on the death tick. Standing
    // still that is fine — it is why the test above never caught it. Carrying
    // forward momentum into a free 13-box chain with hard angular limits, the
    // solver pops on ground contact: measured on the shipped zombie, 7 of 8
    // seeds launched, worst 160.9 m/s with a part 3.20 m up half a second
    // after the corpse landed. That is the "body flew away for no reason"
    // report. WALKING is the whole point of this fixture — do not neutralise
    // the input to make it faster.
    const peak = async (point: (c: V3) => V3): Promise<number> => {
      const world = await mk()
      world.setInput(1, { ...neutralInput(), move: [0, 0, -1] })
      for (let t = 0; t < 60; t++) world.step() // up to walking speed
      const ent = world.entities.get(PAWN)!
      const c0 = world.bodies.get(ent.partIds.get('body')!)!.currPos
      world.step([hitOp(902, point([c0[0], c0[1], c0[2]]), 10, 500)])
      let fastest = 0
      for (let t = 0; t < 200; t++) {
        world.step()
        for (const name of DOLL_PARTS) {
          const v = world.bodies.get(ent.partIds.get(name)!)!.rb.linvel()
          fastest = Math.max(fastest, Math.hypot(v.x, v.y, v.z))
        }
      }
      return fastest
    }
    const head = await peak((c) => [c[0], c[1] + 0.7, c[2] + 0.1])
    const chest = await peak((c) => [c[0], c[1] + 0.35, c[2] + 0.3])
    // A body dropped at a walk tops out around its own fall speed. The bar is
    // an ORDER of magnitude under the blowup, not a tight fit: what is being
    // pinned is "no solver pop", and a pop is never marginal — it is 60+ m/s
    // or it is nothing.
    expect(head, 'a headshot corpse does not launch').toBeLessThan(12)
    expect(chest, 'and neither does a body-shot one').toBeLessThan(12)
  }, 120_000)
})
