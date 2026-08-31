import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Registry } from '@schizo/engine'
import { buildStage, SCENARIOS } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * Incremental forward seek must produce the same world as reset-and-replay.
 * The scenario's input is pure in t (docs/studio.md); if this fails, the
 * cheap scrub is lying.
 */

const pack = () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  registry.register('player', defs.pawn)
  return { registry, views: { ...views, player: views.pawn } }
}

describe('studio transport seek', () => {
  it('stepping forward from here matches a full replay', async () => {
    const scenario = SCENARIOS.find((s) => s.name === 'axe swing')
    expect(scenario).toBeTruthy()
    const sceneA = new THREE.Scene()
    const here = await buildStage(scenario!, sceneA, pack())
    await here.stepTo(40)
    await here.stepTo(80, undefined, { from: 'here' })
    const pawn = here.world.entities.get(here.pawnId)!
    const recHere = here.world.bodies.get(pawn.partIds.get('body') ?? -1)!
    const posHere = [...recHere.currPos]
    const tickHere = here.tick
    here.dispose()

    const sceneB = new THREE.Scene()
    const full = await buildStage(scenario!, sceneB, pack())
    await full.stepTo(80)
    const pawnB = full.world.entities.get(full.pawnId)!
    const recFull = full.world.bodies.get(pawnB.partIds.get('body') ?? -1)!
    expect(tickHere).toBe(80)
    expect(full.tick).toBe(80)
    expect(recFull.currPos[0]).toBeCloseTo(posHere[0]!, 5)
    expect(recFull.currPos[1]).toBeCloseTo(posHere[1]!, 5)
    expect(recFull.currPos[2]).toBeCloseTo(posHere[2]!, 5)
    full.dispose()
  })
})
