import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AnimFlags, Registry } from '@schizo/engine'
import { buildStage, SCENARIOS } from '../../packages/stage/src/index'
import { MeleeFlags } from '../../content/weapons/melee'
import { WeaponFlags } from '../../content/weapons/kit'
import { axeLocal } from '../../content/weapons/axe/entity'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'
import { isMeleeWield } from '../studio/anim/pose'

/**
 * The Pose tab writes `axeLocal` onto the streamed weapon every frame so a
 * swept constant is the picture. That is correct for melee (`swingFlag`) and
 * how the deagle hold posed as an axe hanging at the hip: a gun's animFlags
 * word uses the same bits as MeleeFlags, so meleeSlot on a deagle is a coin
 * flip.
 */

const pack = () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  registry.register('player', defs.pawn)
  return { registry, views: { ...views, player: views.pawn } }
}

describe('studio Pose is melee-only', () => {
  it('axe declares swingFlag; guns do not', () => {
    expect(defs.axe.wieldable!.swingFlag).toBe(MeleeFlags.SWING)
    expect(defs.deagle.wieldable!.swingFlag).toBeUndefined()
    expect(defs.rifle.wieldable!.swingFlag).toBeUndefined()
    expect(defs['combat-pistol'].wieldable!.swingFlag).toBeUndefined()
    expect(isMeleeWield(defs.axe.wieldable)).toBe(true)
    expect(isMeleeWield(defs.deagle.wieldable)).toBe(false)
    expect(isMeleeWield(defs.rifle.wieldable)).toBe(false)
    expect(isMeleeWield(undefined)).toBe(false)
  })

  it('a gun’s LIGHT bit is MeleeFlags.SWING — meleeSlot on that word is meaningless', () => {
    expect(WeaponFlags.LIGHT).toBe(MeleeFlags.SWING)
    expect(WeaponFlags.RELOAD).toBe(MeleeFlags.GUARD)
    expect(WeaponFlags.POINT).toBe(MeleeFlags.DOWN)
  })

  it('the aimed deagle pin is not the axe rest, so writing axeLocal onto it would be visible', async () => {
    const scenario = SCENARIOS.find((s) => s.name === 'deagle hold')
    expect(scenario).toBeTruthy()
    const stage = await buildStage(scenario!, new THREE.Scene(), pack())
    await stage.stepTo(250)
    const pawn = stage.world.entities.get(stage.pawnId)!
    const body = stage.world.bodies.get(pawn.partIds.get('body') ?? -1)!
    expect((pawn.animFlags & AnimFlags.WIELD) !== 0, 'pawn is wielding by the EXTENDED beat').toBe(true)
    const pair = stage.world.wieldPairs().get(pawn.owner)
    const gun = pair?.weapon
    expect(gun, 'deagle in the hand').toBeTruthy()
    expect(isMeleeWield(gun!.def.wieldable)).toBe(false)
    const rec = stage.world.bodies.get(gun!.partIds.values().next().value!)!
    const local = axeLocal({
      t: -1,
      charged: 0,
      charge: 0,
      lagPitch: 0,
      lagRoll: 0,
    })
    const yaw = new THREE.Quaternion(body.currRot[0]!, body.currRot[1]!, body.currRot[2]!, body.currRot[3]!)
    const axeWorld = new THREE.Vector3(local.pos[0], local.pos[1], local.pos[2])
      .applyQuaternion(yaw)
      .add(new THREE.Vector3(body.currPos[0]!, body.currPos[1]!, body.currPos[2]!))
    const gunPos = new THREE.Vector3(rec.currPos[0]!, rec.currPos[1]!, rec.currPos[2]!)
    expect(
      gunPos.distanceTo(axeWorld),
      'axe rest and aimed deagle occupy the same place — the stomp would be invisible',
    ).toBeGreaterThan(0.2)
    stage.dispose()
  })
})
