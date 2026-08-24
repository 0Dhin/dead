import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { PrimPools } from '../src/render/pools'
import { capsule, qIdent, type BodyRec } from '@schizo/engine'

/**
 * Update-range uploads (docs/horde-procgen.md §5a, landed). With no ranges,
 * three's backends upload the WHOLE instance buffer at CAPACITY — a 32k
 * bone-pool was ~2 MiB per frame at horde 800, mostly rows that had not
 * moved. `frame()` now hands the backend one merged span of the slots that
 * actually changed.
 *
 * Two contracts pinned here, because each fails silently on screen:
 *
 *  · the span COVERS every write — a range that misses its own edit leaves a
 *    stale row on the GPU, which looks like a body frozen mid-air;
 *  · pending ranges are never cleared by the pool — the backend clears them
 *    AFTER it uploads, so a span queued while the pool was invisible must
 *    survive until the next visible frame, or that row is lost the same way.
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
    mass: 1,
    massFresh: true,
    bornEpoch: 0,
    sensor: false,
    ghosted: false,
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

const firstMesh = (pools: PrimPools): THREE.InstancedMesh =>
  (pools as unknown as { pools: Map<string, { mesh: THREE.InstancedMesh }> }).pools
    .values()
    .next().value!.mesh

/** What the backend does after it uploads — the half of the contract the
 *  renderer owns, simulated here because there is no GPU in a test. */
const backendUploads = (mesh: THREE.InstancedMesh): void => {
  mesh.instanceMatrix.clearUpdateRanges()
}

/** The union of queued ranges, in slot indices (ranges are float-indexed,
 *  16 floats per matrix). */
const spanOf = (mesh: THREE.InstancedMesh): { lo: number; hi: number } => {
  const rs = mesh.instanceMatrix.updateRanges
  let lo = Infinity
  let hi = -Infinity
  for (const r of rs) {
    lo = Math.min(lo, r.start / 16)
    hi = Math.max(hi, (r.start + r.count) / 16 - 1)
  }
  return { lo, hi }
}

describe('instance-matrix update ranges', () => {
  it('a frame queues one span covering exactly the written slots', () => {
    const pools = new PrimPools(new THREE.Scene())
    const recs = [mkRec(256, 0), mkRec(512, 2), mkRec(768, 4)]
    for (const r of recs) pools.add(r)
    const mesh = firstMesh(pools)
    pools.frame(1, recs)
    // All three moved (first write): the span is slots 0..2, not the 512-slot
    // capacity the whole-buffer upload used to send.
    const s1 = spanOf(mesh)
    expect(s1.lo).toBe(0)
    expect(s1.hi).toBe(2)

    // Settle everyone (the still-skip needs `still > 0` AND a landed write),
    // upload, then move ONLY the middle body.
    for (const r of recs) r.still = 5
    pools.frame(1, recs) // this frame writes and latches stillWritten
    backendUploads(mesh)
    recs[1]!.currPos[0] = 5
    recs[1]!.still = 0
    pools.frame(1, recs)
    const s2 = spanOf(mesh)
    expect(s2.lo, 'one moved body, one-slot span').toBe(1)
    expect(s2.hi).toBe(1)
  })

  it('ranges queued while unuploaded accumulate rather than vanish', () => {
    // The invisible-pool case: frame() queues, nothing renders, frame()
    // queues again. Both spans must still be present for the eventual upload
    // — the pool must NOT clear the list itself.
    const pools = new PrimPools(new THREE.Scene())
    const recs = [mkRec(256, 0), mkRec(512, 2)]
    for (const r of recs) pools.add(r)
    const mesh = firstMesh(pools)
    pools.frame(1, recs) // queues 0..1
    recs[0]!.currPos[0] = 9
    pools.frame(1, recs) // queues slot 0 again, without an upload between
    const s = spanOf(mesh)
    expect(mesh.instanceMatrix.updateRanges.length).toBeGreaterThanOrEqual(2)
    expect(s.lo).toBe(0)
    expect(s.hi).toBe(1)
  })

  it('a swap-release covers the slot the survivor moved into', () => {
    // removeId back-fills the freed slot with the last body. If the span
    // missed that write, the survivor would render at the dead body's pose.
    const pools = new PrimPools(new THREE.Scene())
    const recs = [mkRec(256, 0), mkRec(512, 2), mkRec(768, 4)]
    for (const r of recs) pools.add(r)
    const mesh = firstMesh(pools)
    pools.frame(1, recs)
    backendUploads(mesh)

    pools.remove(recs[0]!) // slot 0 freed; the slot-2 body moves into it
    pools.frame(1, [recs[1]!, recs[2]!])
    const s = spanOf(mesh)
    expect(s.lo, 'the back-filled slot is in the span').toBe(0)
  })

  it('growth restarts the span — a fresh buffer full-uploads by construction', () => {
    const pools = new PrimPools(new THREE.Scene())
    const recs: BodyRec[] = []
    // Force a grow: one past START_CAPACITY (512) of the same geometry.
    for (let i = 0; i < 513; i++) recs.push(mkRec((i + 1) * 256, i * 2))
    for (const r of recs) pools.add(r)
    const mesh = firstMesh(pools)
    expect(mesh.count <= 1024 && (mesh.instanceMatrix.array.length / 16) === 1024, 'grew to 1024').toBe(true)
    // The new attribute must start with an EMPTY range list: its creation
    // uploads the whole array, and a stale span would partial-upload a buffer
    // that needs all of it.
    pools.frame(1, recs)
    const s = spanOf(mesh)
    expect(s.lo).toBe(0)
    expect(s.hi).toBe(512)
  })
})
