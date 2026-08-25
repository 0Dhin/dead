import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'

/**
 * THE PHANTOM POLICY (ADR 0047): a far hibernating walker leaves the
 * broadphase — the brain demotes past PHANTOM_ON, keeps wandering by hand,
 * and promotes inside PHANTOM_OFF or the instant a shot lands. The engine
 * mechanism has its own suite (packages/engine/test/phantom.test.ts); what
 * this one pins is the POLICY's three silent catastrophes:
 *
 *  · a phantom that stops living — frozen where it demoted, because the
 *    hand-integration or the rest cycle broke;
 *  · a pawn that reaches a zombie still made of nothing — the promote ring
 *    ordered wrong against the doll LOD, or the budget starving it;
 *  · a bullet that passes through a body the player can see.
 */

const setup = async (seed = 7) => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, seq }
}

const recOf = (world: SimWorld, id: number, part = 'body') =>
  world.bodies.get(world.entities.get(id)!.partIds.get(part)!)!

const stateOf = (world: SimWorld, id: number): Record<string, number> =>
  world.entities.get(id)!.state as Record<string, number>

describe('the far walker', () => {
  it('demotes past PHANTOM_ON and keeps wandering by hand', async () => {
    const { world, seq } = await setup()
    seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: 2, client: 1, seat: '' })
    const z = seq.spawn('zombie', [50, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())

    // Hibernation wants a settle; the demote follows on a think after it.
    let demotedAt = -1
    for (let t = 0; t < 900; t++) {
      world.step()
      if (recOf(world, z).phantom) { demotedAt = t; break }
    }
    expect(demotedAt, 'demoted within the settle window').toBeGreaterThanOrEqual(0)
    const rec = recOf(world, z)
    expect(rec.rb.numColliders()).toBe(0)
    // EVERY part went — the sleeping doll too, or the broadphase win is 1/14th.
    const ent = world.entities.get(z)!
    for (const bodyId of ent.partIds.values()) {
      expect(world.bodies.get(bodyId)!.rb.numColliders()).toBe(0)
    }
    expect((stateOf(world, z).doll as unknown as { hibernating: boolean }).hibernating).toBe(true)

    // …and it LIVES: over the next stretch it covers real ground at stand
    // height, on the brain's own integration — no solver is moving this body.
    const p0 = rec.rb.translation()
    let traveled = 0
    let px = p0.x, pz = p0.z
    for (let t = 0; t < 1200; t++) {
      world.step()
      if (t % 60 === 59) {
        const p = rec.rb.translation()
        traveled += Math.hypot(p.x - px, p.z - pz)
        px = p.x; pz = p.z
        expect(p.y, 'held at stand height, never sinking').toBeGreaterThan(0.6)
      }
    }
    expect(traveled, 'a phantom still wanders').toBeGreaterThan(1)
  })

  it('promotes inside PHANTOM_OFF, before the doll LOD could ever meet it', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' })
    const z = seq.spawn('zombie', [50, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 900 && !recOf(world, z).phantom; t++) world.step()
    expect(recOf(world, z).phantom).toBe(true)

    // Walk the pawn's body inside the promote ring (24 m of the zombie).
    const zp = recOf(world, z).rb.translation()
    recOf(world, pawn).rb.setTranslation({ x: zp.x - 24, y: 1, z: zp.z }, true)
    let promotedAt = -1
    for (let t = 0; t < 60; t++) {
      world.step()
      if (!recOf(world, z).phantom) { promotedAt = t; break }
    }
    // A think comes every stride ticks; the budget is wide open for one body.
    expect(promotedAt, 'physical again within a think or two').toBeGreaterThanOrEqual(0)
    expect(promotedAt).toBeLessThan(20)
    const rec = recOf(world, z)
    expect(rec.rb.isDynamic()).toBe(true)
    expect(rec.rb.numColliders()).toBe(1)
    // The promote ring sits OUTSIDE the doll LOD's wake ring — the doll is
    // still hibernating when physicality returns, so the LOD chain never
    // sees a gap. (PHANTOM_OFF 26 > sleepDist 20 — the ADR's ordering.)
    expect((stateOf(world, z).doll as unknown as { hibernating: boolean }).hibernating).toBe(true)
    // And it goes on living as a physical walker: rays see it again.
    expect(world.raycast([zp.x, zp.y, zp.z - 5], [0, 0, 1], 10)).not.toBeNull()
  })
})

describe('the shot', () => {
  it('a phantoms-opted ray finds the body a plain ray passes through', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' })
    const z = seq.spawn('zombie', [50, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 900 && !recOf(world, z).phantom; t++) world.step()
    expect(recOf(world, z).phantom).toBe(true)

    const zp = recOf(world, z).rb.translation()
    const from: [number, number, number] = [zp.x, zp.y, zp.z - 8]
    expect(world.raycast(from, [0, 0, 1], 20), 'the plain ray misses').toBeNull()
    const hit = world.raycast(from, [0, 0, 1], 20, undefined, undefined, { phantoms: true })
    expect(hit, 'the weapon ray connects').not.toBeNull()
    expect(hit!.ref.entityId).toBe(z)
    expect(hit!.distance).toBeGreaterThan(6.5)
    expect(hit!.distance).toBeLessThan(8)
  })

  it('a landed hit promotes on the spot and the damage sticks', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' })
    const z = seq.spawn('zombie', [50, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 900 && !recOf(world, z).phantom; t++) world.step()
    expect(recOf(world, z).phantom).toBe(true)
    const hp0 = stateOf(world, z).health

    const zp = recOf(world, z).rb.translation()
    seq.submit({
      t: 'hit', target: z, part: 'body',
      point: [zp.x, zp.y, zp.z], dir: [0, 0, 1],
      amount: 10, impulse: 5, kind: 'bullet', source: pawn,
    })
    world.step(seq.drain())
    expect(recOf(world, z).phantom, 'physical the tick the hit landed').toBe(false)
    expect(recOf(world, z).rb.numColliders()).toBe(1)
    expect(stateOf(world, z).health).toBeLessThan(hp0)
  })
})

describe('the runaway', () => {
  it('an UNMANNED heavy mover promotes what it bears near — nothing plows through a phantom', async () => {
    // Every DRIVEN vehicle is covered by the pawn-distance ring (the driver
    // rides in it); this is the case that ring cannot see — a truck rolling
    // with nobody aboard, far from every pawn. The bench cannot stage it
    // (its pawn chases the truck), so this pins the heavy-mover promote.
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' })
    const z = seq.spawn('zombie', [60, 0.9, 0], qIdent(), 0)
    const truck = seq.spawn('truck', [110, 0.5, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 900 && !recOf(world, z).phantom; t++) world.step()
    expect(recOf(world, z).phantom, 'phantom with the truck parked far off').toBe(true)

    // Hurl the truck at it, unmanned — the bench harness's own drive shape.
    const truckEnt = world.entities.get(truck)!
    const recs = [...truckEnt.partIds.values()]
      .map((id) => world.bodies.get(id)!)
      .filter((r) => !r.fixed)
    let promotedAtDist = -1
    for (let t = 0; t < 600; t++) {
      for (const r of recs) r.rb.setLinvel({ x: -14, y: 0, z: 0 }, true)
      world.step()
      if (promotedAtDist < 0 && !recOf(world, z).phantom) {
        const zp = recOf(world, z).rb.translation()
        const tp = recs[0]!.rb.translation()
        promotedAtDist = Math.hypot(tp.x - zp.x, tp.z - zp.z)
        break
      }
    }
    // Promoted while the truck was still genuinely approaching — collider
    // rebuilt with metres in hand, never at (or after) contact.
    expect(promotedAtDist, 'promoted before contact').toBeGreaterThan(4)
    // ≤ 18: PHANTOM_HEAVY_R (15) is met by the truck's collider BOX — the
    // heavy index is conservative by bounding box, and half a chassis is
    // ~2.5 m — plus up to a think of latency.
    expect(promotedAtDist, '…because the truck came NEAR, not past').toBeLessThanOrEqual(18)
  })
})

describe('determinism', () => {
  it('two same-seed worlds phantom identically — equal hashes through the transitions', async () => {
    const run = async () => {
      const { world, seq } = await setup(21)
      const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
      seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' })
      seq.spawn('zombie', [45, 0.9, 0], qIdent(), 0)
      seq.spawn('zombie', [40, 0.9, 20], qIdent(), 0)
      seq.spawn('zombie', [15, 0.9, 0], qIdent(), 0) // near: stays physical
      world.step(seq.drain())
      for (let t = 0; t < 900; t++) world.step()
      return world
    }
    const [a, b] = await Promise.all([run(), run()])
    // The scenario genuinely exercised the tier: at least one far body went.
    const phantoms = [...a.bodies.values()].filter((r) => r.phantom).length
    expect(phantoms, 'the far bodies actually demoted').toBeGreaterThan(0)
    expect(a.hash()).toBe(b.hash())
  })
})
