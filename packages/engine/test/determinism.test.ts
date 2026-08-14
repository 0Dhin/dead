import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import {
  Buttons,
  LocalSequencer,
  Registry,
  SimWorld,
  dCos,
  dSin,
  makeRng,
  neutralInput,
  qIdent,
  type InputFrame,
  type OpEnvelope,
} from '../src/index'

/**
 * The determinism gate: two independent SimWorlds fed the identical op
 * stream and identical inputs must produce bit-identical Rapier snapshots
 * at every checkpoint. Every future feature must keep this green.
 */

const makeRegistry = (): Registry => {
  const reg = new Registry()
  registerAll(reg)
  return reg
}

/** Deterministic scripted session: build a world, possess a player, fly and grab. */
function scriptSession(): { opsAt: Map<number, OpEnvelope[]>; inputAt: (tick: number) => InputFrame } {
  const seq = new LocalSequencer()
  const opsAt = new Map<number, OpEnvelope[]>()
  const at = (tick: number): void => {
    opsAt.set(tick, seq.drain())
  }

  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  seq.spawn('windmill', [10, 0, -16], qIdent(), 0)
  seq.spawn('seesaw', [-8, 0, -12], qIdent(), 0)
  const playerId = seq.spawn('player', [0, 3, 6], qIdent(), 1, { colors: [0x59c2ff] })
  seq.submit({ t: 'possess', id: playerId, client: 1, seat: 'pilot' })
  at(0)

  // Rain crates and balls over the first 120 ticks at rng positions.
  const rng = makeRng(1234)
  for (let t = 10; t < 120; t += 6) {
    seq.spawn('crate', [rng() * 8 - 4, 6 + rng() * 4, -8 + rng() * 6 - 3], qIdent(), 1, { size: 0.7 })
    seq.spawn('ball', [rng() * 8 - 4, 8 + rng() * 4, -10 + rng() * 6 - 3], qIdent(), 1)
    at(t)
  }

  const inputAt = (tick: number): InputFrame => {
    const f = neutralInput()
    // Fly a slow circle while holding grab pointed at the pile.
    f.yaw = tick * 0.005
    f.pitch = -0.3 + 0.2 * dSin(tick * 0.01)
    f.move = [dSin(tick * 0.008), 0, -0.6 - 0.4 * dCos(tick * 0.006)]
    if (tick > 150) f.buttons |= Buttons.GRAB
    if (tick > 400 && tick < 410) f.buttons |= Buttons.THROW
    return f
  }
  return { opsAt, inputAt }
}

async function runWorld(
  ticks: number,
  checkpoints: number[],
  extra?: { tick: number; env: OpEnvelope },
): Promise<string[]> {
  const world = await SimWorld.create({ registry: makeRegistry(), seed: 7, localClient: 1 })
  const { opsAt, inputAt } = scriptSession()
  if (extra) {
    const list = opsAt.get(extra.tick) ?? []
    opsAt.set(extra.tick, [...list, extra.env])
  }
  const hashes: string[] = []
  for (let t = 0; t < ticks; t++) {
    world.setInput(1, inputAt(t))
    world.step(opsAt.get(t))
    if (checkpoints.includes(world.tick)) hashes.push(world.hash())
  }
  return hashes
}

describe('determinism', () => {
  const CHECKPOINTS = [100, 300, 600, 900]

  it('two worlds, same ops + same inputs ⇒ bit-identical at every checkpoint', async () => {
    const [a, b] = await Promise.all([runWorld(900, CHECKPOINTS), runWorld(900, CHECKPOINTS)])
    expect(a).toHaveLength(CHECKPOINTS.length)
    expect(b).toEqual(a)
  })

  it('a single diverging op ⇒ different hashes (hash is not vacuous)', async () => {
    const a = await runWorld(300, [300])
    const b = await runWorld(300, [300], {
      tick: 40,
      env: {
        seq: 100000,
        op: { t: 'spawn', id: 90001, def: 'ball', pos: [0, 12, -8], rot: qIdent(), owner: 1 },
      },
    })
    expect(b[0]).not.toEqual(a[0])
  })

  it('snapshot bytes are stable when the world is not stepped', async () => {
    const world = await SimWorld.create({ registry: makeRegistry(), seed: 7, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    seq.spawn('crate', [0, 2, 0], qIdent(), 1)
    world.step(seq.drain())
    expect(world.hash()).toEqual(world.hash())
  })
})

describe('deterministic trig', () => {
  it('matches Math.sin/cos to ~1e-14 over sane angle ranges', () => {
    for (let i = -1000; i <= 1000; i++) {
      const x = i * 0.0137
      expect(Math.abs(dSin(x) - Math.sin(x))).toBeLessThan(1e-13)
      expect(Math.abs(dCos(x) - Math.cos(x))).toBeLessThan(1e-13)
    }
  })
})
