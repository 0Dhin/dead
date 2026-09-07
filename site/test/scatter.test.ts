import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, type SpawnSubmitter, type SpawnParams } from '@schizo/engine'
import { FLOW_MAX_GRADE } from '../../packages/engine/src/sim/flow'
import { SCATTER, scatterPlacements } from '../../content/world/scatter'
import { TERRAIN } from '../../content/world/terrain'
import { closedShells, inShell, type Placement } from '../../content/world/layout'
import { stampWeight, terrainHeightAt } from '../../content/terrain/kit'
import { bootstrap, defs } from '../manifest.sim'

/**
 * THE SCATTER (ADR 0094) — what the generated wood promises.
 */

describe('the scatter', () => {
  const placed = scatterPlacements(SCATTER, TERRAIN, closedShells())

  it('is a wood, not a plantation, and not a forest', () => {
    expect(placed.length).toBeGreaterThan(150)
    expect(placed.length).toBeLessThan(1200)
    const by = (def: string) => placed.filter((p) => p.def === def).length
    expect(by('tree')).toBeGreaterThan(100)
    // Rocks are two populations since ADR 0120: BOULDERS, which are scenery on
    // the trees' scale and must not outnumber them by much, and small STONES
    // from the finer pass, which a field has underfoot by the hundred.
    const sizeOf = (p: Placement) => (p.params as { size?: number }).size ?? 1
    const rocks = placed.filter((p) => p.def === 'rock')
    const boulders = rocks.filter((p) => sizeOf(p) >= 1).length
    expect(boulders, 'boulders do not outnumber the trees by much').toBeLessThan(by('tree') * 1.8)
    expect(rocks.length - boulders, 'a field has stones underfoot').toBeGreaterThan(300)
    expect(by('mushroom'), 'the litter has mushrooms').toBeGreaterThan(20)
    const kinds = new Set(placed.filter((p) => p.def === 'tree').map((p) => (p.params as { kind?: string }).kind))
    expect([...kinds].sort()).toEqual(['bush', 'dead', 'pine', 'round'])
  })

  it('keeps off the plaza, out of the shells, and off the steep', () => {
    const shells = closedShells()
    for (const p of placed) {
      const [x, y, z] = p.pos
      for (const s of TERRAIN.stamps) {
        if (s.kind === 'flatten') expect(stampWeight(s, x, z), `off the plaza at (${x.toFixed(0)}, ${z.toFixed(0)})`).toBe(0)
      }
      expect(inShell(shells, x, z)).toBe(false)
      const h = terrainHeightAt(TERRAIN, x, z)
      expect(Math.abs(y - h)).toBeLessThan(0.2)
      const gx = Math.abs(terrainHeightAt(TERRAIN, x + 1, z) - h)
      expect(gx).toBeLessThan(FLOW_MAX_GRADE)
    }
  })

  it('is a pure function of its recipe', () => {
    const again = scatterPlacements(SCATTER, TERRAIN, closedShells())
    expect(again).toEqual(placed)
  })

  it('spawns through the real bootstrap, and the horde still arrives', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const seq = new LocalSequencer()
    const rec: SpawnSubmitter = {
      spawn: (def, pos, rot, owner, params?: SpawnParams) => seq.spawn(def, pos, rot, owner, params),
    }
    bootstrap(rec, { mode: 'sandbox', horde: 0 })
    world.step(seq.drain())
    expect(world.entities.size).toBeGreaterThan(placed.length)
    // The invariant with every trunk in the raster: from the wood on the low
    // field, up onto the plaza.
    const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    seq.spawn('director', [0, 0, 0], qIdent(), 0, { target: 0 })
    const zx = 60
    const zz = 80
    const z = seq.spawn('zombie', [zx, terrainHeightAt(TERRAIN, zx, zz) + 0.95, zz], qIdent(), 0, { mark: [0, 0], band: 400 })
    world.step(seq.drain())
    const pawnBody = world.bodies.get(world.entities.get(pawn)!.partIds.get('body')!)!
    let arrived = false
    for (let t = 0; t < 5400 && !arrived; t++) {
      pawnBody.rb.setTranslation({ x: 0, y: 0.9, z: 0 }, true)
      world.step()
      if (t % 30 === 0) {
        const ent = world.entities.get(z)!
        const p = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
        if (Math.hypot(p.x, p.z) < 14) arrived = true
      }
    }
    expect(arrived, 'the wood does not wall the plaza off').toBe(true)
  }, 240_000)
})
