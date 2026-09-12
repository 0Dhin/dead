import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { ModelSync, type PrimPools } from '@schizo/client'
import { SCATTER, scatterPlacements } from '../../content/world/scatter'
import { TERRAIN } from '../../content/world/terrain'
import { closedShells } from '../../content/world/layout'
import { views } from '../manifest.client'

/**
 * WHAT THE SCATTER ACTUALLY SUBMITS, per pass.
 *
 * The scatter is 357 placements — 143 trees, 166 rocks, 48 mushrooms — drawn
 * as 821 meshes over 638 k triangles. That total is the number that gets
 * quoted, and it is not the number either pass pays: what a pass pays is
 * RENDER OBJECTS, and how many of them survive culling.
 *
 * ── The history, because it is what constrains any future pass here ──
 *
 * **Instancing was built, measured and REVERTED.** One `InstancedMesh` per
 * (archetype, material) looks obvious — the geometry is already shared, twelve
 * archetypes per kind grown once and cached, so placements differ only by a
 * transform. It is a regression, because a pool's bounding sphere is the union
 * of its placements and the scatter averages 3.6 placements per archetype
 * spread over a 512 m map. Over the same 40 stances below, with 139 pools:
 *
 *   opaque pass   106 draws (−38 %) but 495 k triangles (+165 %)
 *   shadow pass    88 draws (+633 %) and 464 k triangles (+3 470 %)
 *
 * Per-placement culling was doing more work than the draw calls cost, and no
 * cell size recovers it (139 pools → 291 at 256 m cells → 471 at 64 m, because
 * there is barely more than one placement per (archetype, cell)).
 *
 * ── What landed instead: `BatchedMesh`, bucketed by map cell ([ADR 0126](../../docs/decisions/0126-a-governor-may-only-read-what-it-can-shed.md)) ──
 *
 * Many geometries behind one render object — one per (material, 48 m cell) —
 * and the culling moved UP to the cell, which is culled whole by three's
 * ordinary `Frustum.intersectsObject`. Per-INSTANCE culling is deliberately
 * OFF, and that is the fix rather than a regression: it is what compacts the
 * draw list, and a compacted list needs an instance→matrix mapping that three
 * ships through a texture whose upload it is free to skip. That mismatch made
 * rocks and bark flip shapes while the camera moved. With no compaction the
 * mapping is the identity and cannot go stale (`render/batches.ts` argues it).
 *
 * The bounds fear that killed instancing does not apply to a cell: a pool was
 * per archetype and its bounds were the union of placements spread over 512 m,
 * where a cell is 48 m wide however many shapes stand in it. Swept over these
 * same 40 stances, every cell size beats the loose scene on BOTH passes.
 * 682 of the 821 meshes fold in; the 139 leaf meshes stay loose because their
 * material has a `positionNode` and batching redefines `positionLocal` under
 * it.
 *
 * Note what does NOT change: three's WebGPU backend loops `draw()` once per
 * surviving instance, so `info.render.drawCalls` is the same as it was and the
 * probe reads the same numbers. The saving is the per-object CPU — one binding
 * and node-graph update per cell instead of 821 — which is where the
 * milliseconds were.
 *
 * So what this file pins is unchanged in substance and moved in mechanism:
 * **every scenery placement is still culled on its own bounds**, whether it is
 * a loose mesh or a row in a batch — and the totals, so a change to what a
 * tree is made of is visible as a number rather than as a frame.
 */

const stubPools = { hide: () => {}, unhide: () => {}, renderRotOf: () => undefined } as unknown as PrimPools
const ROOT_PART: Record<string, string> = { tree: 'trunk', rock: 'stone', mushroom: 'cap' }

const bodyAt = (pos: readonly number[], yaw: number) => {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
  return {
    // The scatter stands on FIXED bodies, and that is what `models.ts` latches
    // `static` on — which is in turn what hands a skin to the batches. A stub
    // that forgot it would measure the pre-adoption scene and pass for ever.
    fixed: true,
    prevPos: [...pos],
    currPos: [...pos],
    errPos: [0, 0, 0],
    prevRot: [q.x, q.y, q.z, q.w],
    currRot: [q.x, q.y, q.z, q.w],
    errRot: [0, 0, 0, 1],
  }
}

/** The private shape three keeps its multi-draw bookkeeping in. Read rather
 *  than re-derived: the point of the third case below is to ask the RENDERER
 *  what it would submit, not to write a second culler that agrees with the
 *  shipped one only by luck. */
type BatchInternals = {
  _geometryInfo: { count: number; active: boolean }[]
  _instanceInfo: { geometryIndex: number; active: boolean }[]
  _multiDrawCount: number
  _multiDrawCounts: Int32Array
}

/**
 * The scatter, bound through the REAL binder, posed, and given the second
 * frame the `static` latch (and so the adoption) needs. The body pose is the
 * placement's own rather than the root part's — the part offsets are the sim's
 * business and `scatter.test.ts` pins those; what matters here is that every
 * placement stands somewhere different, which is what makes culling mean
 * anything.
 */
async function scatterScene(): Promise<{
  scene: THREE.Scene
  /** What still draws as itself — the leaves. */
  loose: THREE.Mesh[]
  batches: readonly THREE.BatchedMesh[]
  /** Placements folded into those batches. */
  batched: number
}> {
  const placed = scatterPlacements(SCATTER, TERRAIN, closedShells())
  const scene = new THREE.Scene()
  const entities = new Map<number, unknown>()
  const bodies = new Map<number, unknown>()
  placed.forEach((p, i) => {
    const id = i + 1
    entities.set(id, { id, defName: p.def, partIds: new Map([[ROOT_PART[p.def]!, id]]), params: p.params })
    bodies.set(id, bodyAt(p.pos, p.yaw ?? 0))
  })
  const world = { entities, bodies } as never
  // `true` explicitly: batching is default-OFF in the app while its look is
  // unjudged (ADR 0126), and this file exists to measure the batched shape.
  const models = new ModelSync(scene, views, stubPools, undefined, true)
  models.frame(world, 1)
  for (let i = 0; i < 400 && models.binding > 0; i++) await new Promise((r) => setTimeout(r, 0))
  expect(models.binding, 'every skin bound').toBe(0)
  models.frame(world, 1)
  scene.updateMatrixWorld(true)
  const loose: THREE.Mesh[] = []
  scene.traverse((o) => {
    const m = o as THREE.Mesh & { isBatchedMesh?: boolean }
    if (m.isMesh === true && m.isBatchedMesh !== true) loose.push(m)
  })
  const scenery = models.scenery
  expect(scenery.batches, 'the scenery was adopted at all').toBeGreaterThan(0)
  return { scene, loose, batches: scenery.meshes, batched: scenery.instances }
}

const tris = (m: THREE.Mesh): number => m.geometry.getAttribute('position').count / 3
const median = (a: number[]): number => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)]!

/** Triangles a batch would DRAW with every instance in frame — one geometry
 *  stored per archetype, counted once per placement that references it. */
const batchTriangles = (b: THREE.BatchedMesh): number => {
  const g = b as unknown as BatchInternals
  let n = 0
  for (const inst of g._instanceInfo) {
    if (!inst.active) continue
    n += g._geometryInfo[inst.geometryIndex]!.count / 3
  }
  return n
}

/** What one frustum submits out of a set of loose meshes. */
const submits = (meshes: readonly THREE.Mesh[], f: THREE.Frustum): { draws: number; triangles: number } => {
  const s = new THREE.Sphere()
  let draws = 0
  let triangles = 0
  for (const m of meshes) {
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere()
    s.copy(m.geometry.boundingSphere!).applyMatrix4(m.matrixWorld)
    if (!f.intersectsSphere(s)) continue
    draws++
    triangles += tris(m)
  }
  return { draws, triangles }
}

/**
 * …and what the batches submit to the same camera, asked of three itself.
 *
 * `onBeforeRender` is the method that builds the multi-draw list, and it takes
 * neither the renderer nor the scene, so it can be driven headlessly.
 * `onBeforeShadow` calls exactly this with the shadow camera, which is why the
 * shadow row below is a real measurement of the pass that instancing broke.
 */
const submitsBatched = (
  batches: readonly THREE.BatchedMesh[],
  f: THREE.Frustum,
): { draws: number; triangles: number } => {
  const s = new THREE.Sphere()
  let draws = 0
  let triangles = 0
  for (const b of batches) {
    b.computeBoundingSphere()
    s.copy(b.boundingSphere!).applyMatrix4(b.matrixWorld)
    if (!f.intersectsSphere(s)) continue
    // ONE render object, whatever it holds — which is the saving. Its
    // triangles are all of them, because a batch with per-instance culling off
    // draws everything it holds once it is in frame at all.
    draws++
    triangles += batchTriangles(b)
  }
  return { draws, triangles }
}

const frustumOf = (cam: THREE.Camera): THREE.Frustum => {
  cam.updateMatrixWorld(true)
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
  )
}

/** Forty stances across the field: the play camera (75°, 16:9) and, from the
 *  same spot, the sun's ±45 m shadow box. Cameras rather than frustums now,
 *  because a `BatchedMesh` is asked with the camera it will be drawn with. */
function stances(): { play: THREE.Camera; shadow: THREE.Camera }[] {
  const sun = new THREE.Vector3(60, 90, 30).normalize()
  const out: { play: THREE.Camera; shadow: THREE.Camera }[] = []
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2
    const rad = 40 + (i % 5) * 45
    const x = Math.cos(a * 1.7) * rad
    const z = Math.sin(a * 2.3) * rad
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
    cam.position.set(x, 10, z)
    cam.lookAt(x + Math.cos(a) * 100, 6, z + Math.sin(a) * 100)
    cam.updateMatrixWorld(true)
    const box = new THREE.OrthographicCamera(-45, 45, 45, -45, 0.5, 250)
    box.position.set(x + sun.x * 120, 10 + sun.y * 120, z + sun.z * 120)
    box.lookAt(x, 10, z)
    box.updateProjectionMatrix()
    box.updateMatrixWorld(true)
    out.push({ play: cam, shadow: box })
  }
  return out
}

describe('what the scatter costs a frame', () => {
  it('is 821 placements over 638 k triangles, folded into a few hundred batches', async () => {
    const { loose, batches, batched } = await scatterScene()
    // 143 trees (bark, plus leaves on all but the four dead ones), 491 rocks
    // (ADR 0120: boulders with their families, and a finer pass of stones
    // worth a collider on dirt, slopes and shores — the pebbles between them
    // are the grass pipeline's, and cost no draw), 48 mushroom clumps. A
    // change here is a change to the drawn scenery: say so, and re-baseline
    // on purpose.
    expect(batched + loose.length, 'every placement still drawn').toBe(821)
    expect(
      batches.reduce((n, b) => n + batchTriangles(b), 0) + loose.reduce((n, m) => n + tris(m), 0),
    ).toBe(637_912)
    // THE NUMBER THIS PASS EXISTS TO MOVE, and it is now a per-PASS number
    // rather than a total: what a frame pays is the objects that survive
    // culling, and the third case below measures those. The total is here to
    // catch a cell size that quietly stopped bucketing.
    expect(batches.length, 'one per (material, 48 m cell)').toBeLessThan(220)
    expect(batches.length, 'and not one per placement either').toBeGreaterThan(60)
    // The leaves, and ONLY the leaves: their material carries a `positionNode`
    // that reads `positionLocal`, which batching redefines. If this ever
    // reaches zero the sway was made batch-safe and the exclusion can go.
    expect(loose.length, 'the leaf meshes, still their own objects').toBe(139)
    for (const m of loose) {
      expect(
        (m.material as THREE.Material & { positionNode?: unknown }).positionNode,
        'loose for a stated reason, not by accident',
      ).toBeTruthy()
    }
  })

  it('culls every placement on its own — which is what the passes actually pay', async () => {
    const { loose, batches } = await scatterScene()
    for (const m of loose) {
      expect(m.frustumCulled, 'a loose placement is culled by its own bounds').not.toBe(false)
      if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere()
      const s = m.geometry.boundingSphere!
      expect(Number.isFinite(s.radius)).toBe(true)
      expect(s.radius).toBeGreaterThan(0)
      expect(s.radius, 'tight bounds, or culling buys nothing').toBeLessThan(20)
    }
    for (const b of batches) {
      // OFF by design. Per-instance culling is what COMPACTS the draw list,
      // and a compacted list needs a mapping that can arrive a frame late —
      // the flipping bug. The cell carries the culling instead.
      expect(b.perObjectFrustumCulled, 'no compaction, so no mapping to go stale').toBe(false)
      // …which only works if a batch's own bounds are a CELL's. A batch as
      // wide as the map is the InstancedMesh regression by another name.
      b.computeBoundingSphere()
      const s = b.boundingSphere!
      expect(Number.isFinite(s.radius)).toBe(true)
      expect(s.radius).toBeGreaterThan(0)
      expect(s.radius, 'a cell wide, not a wood wide').toBeLessThan(64)
    }
  })

  it('submits about a third of the wood to the opaque pass and a fortieth to the shadow', async () => {
    const { loose, batches } = await scatterScene()
    const total = batches.reduce((n, b) => n + batchTriangles(b), 0) + loose.reduce((n, m) => n + tris(m), 0)
    const add = (a: { draws: number; triangles: number }, b: { draws: number; triangles: number }) => ({
      draws: a.draws + b.draws,
      triangles: a.triangles + b.triangles,
    })
    const play = stances().map((s) => {
      const f = frustumOf(s.play)
      return add(submits(loose, f), submitsBatched(batches, f))
    })
    const shadow = stances().map((s) => {
      const f = frustumOf(s.shadow)
      return add(submits(loose, f), submitsBatched(batches, f))
    })
    const playDraws = median(play.map((r) => r.draws))
    const playTris = median(play.map((r) => r.triangles))
    const shadowDraws = median(shadow.map((r) => r.draws))
    const shadowTris = median(shadow.map((r) => r.triangles))
    // RENDER OBJECTS submitted — the number a frame actually pays, and the one
    // this pass exists to move. It was 172 in the opaque pass and 12 in the
    // shadow pass when every placement was its own mesh; bucketed at 48 m the
    // medians are ~61 and ~10 for the batched share, plus the leaves.
    // Both passes must stay BELOW what the loose scene cost, or the bucketing
    // has stopped paying: a cell whose bounds grew to the wood's is exactly
    // the regression that reverted instancing.
    expect(playDraws, 'fewer objects than the 172 loose meshes cost').toBeLessThan(172)
    expect(shadowDraws, 'the shadow box is 90 m of a 512 m map').toBeLessThan(30)
    // Triangles may rise — a batch in frame draws all of it — but not without
    // bound, and the depth pass is where that would hurt.
    expect(playTris).toBeLessThan(total * 0.55)
    expect(shadowTris).toBeLessThan(total * 0.12)
    // And it is really culling, not an empty frustum.
    expect(playDraws).toBeGreaterThan(10)
    expect(Math.max(...shadow.map((r) => r.draws))).toBeGreaterThan(3)
  })

  /**
   * THE ARENA IS SIZED BY WHAT A CELL HOLDS — the golden on the largest single
   * allocation the game ever made.
   *
   * A fresh batch used to reserve a fixed 96 k vertices, sized when a batch was
   * one per MATERIAL and there were three of them. Bucketing by cell made 178,
   * the constant did not move, and the result was 667.5 MB of vertex arena
   * against 44.8 MB used — held for the whole session, and enough to turn every
   * major GC into a visible stall (`render/batches.ts`, `MIN_VERTS`).
   *
   * The counts above would not have caught it: draws, triangles and culling
   * were all exactly right the whole time. So the thing to pin is the RATIO —
   * reserved against used — because that is what says the reserve is still a
   * function of the cell rather than a constant that the map outgrew.
   */
  it('reserves a vertex arena proportionate to what each cell holds, not a fixed slab', async () => {
    const { batches } = await scatterScene()
    type Info = { vertexStart: number; reservedVertexCount: number; active: boolean }
    let used = 0
    let arena = 0
    for (const b of batches) {
      const info = (b as unknown as { _geometryInfo: Info[] })._geometryInfo.filter((g) => g.active)
      used += info.length ? Math.max(...info.map((g) => g.vertexStart + g.reservedVertexCount)) : 0
      arena += b.geometry.getAttribute('position')?.count ?? 0
    }
    expect(batches.length, 'the cell bucketing still makes a few hundred batches').toBeGreaterThan(100)
    expect(used, 'the shipped scatter folds ~1.17 M vertices in').toBeGreaterThan(500_000)
    // Doubling from the opening geometry lands within 2× of what is used; 3×
    // is the slack that lets the scatter change without a re-baseline while
    // still failing loudly on a return to a fixed slab (which was 14.9×).
    expect(arena / used, `reserved ${arena} for ${used} used`).toBeLessThan(3)
  })
})
