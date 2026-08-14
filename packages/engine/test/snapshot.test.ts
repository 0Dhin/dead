import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import {
  Buttons,
  LocalSequencer,
  Registry,
  SimWorld,
  defineEntity,
  neutralInput,
  qIdent,
  sphere,
  type InputFrame,
} from '../src/index'

/**
 * The late-join guarantee: a world imported from an export must continue
 * BIT-IDENTICALLY to the world it was taken from. Exercises the full entity
 * layer round-trip: script state, per-entity rng, script-driven spawns
 * (deterministic id space), possession, joints, pending ops.
 */

/** Spawns a ball at an rng position every 90 ticks — exercises ctx.rng + ctx.spawn. */
const dripper = defineEntity({
  parts: {
    core: { geometry: sphere(0.3), fixed: true, color: 0x8888ff },
  },
  state: () => ({ count: 0 }),
  onTick(ctx) {
    if (ctx.tick % 90 !== 0) return
    const st = ctx.state as { count: number }
    if (st.count >= 20) return
    st.count++
    ctx.spawn('ball', {
      pos: [ctx.rng() * 6 - 3, 6 + ctx.rng() * 2, -6 - ctx.rng() * 4],
      params: { radius: 0.3 },
    })
  },
})

const makeRegistry = (): Registry => {
  const reg = new Registry()
  registerAll(reg)
  reg.register('dripper', dripper)
  return reg
}

const inputAt = (tick: number): InputFrame => {
  const f = neutralInput()
  f.yaw = tick * 0.004
  f.pitch = -0.2
  f.move = [0, 0, -0.5]
  if (tick % 300 > 100 && tick % 300 < 200) f.buttons |= Buttons.GRAB
  return f
}

describe('export/import round trip', () => {
  it('imported world continues bit-identically to the original', async () => {
    const a = await SimWorld.create({ registry: makeRegistry(), seed: 42, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    seq.spawn('windmill', [10, 0, -16], qIdent(), 0)
    seq.spawn('dripper', [0, 8, -8], qIdent(), 0)
    const pawn = seq.spawn('player', [0, 3, 6], qIdent(), 1, { colors: [0xff0000] })
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })

    a.setInput(1, inputAt(0))
    a.step(seq.drain())
    for (let t = 1; t < 300; t++) {
      a.setInput(1, inputAt(t))
      a.step()
    }

    const exported = a.exportState()
    // JSON round-trip like the real wire does.
    const wire = JSON.parse(JSON.stringify(exported))

    const b = await SimWorld.create({ registry: makeRegistry(), localClient: 1 })
    b.importState(wire)
    expect(b.tick).toBe(a.tick)
    expect(b.hash()).toBe(a.hash())
    expect(b.entities.size).toBe(a.entities.size)

    for (let t = 300; t < 900; t++) {
      const frame = inputAt(t)
      a.setInput(1, frame)
      b.setInput(1, frame)
      a.step()
      b.step()
      if (t % 100 === 0) expect(b.hash()).toBe(a.hash())
    }
    expect(b.hash()).toBe(a.hash())
    // The dripper must actually have dripped (rng + script spawns exercised).
    expect(a.entities.size).toBeGreaterThan(4)
  })
})
