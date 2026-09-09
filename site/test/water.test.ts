import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { pass, uniform } from 'three/tsl'
import { LocalSequencer, Registry, SimWorld, qIdent, type SpawnParams } from '@schizo/engine'
import { FLOW_MAX_WADE } from '../../packages/engine/src/sim/flow'
import { codeLines } from '../../packages/engine/src/det-guard'
import { DEFAULT_PAWN_TUNING, type PlayerState } from '@schizo/body'
import type { View } from '@schizo/client'
import { makeSkyUniforms, resolveSky } from '../../packages/client/src/render/sky'
import { STAMPS, TERRAIN } from '../../content/world/terrain'
import { SCATTER, scatterPlacements } from '../../content/world/scatter'
import { closedShells } from '../../content/world/layout'
import { sandboxField } from '../../content/modes/sandbox'
import { populatedReach } from '../../content/world/world'
import { POOL_DEPTH_DEFAULT, POOL_ROUGH, poolBound, poolSpill, poolsOf, terrainHeightAt, waterLevelAt } from '../../content/terrain/kit'
import { makeTerrainView } from '../../content/world/terrain.view'
import { makePressField } from '../../content/world/press.view'
import { makeRippleField } from '../../content/world/ripple.view'
import { RAIN_CELLS, RAIN_CELL_BIAS, makeWater } from '../../content/world/water.view'
import { QUALITY, QUALITY_NAMES } from '../../content/world/quality.view'
import { RINGS } from '../../content/world/grass.view'
import { PLANTS } from '../../content/world/plants.view'
import { defs } from '../manifest.sim'

/**
 * THE WATER (ADR 0105) — what the shipped pools promise, pinned.
 *
 *  · Every pool is HELD BY ITS BANKS: its surface never stands above the
 *    natural ground past its skirt. Water the sim believes in and nothing
 *    draws is the one authoring mistake the recipe can make, so it is refused.
 *  · The basin is dug to the line: the floor at a pool's centre is its
 *    surface less its depth, and the plaza is untouched.
 *  · One fact, two readers: the recipe's `waterLevelAt` and the spawned
 *    world's `ctx.waterAt` agree everywhere.
 *  · The horde routes AROUND the deep middle and THROUGH the shelf — a pool
 *    is a moat with a ford, not a wall.
 *  · A pawn dropped in the mere floats to the surface and swims; one stood
 *    on the shelf wades. A crate floats.
 *  · Nothing is placed in the water — not the scatter, not the sandbox.
 *  · The file keeps its line contract, `depth:` included, so the studio can
 *    write a pool back.
 *  · The surface's graph BUILDS at every tier — node construction is pure
 *    JS, so the GPU-driven path is at least proven to compile-shape here.
 */

const SRC = fileURLToPath(new URL('../../content/world/terrain.ts', import.meta.url))
const pools = poolsOf(TERRAIN)

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('terrain', [0, 0, 0], qIdent(), 0, TERRAIN as unknown as SpawnParams)
  return { world, seq }
}

const bodyOf = (world: SimWorld, id: number) => world.bodies.get(world.entities.get(id)!.partIds.get('body')!)!

describe('the shipped pools', () => {
  it('there are four, and each is held by its banks', () => {
    expect(pools.length).toBe(4)
    for (const s of pools) {
      expect(poolSpill(TERRAIN, s), `${s.note ?? 'a pool'} spills`).toBeLessThanOrEqual(0)
    }
  })

  it('digs each basin to its depth and leaves the plaza flat', () => {
    for (const s of pools) {
      const depth = s.depth ?? POOL_DEPTH_DEFAULT
      const floor = terrainHeightAt(TERRAIN, s.x, s.z)
      // To the depth, give or take the bed's own roughness (`POOL_ROUGH`).
      expect(Math.abs(floor - (s.h - depth)), `${s.note}: floor at the centre`).toBeLessThan(POOL_ROUGH * depth + 0.03)
      expect(waterLevelAt(TERRAIN, s.x, s.z)).toBe(s.h)
      // The shelf: somewhere along the ray out from the centre the water is
      // shallower than a wade and still water — the ford a walker uses.
      let shelf = false
      for (let d = 1; d < poolBound(s) && !shelf; d += 0.5) {
        const over = s.h - terrainHeightAt(TERRAIN, s.x + d, s.z)
        if (over > 0.1 && over < FLOW_MAX_WADE - 0.1) shelf = true
      }
      expect(shelf, `${s.note}: a wadeable shelf`).toBe(true)
    }
    expect(waterLevelAt(TERRAIN, 0, 0)).toBe(-Infinity)
    expect(terrainHeightAt(TERRAIN, 0, 0)).toBe(0)
    expect(terrainHeightAt(TERRAIN, -30, 40)).toBe(0)
  })

  it('answers the same level from the recipe and from the spawned world', async () => {
    const { world, seq } = await setup()
    const probe = seq.spawn('crate', [0, 30, 0], qIdent(), 0)
    world.step(seq.drain())
    const ctx = world.entities.get(probe)!.ctx
    const spots: Array<[number, number]> = [[0, 0], [12, -7], [200, 200]]
    for (const s of pools) spots.push([s.x, s.z], [s.x + (s.r ?? 0) * 0.7, s.z], [s.x, s.z - (s.r ?? 0) - 1])
    for (const [x, z] of spots) {
      const want = waterLevelAt(TERRAIN, x, z)
      // The engine's top is `centre + half-height`, which rounds a level like
      // −3.65 by a unit in the last place; dry is exactly dry.
      if (want === -Infinity) expect(ctx.waterAt(x, z), `water at (${x}, ${z})`).toBe(-Infinity)
      else expect(ctx.waterAt(x, z), `water at (${x}, ${z})`).toBeCloseTo(want, 5)
    }
    // A shot into the mere stops at its surface and reads water; a probe
    // passes to the bed.
    const mere = pools[0]!
    const shot = ctx.raycast([mere.x, 20, mere.z], [0, -1, 0], 60, { excludeSensors: true, liquids: true })
    expect(shot?.surface).toBe('water')
    expect(Math.abs(shot!.point[1] - mere.h)).toBeLessThan(1e-3)
    const bed = ctx.raycast([mere.x, 20, mere.z], [0, -1, 0], 60, { excludeSensors: true })
    expect(Math.abs(bed!.point[1] - terrainHeightAt(TERRAIN, mere.x, mere.z))).toBeLessThan(1e-3)
  })

  it('is a moat with a ford: the deep middle blocks the flow field, the shelf does not', async () => {
    const { world, seq } = await setup()
    const probe = seq.spawn('crate', [0, 30, 0], qIdent(), 0)
    world.step(seq.drain())
    const ctx = world.entities.get(probe)!.ctx
    ctx.setFlowGoals([[0, 0, 0]])
    for (let t = 0; t < 240; t++) world.step()
    const mere = pools[0]!
    expect(ctx.flowAt([mere.x, 0, mere.z]), 'the middle of the mere').toBeNull()
    // The pond sits square between the plaza and its own far bank, inside the
    // field's range: reaching the bank means the field went ROUND it.
    const pond = pools[1]!
    expect(ctx.flowAt([pond.x, 0, pond.z]), 'the middle of the pond').toBeNull()
    expect(ctx.flowReaches([pond.x - (pond.r ?? 0) - 5, 0, pond.z]), 'the far bank, round the pond').toBe(true)
    // A shelf cell: inside the edge with under a wade of water over it.
    let shelf: [number, number] | null = null
    for (let d = 4; d < (mere.r ?? 0) && shelf === null; d += 1) {
      const x = mere.x + (mere.r ?? 0) - d
      const depth = mere.h - terrainHeightAt(TERRAIN, x, mere.z)
      if (depth > 0.3 && depth < FLOW_MAX_WADE - 0.2) shelf = [x, mere.z]
    }
    expect(shelf, 'the mere has a shelf under a wade deep').not.toBeNull()
    expect(ctx.flowAt([shelf![0], 0, shelf![1]]), 'the shelf is walked').not.toBeNull()
  })

  it('floats a pawn dropped in the mere, and it swims; on the shelf it wades', async () => {
    const { world, seq } = await setup()
    const mere = pools[0]!
    const pawn = seq.spawn('pawn', [mere.x, mere.h + 3, mere.z], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    const shelfX = mere.x + (mere.r ?? 0) - 5
    const wader = seq.spawn('pawn', [shelfX, terrainHeightAt(TERRAIN, shelfX, mere.z) + 1.0, mere.z], qIdent(), 1)
    const crate = seq.spawn('crate', [mere.x + 4, mere.h + 4, mere.z + 4], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 420; t++) world.step()
    const st = world.entities.get(pawn)!.state as unknown as PlayerState
    const y = bodyOf(world, pawn).rb.translation().y
    expect(st.swimming, 'afloat in the middle of the mere').toBe(true)
    expect(Math.abs(y - (mere.h - DEFAULT_PAWN_TUNING.SWIM_SINK)), `riding the surface, got ${y.toFixed(2)}`).toBeLessThan(0.2)
    // The unpossessed wader stands on the shelf: its script runs on nobody.
    // A possessed pawn on the shelf would wade — the depth is what says so.
    const wy = bodyOf(world, wader).rb.translation().y
    const wade = mere.h - (wy - DEFAULT_PAWN_TUNING.CAPSULE_HALF)
    expect(wade).toBeGreaterThan(0)
    expect(wade).toBeLessThan(DEFAULT_PAWN_TUNING.SWIM_DEPTH)
    // The crate bobs near the surface rather than sinking to the bed.
    const cy = bodyOf(world, crate).rb.translation().y
    expect(cy, 'the crate floats').toBeGreaterThan(mere.h - 0.6)
    expect(cy).toBeLessThan(mere.h + 0.4)
  }, 60_000)

  it('places nothing in the water', () => {
    for (const p of scatterPlacements(SCATTER, TERRAIN, closedShells())) {
      expect(p.pos[1], `${p.def} at (${p.pos[0]}, ${p.pos[2]})`).toBeGreaterThanOrEqual(waterLevelAt(TERRAIN, p.pos[0], p.pos[2]) + 0.4)
    }
    const field = sandboxField(400, closedShells(), (x, z) => terrainHeightAt(TERRAIN, x, z), populatedReach(TERRAIN), (x, z) => waterLevelAt(TERRAIN, x, z))
    for (const b of field) {
      expect(waterLevelAt(TERRAIN, b.x, b.z) - terrainHeightAt(TERRAIN, b.x, b.z), `${b.def} at (${b.x}, ${b.z})`).toBeLessThanOrEqual(0.35)
    }
  })

  it('grows lily pads on the still pools and none on the ford (ADR 0121)', () => {
    const lilies = (note: string) => pools.find((p) => p.note?.includes(note))?.lilies ?? 0
    expect(lilies('pond'), 'the pond is the still one').toBeGreaterThan(0.5)
    expect(lilies('tarn')).toBeGreaterThan(0)
    expect(lilies('mere')).toBeGreaterThan(0)
    expect(lilies('shallows'), 'the ford stays clear for the horde').toBe(0)
    // The species and the ring that grows it: a floating species, on a ring
    // that says so, gated on depth — and a pebble that is rigid.
    const ring = RINGS.find((r) => r.plant === 'lily')
    expect(ring?.floats, 'the lily ring floats').toBe(true)
    expect(ring?.drift, 'pads come in patches, which is the drift').toBe(true)
    expect(PLANTS.lily?.floats).toBe(true)
    expect(PLANTS.pebble?.rigid).toBe(true)
    expect(PLANTS.lily!.geometry().getAttribute('position').count).toBeGreaterThan(8)
    // …and the uniforms carry it to the shader: driven off the recipe, per pool.
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
    const view = { scene, camera, scenePass: pass(scene, camera), post: {}, renderer: { getDrawingBufferSize: (t: THREE.Vector2) => t.set(1920, 1080), compute: () => {} }, render: () => {} } as unknown as View
    const terrain = makeTerrainView(view)
    expect(terrain.water.lilies.array).toBeDefined()
  })

  it('keeps the line contract with a depth on every pool', () => {
    const lines = codeLines(readFileSync(SRC, 'utf8')).filter((l) => l.startsWith('  { kind:'))
    expect(lines.length).toBe(STAMPS.length)
    for (const l of lines) if (l.includes("kind: 'pool'")) expect(l).toMatch(/ depth: /)
  })

  it('builds the surface at every tier', () => {
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
    const view = {
      scene,
      camera,
      scenePass: pass(scene, camera),
      post: { outputColorTransform: true, outputNode: null, needsUpdate: false },
      renderer: { getDrawingBufferSize: (t: THREE.Vector2) => t.set(1920, 1080), compute: () => {} },
      render: () => {},
    } as unknown as View
    const terrain = makeTerrainView(view)
    const press = makePressField(view)
    const ripple = makeRippleField(view)
    const sky = makeSkyUniforms(resolveSky())
    const water = makeWater(view, terrain, press, ripple, sky, uniform(new THREE.Color(0x203040)))
    for (const name of QUALITY_NAMES) water.setTier(QUALITY[name])
    water.setWind(1)
    water.fall.value = 0.5
    // …and every handle the mood drives it through (ADR 0127) exists and
    // takes a value: a `Look` field that reaches `applyLook` and then falls
    // off a missing setter is the failure `mood.test.ts` cannot see.
    water.wet.value = 1
    water.setLight(2.2, 0.98)
    water.setTint(0x2f0f0d, 0.5)
    water.setShadowMatrix(new THREE.Matrix4())
    expect(water.submerged).toBe(0)
  })

  it('hashes every rain cell from a POSITIVE id, at every pool', () => {
    // THE ASH LATTICE (ADR 0127). `hash()` in TSL opens with `seed.toUint()`,
    // and WGSL does not define a useful u32 for a negative float — so every
    // cell at a pool hashed to the same seed, every ring got the same centre
    // and the same phase, and the whole surface came out as a lattice of
    // identical circles. Every pool in this world sits at negative
    // coordinates, so that was every ring there is.
    //
    // `RAIN_CELL_BIAS` is the fix and this is the claim it has to keep: the
    // combined id the hash actually eats stays positive over every square
    // metre of every pool, with the same arithmetic the shader uses.
    for (const s of pools) {
      const r = poolBound(s) + 2
      for (const [x, z] of [
        [s.x - r, s.z - r],
        [s.x - r, s.z + r],
        [s.x + r, s.z - r],
        [s.x + r, s.z + r],
      ] as const) {
        const ix = Math.floor(x * RAIN_CELLS) + RAIN_CELL_BIAS
        const iz = Math.floor(z * RAIN_CELLS) + RAIN_CELL_BIAS
        expect(ix, `${s.note}: cell x`).toBeGreaterThan(0)
        expect(iz, `${s.note}: cell z`).toBeGreaterThan(0)
        // The three combinations the shader hashes, in its own order.
        expect(ix + iz * 311 + 17).toBeGreaterThan(0)
        expect(ix * 7 + iz * 131 + 3).toBeGreaterThan(0)
        expect(ix * 29 + iz * 577 + 101).toBeGreaterThan(0)
      }
    }
  })
})
