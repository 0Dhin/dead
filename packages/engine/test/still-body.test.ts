import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, qIdent, type OpEnvelope } from '@schizo/engine'

/**
 * `BodyRec.still` — the counter the render pools use to skip re-composing a
 * matrix that would land on the bits already in the buffer. It is cheap and
 * invisible, which is exactly why it needs pinning: the failure mode is not a
 * crash but a body that silently STOPS being redrawn after it moves.
 *
 * The contract is one sentence: `still` counts ticks the transform has been
 * bit-identical, and ANY real movement resets it. Everything else (the pools'
 * `stillWritten` latch, the error-bank and override disqualifiers) hangs off
 * that, so this suite guards the reset paths — settle, teleport, and shove.
 */

const CRATE = 2

const boot = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: CRATE, def: 'crate', pos: [0, 2, 0], rot: qIdent(), owner: 0 } },
  ]
  world.step(ops)
  return world
}

const recOf = (world: SimWorld) => {
  const ent = world.entities.get(CRATE)!
  return world.bodies.get(ent.partIds.values().next().value!)!
}

describe('still-body bookkeeping', () => {
  it('rises once a dropped body settles, and only then', async () => {
    const world = await boot()
    // Falling: the transform changes every tick, so the counter cannot climb.
    for (let t = 0; t < 5; t++) world.step()
    expect(recOf(world).still, 'a falling body is never still').toBe(0)

    // Rapier sleeps a settled island and then reads back bit-identical floats.
    for (let t = 0; t < 240; t++) world.step()
    const settled = recOf(world).still
    expect(settled, 'a settled body accumulates still ticks').toBeGreaterThan(20)

    // …and keeps accumulating for as long as nothing touches it.
    for (let t = 0; t < 30; t++) world.step()
    expect(recOf(world).still).toBeGreaterThan(settled)
  }, 30_000)

  it('resets on a teleport — the case a pure sleep check would miss', async () => {
    const world = await boot()
    for (let t = 0; t < 240; t++) world.step()
    expect(recOf(world).still).toBeGreaterThan(20)

    // A scripted placement moves the body without any physics event. The
    // compare catches it because it compares TRANSFORMS, not sleep state.
    const rec = recOf(world)
    rec.rb.setTranslation({ x: 5, y: 2, z: 0 }, true)
    world.step()
    expect(recOf(world).still, 'teleport resets the counter').toBe(0)
  }, 30_000)

  it('a rest op that re-seats a sleeping body still lands the new pose', async () => {
    // The sleep fast path (BodyRec.asleep) skips the transform reads for a
    // verified-asleep body — and the rest op is the one writer that MOVES a
    // body and then sleeps it in the same breath (wake:false + sleep). The
    // op must reset the still run so one read lands the op pose in the
    // render window; the failure mode is a corpse drawn where it was
    // released FROM until something happens to wake it.
    const world = await boot()
    for (let t = 0; t < 240; t++) world.step()
    expect(recOf(world).still, 'settled and sleep-hinted').toBeGreaterThan(20)

    // Measured while writing this: the current Rapier build wakes a sleeping
    // body on the wake:false re-seat anyway (it falls and re-settles), so the
    // hint self-heals through the isSleeping verify. The op's own still-reset
    // exists for the build where it does NOT — either way the contract below
    // must hold: the render window ends up at the op pose, never frozen at
    // the pre-release one, and stillness resumes counting there.
    world.step([
      {
        seq: 3,
        op: { t: 'rest', id: CRATE, seq: 1, parts: [{ pos: [4, 3, 4], rot: qIdent() }], awake: false },
      },
    ])
    for (let t = 0; t < 240; t++) world.step()
    const rec = recOf(world)
    expect(rec.currPos[0], 'the render window tracks the op pose').toBeCloseTo(4, 1)
    expect(rec.currPos[2]).toBeCloseTo(4, 1)
    expect(rec.currPos[1], 'released mid-air, it fell and settled').toBeLessThan(2)
    expect(rec.still, 'and stillness resumes counting at the NEW pose').toBeGreaterThan(20)
  }, 30_000)

  it('resets when the body is shoved, and recovers after it re-settles', async () => {
    const world = await boot()
    for (let t = 0; t < 240; t++) world.step()
    expect(recOf(world).still).toBeGreaterThan(20)

    recOf(world).rb.applyImpulse({ x: 12, y: 4, z: 0 }, true)
    world.step()
    expect(recOf(world).still, 'a shove resets it').toBe(0)

    for (let t = 0; t < 300; t++) world.step()
    expect(recOf(world).still, 'and it settles again on its own').toBeGreaterThan(20)
  }, 30_000)
})
