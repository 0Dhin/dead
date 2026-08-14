import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { registerAll } from '../../engine/test/fixtures'
import { views } from '../../engine/test/fixtures/views'
import { Buttons, DT, LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'
import { PrimPools } from '../src/render/pools'
import { RigRenderer } from '../src/render/rig'
import { digestBones, sampleBones } from './golden-util'

/**
 * Golden-pose regression: drive the REAL rig (real sim, real raycasts, real
 * pools — the same code path the game and the anim studio run) through a
 * scripted locomotion trace and snapshot bone world transforms at sampled
 * ticks. Guards REFACTORS of the rig/tuning plumbing: an intentional feel
 * change SHOULD alter poses — re-baseline with `vitest -u` as part of saving
 * it, so the new look becomes the new contract.
 *
 * Two snapshots per beat (see golden-util.ts): the rounded transforms are the
 * human-readable contract; the full-precision digests are the refactor
 * contract — a code move must keep them BYTE-identical, which the rounded
 * values alone cannot prove.
 *
 * The replay test below is the anim studio's scrub contract: same script →
 * bit-identical bones, so checkpoint-and-replay scrubbing is sound.
 */

/** Blink/idle-break jitter is the rig's only nondeterminism — pin it. The
 *  studio does the same with a seeded PRNG while scrubbing. */
beforeAll(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
})

interface Stage {
  world: SimWorld
  rig: RigRenderer
  pawn: number
  run(ticks: number, mutate?: (f: ReturnType<typeof neutralInput>) => void): void
}

const boot = async (): Promise<Stage> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const pools = new PrimPools(new THREE.Scene())
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)
  const rig = new RigRenderer(pools, views)
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('player', [0, 3, 0], qIdent(), 1, { colors: [0xff0000] })
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())
  const run = (ticks: number, mutate?: (f: ReturnType<typeof neutralInput>) => void): void => {
    for (let t = 0; t < ticks; t++) {
      const f = neutralInput()
      mutate?.(f)
      world.setInput(1, f)
      world.step()
      rig.frame(world, 1, DT) // alpha 1 = this tick's transforms, no interp blend
    }
  }
  return { world, rig, pawn, run }
}

/** The scripted trace — shared by the snapshot and the replay test. Sampling
 *  points cover the tuning surface: idle, run, sprint, air, landing recovery,
 *  crouch-walk, stop-settle. */
const trace = (stage: Stage, sample: (label: string) => void): void => {
  stage.run(120) // fall in, settle
  sample('idle')
  stage.run(90, (f) => (f.move = [0, 0, -1]))
  sample('run')
  stage.run(90, (f) => {
    f.move = [0, 0, -1]
    f.buttons = Buttons.BOOST
  })
  sample('sprint')
  let jumped = false
  stage.run(16, (f) => {
    f.move = [0, 0, -1]
    if (!jumped) {
      f.buttons = Buttons.JUMP
      jumped = true
    }
  })
  sample('air')
  stage.run(70, (f) => (f.move = [0, 0, -1]))
  sample('landed')
  stage.run(90, (f) => {
    f.move = [0, 0, -1]
    f.buttons = Buttons.CROUCH
  })
  sample('crouch-walk')
  stage.run(45)
  sample('settle')
}

describe('golden pose', () => {
  it('matches the accepted look at every sampled beat', async () => {
    const stage = await boot()
    const samples: Record<string, Record<string, number[]>> = {}
    const digests: Record<string, string> = {}
    trace(stage, (label) => {
      samples[label] = sampleBones(stage.rig, stage.pawn)
      digests[label] = digestBones(stage.rig, stage.pawn)
    })
    expect(samples).toMatchSnapshot()
    expect(digests).toMatchSnapshot()
  })

  it('replays bit-identically — the scrub contract', async () => {
    const a = await boot()
    const b = await boot()
    const da: Record<string, string> = {}
    const db: Record<string, string> = {}
    trace(a, (label) => (da[label] = digestBones(a.rig, a.pawn)))
    trace(b, (label) => (db[label] = digestBones(b.rig, b.pawn)))
    expect(da).toEqual(db)
  })
})
