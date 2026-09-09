import * as THREE from 'three'

/**
 * STATIC SKINS, BATCHED — one render object per (material × map cell) instead
 * of one per placement, which on the shipped map is 317 objects against 821
 * ([ADR 0126](../../../../docs/decisions/0126-a-governor-may-only-read-what-it-can-shed.md)).
 *
 * ── WHY THE BATCHES ARE BUCKETED BY MAP CELL ──
 *
 * Because the first cut of this file had a REPRODUCED bug, and the bucketing is
 * what removes its cause rather than patching it.
 *
 * One batch per material, with `perObjectFrustumCulled`, made rocks and tree
 * bark flip between shapes while the camera moved. Nothing on the CPU was
 * wrong — the arena, the draw ranges, the instance mapping and the matrices
 * were all provably right. The fault was WHEN the mapping reached the GPU:
 * three builds the COMPACTED draw list in `onBeforeRender` (`_multiDrawStarts`
 * / `_multiDrawCounts`, read straight off the object at draw time) but the
 * instance→matrix mapping travels through `_indirectTexture`, whose upload is
 * gated by `Nodes.needsRefresh` → `NodeMaterialObserver`. That observer judges
 * "changed" from the world matrix, the material and the geometry — and a batch
 * whose indirect texture just changed looks unchanged by all three. So the draw
 * list could be this frame's while the mapping was an older frame's, and every
 * instance took a neighbour's transform. A stable cull set hid it completely;
 * walking is what showed it.
 *
 * **The mapping is only needed because the list is COMPACTED.** With
 * `perObjectFrustumCulled = false` no instance is ever skipped, the list is
 * every instance in index order, `indirectArray[i] === i` for ever, and no
 * upload timing can hurt — `onBeforeRender` even early-outs after the first
 * build. What that costs is per-placement culling, which is the whole reason
 * `InstancedMesh` was reverted. So the culling moves UP a level: a batch per
 * (material × map cell), whose union bounds are one cell wide, culled whole by
 * three's ordinary `Frustum.intersectsObject`.
 *
 * That is the arithmetic `horde-procgen.md` ran for instancing and got the
 * wrong answer from, for a reason worth keeping straight: a POOL is per
 * archetype, and the scatter averages ~1 placement per (archetype, cell), so
 * bucketing pools just multiplies pools. A BATCH holds every archetype in the
 * cell at once, so a cell is one object however many shapes stand in it.
 *
 * ── WHAT THIS IS FOR ──
 *
 * A `ModelSkin` on a fixed body (`models.ts`, the `static` latch) is a subtree
 * that will never move again. The scatter alone is ~680 of them. Three costs
 * are paid per RENDER OBJECT, not per triangle, and they were the largest
 * block in the frame: measured live at LOW on a discrete desktop, hiding the
 * scenery groups took the render submit from **8.0 ms to 3.7** in an empty
 * world (9.9 ms frame → 4.9) and from **9.6 to 5.7** at `horde=400` — bindings
 * 1.83 → 0.77, node graphs 1.07 → 0.24. The GPU never moved:
 * 2.1 ms against 1.4. It is per-object CPU, and the only way to stop paying it
 * is to stop having the objects.
 *
 * ── WHY `BatchedMesh` AND NOT `InstancedMesh` ──
 *
 * Because instancing was built, measured and REVERTED, and the reason is
 * pinned by `site/test/scenery-draws.test.ts`. Every scenery mesh carried its
 * own bounding sphere, so three culled each one: over 40 camera stances the
 * medians were 172 draws in the opaque pass and **12 in the shadow pass**,
 * whose box is ±45 m of a 512 m map. One `InstancedMesh` per
 * archetype makes the pool's bounds the union of its placements, and the
 * scatter averages 3.6 placements per archetype spread over the whole map — so
 * nearly every pool intersects the shadow box and drags all its instances in:
 * 88 shadow draws and 464 k triangles, a 35× regression. Spatial bucketing
 * does not rescue it (139 pools → 291 at 256 m cells → 471 at 64 m).
 *
 * `BatchedMesh` is the shape that keeps both halves: many geometries behind one
 * render object, with `perObjectFrustumCulled` testing every instance against
 * the camera on its own bounds — and three drives that from `onBeforeShadow`
 * with the SHADOW camera too (`BatchedMesh.js`), which is exactly the property
 * instancing lost.
 *
 * ── WHAT COLLAPSES, PRECISELY, BECAUSE THE PROBE WILL NOT SHOW IT ──
 *
 * Not the draw calls. On three r185's WebGPU backend a batch is not one
 * multi-draw: `WebGPUBackend` loops `passEncoderGPU.draw()` once per surviving
 * instance, so `info.render.drawCalls` is unchanged and `npm run probe` reads
 * the same numbers it did. What collapses is the RENDER OBJECT — one
 * `_projectObject` visit, one binding update, one node-graph update, one
 * pipeline and bind-group set, instead of one of each per placement. Which is
 * where the milliseconds actually were: `backend.draw` was 0.57 ms of the 8 ms
 * submit, and bindings plus node graphs were 2.9.
 *
 * ── THE RULE FOR WHAT MAY BE ADOPTED, AND WHY IT IS CONSERVATIVE ──
 *
 * Adoption is opt-out by construction: anything this file is not certain about
 * is LEFT ALONE and goes on drawing exactly as it did. A mesh joins a batch
 * only if it is a plain `Mesh` with a single material, no skinning, no custom
 * `positionNode`, and it is opaque.
 *
 * The `positionNode` rule is the one worth stating, because it is not caution
 * — it is a correctness boundary. Batching works by having three assign the
 * per-instance matrix INTO `positionLocal` (`three/src/nodes/accessors/Batch.js`)
 * before the material's own `positionNode` is evaluated, so a graph that reads
 * `positionLocal` reads a different quantity once its mesh is batched. The
 * tree's leaf sway is exactly that shape — its amplitude is `positionLocal.y`,
 * the card's height up the trunk — and under batching that becomes height
 * above the batch origin, so a tree on a hill would sway with the hill. The
 * leaves therefore stay loose (139 meshes of 821 on the shipped map). Making
 * them batchable is a content change — bake the local height into an attribute
 * — and it belongs beside the sway, not here.
 *
 * Everything else that could differ between two meshes sharing a material —
 * the attribute layout, indexed-ness, `castShadow`, `receiveShadow`, the layer
 * mask, `renderOrder` — is part of the batch KEY rather than an assumption, so
 * two meshes that disagree land in two batches instead of in one wrong one.
 * And every `BatchedMesh` call that can throw on a mismatch is inside a
 * try/catch that falls back to leaving the mesh where it was: a batching bug
 * has to be able to cost a frame's worth of draw calls, never a missing tree.
 */

/**
 * m — the side of a batching cell.
 *
 * The trade is bounds tightness against object count, and it was swept over
 * the shipped scatter's 682 batchable placements at the 40 camera stances
 * `site/test/scenery-draws.test.ts` uses. Medians, and the row that matters is
 * RENDER OBJECTS submitted, because that is the cost this whole file exists to
 * cut:
 *
 * | cell | batches | opaque objects | shadow objects | shadow tris |
 * |------|---------|----------------|----------------|-------------|
 * | loose (before) | 821 | 172 | 12 | 13 k |
 * | 16 m | 447 | 147 | 10 | 11 k |
 * | 32 m | 280 |  97 |  9 | 14 k |
 * | 48 m | 177 |  61 | 10 | 20 k |
 * | 64 m | 126 |  44 |  8 | 29 k |
 *
 * Every cell size beats the loose scene on BOTH passes, which is the answer to
 * the fear that killed instancing: a cell's bounds are a cell wide however many
 * shapes stand in it, so no batch ever drags the far side of the map into the
 * ±45 m shadow box. What grows with the cell is triangles, and only in the
 * depth pass — 48 m against 64 m is 20 k rather than 29 k for four more opaque
 * objects, and triangles are the GPU's half, measured at 2–4 ms of a 26 ms
 * frame. So: the conservative side of the knee, on the axis that caused the
 * last revert.
 */
const CELL_M = 48

/** Instances a fresh batch is sized for, and the floor it grows from. Most
 *  batches on the shipped map hold 48–491, and growth is a reallocation of
 *  every buffer — cheap during the loading beat, and never on a play frame,
 *  because a static skin is adopted the frame after it binds. */
const START_INSTANCES = 128
/** Vertices a fresh batch reserves. The shipped map's three scenery batches
 *  need 140 k / 167 k / 67 k of DISTINCT geometry (491 rocks share 127 shapes,
 *  143 trunks share 37), so this covers the smallest outright and doubles
 *  twice for the largest. */
const START_VERTS = 96 * 1024

/** Where one adopted mesh went, so a despawning skin can hand its slot back. */
export interface BatchRef {
  batch: Batch
  instanceId: number
}

interface Batch {
  mesh: THREE.BatchedMesh
  /** Geometry uuid → the id `addGeometry` returned, so N placements of one
   *  archetype store ONE copy of its vertices and N transforms. */
  geoIds: Map<string, number>
  maxInstances: number
  maxVerts: number
  maxIdx: number
  usedInstances: number
  usedVerts: number
  usedIdx: number
}

/** A mesh three can put in a batch, and every reason it might not be. */
const batchable = (o: THREE.Object3D): o is THREE.Mesh => {
  const m = o as THREE.Mesh
  if (!m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) return false
  if (Array.isArray(m.material)) return false
  const mat = m.material as THREE.Material & { positionNode?: unknown }
  // See the header: batching redefines `positionLocal`, so a graph that reads
  // it means something else once batched.
  if (mat.positionNode != null) return false
  // A batch has no per-instance ordering, so a blended surface would lose its
  // back-to-front sort. Nothing in the scenery is transparent today; this is
  // the guard that keeps it true.
  if (mat.transparent === true) return false
  if (!m.geometry?.getAttribute('position')) return false
  return true
}

/** Everything two meshes must agree on before they may share one batch — the
 *  map cell included, which is what lets the batch be culled as a whole and so
 *  what lets `perObjectFrustumCulled` stay off (see the header). */
const keyOf = (m: THREE.Mesh): string => {
  const e = m.matrixWorld.elements
  const cx = Math.floor(e[12]! / CELL_M)
  const cz = Math.floor(e[14]! / CELL_M)
  const g = m.geometry
  const attrs = Object.keys(g.attributes)
    .sort()
    .map((n) => `${n}:${g.getAttribute(n).itemSize}:${g.getAttribute(n).normalized ? 1 : 0}`)
    .join(',')
  const mat = m.material as THREE.Material
  return `${mat.uuid}|${attrs}|i${g.getIndex() === null ? 0 : 1}|c${m.castShadow ? 1 : 0}|r${m.receiveShadow ? 1 : 0}|L${m.layers.mask}|o${m.renderOrder}|@${cx},${cz}`
}

export class SceneryBatches {
  private readonly batches = new Map<string, Batch>()
  /** Keys already reported as unbatchable, so a refusal warns once rather
   *  than once per placement. */
  private readonly warned = new Set<string>()

  constructor(private readonly scene: THREE.Object3D) {}

  /** How many render objects the adopted scenery now costs — the number the
   *  whole exercise is about, and what a test reads instead of counting
   *  meshes. */
  get count(): number {
    return this.batches.size
  }

  /** Instances across every batch, for the same reason. */
  get instances(): number {
    let n = 0
    for (const b of this.batches.values()) n += b.usedInstances
    return n
  }

  /** Every batch, for a test that wants to drive `onBeforeRender` and read
   *  what a camera would actually submit. */
  get meshes(): readonly THREE.BatchedMesh[] {
    return [...this.batches.values()].map((b) => b.mesh)
  }

  /**
   * Take every batchable mesh under `root` into a shared multi-draw.
   *
   * `root.matrixWorld` must be current — `models.ts` calls this immediately
   * after `updateMatrixWorld(true)`, on the frame it decides the skin will
   * never move again. The instance transform is the mesh's WORLD matrix and
   * the batch itself sits at identity, so the scene graph the mesh came from
   * stops mattering, which is the whole point: the nodes go away with it.
   */
  adopt(root: THREE.Object3D): BatchRef[] {
    const refs: BatchRef[] = []
    const take: THREE.Mesh[] = []
    root.traverse((o) => {
      if (batchable(o)) take.push(o)
    })
    for (const mesh of take) {
      const ref = this.take(mesh)
      if (ref === null) continue
      refs.push(ref)
      mesh.removeFromParent()
    }
    // A root whose every drawable left is scene-graph weight and nothing else
    // — take it off the walk entirely. `scene.updateMatrixWorld` is ~2 ms over
    // ~4,500 nodes on the shipped map and the scatter is most of them.
    if (refs.length > 0 && !hasDrawable(root)) root.removeFromParent()
    return refs
  }

  /** Hand the slots back — a despawning skin, or a dropped instance. The
   *  geometry stays: archetypes are shared and another placement will want it. */
  release(refs: readonly BatchRef[]): void {
    for (const { batch, instanceId } of refs) {
      try {
        batch.mesh.deleteInstance(instanceId)
        batch.usedInstances--
      } catch {
        // `deleteInstance` throws on an id this batch no longer knows — a
        // double release, or a slot freed by `dispose`. Nothing to give back.
      }
    }
  }

  /** Give the arenas back. Called by `ModelSync.dispose`, which the studio
   *  runs every time it rebuilds a stage. */
  dispose(): void {
    for (const b of this.batches.values()) {
      b.mesh.removeFromParent()
      b.mesh.dispose()
      b.geoIds.clear()
    }
    this.batches.clear()
    this.warned.clear()
  }

  private take(mesh: THREE.Mesh): BatchRef | null {
    const key = keyOf(mesh)
    let batch = this.batches.get(key)
    try {
      if (!batch) {
        batch = this.make(mesh)
        this.batches.set(key, batch)
      }
      const geo = mesh.geometry
      let geoId = batch.geoIds.get(geo.uuid)
      if (geoId === undefined) {
        const verts = geo.getAttribute('position').count
        const idx = geo.getIndex()?.count ?? 0
        this.reserve(batch, verts, idx)
        // Bounds are what `perObjectFrustumCulled` tests against — a geometry
        // with none would be a placement that is never culled, which is the
        // regression this whole file exists to avoid.
        if (!geo.boundingBox) geo.computeBoundingBox()
        if (!geo.boundingSphere) geo.computeBoundingSphere()
        geoId = batch.mesh.addGeometry(geo)
        batch.geoIds.set(geo.uuid, geoId)
        batch.usedVerts += verts
        batch.usedIdx += idx
      }
      if (batch.usedInstances + 1 > batch.maxInstances) {
        batch.maxInstances = Math.max(batch.maxInstances * 2, batch.usedInstances + 1)
        batch.mesh.setInstanceCount(batch.maxInstances)
      }
      const instanceId = batch.mesh.addInstance(geoId)
      batch.mesh.setMatrixAt(instanceId, mesh.matrixWorld)
      batch.usedInstances++
      // The batch is culled on ITS OWN bounds now, so they have to grow with
      // what it holds. Null is the "recompute me" signal `Frustum` itself
      // honours, and it costs one union per cell per change rather than a
      // sphere per placement per frame.
      batch.mesh.boundingSphere = null
      batch.mesh.boundingBox = null
      return { batch, instanceId }
    } catch (err) {
      // The fallback that makes this safe to ship: the mesh stays where it is
      // and draws as it always did. Warn once per key so a real mismatch is
      // visible without a per-placement flood.
      if (!this.warned.has(key)) {
        this.warned.add(key)
        console.warn('[schizo] scenery batch refused a mesh — drawing it loose:', err)
      }
      return null
    }
  }

  private make(mesh: THREE.Mesh): Batch {
    const b: THREE.BatchedMesh = new THREE.BatchedMesh(
      START_INSTANCES,
      START_VERTS,
      START_VERTS * 2,
      mesh.material as THREE.Material,
    )
    b.name = 'scenery-batch'
    // Carried from the source rather than assumed — they are in the key
    // precisely so this is a copy and not a guess.
    b.castShadow = mesh.castShadow
    b.receiveShadow = mesh.receiveShadow
    b.layers.mask = mesh.layers.mask
    b.renderOrder = mesh.renderOrder
    // THE TWO FLAGS THAT MAKE THE MAPPING SAFE (see the header). With both
    // off, `onBeforeRender` builds the draw list once — every instance, in
    // index order — so `indirectArray[i] === i` for ever and the frame it is
    // uploaded on cannot matter. Culling is the CELL's job now: `frustumCulled`
    // stays on, and a batch's bounds are one cell wide rather than a map wide.
    b.perObjectFrustumCulled = false
    b.sortObjects = false
    this.scene.add(b)
    return {
      mesh: b,
      geoIds: new Map(),
      maxInstances: START_INSTANCES,
      maxVerts: START_VERTS,
      maxIdx: START_VERTS * 2,
      usedInstances: 0,
      usedVerts: 0,
      usedIdx: 0,
    }
  }

  /** Grow the vertex/index arena before `addGeometry` can throw on it.
   *  `setGeometrySize` reallocates, so this doubles rather than fitting — a
   *  batch that grows once per archetype would copy its whole arena 127 times. */
  private reserve(batch: Batch, verts: number, idx: number): void {
    let v = batch.maxVerts
    let i = batch.maxIdx
    while (batch.usedVerts + verts > v) v *= 2
    while (batch.usedIdx + idx > i) i *= 2
    if (v !== batch.maxVerts || i !== batch.maxIdx) {
      batch.mesh.setGeometrySize(v, i)
      batch.maxVerts = v
      batch.maxIdx = i
    }
  }
}

/** Whether anything under here still draws or lights — the test for "this
 *  subtree is now pure scene-graph weight". */
const hasDrawable = (root: THREE.Object3D): boolean => {
  let found = false
  root.traverse((o) => {
    const d = o as THREE.Mesh & { isLight?: boolean; isSprite?: boolean; isPoints?: boolean; isLine?: boolean }
    if (d.isMesh === true || d.isLight === true || d.isSprite === true || d.isPoints === true || d.isLine === true) found = true
  })
  return found
}
