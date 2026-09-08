// The froxel volume, headlessly (docs/froxel-fog.md). Same split every other
// TSL suite makes: node CONSTRUCTION is pure JS and provable here; whether the
// air LOOKS right is real hardware's question (C3). What is pinned is the part
// a comment cannot hold to account — the slice mapping, which both compute
// passes and the apply tap all derive independently and must agree on.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { FROXEL_GRID, FROX_REST, froxelDist, froxelSlice, makeFroxels } from '../../content/world/froxel.view'
import { QUALITY } from '../../content/world/quality.view'
import { pass } from 'three/tsl'

function stubView() {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
  return {
    scene,
    camera,
    scenePass: pass(scene, camera),
    post: { outputColorTransform: true, outputNode: null, needsUpdate: false },
    renderer: {},
    render: () => {},
  } as never
}

describe('the grid', () => {
  it('is the shape the docs and the ADR quote', () => {
    // `docs/froxel-fog.md`, ADR 0123 and STATUS all state 160×90×80 over
    // 160 m (ADR 0084 built it at 160×90×64 over 64 m). Pinned rather than
    // restated, so the prose cannot drift away from the constants the way a
    // comment silently does.
    expect([FROXEL_GRID.w, FROXEL_GRID.h, FROXEL_GRID.d]).toEqual([160, 90, 80])
    expect(FROXEL_GRID.far).toBe(160)
    // The range grew by 2.5× and the slice count by 1.25×; the per-slice
    // ratio — what near-field banding is set by — must not have coarsened.
    const ratioNow = Math.pow(FROXEL_GRID.far / FROXEL_GRID.near, 1 / FROXEL_GRID.d)
    const ratioBefore = Math.pow(64 / 0.5, 1 / 64)
    expect(ratioNow).toBeLessThan(ratioBefore)
    // X/Y follow the screen's aspect loosely — a grid that did not would
    // spend its resolution on the wrong axis.
    expect(FROXEL_GRID.w / FROXEL_GRID.h).toBeCloseTo(16 / 9, 1)
  })
})

describe('the slice mapping', () => {
  it('spans exactly the volume, exponentially', () => {
    expect(froxelDist(0)).toBeCloseTo(FROXEL_GRID.near, 10)
    expect(froxelDist(1)).toBeCloseTo(FROXEL_GRID.far, 8)
    // Exponential means each step multiplies by a constant ratio — the whole
    // reason near air gets fine slices. Constant ratio = constant log-step.
    const r0 = froxelDist(0.25) / froxelDist(0)
    const r1 = froxelDist(0.75) / froxelDist(0.5)
    expect(r0).toBeCloseTo(r1, 8)
  })

  it('inverts, and clamps the untrustworthy ends', () => {
    for (const s of [0, 0.1, 0.37, 0.5, 0.82, 1]) {
      expect(froxelSlice(froxelDist(s))).toBeCloseTo(s, 8)
    }
    // The callers hand this scene depths: closer than the volume clamps to
    // the first slice, the sky clamps to the last — both are answers, not
    // errors, because the integration accumulates monotonically.
    expect(froxelSlice(0.01)).toBe(0)
    expect(froxelSlice(1e9)).toBe(1)
  })

  it('is monotone — a deeper fragment never samples a nearer slice', () => {
    let last = -1
    for (let d = 0.1; d < 100; d += 0.7) {
      const s = froxelSlice(d)
      expect(s).toBeGreaterThanOrEqual(last)
      last = s
    }
  })
})

describe('makeFroxels', () => {
  it('builds a node for the froxel tier and refuses scale 0', () => {
    const view = stubView()
    const frox = makeFroxels(view, new THREE.DirectionalLight())
    const viewZ = (view as { scenePass: ReturnType<typeof pass> }).scenePass.getViewZNode()
    // Scale 0 is a tier saying no — and must also be how volumes are freed.
    expect(frox.buildNode(view, viewZ, 0, false)).toBeNull()
    const node = frox.buildNode(view, viewZ, QUALITY.high.froxel, true)
    expect(node).not.toBeNull()
    frox.dispose()
  })

  it('keeps its dials across a rebuild, the way every live uniform must', () => {
    const view = stubView()
    const frox = makeFroxels(view, new THREE.DirectionalLight())
    const viewZ = (view as { scenePass: ReturnType<typeof pass> }).scenePass.getViewZNode()
    frox.anisotropy.value = 0.62
    frox.density.value = 1.25
    frox.buildNode(view, viewZ, 1, true)
    frox.buildNode(view, viewZ, 0.5, false)
    expect(frox.anisotropy.value).toBe(0.62)
    expect(frox.density.value).toBe(1.25)
    frox.dispose()
  })

  it("rests where the mood table's BASE rests", () => {
    const view = stubView()
    const frox = makeFroxels(view, new THREE.DirectionalLight())
    expect(frox.anisotropy.value).toBe(FROX_REST.anisotropy)
    expect(frox.ambient.value).toBe(FROX_REST.ambient)
    frox.dispose()
  })
})

describe('phase 2 — one fog (the licensing pin, docs/froxel-fog.md §5)', () => {
  // The froxel extinction is DERIVED from the mist's curve (`mist.view.ts`),
  // and this is the pin that licenses `mistNode` attenuating in-range
  // surfaces by the froxel transmittance: along a level ray the slice walk
  // must land on the analytic curve. 2% covers the slice discretisation and
  // nothing else — a real divergence (a dropped square, a lost banks term,
  // a scale height read as a lid) blows straight through it.
  it('integrates to the analytic transmittance on level rays', async () => {
    const { froxelTransmittance } = await import('../../content/world/froxel.view')
    const { mistFactor, MIST_AERIAL, MIST_DENSITY, MIST_HEIGHT } = await import('../../content/world/mist.view')
    // Heights ABOVE the old 3.5 m lid included: the layer is a scale height
    // now, and the volume must carry the same soft top the curve does.
    for (const y of [0, 1.7, 3, 6, 9]) {
      for (const d of [5, 12, 25, 40, 55, 63, 90, 140, 159]) {
        const ref = 1 - mistFactor(d, y)
        const got = froxelTransmittance(d, y, MIST_DENSITY, MIST_HEIGHT, MIST_AERIAL)
        expect(Math.abs(got - ref), `y=${y} d=${d}`).toBeLessThan(0.02)
      }
    }
  })
})
