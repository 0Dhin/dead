import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, qRotate, type HitInfo, type Q4 } from '@schizo/engine'
import { defs } from '../manifest.sim'
import { CORPSE_LINGER, retireTotal } from '../../content/creatures/corpse'

/**
 * The zombie's behavior contract, tested SOLO (the hub-driven wiring itself
 * is pinned by zombie-online.test.ts, and the claim by director-online —
 * same lane, same machinery): it wanders
 * when nobody is near, lurches at a pawn inside smell range and looms at
 * reach, and a lethal headshot drops a corpse that RISES AGAIN with full
 * health once the dirt-nap timer runs out.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, seq }
}

const posOf = (world: SimWorld, id: number): [number, number, number] => {
  const ent = world.entities.get(id)!
  const t = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
  return [t.x, t.y, t.z]
}

const rotOf = (world: SimWorld, id: number): Q4 => {
  const ent = world.entities.get(id)!
  const r = world.bodies.get(ent.partIds.get('body')!)!.rb.rotation()
  return [r.x, r.y, r.z, r.w]
}

describe('zombie (behavior, solo)', () => {
  it('wanders on its feet when nobody is in range', async () => {
    const { world, seq } = await setup()
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())

    // Path length, not displacement — and the contract CHANGED with the
    // loiter (docs/horde.md phase 3): an unwatched wanderer now RESTS 8-20 s
    // between 3-8 s legs, standing asleep where it stopped, because a body
    // nobody writes to costs the solver nothing. So the assertion is no
    // longer "keeps walking" but "keeps LIVING": over a long window it must
    // both cover ground (the legs) and spend real time still (the rests).
    let traveled = 0
    let stillSamples = 0
    let samples = 0
    let prev = posOf(world, z)
    for (let t = 0; t < 3600; t++) {
      world.step()
      if (t % 60 === 59) {
        const p = posOf(world, z)
        const d = Math.hypot(p[0] - prev[0], p[2] - prev[2])
        traveled += d
        samples++
        if (d < 0.05) stillSamples++
        prev = p
      }
    }
    expect(traveled, 'still shambles between rests').toBeGreaterThan(4)
    expect(stillSamples, 'and genuinely loiters').toBeGreaterThan(samples * 0.3)
    expect(stillSamples, 'but is not a statue').toBeLessThan(samples * 0.95)
    // …and stayed a walker, not a tumble: upright regime, capsule at stand height.
    const st = world.entities.get(z)!.state as { doll: { mode: number; hibernating: boolean } }
    expect(st.doll.mode).toBe(0)
    expect(posOf(world, z)[1]).toBeGreaterThan(0.6)
    // The doll LOD (ADR 0009): with no pawn inside DOLL_SLEEP_DIST the doll
    // HIBERNATES — parts parked asleep, the walk carried by the capsule
    // alone, the rig owning the whole drawn pose. This replaced the old
    // "pelvis pinned to the walking capsule" assertion: an audience-free
    // doll following a wanderer was ~94 % of the zombie's measured sim cost.
    const ent = world.entities.get(z)!
    const pelvisRb = world.bodies.get(ent.partIds.get('pelvis')!)!.rb
    expect(st.doll.hibernating, 'doll hibernating with nobody near').toBe(true)
    expect(pelvisRb.isSleeping(), 'pelvis asleep').toBe(true)

    // A pawn arrives inside the wake radius: the doll wakes, the SNAP pin
    // re-lays it AT the capsule (however far the walk carried the body),
    // and the pelvis shadows the walker again — the dormancy-requires-
    // stillness seam, now with an explicit wake edge.
    const here = posOf(world, z)
    seq.spawn('pawn', [here[0] + 5, 1.1, here[2]], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 120; t++) world.step()
    expect(st.doll.hibernating, 'doll woke for the pawn').toBe(false)
    expect(pelvisRb.isSleeping(), 'pelvis awake').toBe(false)
    const b = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
    const pv = pelvisRb.translation()
    expect(Math.hypot(pv.x - b.x, pv.z - b.z), 'pelvis re-pinned to the walking capsule').toBeLessThan(0.3)
  }, 30_000)

  it('lurches at a pawn inside smell range and looms at reach', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [8, 1.1, 0], qIdent(), 0)
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())

    const dist = (): number => {
      const p = posOf(world, pawn)
      const q = posOf(world, z)
      return Math.hypot(p[0] - q[0], p[2] - q[2])
    }
    const d0 = dist()
    expect(d0).toBeGreaterThan(6) // a real approach, inside SENSE_RANGE
    for (let t = 0; t < 900 && dist() > 1.8; t++) world.step()
    expect(dist(), `closed from ${d0.toFixed(1)}m`).toBeLessThanOrEqual(1.8)

    // At reach it looms against the crowd force — never orbits away.
    for (let t = 0; t < 120; t++) world.step()
    expect(dist()).toBeLessThanOrEqual(2.5)
  }, 30_000)

  it('at reach it winds up a swipe that crosses the stagger shelf', async () => {
    const { world, seq } = await setup()
    const requests: HitInfo[] = []
    world.reconfigure({ localClient: 1, onLocalHitRequest: (req) => requests.push(req) })
    const pawn = seq.spawn('pawn', [2.5, 1.1, 0], qIdent(), 0)
    seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())

    // Close, sight, windup (24 ticks), strike — well inside this window.
    for (let t = 0; t < 600 && requests.length === 0; t++) world.step()
    expect(requests.length, 'the swipe landed a hit request').toBeGreaterThan(0)
    const req = requests[0]
    expect(req.target).toBe(pawn)
    expect(req.kind).toBe('swipe')
    // The escalation shelf's first customer: over STAGGER_IMPULSE 40, so the
    // victim stumbles (dollStagger), not just flinches.
    expect(req.impulse).toBeGreaterThanOrEqual(40)

    // Sequenced like any bullet: the op lands, the pawn's own ledger reacts.
    world.step([{ seq: 901, op: { t: 'hit', ...req } }])
    const pst = world.entities.get(pawn)!.state as { health: number; staggerTicks: number }
    expect(pst.health).toBeLessThan(100)
    expect(pst.staggerTicks, 'the swipe staggers').toBeGreaterThan(0)
  }, 30_000)

  it('the world conceals; a vehicle does not', async () => {
    // A BUILDING is cover: the warehouse's north wall stands between them,
    // well inside smell range, and the gaze breaks on it.
    const blind = await setup()
    blind.seq.spawn('warehouse', [0, 0, 0], qIdent(), 0)
    const hidden = blind.seq.spawn('pawn', [0, 1.1, -12], qIdent(), 0) // inside
    const zOut = blind.seq.spawn('zombie', [0, 0.9, -18], qIdent(), 0) // outside
    blind.world.step(blind.seq.drain())
    for (let t = 0; t < 600; t++) blind.world.step()
    const bp = posOf(blind.world, hidden)
    const bq = posOf(blind.world, zOut)
    expect(Math.hypot(bp[0] - bq[0], bp[2] - bq[2]), 'never closed through the wall').toBeGreaterThan(2.5)

    // A VEHICLE is not. The same gap, with the truck parked in the middle:
    // the gaze steps past the hull and it comes anyway. (It used to stop
    // here — which also made a pawn IN a seat invisible, since a rider's
    // capsule parks inside the very hull that was eating the ray.)
    const seen = await setup()
    const pawn = seen.seq.spawn('pawn', [8, 1.1, 0], qIdent(), 0)
    seen.seq.spawn('truck', [4, 0.7, 0], qIdent(), 0)
    const z = seen.seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    seen.world.step(seen.seq.drain())
    const dist = (): number => {
      const p = posOf(seen.world, pawn)
      const q = posOf(seen.world, z)
      return Math.hypot(p[0] - q[0], p[2] - q[2])
    }
    const d0 = dist()
    for (let t = 0; t < 900; t++) seen.world.step()
    expect(dist(), `closed on the pawn past the truck (from ${d0.toFixed(1)}m)`).toBeLessThan(d0 - 2)
  }, 60_000)

  it('hunts a pawn who is RIDING a vehicle', async () => {
    const { world, seq } = await setup()
    const veh = seq.spawn('truck', [10, 0.7, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [12, 1.1, 2], qIdent(), 1)
    const z = seq.spawn('zombie', [-4, 0.9, 0], qIdent(), 0)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step()

    // Take the wheel — the server's op triple (vehicles.test.ts's sequence).
    // The rider's capsule now parks INSIDE the cab, which is what made this
    // the perfect hiding spot: the hull ate every ray cast at it.
    seq.submit({ t: 'possess', id: pawn, client: null, seat: '' })
    seq.submit({ t: 'ghost', id: pawn, on: true })
    seq.submit({ t: 'possess', id: veh, client: 1, seat: 'driver' })
    world.step(seq.drain())
    expect(world.entities.get(veh)!.possessedBy, 'in the driver seat').toBe(1)

    const gap = (): number => {
      const p = posOf(world, pawn)
      const q = posOf(world, z)
      return Math.hypot(p[0] - q[0], p[2] - q[2])
    }
    const d0 = gap()
    expect(d0).toBeGreaterThan(8) // inside SENSE_RANGE 12, a real approach
    for (let t = 0; t < 900; t++) world.step()
    // It reaches the truck (and stops at the hull — the capsule is solid),
    // which is the whole point: sitting in a vehicle is not a cloak.
    expect(gap(), `closed on the driver (from ${d0.toFixed(1)}m)`).toBeLessThan(4)
  }, 60_000)

  it('a headshot drops it, and it STAYS down', async () => {
    const { world, seq } = await setup()
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step() // settle on its feet

    // ADR 0069 re-baseline: the struck part is GEOMETRIC — aim at the head
    // part itself (the old capsule-band point sat below the actual head box,
    // which honest selection reads as upper torso).
    const head = world.entities.get(z)!.ctx.part('head').position()
    world.step([
      {
        seq: 900,
        op: {
          t: 'hit', target: z, part: 'body',
          point: [head[0], head[1], head[2]], dir: [0, 0, -1],
          amount: 50, impulse: 10, kind: 'bullet', source: 0,
        },
      },
    ])
    const st = world.entities.get(z)!.state as { health: number; doll: { mode: number } }
    expect(st.health, 'headshot is lethal').toBe(0)
    world.step()
    expect(st.doll.mode, 'the doll owns the corpse').toBe(1)

    // This used to be a 10 s dirt nap that ended with it back on its feet and
    // refilled — the horde's answer to depletion. It is now an ending: the
    // corpse lies, freezes, dissolves and leaves the world
    // (site/test/corpse.test.ts pins the timeline). What this one holds is the
    // half that matters at the point of the kill: walk its WHOLE life — well
    // past the old 600-tick rise, and through the freeze, which is the second
    // way a body could have risen — and it has neither stood up nor healed on
    // any tick along the way.
    for (let t = 0; t < retireTotal(CORPSE_LINGER) + 120; t++) {
      if (!world.entities.get(z)) break
      expect(st.health, `healed at tick ${t}`).toBe(0)
      expect(st.doll.mode, `rose again at tick ${t}`).toBe(1)
      world.step()
    }
    expect(world.entities.get(z), 'the corpse never left the world').toBeUndefined()
  }, 30_000)

  /**
   * LIMB_DETACH off (now an opt-out — the default cuts, see the next test):
   * a ruined arm goes SLACK rather than coming off.
   *
   * The reason is the skin. ADR 0015's cut is right for a prim body — the
   * severed lane pins at 0 and the rig draws the bone where the debris
   * actually is — but a VRM humanoid bone is welded to its parent and the
   * retarget is rotation-only, so a detached arm cannot travel: it stays on
   * the shoulder copying the rotation of a chunk that is both far away and
   * (the prim body being hidden under the avatar) invisible. Every zombie in
   * this kit wears a .vrm, so a spawn that will be drawn skinned can ask for
   * `{ detach: false }`.
   *
   * Two halves, and the second is the one that makes it a FEATURE rather than
   * a deletion: nothing is severed, AND the ruined arm is dead weight, because
   * tone is the muscle gain as well as the render blend (ADR 0006).
   */
  const ruinLeftArm = async (params: Record<string, unknown>) => {
    const { world, seq } = await setup()
    // A pawn in the room, and it is load-bearing rather than scenery: the LOD
    // hibernates the doll of a body nobody is near (ADR 0009), and a
    // hibernate REQUEST stands every tone cap aside — including this one. With
    // an empty world the arm would read 1 for the same reason a sleeping
    // body's does, and the test would be measuring the LOD, not the limb.
    seq.spawn('pawn', [4, 1.1, 0], qIdent(), 0)
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0, params)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step() // settle on its feet

    const st = world.entities.get(z)!.state as {
      health: number
      limb: Record<string, number>
      doll: { severed: string[]; hibernate: boolean; tone: { armL: number; armR: number } }
    }

    // Five bullets into the LEFT shoulder. The offset is rotated INTO the
    // body's frame because that is the frame onHit measures in (it inverts
    // the body rotation to get `lp`), and a wanderer does not hold still at
    // yaw 0. 50 damage against LIMB_HP 45 ruins the arm; the body has 100, so
    // it is still on its feet to be looked at.
    for (let n = 0; n < 5; n++) {
      const p = posOf(world, z)
      const off = qRotate(rotOf(world, z), [-0.5, 0, 0])
      world.step([
        {
          seq: 900 + n,
          op: {
            t: 'hit', target: z, part: 'body',
            point: [p[0] + off[0], p[1], p[2] + off[2]], dir: [0, 0, -1],
            amount: 10, impulse: 0, kind: 'bullet', source: 0,
          },
        },
      ])
    }

    expect(st.health, 'still on its feet, not a corpse').toBeGreaterThan(0)
    expect(st.limb['shoulderL'] ?? 0, 'the left arm is ruined').toBeGreaterThanOrEqual(45)
    return { world, st }
  }

  it('by default a ruined arm comes OFF (LIMB_DETACH defaults on)', async () => {
    const { st } = await ruinLeftArm({})
    expect(st.doll.severed, 'the arm was cut').toEqual(['shoulderL'])
  }, 30_000)

  it('a ruined arm goes slack instead of coming off', async () => {
    const { world, st } = await ruinLeftArm({ detach: false })

    // THE INVARIANT. With the cut asked off, nothing is severed.
    expect(st.doll.severed, 'nothing was cut').toEqual([])

    // …and the ruined arm is dead weight. Compared against the OTHER arm
    // rather than a bare number, so the shamble's own SLACK_ARMS cap can be
    // retuned without this test going red for the wrong reason.
    for (let t = 0; t < 30; t++) world.step()
    expect(st.doll.hibernate, 'awake, so the tone caps are running').toBe(false)
    expect(st.doll.tone.armL, 'the ruined arm hangs').toBeLessThan(st.doll.tone.armR)
    expect(st.doll.tone.armL, 'and hangs near dead weight').toBeLessThan(0.2)
  }, 30_000)
})
