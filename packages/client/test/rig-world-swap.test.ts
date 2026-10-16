import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { registerAll } from '../../engine/test/fixtures'
import { views } from '../../engine/test/fixtures/views'
import { AnimState, DT, LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { PrimPools } from '../src/render/pools'
import { RigRenderer } from '../src/render/rig'

/**
 * A REPLACED WORLD IS POSED FROM THE NEW WORLD, NOT THE OLD ONE.
 *
 * THE BUG THIS PINS (2026-10-16): the title's Multiplayer joins a match by
 * handing the renderer a FRESH world (createApp `joinMatch`), and entity ids
 * are deterministic, so the match reuses the solo world's ids. The rig only
 * dropped an instance whose id VANISHED, so every reused id kept the SOLO
 * entity — whose anim words never move again. Reported live as "no poses for
 * holding guns, no movement when flying with the jetpack".
 */

interface RigPeek {
  instances: Map<number, { ent: unknown }>
}

const boot = async (): Promise<{ world: SimWorld; pawn: number }> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('player', [0, 1, 0], qIdent(), 1)
  world.step(seq.drain())
  return { world, pawn }
}

describe('a world swap under the rig', () => {
  it('poses the new world’s entity on a reused id', async () => {
    const pools = new PrimPools(new THREE.Scene())
    const rig = new RigRenderer(pools, views)
    const solo = await boot()
    rig.frame(solo.world, 1, DT)
    const match = await boot()
    expect(match.pawn, 'the two worlds reuse the id').toBe(solo.pawn)
    const ent = match.world.entities.get(match.pawn)!
    ent.animState = AnimState.FLY
    rig.frame(match.world, 1, DT)
    const inst = (rig as unknown as RigPeek).instances.get(match.pawn)
    expect(inst?.ent, 'the rig reads the MATCH entity').toBe(ent)
  })
})
