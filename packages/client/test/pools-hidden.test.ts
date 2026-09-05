import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { PrimPools } from '../src/render/pools'
import { capsule, qIdent, type BodyRec } from '@schizo/engine'

/**
 * Hidden bodies and the pool ledger (docs/horde.md phase 5). Three promises,
 * each of which was silently false before:
 *
 *  · a pool whose every slot is hidden leaves the render (`visible = false`)
 *    — a biped's 14 sim parts are permanently rig-hidden, and the ~200
 *    morph-varied capsule pools they land in were each a draw in the main
 *    pass AND every shadow pass;
 *  · a hidden body is written ONCE (the zero-scale), then never again —
 *    ~2,800 writes per frame at horde 200 bought nothing;
 *  · `instanceMatrix` uploads only when a matrix actually changed — three's
 *    `version` counter makes that observable headlessly.
 */

const mkRec = (id: number, x: number): BodyRec =>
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
    ghosted: false,
    liquid: false,
    selfGravity: false,
    localPos: [0, 0, 0],
    localRot: qIdent(),
    rb: null as never, // pools never touch the rigid body
    prevPos: [x, 1, 0],
    prevRot: qIdent(),
    currPos: [x, 1, 0],
    currRot: qIdent(),
    errPos: [0, 0, 0],
    errRot: qIdent(),
    still: 0,
    stillWritten: false,
  }) as BodyRec

describe('hidden bodies in the prim pools', () => {
  it('an all-hidden pool leaves the render; a mixed one stays', () => {
    const pools = new PrimPools(new THREE.Scene())
    const recs = [mkRec(256, 0), mkRec(512, 2), mkRec(768, 4)]
    for (const r of recs) pools.add(r)
    pools.frame(1, recs)
    const mesh = (pools as unknown as { pools: Map<string, { mesh: THREE.InstancedMesh }> }).pools
      .values()
      .next().value!.mesh
    expect(mesh.visible, 'visible while anything shows').toBe(true)

    for (const r of recs) pools.hide(r.id)
    pools.frame(1, recs)
    expect(mesh.visible, 'every slot hidden → not drawn at all').toBe(false)

    pools.unhide(recs[1]!.id)
    pools.frame(1, recs)
    expect(mesh.visible, 'one body back → the pool draws again').toBe(true)
  })

  it('uploads only when something changed', () => {
    const pools = new PrimPools(new THREE.Scene())
    const recs = [mkRec(256, 0), mkRec(512, 2)]
    for (const r of recs) pools.add(r)
    const mesh = (pools as unknown as { pools: Map<string, { mesh: THREE.InstancedMesh }> }).pools
      .values()
      .next().value!.mesh
    // Moving bodies: every frame writes, every frame uploads.
    pools.frame(0.5, recs)
    const v1 = mesh.instanceMatrix.version
    recs[0]!.currPos[0] = 1
    pools.frame(0.5, recs)
    expect(mesh.instanceMatrix.version, 'a moved body uploads').toBeGreaterThan(v1)

    // Hide everything: one zero-write upload, then SILENCE — even though the
    // bodies keep "moving" underneath (a hidden visual is constant).
    for (const r of recs) pools.hide(r.id)
    pools.frame(0.5, recs)
    const v2 = mesh.instanceMatrix.version
    for (let f = 0; f < 5; f++) {
      recs[0]!.currPos[0] += 1 // physics keeps going; the visual must not care
      pools.frame(0.5, recs)
    }
    expect(mesh.instanceMatrix.version, 'hidden and settled → no uploads').toBe(v2)

    // Unhide: the real pose must land again, not the stale zero.
    pools.unhide(recs[0]!.id)
    pools.frame(0.5, recs)
    expect(mesh.instanceMatrix.version).toBeGreaterThan(v2)
  })
})
