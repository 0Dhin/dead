import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'

/**
 * The real-mass budget (schizo ADR 0016). Physics outcomes ride on mass RATIOS, so
 * every entity carries its real-world mass: a crate is a two-handed 20 kg, a
 * ragdoll actually dents what it lands on, a pistol is ~1 kg. This table IS the
 * contract — a future prim/density edit that silently drifts an entity's mass
 * off budget fails here, not in a bug report about "it feels floaty". The
 * VEHICLE masses (truck/trailer) + the pawn-can't-shove-a-parked-truck
 * interaction moved to the dunes world's vehicle-mass test with the vehicles.
 */

// Target kg per entity (±15% — density × prim volume wobbles with model edits).
const BUDGET: Record<string, number> = {
  pawn: 80,
  crate: 20,
  drum: 15,
  plank: 8,
  ball: 0.45,
  deagle: 1.2, // .50AE-class handgun (mostly extraMass — the prim is tiny)
  rifle: 3, // full-size long gun, wood and steel
}

// TANGIBLE mass only: the budget exists so shoves and impacts carry real
// weight, and group-ghosted parts (the pawn's standing doll, schizo ADR 0026 R2 —
// collidesWith 0) exchange no momentum with the world by construction. The
// doll is the same 80 kg person as the capsule, not 78 kg ON TOP of it —
// and since schizo ADR 0027 it IS the crash body too: ragdolling, its ~78 kg of
// parts collide while the capsule ghosts, so the interacting mass stays a
// person's either way (the doll-parts budget is pinned below).
const totalMass = (world: SimWorld, id: number): number => {
  let total = 0
  for (const bid of world.entities.get(id)!.partIds.values()) {
    const rec = world.bodies.get(bid)
    if (rec && !rec.rb.isFixed() && !rec.ghosted) total += rec.rb.mass()
  }
  return total
}

describe('real-mass budget', () => {
  it('the ragdolling doll weighs a person (~78 kg of colliding parts)', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const id = seq.spawn('pawn', [0, 1.2, 0], qIdent(), 0)
    world.step(seq.drain())
    let doll = 0
    for (const [name, bid] of world.entities.get(id)!.partIds) {
      if (name === 'body') continue
      doll += world.bodies.get(bid)!.rb.mass()
    }
    expect(doll).toBeGreaterThan(78 * 0.85)
    expect(doll).toBeLessThan(78 * 1.15)
  })

  it('every entity weighs its documented real-world mass (±15%)', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const ids: Record<string, number> = {}
    let x = 0
    for (const name of Object.keys(BUDGET)) {
      ids[name] = seq.spawn(name, [(x += 8), 1.2, 0], qIdent(), 0)
    }
    world.step(seq.drain())
    for (const [name, target] of Object.entries(BUDGET)) {
      const mass = totalMass(world, ids[name])
      expect(mass, `${name}: ${mass.toFixed(1)}kg vs budget ${target}kg`).toBeGreaterThan(target * 0.85)
      expect(mass, `${name}: ${mass.toFixed(1)}kg vs budget ${target}kg`).toBeLessThan(target * 1.15)
    }
  })

})
