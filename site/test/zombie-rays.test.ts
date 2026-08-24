import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'

/**
 * THE RAY CACHES (zombie-brain.ts, 2026-08-24). After ADR 0045, a crush tick
 * was ~33 % zombie brains, mostly rays — so the ground probe, the wander wall
 * probe and the deep-pile gaze each grew a cache. Every invalidation rule is
 * meant to be correct by construction, and this suite exists because each
 * cache has exactly one catastrophic failure mode, all of them silent:
 *
 *  · a GROUNDED answer that outlives its floor — a zombie hanging in the air
 *    over a despawned bridge, forever;
 *  · a CLEAR answer that outlives its corridor — a wanderer walking through
 *    a warehouse wall;
 *  · a gaze stretch that catches the FRONT rank — the zombie looking at you
 *    reacting late, which is the one cadence the player can feel.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, seq }
}

const bodyOf = (world: SimWorld, id: number) =>
  world.bodies.get(world.entities.get(id)!.partIds.get('body')!)!

const stateOf = (world: SimWorld, id: number): Record<string, number> =>
  world.entities.get(id)!.state as Record<string, number>

describe('the ground-probe cache', () => {
  it('actually caches — a flat-ground wander casts far fewer ground rays than thinks', async () => {
    const { world, seq } = await setup()
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 120; t++) world.step() // settle, first probes taken

    let downRays = 0
    const orig = world.raycast.bind(world)
    world.raycast = ((origin, dir, len, opts) => {
      if (dir[1] < -0.9) downRays++
      return orig(origin, dir, len, opts)
    }) as typeof world.raycast

    let thinks = 0
    for (let t = 0; t < 600; t++) {
      world.step()
      // A think happened this tick iff the LOD let it through — count the
      // upper bound (every tick) and let the ratio absorb the stride.
      thinks++
    }
    // Un-cached, a walking zombie probes the ground EVERY think (≥150 over
    // 600 ticks even at stride 4). Cached, it re-probes only on the safety
    // recheck — a handful. The margin is wide on purpose: this pins "the
    // cache exists", not a stride schedule.
    expect(downRays, `${downRays} ground rays over ${thinks} ticks`).toBeLessThan(80)
    expect(z).toBeGreaterThan(0)
  })

  it('a cached GROUNDED answer dies with its floor', async () => {
    // The catastrophic case, staged directly: a zombie standing on a plank
    // bridge with its cache poisoned to "grounded forever", then the plank
    // despawned under it. The vy tell (obviously falling → always probe) must
    // drag it out of the cache within a fraction of a second.
    const { world, seq } = await setup()
    const plank = seq.spawn('plank', [10, 3, 0], qIdent(), 0)
    const z = seq.spawn('zombie', [10, 3.6, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 180; t++) world.step() // settle onto the plank

    const st = stateOf(world, z)
    st.farGrounded = 1
    st.gy = bodyOf(world, z).rb.translation().y
    st.gcd = 100000 // the safety recheck may not be the thing that saves it

    seq.submit({ t: 'despawn', id: plank })
    world.step(seq.drain())
    let fellBy = -1
    for (let t = 0; t < 240; t++) {
      world.step()
      if (bodyOf(world, z).rb.translation().y < 1.5) { fellBy = t; break }
    }
    // Un-invalidated it hangs at ~3.5 m on clamped vy forever; the tells must
    // bring it down to the ground inside four seconds of sim.
    expect(fellBy, 'the cache let go and the body fell').toBeGreaterThanOrEqual(0)
  })
})

describe('the wall-probe cache', () => {
  it('a cached CLEAR does not walk a wanderer through a wall', async () => {
    const { world, seq } = await setup()
    // Staged against the OFFICE — the closed admin block whose only door is
    // west — approached from the east, where the face is solid. (The first
    // draft used the warehouse and walked in through its open truck bay,
    // which is the content being right and the test being wrong.)
    const office = seq.spawn('office', [40, 0, 36], qIdent(), 0)
    const z = seq.spawn('zombie', [54, 0.9, 36], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step()

    let minX = Infinity
    let sawBlocked = false
    for (let t = 0; t < 500; t++) {
      const s = stateOf(world, z)
      s.rest = 0 // the loiter must not park it short of the wall
      s.wx = -1 // due west, into the east wall — re-forced, because a blocked
      s.wz = 0 //  leg picks a random new heading and this test wants the wall
      s.think = 100000 // the leg never times out — only `blocked` can end it
      world.step()
      if (s.wcl === 0) sawBlocked = true
      const p = bodyOf(world, z).rb.translation()
      if (p.x < minX) minX = p.x
      if (stateOf(world, z).seen === 1) break // aggro bypasses the wander path
    }
    // Two facts, and together they are the cache contract: a FRESH probe
    // answered blocked (the cached CLEAR was invalidated by the approach),
    // and the body never reached the building's centre. The exact face x
    // belongs to the def; the centre does not move.
    expect(sawBlocked, 'a fresh probe said blocked before the wall').toBe(true)
    expect(minX, 'never inside the block').toBeGreaterThan(40.5)
    expect(minX, '…but genuinely walked at it').toBeLessThan(52)
    expect(office).toBeGreaterThan(0)
  })
})

describe('the gaze stretch', () => {
  it('the FRONT rank keeps the fast cadence', async () => {
    // The stretch is for bodies ≥3 ranks deep. A zombie with a clear line to
    // the pawn must reset its gaze cooldown to the plain SIGHT_PERIOD — this
    // is the cadence a player can actually see reacting.
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' })
    const z = seq.spawn('zombie', [6, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    let sawFast = false
    for (let t = 0; t < 300; t++) {
      world.step()
      const st = stateOf(world, z)
      if (st.gaze === 1 && st.ranks === 0 && st.gazeCd === 4) sawFast = true
    }
    expect(sawFast, 'a clear-line gaze resets to SIGHT_PERIOD, unstretched').toBe(true)
  })
})
