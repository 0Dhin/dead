import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import {
  Buttons,
  LocalSequencer,
  Registry,
  ReplayRecorder,
  SimWorld,
  dCos,
  dSin,
  makeRng,
  neutralInput,
  qIdent,
  verifyReplay,
  type InputFrame,
  type Replay,
} from '../src/index'

/**
 * THE CANARY. `determinism.test.ts` proves two live worlds agree; this proves
 * a session survives being written down and re-run later — which is the
 * property prediction, replays, and the lockstep option all actually depend
 * on, and the one that rots silently.
 *
 * If this goes red, the fix is the code that broke determinism, never this
 * test. See src/replay.ts.
 */

const makeRegistry = (): Registry => {
  const reg = new Registry()
  registerAll(reg)
  return reg
}

/** A session with structural change, physics, and player input — the shapes
 *  that actually diverge. A still world would pass a broken build. */
async function record(ticks: number): Promise<{ rec: Replay; endHash: string }> {
  const world = await SimWorld.create({ registry: makeRegistry(), seed: 7, localClient: 1 })
  const recorder = new ReplayRecorder({ seed: 7, worldHash: 'test-world', checkpointEvery: 150 })
  const seq = new LocalSequencer()

  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  seq.spawn('windmill', [10, 0, -16], qIdent(), 0)
  const playerId = seq.spawn('player', [0, 3, 6], qIdent(), 1, { colors: [0x59c2ff] })
  seq.submit({ t: 'possess', id: playerId, client: 1, seat: 'pilot' })

  const rng = makeRng(1234)
  const inputAt = (tick: number): InputFrame => {
    const f = neutralInput()
    f.yaw = tick * 0.005
    f.pitch = -0.3 + 0.2 * dSin(tick * 0.01)
    f.move = [dSin(tick * 0.008), 0, -0.6 - 0.4 * dCos(tick * 0.006)]
    if (tick > 150) f.buttons |= Buttons.GRAB
    return f
  }

  for (let t = 0; t < ticks; t++) {
    // Rain props for the first 120 ticks so ops land mid-session, not only at 0.
    if (t >= 10 && t < 120 && t % 6 === 0) {
      seq.spawn('crate', [rng() * 8 - 4, 6 + rng() * 4, -8 + rng() * 6 - 3], qIdent(), 1, { size: 0.7 })
      seq.spawn('ball', [rng() * 8 - 4, 8 + rng() * 4, -10 + rng() * 6 - 3], qIdent(), 1)
    }
    const frame = inputAt(t)
    const envs = seq.drain()
    recorder.input(t, 1, frame)
    recorder.ops(t, envs)
    world.setInput(1, frame)
    world.step(envs)
    recorder.stepped(world)
  }
  return { rec: recorder.finish(world), endHash: world.hash() }
}

describe('replay', () => {
  it('a recorded session replays bit-identically', async () => {
    const { rec } = await record(600)
    const res = await verifyReplay(rec, makeRegistry(), { worldHash: 'test-world' })
    expect(res.ok).toBe(true)
    // A vacuous pass (nothing compared) would be worse than a failure.
    expect(res.checked).toBeGreaterThan(1)
  })

  it('run-length input encoding is exact, not lossy', async () => {
    const { rec } = await record(300)
    // Every tick's frame differs here (yaw advances), so RLE must not have
    // dropped any — if it had, the replay above would still "pass" while
    // simulating a different session.
    expect(rec.inputs.length).toBe(300)
    // A still client must compress instead. Same machinery, one frame.
    const still = new ReplayRecorder({ seed: 7 })
    const f = neutralInput()
    for (let t = 0; t < 100; t++) still.input(t, 1, f)
    expect(still.finish(await SimWorld.create({ registry: makeRegistry(), seed: 7, localClient: 1 })).inputs).toHaveLength(1)
  })

  it('a replay that checks nothing is NOT ok (no vacuous passes)', async () => {
    const empty: Replay = { version: 1, seed: 7, ticks: 0, ops: [], inputs: [], checkpoints: [] }
    const res = await verifyReplay(empty, makeRegistry())
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('no-checkpoints')
    expect(res.checked).toBe(0)
  })

  it('detects divergence — the check is not vacuous', async () => {
    const { rec } = await record(300)
    const tampered: Replay = {
      ...rec,
      checkpoints: rec.checkpoints.map((c, i) => (i === 0 ? { ...c, hash: 'deadbeefdeadbeef' } : c)),
    }
    const res = await verifyReplay(tampered, makeRegistry())
    expect(res.ok).toBe(false)
    expect(res.divergedAt).toBe(tampered.checkpoints[0]!.tick)
    expect(res.actual).not.toEqual('deadbeefdeadbeef')
  })

  it('a changed input changes the outcome (inputs are load-bearing)', async () => {
    const { rec } = await record(300)
    const mid = Math.floor(rec.inputs.length / 2)
    const at = rec.inputs[mid]!
    const nudged: Replay = {
      ...rec,
      inputs: rec.inputs.map((i, n) => (n === mid ? { ...i, frame: { ...at.frame, yaw: at.frame.yaw + 0.5 } } : i)),
    }
    const res = await verifyReplay(nudged, makeRegistry())
    expect(res.ok).toBe(false)
  })

  it('refuses a replay from different world code instead of calling it a desync', async () => {
    const { rec } = await record(150)
    await expect(verifyReplay(rec, makeRegistry(), { worldHash: 'some-other-build' })).rejects.toThrow(
      /recorded against world/,
    )
  })
})
