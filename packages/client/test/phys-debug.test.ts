import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { PhysDebug } from '../src/render/phys-debug'
import { capsule, qIdent, type BodyRec, type SimWorld } from '@schizo/engine'

/** ?physdebug overlay: off = inert, on = one wire per tangible body at the
 *  sampled pose, gone the frame the body is. The mkRec shape mirrors
 *  pools-hidden.test.ts — pools never touch `rb` and neither do we. */

const mkRec = (id: number, x: number, ghosted = false): BodyRec =>
  ({
    id,
    entityId: id >> 8,
    defName: 'test',
    part: 'body',
    geom: capsule(1.75, 0.32),
    geomRot: qIdent(),
    color: 0x88aa88,
    fixed: false,
    dynamic: true,
    asleep: false,
  phantom: false,
  phantomVel: [0, 0, 0],
    mass: 1,
    massFresh: true,
    bornEpoch: 0,
    wokeTick: -1,
    sensor: false,
    ghosted,
    liquid: false,
    selfGravity: false,
    localPos: [0, 0, 0],
    localRot: qIdent(),
    rb: null as never,
    prevPos: [x, 1, 0],
    prevRot: qIdent(),
    currPos: [x, 1, 0],
    currRot: qIdent(),
    errPos: [0, 0, 0],
    errRot: qIdent(),
    still: 0,
    stillWritten: false,
  }) as BodyRec

const mkWorld = (...recs: BodyRec[]): SimWorld =>
  ({ bodies: new Map(recs.map((r) => [r.id, r])) }) as unknown as SimWorld

describe('physdebug overlay', () => {
  it('draws nothing while disabled', () => {
    const scene = new THREE.Scene()
    const pd = new PhysDebug(scene)
    pd.frame(mkWorld(mkRec(256, 0)), 1)
    expect(pd.enabled).toBe(false)
    expect(scene.getObjectByName('physdebug')!.visible).toBe(false)
    expect(scene.children.filter((c) => c.name === 'physdebug')).toHaveLength(1)
  })

  it('one wire per tangible body, at the sampled pose; ghosts skipped', () => {
    const scene = new THREE.Scene()
    const pd = new PhysDebug(scene)
    pd.enabled = true
    pd.frame(mkWorld(mkRec(256, 3), mkRec(512, 9, true)), 1) // 512 ghosted
    const group = scene.getObjectByName('physdebug')!
    expect(group.visible).toBe(true)
    expect(group.children).toHaveLength(1)
    const wire = group.children[0] as THREE.LineSegments
    expect(wire.position.x).toBe(3)
    expect(wire.position.y).toBe(1)
    // Capsule geometry is sized at creation, not scaled.
    expect(wire.scale.x).toBe(1)
  })

  it('a removed body loses its wire; toggling off hides everything', () => {
    const scene = new THREE.Scene()
    const pd = new PhysDebug(scene)
    pd.enabled = true
    const world = mkWorld(mkRec(256, 0))
    pd.frame(world, 1)
    world.bodies.delete(256)
    pd.frame(world, 1)
    const group = scene.getObjectByName('physdebug')!
    expect(group.children).toHaveLength(0)
    pd.enabled = false
    pd.frame(world, 1)
    expect(group.visible).toBe(false)
  })
})
