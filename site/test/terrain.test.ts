import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, type SpawnParams } from '@schizo/engine'
import { FLOW_MAX_GRADE } from '../../packages/engine/src/sim/flow'
import { HORDE_POP } from '../../content/creatures/kit'
import { codeLines } from '../../packages/engine/src/det-guard'
import { LAYOUT } from '../../content/world/layout'
import { STAMPS, TERRAIN } from '../../content/world/terrain'
import { buildTerrain, recipeOf, terrainHeightAt, terrainHeights } from '../../content/terrain/kit'
import { defs } from '../manifest.sim'

/**
 * THE GROUND (ADR 0094) — what the shipped recipe promises, pinned.
 *
 *  · The plaza is EXACTLY flat at 0 under everything built on it. Every
 *    building floor, the deck's arithmetic and every staged item's drop were
 *    written against y = 0, and a plateau that drifted a centimetre would
 *    move all of them at once.
 *  · The horde's approach band is walkable everywhere: no edge in it is
 *    steeper than the flow raster's grade gate, so a spawn on the field always
 *    has a route up the skirt. L4D's invariant, as a sweep over the recipe
 *    rather than one zombie's walk — and then as one zombie's walk.
 *  · The heights are a pure function of the recipe (same recipe, same floats),
 *    and the world's own `groundAt` agrees with the recipe's sampler.
 *  · The file keeps its line contracts, so the studio can write it back.
 */

const SRC = fileURLToPath(new URL('../../content/world/terrain.ts', import.meta.url))

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('terrain', [0, 0, 0], qIdent(), 0, TERRAIN as unknown as SpawnParams)
  return { world, seq }
}

describe('the shipped terrain', () => {
  it('is the first line of the map, at the origin, carrying the recipe', () => {
    expect(LAYOUT[0]?.def).toBe('terrain')
    expect(LAYOUT[0]?.pos).toEqual([0, 0, 0])
    expect(LAYOUT[0]?.params as unknown).toBe(TERRAIN)
  })

  it('holds the plaza exactly flat at 0 under every building and the deck', () => {
    // The footprints the shells and the platform occupy, with a margin: the
    // plaza stamp must cover all of them at full weight, so this is exact.
    const boxes: Array<[number, number, number, number]> = [
      [-24, 24, -64, -20], // warehouse
      [30, 50, 27, 45], // office
      [36, 66, -38, -6], // workshop
      [-8, 8, -2, 14], // the platform and its stoop
      [4, 16, -12, 2], // the truck and trailer
    ]
    for (const [x0, x1, z0, z1] of boxes) {
      for (let x = x0; x <= x1; x += 2) {
        for (let z = z0; z <= z1; z += 2) {
          expect(terrainHeightAt(TERRAIN, x, z), `flat at (${x}, ${z})`).toBe(0)
        }
      }
    }
  })

  it('keeps the horde band walkable: no edge steeper than the flow gate out to the rim', () => {
    // From the deck out past the furthest spawn, and on past the retire
    // radius: the field a body walks in on. Sampled at the raster's own cell.
    const rOut = Math.max(HORDE_POP.spawnMax, HORDE_POP.despawnDist) + 10
    let worst = 0
    for (let x = -rOut; x <= rOut; x += 1) {
      for (let z = -rOut; z <= rOut; z += 1) {
        if (x * x + z * z > rOut * rOut) continue
        const h = terrainHeightAt(TERRAIN, x, z)
        const gx = Math.abs(terrainHeightAt(TERRAIN, x + 1, z) - h)
        const gz = Math.abs(terrainHeightAt(TERRAIN, x, z + 1) - h)
        if (gx > worst) worst = gx
        if (gz > worst) worst = gz
      }
    }
    // Half the gate, not the gate: the band is meant to READ as walkable, and
    // a zombie at the limit stalls before it fails.
    expect(worst).toBeLessThan(FLOW_MAX_GRADE / 2)
  })

  it('sits the field inside the mist and the rim above it', () => {
    // The bowl: the low ground beyond the plaza is under the mist height
    // (3.5 m, post.view.ts), the rim well above it — the horde arrives out of
    // the fog and the ridgeline reads over it (docs/landscape.md).
    let lowest = Infinity
    let highest = -Infinity
    for (let a = 0; a < 64; a++) {
      const c = Math.cos((a / 64) * Math.PI * 2)
      const s = Math.sin((a / 64) * Math.PI * 2)
      lowest = Math.min(lowest, terrainHeightAt(TERRAIN, c * 110, s * 110))
      highest = Math.max(highest, terrainHeightAt(TERRAIN, c * 230, s * 230))
    }
    expect(lowest).toBeLessThan(0)
    expect(highest).toBeGreaterThan(20)
  })

  it('is a pure function of the recipe, and the world agrees with the sampler', async () => {
    const a = terrainHeights(TERRAIN)
    const b = buildTerrain(recipeOf(JSON.parse(JSON.stringify(TERRAIN))))
    expect(a.length).toBe(b.length)
    for (let k = 0; k < a.length; k += 97) expect(a[k]).toBe(b[k])
    // A few answers, pinned: a change here is every save's ground moving.
    expect(terrainHeightAt(TERRAIN, 100, 100)).toBe(PIN.a)
    expect(terrainHeightAt(TERRAIN, -180, 60)).toBe(PIN.b)
    expect(terrainHeightAt(TERRAIN, 0, -110)).toBe(PIN.c)

    const { world, seq } = await setup()
    const probe = seq.spawn('crate', [0, 30, 0], qIdent(), 0)
    world.step(seq.drain())
    const ctx = world.entities.get(probe)!.ctx
    for (const [x, z] of [[100, 100], [-180, 60], [0, -110], [12, -7]]) {
      expect(ctx.groundAt(x, z)).toBe(terrainHeightAt(TERRAIN, x, z))
      const hit = ctx.raycast([x, 200, z], [0, -1, 0], 400, { excludeSensors: true })
      expect(hit).not.toBeNull()
      expect(Math.abs(hit!.point[1] - terrainHeightAt(TERRAIN, x, z))).toBeLessThan(1e-3)
    }
  })

  it('a zombie spawned on the low field walks up onto the plaza', async () => {
    // The invariant, on the terrain: from the field beyond the skirt, in the
    // mist, up the slope and onto the plateau, through the real brain.
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    seq.spawn('director', [0, 0, 0], qIdent(), 0, { target: 0 })
    const zx = -58
    const zz = 44
    const zy = terrainHeightAt(TERRAIN, zx, zz)
    expect(zy, 'the start is on the low field, not the plaza').toBeLessThan(-0.5)
    const z = seq.spawn('zombie', [zx, zy + 0.95, zz], qIdent(), 0, { mark: [0, 0], band: 400 })
    world.step(seq.drain())
    const pawnBody = world.bodies.get(world.entities.get(pawn)!.partIds.get('body')!)!
    let arrived = false
    for (let t = 0; t < 4800 && !arrived; t++) {
      pawnBody.rb.setTranslation({ x: 0, y: 0.9, z: 0 }, true)
      world.step()
      if (t % 30 === 0) {
        const ent = world.entities.get(z)!
        const p = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
        if (Math.hypot(p.x, p.z) < 14) arrived = true
      }
    }
    expect(arrived, 'nowhere a pawn can stand that a zombie cannot reach — on hills too').toBe(true)
  }, 240_000)

  it('keeps its two line contracts, so the studio can write it back', () => {
    const lines = codeLines(readFileSync(SRC, 'utf8'))
    const stamps = lines.filter((l) => l.startsWith('  { kind:'))
    expect(stamps.length, 'one line per stamp').toBe(STAMPS.length)
    for (const l of stamps) expect(l.trimEnd()).toMatch(/\},$/)
    for (const key of ['seed', 'size', 'cell', 'field', 'rim']) {
      const dial = lines.filter((l) => l.startsWith(`  ${key}:`))
      expect(dial.length, `one line for ${key}`).toBe(1)
      expect(dial[0]!.trimEnd()).toMatch(/,$/)
    }
  })
})

const PIN = { a: 1.114403486251831, b: 17.108718872070312, c: -2.5891315937042236 }
