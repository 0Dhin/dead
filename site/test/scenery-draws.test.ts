import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { ModelSync, type PrimPools } from '@schizo/client'
import { SCATTER, scatterPlacements } from '../../content/world/scatter'
import { TERRAIN } from '../../content/world/terrain'
import { closedShells } from '../../content/world/layout'
import { views } from '../manifest.client'

/**
 * WHAT THE SCATTER ACTUALLY SUBMITS, per pass (WP5 of the tiering plan).
 *
 * The scatter is 357 placements — 143 trees, 166 rocks, 48 mushrooms — drawn
 * as 496 meshes over 537,332 triangles. That total is the number that gets
 * quoted, and it is not the number either pass pays: every one of those meshes
 * is its own scene node with its own bounding sphere, so THREE CULLS THEM ONE
 * BY ONE. Measured over 40 camera placements across the field, the medians are
 *
 *   opaque pass   172 of 496 draws, 187 k of 537 k triangles
 *   shadow pass    12 of 496 draws,  13 k of 537 k triangles
 *
 * — the shadow pass because its box is ±45 m and rides 18 m ahead of the
 * camera (`environment.view.ts`, `followShadow`), which is 90 m of a 512 m map.
 *
 * ── Why this test exists, and what it is defending ──
 *
 * The obvious optimisation is to fold the 496 meshes into one `InstancedMesh`
 * per (archetype, material): the geometry is already shared — twelve
 * archetypes per kind, grown once and cached — so the placements differ only
 * by a transform. It was built, and it was measured, and it is a REGRESSION,
 * because a pool's bounding sphere is the union of its placements and the
 * scatter averages 3.6 placements per archetype spread over the whole map. The
 * same 40 cameras, with 139 pools:
 *
 *   opaque pass   106 draws (−38 %) but 495 k triangles (+165 %)
 *   shadow pass    88 draws (+633 %) and 464 k triangles (+3 470 %)
 *
 * Per-placement culling was doing more work than the draw calls cost. No cell
 * size recovers it either: bucketing pools spatially tightly enough to bound
 * them well drives the pool count from 139 back to 291 at 256 m cells and 471
 * at 64 m, because there is barely more than one placement per (archetype,
 * cell). The shape that WOULD win is `BatchedMesh` — many geometries in one
 * multi-draw with `perObjectFrustumCulled`, so one draw per material AND
 * per-placement culling — and that is a separate, bigger piece of work.
 *
 * So what this pins is the property that makes today's numbers true and that
 * any future pass here has to preserve: every scenery mesh carries real bounds
 * and is individually culled. It also pins the totals, so a change to what a
 * tree is made of is visible as a number rather than as a frame.
 */

const stubPools = { hide: () => {}, unhide: () => {}, renderRotOf: () => undefined } as unknown as PrimPools
const ROOT_PART: Record<string, string> = { tree: 'trunk', rock: 'stone', mushroom: 'cap' }

const bodyAt = (pos: readonly number[], yaw: number) => {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
  return {
    prevPos: [...pos],
    currPos: [...pos],
    errPos: [0, 0, 0],
    prevRot: [q.x, q.y, q.z, q.w],
    currRot: [q.x, q.y, q.z, q.w],
    errRot: [0, 0, 0, 1],
  }
}

/**
 * The scatter, bound through the REAL binder and posed. The body pose is the
 * placement's own rather than the root part's — the part offsets are the sim's
 * business and `scatter.test.ts` pins those; what matters here is that every
 * placement stands somewhere different, which is what makes culling mean
 * anything.
 */
async function scatterScene(): Promise<{ scene: THREE.Scene; meshes: THREE.Mesh[] }> {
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
  const models = new ModelSync(scene, views, stubPools)
  models.frame(world, 1)
  for (let i = 0; i < 400 && models.binding > 0; i++) await new Promise((r) => setTimeout(r, 0))
  expect(models.binding, 'every skin bound').toBe(0)
  models.frame(world, 1)
  scene.updateMatrixWorld(true)
  const meshes: THREE.Mesh[] = []
  scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (m.isMesh) meshes.push(m)
  })
  return { scene, meshes }
}

const tris = (m: THREE.Mesh): number => m.geometry.getAttribute('position').count / 3
const median = (a: number[]): number => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)]!

/** What one frustum submits out of a set of meshes. */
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

const frustumOf = (cam: THREE.Camera): THREE.Frustum => {
  cam.updateMatrixWorld(true)
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
  )
}

/** Forty stances across the field: the play camera (75°, 16:9) and, from the
 *  same spot, the sun's ±45 m shadow box. */
function stances(): { play: THREE.Frustum; shadow: THREE.Frustum }[] {
  const sun = new THREE.Vector3(60, 90, 30).normalize()
  const out: { play: THREE.Frustum; shadow: THREE.Frustum }[] = []
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2
    const rad = 40 + (i % 5) * 45
    const x = Math.cos(a * 1.7) * rad
    const z = Math.sin(a * 2.3) * rad
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
    cam.position.set(x, 10, z)
    cam.lookAt(x + Math.cos(a) * 100, 6, z + Math.sin(a) * 100)
    const box = new THREE.OrthographicCamera(-45, 45, 45, -45, 0.5, 250)
    box.position.set(x + sun.x * 120, 10 + sun.y * 120, z + sun.z * 120)
    box.lookAt(x, 10, z)
    box.updateProjectionMatrix()
    out.push({ play: frustumOf(cam), shadow: frustumOf(box) })
  }
  return out
}

describe('what the scatter costs a frame', () => {
  it('is 821 meshes over 638 k triangles, and 9 materials between them', async () => {
    const { meshes } = await scatterScene()
    // 143 trees (bark, plus leaves on all but the four dead ones), 491 rocks
    // (ADR 0120: boulders with their families, and a finer pass of stones
    // worth a collider on dirt, slopes and shores — the pebbles between them
    // are the grass pipeline's, and cost no draw), 48 mushroom clumps. A
    // change here is a change to the drawn scenery: say so, and re-baseline
    // on purpose. Every mesh is a draw call when it is in frame, which is why
    // the stones pass was cut from 752 rocks to 491 after the first probe.
    expect(meshes.length).toBe(821)
    expect(meshes.reduce((n, m) => n + tris(m), 0)).toBe(637_912)
    // Sharing is not the lever anyone is looking for: bark, five leaf tint
    // buckets, the needle green, stone and mushroom — nine materials over four
    // hundred and ninety-six meshes, and the WebGPU backend keys pipelines by
    // shader anyway.
    const mats = new Set(meshes.map((m) => (m.material as THREE.Material).uuid))
    expect(mats.size).toBeLessThanOrEqual(12)
    // And the geometry behind them is already the archetypes', not a bake per
    // placement: twelve per kind — per tint band and detail for a rock (ADR
    // 0120), which is at most 144 for five hundred stones.
    const geos = new Set(meshes.map((m) => m.geometry.uuid))
    expect(geos.size, 'grown once, shared by every placement of that archetype').toBeLessThan(260)
  })

  it('culls every placement on its own — which is what the passes actually pay', async () => {
    const { meshes } = await scatterScene()
    for (const m of meshes) {
      // The load-bearing property. Turn this off, or fold these into pools
      // whose bounds are the union of placements spread over a 512 m map, and
      // both passes go from submitting a slice of the wood to submitting all
      // of it — see the header for the measured cost of exactly that.
      expect(m.frustumCulled, 'a placement is culled by its own bounds').not.toBe(false)
      if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere()
      const s = m.geometry.boundingSphere!
      expect(Number.isFinite(s.radius)).toBe(true)
      expect(s.radius).toBeGreaterThan(0)
      // A tree's bounds are a tree's, not a wood's.
      expect(s.radius, 'tight bounds, or culling buys nothing').toBeLessThan(20)
    }
  })

  it('submits about a third of the wood to the opaque pass and a fortieth to the shadow', async () => {
    const { meshes } = await scatterScene()
    const total = meshes.reduce((n, m) => n + tris(m), 0)
    const play = stances().map((s) => submits(meshes, s.play))
    const shadow = stances().map((s) => submits(meshes, s.shadow))
    const playDraws = median(play.map((r) => r.draws))
    const playTris = median(play.map((r) => r.triangles))
    const shadowDraws = median(shadow.map((r) => r.draws))
    const shadowTris = median(shadow.map((r) => r.triangles))
    // Measured medians on this recipe: 172 draws / 187 k triangles opaque,
    // 12 draws / 13 k triangles in the ±45 m shadow box. The bounds below are
    // loose enough to survive a re-tuned wood and tight enough that losing
    // per-placement culling fails them.
    expect(playDraws).toBeLessThan(meshes.length * 0.45)
    expect(playTris).toBeLessThan(total * 0.45)
    expect(shadowDraws, 'the shadow box is 90 m of a 512 m map').toBeLessThan(meshes.length * 0.08)
    expect(shadowTris).toBeLessThan(total * 0.08)
    // And it is really culling, not an empty frustum.
    expect(playDraws).toBeGreaterThan(20)
    expect(Math.max(...shadow.map((r) => r.draws))).toBeGreaterThan(20)
  })
})
