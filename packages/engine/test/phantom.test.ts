import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { LocalSequencer, Registry, SimWorld, qIdent } from '../src/index'

/**
 * THE PHANTOM MECHANISM (ADR 0047): `setEntityPhantom` flips an entity's
 * bodies between physical and fixed-colliderless, the caps route a logical
 * velocity, the wire keeps streaming a moving phantom, the opt-in ray sweep
 * sees what the broadphase cannot, and a snapshot round-trips all of it.
 *
 * Every case here is an invariant with a silent failure mode: a collider
 * leaked into the broadphase, a promote that wakes a parked doll part, a
 * moving phantom the wire reports asleep, a restored phantom the sweep
 * forgot. None of them would announce themselves in a green suite built on
 * dynamic bodies only.
 */

const setup = async (seed = 11) => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, seq }
}

const recOf = (world: SimWorld, id: number, part = 'body') =>
  world.bodies.get(world.entities.get(id)!.partIds.get(part)!)!

describe('demote', () => {
  it('strips the colliders, fixes the body, and rays miss it', async () => {
    const { world, seq } = await setup()
    const c = seq.spawn('crate', [5, 0.4, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()

    world.setEntityPhantom(c, true)
    const rec = recOf(world, c)
    expect(rec.phantom).toBe(true)
    expect(rec.rb.numColliders()).toBe(0)
    expect(rec.rb.isDynamic()).toBe(false)
    // The tangible world no longer contains it — the un-opted ray passes through.
    expect(world.raycast([5, 0.4, -5], [0, 0, 1], 20)).toBeNull()
    // …and idempotently: a second demote is a no-op, not a crash.
    world.setEntityPhantom(c, true)
    expect(rec.rb.numColliders()).toBe(0)
  })

  it('routes the caps: velocity is a mirror, setPosition moves, impulses are inert', async () => {
    const { world, seq } = await setup()
    const c = seq.spawn('crate', [0, 0.4, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()
    world.setEntityPhantom(c, true)

    const ent = world.entities.get(c)!
    const cap = ent.ctx.part('body')
    cap.setVelocity([1, 0, 2])
    expect(cap.velocity()).toEqual([1, 0, 2])
    const rec = recOf(world, c)
    expect(rec.phantomVel).toEqual([1, 0, 2])
    // The rb itself never saw it — the solver has nothing to integrate.
    const lv = rec.rb.linvel()
    expect([lv.x, lv.y, lv.z]).toEqual([0, 0, 0])

    cap.applyImpulse([100, 0, 0]) // must be silently inert on a fixed body
    cap.setPosition([3, 0.4, 0])
    world.step()
    const t0 = rec.rb.translation()
    expect(t0.x).toBeCloseTo(3, 6)
    expect(t0.y).toBeCloseTo(0.4, 6)
  })
})

describe('the wire', () => {
  it('a moving phantom streams; a stopped one goes quiet; the packet carries the mirror', async () => {
    const { world, seq } = await setup()
    const c = seq.spawn('crate', [0, 0.4, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 240; t++) world.step() // settle fully asleep
    world.takeAuthority(c)
    world.step()
    world.setEntityPhantom(c, true)
    const cap = world.entities.get(c)!.ctx.part('body')

    // Script-style motion: velocity into the mirror, position by hand.
    cap.setVelocity([0.5, 0, 0])
    for (let t = 0; t < 5; t++) {
      const p = cap.position()
      cap.setPosition([p[0] + 0.5 / 60, p[1], p[2]])
      world.step()
      const states = world.collectOwnedStates()
      const mine = states.find((s) => s.entityId === c)
      expect(mine, `tick ${t}: a moving phantom must stream`).toBeTruthy()
      expect(mine!.parts[0]!.linvel).toEqual([0.5, 0, 0])
    }

    // Stop: the still counter runs out the hold and the stream goes quiet.
    cap.setVelocity([0, 0, 0])
    let quietAt = -1
    for (let t = 0; t < 120; t++) {
      world.step()
      if (!world.collectOwnedStates().some((s) => s.entityId === c)) {
        quietAt = t
        break
      }
    }
    expect(quietAt, 'a stopped phantom leaves the stream').toBeGreaterThanOrEqual(0)
  })
})

describe('promote', () => {
  it('rebuilds the collider, restores momentum, and physics resumes', async () => {
    const { world, seq } = await setup()
    const c = seq.spawn('crate', [5, 0.4, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()
    world.setEntityPhantom(c, true)
    const cap = world.entities.get(c)!.ctx.part('body')
    cap.setVelocity([2, 0, 0])

    world.setEntityPhantom(c, false)
    const rec = recOf(world, c)
    expect(rec.phantom).toBe(false)
    expect(rec.rb.isDynamic()).toBe(true)
    expect(rec.rb.numColliders()).toBe(1)
    // Momentum carried into the solver, mirror retired.
    const lv = rec.rb.linvel()
    expect(lv.x).toBeCloseTo(2, 6)
    expect(cap.velocity()[0]).toBeCloseTo(2, 6)
    // Raycastable again…
    expect(world.raycast([5, 0.4, -5], [0, 0, 1], 20)).not.toBeNull()
    // …and genuinely dynamic: it coasts and friction bleeds the slide.
    const x0 = rec.rb.translation().x
    for (let t = 0; t < 30; t++) world.step()
    expect(rec.rb.translation().x).toBeGreaterThan(x0 + 0.1)
  })

  it('a part parked asleep round-trips WITHOUT waking', async () => {
    const { world, seq } = await setup()
    const c = seq.spawn('crate', [0, 0.4, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 300; t++) world.step()
    const rec = recOf(world, c)
    expect(rec.rb.isSleeping(), 'settled asleep before the trip').toBe(true)

    world.setEntityPhantom(c, true)
    world.setEntityPhantom(c, false) // zero mirror → promote must not wake
    expect(rec.rb.isSleeping(), 'still asleep after the round-trip').toBe(true)
    // And the sleep survives real ticks — no deferred wake hiding in the step.
    for (let t = 0; t < 30; t++) world.step()
    expect(rec.rb.isSleeping()).toBe(true)
  })
})

describe('the phantom ray sweep', () => {
  it('opts in per ray, reports the right part at the right distance, and prefers the nearer body', async () => {
    const { world, seq } = await setup()
    // Two crates on the ray line; the sweep must return the NEARER one. A
    // 0.7 m crate is swept by its bounding sphere (box fallback), so assert
    // ordering and identity rather than an exact face distance.
    const near = seq.spawn('crate', [0, 0.4, 3], qIdent(), 0)
    const far = seq.spawn('crate', [0, 0.4, 6], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()
    world.setEntityPhantom(near, true)
    world.setEntityPhantom(far, true)

    const miss = world.raycast([0, 0.4, 0], [0, 0, 1], 20)
    expect(miss, 'without the opt the ray sees nothing').toBeNull()

    const hit = world.raycast([0, 0.4, 0], [0, 0, 1], 20, undefined, undefined, { phantoms: true })
    expect(hit).not.toBeNull()
    expect(hit!.ref.entityId).toBe(near)
    expect(hit!.ref.part).toBe('body')
    expect(hit!.distance).toBeGreaterThan(2)
    expect(hit!.distance).toBeLessThan(3)
    // The exclude filter applies to the sweep exactly as to the wasm ray.
    const past = world.raycast([0, 0.4, 0], [0, 0, 1], 20, near, undefined, { phantoms: true })
    expect(past!.ref.entityId).toBe(far)
  })

  it('a physical body in front of a phantom still wins the ray', async () => {
    const { world, seq } = await setup()
    const wall = seq.spawn('crate', [0, 0.4, 2], qIdent(), 0)
    const ghost = seq.spawn('crate', [0, 0.4, 5], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()
    world.setEntityPhantom(ghost, true)
    const hit = world.raycast([0, 0.4, 0], [0, 0, 1], 20, undefined, undefined, { phantoms: true })
    expect(hit!.ref.entityId).toBe(wall)
  })

  it('a despawned phantom leaves the sweep', async () => {
    const { world, seq } = await setup()
    const c = seq.spawn('crate', [0, 0.4, 3], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()
    world.setEntityPhantom(c, true)
    seq.submit({ t: 'despawn', id: c })
    world.step(seq.drain())
    expect(world.raycast([0, 0.4, 0], [0, 0, 1], 20, undefined, undefined, { phantoms: true })).toBeNull()
  })
})

describe('snapshot round-trip', () => {
  it('a phantom survives export/import: flag re-derived, sweep re-armed, hash equal', async () => {
    const { world, seq } = await setup()
    const c = seq.spawn('crate', [0, 0.4, 3], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()
    world.setEntityPhantom(c, true)
    world.step()

    const snap = world.exportState()
    const { world: fresh } = await setup()
    fresh.importState(snap)

    const rec = recOf(fresh, c)
    expect(rec.phantom, 'phantom re-derived from the live body').toBe(true)
    expect(rec.rb.numColliders()).toBe(0)
    expect(fresh.hash(), 'behaviorally identical').toBe(world.hash())
    // The sweep registry was rebuilt, not lost with the old BodyRecs.
    const hit = fresh.raycast([0, 0.4, 0], [0, 0, 1], 20, undefined, undefined, { phantoms: true })
    expect(hit?.ref.entityId).toBe(c)
    // And the restored phantom can still promote — the def rebuilt its collider.
    fresh.setEntityPhantom(c, false)
    expect(recOf(fresh, c).rb.numColliders()).toBe(1)
  })
})
