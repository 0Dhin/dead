import { describe, expect, it } from 'vitest'
import {
  Registry,
  SimWorld,
  box,
  dFbm2,
  dHash2,
  dNoise2,
  dRidged2,
  defineEntity,
  heightfield,
  heightfieldAt,
  makeRng,
  qIdent,
  type OpEnvelope,
  type PrimGeom,
} from '../src'
import { FLOW_MAX_GRADE } from '../src/sim/flow'

/**
 * THE GROUND AS A HEIGHTFIELD (ADR 0094) — three claims the terrain rests on.
 *
 *  1. `heightfieldAt` walks the SAME triangles Rapier collides against. The
 *     sampler encodes parry's default cell split; if Rapier ever changes its
 *     diagonal this test goes red before a body spawned "on the ground" sinks
 *     a few centimetres into it.
 *  2. `groundAt` answers in world space (offset part, offset entity) and 0 on
 *     a world that has no heightfield — the flat slab's top.
 *  3. The flow raster treats the heightfield as GROUND: a scarp steeper than
 *     `FLOW_MAX_GRADE` is blocked, gentle ground is not, and a prim's walker
 *     band is measured from the local ground rather than from y = 0.
 */

const N = 17
const SIZE = 32

/** A bumpy field: no plane fits it, so a wrong diagonal shows up. */
const bumpy = (): PrimGeom => {
  const h = new Float32Array(N * N)
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) h[j * N + i] = 2 * dNoise2(j * 0.37 + 0.1, i * 0.41 + 0.2, 11) + 0.5 * dHash2(i, j, 3)
  }
  return heightfield(N, N, h, SIZE, SIZE)
}

/** Flat at 0 for x < 0, a 4 m plateau for x > 4, a 1 m-wide scarp between. */
const scarp = (): PrimGeom => {
  const h = new Float32Array(N * N)
  for (let j = 0; j < N; j++) {
    const x = (j / (N - 1) - 0.5) * SIZE
    for (let i = 0; i < N; i++) h[j * N + i] = x < 0 ? 0 : x > 4 ? 4 : x
  }
  return heightfield(N, N, h, SIZE, SIZE)
}

const groundDef = (g: PrimGeom) => defineEntity({ parts: { ground: { geometry: g, fixed: true, friction: 0.8 } } })
const probeDef = defineEntity({ parts: { body: { geometry: box(0.2, 0.2, 0.2), sensor: true, extraMass: 1 } } })

const boot = async (g: PrimGeom, at: [number, number, number]) => {
  const registry = new Registry()
  registry.register('terrain', groundDef(g))
  registry.register('probe', probeDef)
  registry.register('crate', defineEntity({ parts: { body: { geometry: box(1, 1, 1), fixed: true } } }))
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'terrain', pos: at, rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: 2, def: 'probe', pos: [0, 30, 0], rot: qIdent(), owner: 0 } },
  ]
  world.step(ops)
  return world
}

describe('the heightfield', () => {
  it('samples the same triangles Rapier casts against', async () => {
    const g = bumpy()
    const world = await boot(g, [3, 1, -2])
    const probe = world.entities.get(2)!.ctx
    const rng = makeRng(99)
    let worst = 0
    for (let k = 0; k < 300; k++) {
      const x = 3 + (rng() - 0.5) * (SIZE - 2)
      const z = -2 + (rng() - 0.5) * (SIZE - 2)
      const hit = probe.raycast([x, 40, z], [0, -1, 0], 80, { excludeSensors: true })
      expect(hit, `a ray at (${x.toFixed(2)}, ${z.toFixed(2)}) finds the ground`).not.toBeNull()
      const err = Math.abs(hit!.point[1] - world.groundAt(x, z))
      if (err > worst) worst = err
    }
    // f32 heights through a wasm ray against an f64 walk of the same triangle:
    // agreement to a tenth of a millimetre is the sampler on the right diagonal;
    // the wrong one disagrees by tens of centimetres on a bumpy field.
    expect(worst).toBeLessThan(1e-4)
  })

  it('holds the edge outside the grid and answers 0 with no heightfield', async () => {
    const g = bumpy()
    const hf = g as Extract<PrimGeom, { kind: 'heightfield' }>
    expect(heightfieldAt(hf, 1000, 1000)).toBe(heightfieldAt(hf, SIZE / 2, SIZE / 2))
    expect(heightfieldAt(hf, -1000, 0)).toBe(heightfieldAt(hf, -SIZE / 2, 0))
    const registry = new Registry()
    registry.register('probe', probeDef)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    world.step([{ seq: 1, op: { t: 'spawn', id: 2, def: 'probe', pos: [0, 3, 0], rot: qIdent(), owner: 0 } }])
    expect(world.entities.get(2)!.ctx.groundAt(12, -7)).toBe(0)
  })

  it('is ground to the flow raster: the scarp blocks, the plateau walks, a prim on the plateau blocks', async () => {
    const world = await boot(scarp(), [0, 0, 0])
    // A crate ON the plateau, its base at ground level there (y = 4): sits
    // inside the walker band measured from that ground, outside it from y = 0.
    world.step([{ seq: 3, op: { t: 'spawn', id: 3, def: 'crate', pos: [10, 4.5, 6], rot: qIdent(), owner: 0 } }])
    const probe = world.entities.get(2)!.ctx
    probe.setFlowGoals([[-10, 0, 0]])
    for (let t = 0; t < 60; t++) world.step()
    expect(probe.flowReaches([-8, 0, 3]), 'the low flat ground').toBe(true)
    expect(probe.flowReaches([10, 0, -5]), 'the plateau, via gentle ground? no — the scarp is the only way').toBe(false)
    expect(probe.flowAt([2, 0, 0]), 'a cell on the 1:1 scarp is not walkable').toBeNull()
    expect(FLOW_MAX_GRADE).toBeLessThan(1)
    // The crate on the plateau: blocked because the band is measured from y = 4.
    probe.setFlowGoals([[14, 0, 0]])
    for (let t = 0; t < 60; t++) world.step()
    expect(probe.flowReaches([10, 0, 10]), 'plateau ground is walkable among itself').toBe(true)
    expect(probe.flowAt([10, 0, 6]), 'the crate blocks its cell on the plateau').toBeNull()
  })
})

describe('deterministic noise', () => {
  it('is zero on the lattice and bounded off it', () => {
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) expect(Math.abs(dNoise2(i, j, 5))).toBe(0)
    let lo = 0
    let hi = 0
    const rng = makeRng(4)
    for (let k = 0; k < 5000; k++) {
      const v = dFbm2(rng() * 50 - 25, rng() * 50 - 25, 7, 5)
      if (v < lo) lo = v
      if (v > hi) hi = v
      const r = dRidged2(rng() * 50, rng() * 50, 7, 3)
      expect(r).toBeGreaterThanOrEqual(0)
      expect(r).toBeLessThanOrEqual(1)
    }
    expect(lo).toBeGreaterThan(-1)
    expect(hi).toBeLessThan(1)
  })

  it('pins its values — a heightfield is bit-identical on every replica', () => {
    // These are the ANSWERS, not a description: a change here means every
    // terrain in every save moved, and the CONTENT stamp is the door it fails at.
    expect(dHash2(3, -7, 42)).toBe(PIN.hash)
    expect(dNoise2(1.37, -2.91, 42)).toBe(PIN.noise)
    expect(dFbm2(12.5, 7.25, 42, 5)).toBe(PIN.fbm)
    expect(dRidged2(-3.3, 8.8, 42, 4)).toBe(PIN.ridged)
  })
})

const PIN = {
  hash: 0.47785739111714065,
  noise: -0.3475160918919594,
  fbm: -0.061271175687815184,
  ridged: 0.7783212750941373,
}
