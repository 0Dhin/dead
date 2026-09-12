import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { SceneryBatches } from '../src/render/batches'

/**
 * The batcher's own contract (ADR 0126). `site/test/scenery-draws.test.ts`
 * measures what the SHIPPED scatter costs through it; this pins the rules it
 * applies, and above all the one that makes it safe to ship: **anything it is
 * not certain about is left alone and goes on drawing exactly as it did.** A
 * batching bug has to be able to cost a frame's worth of draw calls, never a
 * missing tree.
 */

const box = (i: number): THREE.BufferGeometry => {
  const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed()
  // A distinct geometry per call, so `addGeometry` is exercised rather than
  // the uuid cache — and a distinct size, so bounds are distinguishable.
  g.scale(1 + i * 0.01, 1, 1)
  return g
}

const meshAt = (x: number, mat: THREE.Material, i = 0): THREE.Mesh => {
  const m = new THREE.Mesh(box(i), mat)
  m.position.set(x, 0, 0)
  return m
}

/** A root of `n` meshes on one material, world matrices current — the shape
 *  `models.ts` hands over on the frame it latches `static`. */
const rootOf = (n: number, mat: THREE.Material, scene: THREE.Object3D): THREE.Group => {
  const root = new THREE.Group()
  for (let i = 0; i < n; i++) root.add(meshAt(i * 3, mat, i))
  scene.add(root)
  root.updateMatrixWorld(true)
  return root
}

describe('the scenery batcher', () => {
  it('folds many meshes into one render object and takes the emptied roots off the graph', () => {
    const scene = new THREE.Scene()
    const batches = new SceneryBatches(scene)
    const mat = new THREE.MeshBasicMaterial()
    const roots = [rootOf(4, mat, scene), rootOf(4, mat, scene)]
    for (const r of roots) expect(batches.adopt(r)).toHaveLength(4)
    expect(batches.count, 'one material, one batch').toBe(1)
    expect(batches.instances).toBe(8)
    // The roots held nothing else, so they are gone — which is the second
    // saving: `scene.updateMatrixWorld` walks ~4,500 nodes on the shipped map
    // and the scatter is most of them.
    for (const r of roots) expect(r.parent).toBeNull()
    const drawn: THREE.Object3D[] = []
    scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) drawn.push(o)
    })
    expect(drawn, 'the batch, and nothing else').toHaveLength(1)
  })

  it('keeps the instance transform: a batched placement is drawn where its mesh was', () => {
    const scene = new THREE.Scene()
    const batches = new SceneryBatches(scene)
    const root = rootOf(3, new THREE.MeshBasicMaterial(), scene)
    const before = root.children.map((c) => c.position.x)
    batches.adopt(root)
    const b = batches.meshes[0]!
    const m = new THREE.Matrix4()
    const got = before.map((_, i) => {
      b.getMatrixAt(i, m)
      return m.elements[12]!
    })
    expect(got).toEqual(before)
  })

  it('refuses what it cannot batch, and leaves it drawing', () => {
    const scene = new THREE.Scene()
    const batches = new SceneryBatches(scene)
    // A custom `positionNode` is the real one: batching assigns the instance
    // matrix INTO `positionLocal`, so a graph that reads it means something
    // else once batched — the tree's leaf sway reads `positionLocal.y` for its
    // amplitude and would sway with the terrain height.
    const swaying = new THREE.MeshBasicMaterial() as unknown as { positionNode?: unknown } & THREE.Material
    swaying.positionNode = { isNode: true }
    const glass = new THREE.MeshBasicMaterial({ transparent: true })
    const root = new THREE.Group()
    root.add(meshAt(0, swaying, 0), meshAt(3, glass, 1))
    const skinned = new THREE.SkinnedMesh(box(2), new THREE.MeshBasicMaterial())
    skinned.frustumCulled = false
    root.add(skinned)
    scene.add(root)
    root.updateMatrixWorld(true)

    expect(batches.adopt(root), 'nothing taken').toHaveLength(0)
    expect(batches.count).toBe(0)
    expect(root.parent, 'a root that still draws stays in the scene').toBe(scene)
    expect(root.children).toHaveLength(3)
  })

  it('splits on everything two meshes must agree about before sharing a batch', () => {
    const scene = new THREE.Scene()
    const batches = new SceneryBatches(scene)
    const mat = new THREE.MeshBasicMaterial()
    const root = new THREE.Group()
    const plain = meshAt(0, mat, 0)
    const caster = meshAt(3, mat, 1)
    caster.castShadow = true
    const layered = meshAt(6, mat, 2)
    layered.layers.enable(2)
    const other = meshAt(9, new THREE.MeshBasicMaterial(), 3)
    root.add(plain, caster, layered, other)
    scene.add(root)
    root.updateMatrixWorld(true)
    expect(batches.adopt(root)).toHaveLength(4)
    // Four meshes, four batches: same material but different shadow flag and
    // layer mask, plus one different material. These are in the KEY rather
    // than assumed, so two meshes that disagree land in two batches instead
    // of in one wrong one.
    expect(batches.count).toBe(4)
    for (const b of batches.meshes) {
      // OFF, and that is the fix rather than a regression: with no compaction
      // the draw list is every instance in index order, so the indirect
      // mapping is the identity and cannot go stale (see `batches.ts`). The
      // culling moved up to the cell, and the batch's own bounds do it.
      expect(b.perObjectFrustumCulled, 'no compaction, so no mapping to go stale').toBe(false)
    }
    expect(batches.meshes.some((b) => b.castShadow), 'the caster kept its flag').toBe(true)
    expect(batches.meshes.some((b) => b.layers.mask === layered.layers.mask)).toBe(true)
  })

  it('grows past its starting capacity rather than throwing', () => {
    const scene = new THREE.Scene()
    const batches = new SceneryBatches(scene)
    const mat = new THREE.MeshBasicMaterial()
    // Past START_INSTANCES (128) and past START_VERTS in distinct geometries,
    // which is the pair that would throw: `addInstance` at capacity and
    // `addGeometry` past the arena. Stacked inside ONE cell (0.1 m apart) so
    // this measures growth rather than the spatial bucketing.
    const root = new THREE.Group()
    for (let i = 0; i < 300; i++) root.add(meshAt(i * 0.1, mat, i))
    scene.add(root)
    root.updateMatrixWorld(true)
    expect(batches.adopt(root)).toHaveLength(300)
    expect(batches.instances).toBe(300)
    expect(batches.count).toBe(1)
    const b = batches.meshes[0]!
    expect(b.maxInstanceCount).toBeGreaterThanOrEqual(300)
    // Everything still lands where it was — a growth that reallocated the
    // arena without carrying the data would show here.
    const m = new THREE.Matrix4()
    b.getMatrixAt(299, m)
    expect(m.elements[12]).toBeCloseTo(299 * 0.1, 5)
  })

  /**
   * THE VERTEX ARENA, which is a different growth from the one above and had
   * never actually run.
   *
   * While a fresh batch reserved 96 k vertices, nothing on the shipped map got
   * near it — 178 batches all sat at exactly 98,304 — so `reserve`'s vertex
   * doubling and three's `setGeometrySize` copy were dead code that looked
   * covered. The arena is sized from the opening geometry now, so this path is
   * on every map, and it has to be pinned with the same question the instance
   * growth is: did the data survive the reallocation?
   */
  it('grows its vertex arena past the geometry that opened it, carrying the data', () => {
    const scene = new THREE.Scene()
    const batches = new SceneryBatches(scene)
    const mat = new THREE.MeshBasicMaterial()
    const root = new THREE.Group()
    // 40 DISTINCT geometries (36 verts each non-indexed = 1,440) in ONE cell,
    // which is past the floor the first one sets, so the arena must reallocate.
    for (let i = 0; i < 40; i++) root.add(meshAt(i * 0.1, mat, i))
    scene.add(root)
    root.updateMatrixWorld(true)
    expect(batches.adopt(root)).toHaveLength(40)
    expect(batches.count).toBe(1)
    const b = batches.meshes[0]!
    const arena = b.geometry.getAttribute('position').count
    // It grew — and it grew to something proportionate, not to a fixed slab.
    expect(arena).toBeGreaterThanOrEqual(40 * 36)
    expect(arena).toBeLessThan(40 * 36 * 4)
    // Every placement still draws its own shape where it stood. A realloc that
    // dropped the arena would read as zeroes here, and one that shifted it
    // would read as a neighbour's.
    const m = new THREE.Matrix4()
    b.getMatrixAt(39, m)
    expect(m.elements[12]).toBeCloseTo(39 * 0.1, 5)
    const pos = b.geometry.getAttribute('position')
    let nonZero = 0
    for (let i = 0; i < 40 * 36; i++) if (pos.getX(i) !== 0) nonZero++
    expect(nonZero, 'the copied arena still holds its vertices').toBeGreaterThan(40 * 36 * 0.5)
  })

  it('hands slots back, and the geometry stays for the next placement', () => {
    const scene = new THREE.Scene()
    const batches = new SceneryBatches(scene)
    const mat = new THREE.MeshBasicMaterial()
    const a = rootOf(3, mat, scene)
    const refs = batches.adopt(a)
    expect(batches.instances).toBe(3)
    batches.release(refs)
    expect(batches.instances, 'the placements are gone').toBe(0)
    // …and the batch is reused rather than rebuilt: a despawning tree must not
    // cost the next one a new render object.
    const b = rootOf(2, mat, scene)
    batches.adopt(b)
    expect(batches.count).toBe(1)
    expect(batches.instances).toBe(2)
  })

  it('gives its arenas back on dispose — the studio rebuilds a stage per run', () => {
    const scene = new THREE.Scene()
    const batches = new SceneryBatches(scene)
    const root = rootOf(4, new THREE.MeshBasicMaterial(), scene)
    batches.adopt(root)
    const mesh = batches.meshes[0]!
    let geometryFreed = false
    mesh.geometry.addEventListener('dispose', () => {
      geometryFreed = true
    })
    batches.dispose()
    // `BatchedMesh.dispose` frees the merged geometry and its matrices /
    // indirect textures — the arena, which is the whole allocation.
    expect(geometryFreed, 'the multi-draw arena is freed').toBe(true)
    expect((mesh as unknown as { _indirectTexture: unknown })._indirectTexture).toBeNull()
    expect(mesh.parent, 'and it leaves the scene').toBeNull()
    expect(batches.count).toBe(0)
    expect(batches.instances).toBe(0)
  })

  it('buckets by map cell, so a batch can be culled whole', () => {
    const scene = new THREE.Scene()
    const batches = new SceneryBatches(scene)
    const mat = new THREE.MeshBasicMaterial()
    const root = new THREE.Group()
    // Three placements 200 m apart on one material: three cells, three
    // batches. Same material in one cell would be one.
    for (const x of [0, 200, 400]) root.add(meshAt(x, mat, x))
    root.add(meshAt(10, mat, 7)) // …and a neighbour of the first
    scene.add(root)
    root.updateMatrixWorld(true)
    batches.adopt(root)
    expect(batches.count, 'one per (material, cell)').toBe(3)
    expect(batches.instances).toBe(4)
    // And the bounds are a CELL's, not the map's — which is the whole reason
    // the per-instance culling could be given up.
    for (const b of batches.meshes) {
      b.computeBoundingSphere()
      expect(b.boundingSphere!.radius, 'a cell wide, not a map wide').toBeLessThan(64)
    }
  })

  it('maps every draw slot to its own instance, from any camera — the bug this design removes', () => {
    const scene = new THREE.Scene()
    const batches = new SceneryBatches(scene)
    const mat = new THREE.MeshBasicMaterial()
    const root = rootOf(12, mat, scene)
    batches.adopt(root)
    const b = batches.meshes[0]!
    const internals = b as unknown as {
      _multiDrawCount: number
      _indirectTexture: { image: { data: ArrayLike<number> } }
    }
    // Three cameras that see wildly different amounts of the batch. Under the
    // old design each built a DIFFERENT compacted list, and the mapping that
    // told the shader which matrix to use travelled by a texture whose upload
    // three can skip — so a list from this frame could meet a mapping from an
    // older one and every instance took a neighbour's transform. With no
    // compaction the list is identical every time and the mapping is the
    // identity, so there is nothing left to get out of step.
    for (const [x, z] of [[0, 0], [500, 500], [-40, 12]]) {
      const cam = new THREE.PerspectiveCamera(60, 1.7, 0.1, 1000)
      cam.position.set(x, 5, z)
      cam.lookAt(0, 0, 0)
      cam.updateMatrixWorld(true)
      b.onBeforeRender(null as never, null as never, cam, b.geometry, b.material as THREE.Material, null as never)
      expect(internals._multiDrawCount, 'every instance, every time').toBe(12)
      for (let i = 0; i < 12; i++) {
        expect(internals._indirectTexture.image.data[i], `slot ${i}`).toBe(i)
      }
    }
  })
})
