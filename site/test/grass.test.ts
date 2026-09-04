// The grass field's structural contracts (ADR 0098), as assertions rather than
// as comments. Node CONSTRUCTION is pure JS — no GPU is touched until a
// renderer compiles the graph — which is what `dust.test.ts`, `post.test.ts`
// and `sky.test.ts` already lean on, and what lets the whole GPU-driven path
// be proven to BUILD here.
//
// Three families of contract live below, and each of them broke something real
// while this was being written:
//
//   1. A ring's WINDOW must contain its own reach. The window is a square
//      lattice and the ring is a disc; if the reach exceeds half the window,
//      the field fades against the square instead of against the ring and the
//      player sees a box around the camera.
//   2. A ring's record texture must be big enough for the worst case the
//      Grass row can ask for with the cone cull OFF. Past that `atomicMin`
//      clamps, which is safe but silently drops the outermost blades.
//   3. The indirect draw's arguments are five u32s in WebGPU's own order, and
//      `instanceCount` starts at zero so a frame before the first compute
//      draws nothing rather than garbage.
//
// What this cannot cover: whether it LOOKS like a meadow. Density, clumping
// and whether the field reads as grass or as spikes are real-hardware
// questions (RULES C2/C3) — see ADR 0098 for what was found by looking.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as THREE from 'three'
import { pass } from 'three/tsl'
import type { View } from '@schizo/client'
import { RINGS, makeGrass } from '../../content/world/grass.view'
import { makeCull } from '../../content/world/lattice.view'
import { makeTerrainView } from '../../content/world/terrain.view'
import { makePressField } from '../../content/world/press.view'
import {
  GRASS_DEFAULT_INDEX,
  GRASS_LABELS,
  GRASS_TIERS,
  QUALITY,
  QUALITY_NAMES,
} from '../../content/world/quality.view'

/** Everything the field touches at construction: a scene to add four meshes
 *  to, a camera for the cone, and a renderer that is never asked to compute
 *  (nothing dispatches until `update`, and `update` returns early at density
 *  zero). */
function stubView(): View {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
  return {
    scene,
    camera,
    scenePass: pass(scene, camera),
    post: { outputColorTransform: true, outputNode: null, needsUpdate: false },
    renderer: {
      getDrawingBufferSize: (t: THREE.Vector2) => t.set(1920, 1080),
      compute: () => {},
    },
    render: () => {},
  } as unknown as View
}

/** The area a ring's cross-fade actually covers, in m² — the same integral the
 *  shader's `ring` term describes, so a cap can be sized against the number of
 *  blades the ring can really produce rather than against a guess. */
function ringArea(r: (typeof RINGS)[number]): number {
  const ss = (a: number, b: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  const N = 8000
  const R = r.out1 + 2
  let sum = 0
  for (let k = 0; k < N; k++) {
    const d = ((k + 0.5) * R) / N
    sum += ss(r.in0, r.in1 + 1e-3, d) * (1 - ss(r.out0, r.out1, d)) * 2 * Math.PI * d * (R / N)
  }
  return sum
}

describe('the ring table', () => {
  it('gives every ring a window wider than twice its own reach', () => {
    // The window is the square lattice the compute walks; the reach is the
    // disc the ring fades out over. A reach past half the window means the
    // field ends at the window's own edge, which is a straight line and a
    // corner — the one artefact the cross-fade exists to avoid.
    for (const r of RINGS) {
      expect(r.w * r.spacing, `${r.spacing} m ring`).toBeGreaterThan(2 * r.out1)
    }
  })

  it('overlaps consecutive rings, so no band of ground is served by neither', () => {
    // Ring n fades out over [out0, out1] while ring n+1 fades in over
    // [in0, in1]. If n+1 has not started by the time n is gone, there is an
    // annulus with no grass in it at all.
    const blades = RINGS.filter((r) => r.plant.startsWith('blade'))
    for (let i = 1; i < blades.length; i++) {
      expect(blades[i]!.in1, `ring ${i} is fully in before ring ${i - 1} is gone`).toBeLessThan(
        blades[i - 1]!.out1,
      )
      expect(blades[i]!.in0).toBeLessThan(blades[i - 1]!.out0)
    }
  })

  it('thins outward, and never faster than distance pays for', () => {
    // A patch of ground at distance d subtends screen area ∝ 1/d², so blades
    // per screen pixel go as ρ·d² — which is the whole reason a ring may be
    // sparser than the one inside it, and the measure of how much sparser.
    //
    // The step happens across a handover: at the inner ring's `out0` it is
    // still alone at full weight, and by its `out1` the outer ring is alone.
    // A step past `MAX_STEP` reads as mown ground behind a meadow, which is
    // what the first cut of this ladder (44 : 7.7 : 1.0 cells/m²) did — and
    // the second cut still had 4.5× on mid→far while the rest were under 1.5.
    const MAX_STEP = 2.5
    const screen = (spacing: number, d: number): number => (d * d) / (spacing * spacing)
    const blades = RINGS.filter((r) => r.plant.startsWith('blade'))
    for (let i = 1; i < blades.length; i++) {
      const prev = blades[i - 1]!
      const here = blades[i]!
      expect(here.spacing, `ring ${i} is sparser than ring ${i - 1}`).toBeGreaterThan(prev.spacing)
      const step = screen(prev.spacing, prev.out0) / screen(here.spacing, prev.out1)
      expect(step, `ring ${i - 1}→${i} drops ${step.toFixed(1)}× of screen density`).toBeLessThan(MAX_STEP)
    }
  })

  it('sizes every record texture for the worst case the Grass row can ask for', () => {
    // Worst case is the richest row with the cone cull OFF — a camera pointing
    // straight down, which `driveCull` answers by keeping everything. The mask
    // below is the measured mean of the density fields over open meadow
    // (clump × tuft-gap × macro patch, integrated in ADR 0098); the row's
    // density multiplies it and saturates at 1 per cell.
    const MASK = 0.478
    const richest = GRASS_TIERS.reduce((a, b) => (b.density > a.density ? b : a))
    for (const r of RINGS) {
      const cells = 1 / r.spacing ** 2
      const alive = Math.min(1, MASK * richest.density * r.density)
      const worst = ringArea(r) * cells * alive
      const cap = r.cap[0] * r.cap[1]
      expect(cap, `${r.spacing} m ring: ${Math.round(worst)} blades into a ${cap} cap`).toBeGreaterThan(worst)
    }
  })
})

describe('the Grass row', () => {
  it('has one tier per label', () => {
    expect(GRASS_TIERS.length).toBe(GRASS_LABELS.length)
  })

  it('never reaches FURTHER than the rings were built for', () => {
    // Each ring's window is sized to just contain its own reach (above), so a
    // row above 1 would fade the field against the window's square edge. Lush
    // buys density, not distance, and this is why.
    for (const t of GRASS_TIERS) expect(t.reach).toBeLessThanOrEqual(1)
  })

  it('is monotone: down is never denser, and never further', () => {
    for (let i = 1; i < GRASS_TIERS.length; i++) {
      expect(GRASS_TIERS[i]!.density).toBeGreaterThan(GRASS_TIERS[i - 1]!.density)
      expect(GRASS_TIERS[i]!.reach).toBeGreaterThanOrEqual(GRASS_TIERS[i - 1]!.reach)
    }
  })

  it('draws nothing at all on its bottom rung', () => {
    // `Off` has to be a real escape hatch: zero density is what turns off the
    // press-field compute and hides the meshes, not just a thin field.
    expect(GRASS_TIERS[0]!.density).toBe(0)
    expect(GRASS_LABELS[0]).toBe('Off')
  })

  it('changes nothing when it is left alone', () => {
    // The row exists to be REACHED for. A default that scaled the tier would
    // mean the shipped look is not the one anybody tuned — the same argument
    // `RESOLUTION_DEFAULT_INDEX` makes for 100%.
    const d = GRASS_TIERS[GRASS_DEFAULT_INDEX]!
    expect(d.reach).toBe(1)
    expect(d.density).toBe(1)
  })

  it('cannot bring grass back on a preset that has none', () => {
    // The row MULTIPLIES the preset, so `off` and `low` stay grassless however
    // it is set. A row that could override the tier would break the ladder's
    // own promise that stepping down is always an escape.
    for (const name of QUALITY_NAMES) {
      if (QUALITY[name].grass > 0) continue
      for (const t of GRASS_TIERS) expect(QUALITY[name].grass * t.density).toBe(0)
    }
  })
})

describe('the GPU-driven draw', () => {
  const view = stubView()
  const terrain = makeTerrainView(view)
  const press = makePressField(view)
  makeGrass(view, terrain, press, makeCull())
  const meshes = view.scene.children.filter((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh[]

  it('builds one indirect mesh per ring', () => {
    expect(meshes.length).toBe(RINGS.length)
    for (const m of meshes) expect(m.geometry.getIndirect()).not.toBeNull()
  })

  it('starts every ring at zero instances, so a frame before the compute draws nothing', () => {
    // The record texture holds whatever the last dispatch left in it, and on
    // the first frame that is nothing at all. `instanceCount` is the only
    // thing standing between that and a mesh full of blades at cell (0, 0).
    for (const m of meshes) {
      const args = m.geometry.getIndirect()!.array as Uint32Array
      expect(args.length, 'drawIndexedIndirect takes five u32s').toBe(5)
      expect(args[0], 'indexCount is the geometry’s own').toBe(m.geometry.getIndex()!.count)
      expect(args[1], 'instanceCount').toBe(0)
    }
  })

  it('keeps a non-zero instanceCount on the geometry so nothing culls the object away', () => {
    // The COUNT comes from the buffer, but three still reads
    // `geometry.instanceCount` when it builds the render list — a zero there
    // takes the mesh out of the frame before the indirect buffer is ever read.
    for (const m of meshes) {
      expect((m.geometry as THREE.InstancedBufferGeometry).instanceCount).toBeGreaterThan(0)
    }
  })

  it('never casts a shadow, which is what makes the cone cull legal', () => {
    // The field is culled to ONE camera's cone. That is only sound because no
    // second pass needs the blades this one throws away — so a shadow-casting
    // grass mesh is not a cost regression, it is a correctness bug.
    for (const m of meshes) expect(m.castShadow).toBe(false)
  })
})

describe('the atomic workaround', () => {
  it('zeroes the counter with atomicAnd, because r185 cannot emit a void atomic', () => {
    // `AtomicFunctionNode` generates every atomic as an EXPRESSION
    // (`let x = atomicStore(&p, 0u)`), and `atomicStore` is the one atomic
    // builtin in WGSL that returns nothing — so the shader will not compile.
    // `atomicAnd` returns the old value and `x & 0` is `0`.
    //
    // This test exists to fail LOUDLY the day three fixes that, so the
    // workaround is removed on purpose rather than left forever. If it breaks,
    // try `atomicStore` again first.
    // The machinery moved into `lattice.view.ts` when the insects needed it
    // too (ADR 0101); the workaround moved with it.
    const src = readFileSync(join(import.meta.dirname, '../../content/world/lattice.view.ts'), 'utf8')
    expect(src, 'the arm pass still uses the AND-with-zero workaround').toContain('atomicAnd(ind.element(ARG_INSTANCE_COUNT), uint(0))')
    // Code only — the comment beside the workaround names `atomicStore` on
    // purpose, and a test that could not tell the two apart would be a test
    // that fails when somebody explains themselves.
    const code = src
      .split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join('\n')
    expect(code, 'and does not CALL atomicStore, which does not compile').not.toContain('atomicStore(')
  })
})
