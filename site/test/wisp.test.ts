import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'

/**
 * The wisp's behavior contract, tested SOLO: it seeks the nearest pawn
 * (the hub-driven lane's proof entity, schizo ADR 0013). The end-to-end version —
 * hub claims holder 0, runs the script server-side, streams the body —
 * returns with the authoritative hub (plan M4); this pins the behavior
 * itself so the content survives the netcode rewrite.
 */

describe('wisp (behavior, solo)', () => {
  it('closes on the nearest pawn and hovers at conversational distance', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawnId = seq.spawn('pawn', [6, 1.1, 0], qIdent(), 0)
    const wispId = seq.spawn('wisp', [0, 1.4, 0], qIdent(), 0)
    world.step(seq.drain())

    const posOf = (id: number): { x: number; z: number } => {
      const ent = world.entities.get(id)!
      const t = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
      return { x: t.x, z: t.z }
    }
    const dist = (): number => {
      const w = posOf(wispId)
      const p = posOf(pawnId)
      return Math.hypot(p.x - w.x, p.z - w.z)
    }

    const d0 = dist()
    expect(d0).toBeGreaterThan(4) // the scenario is a real approach, not a spawn-overlap
    for (let t = 0; t < 900 && dist() > 2.6; t++) world.step()
    expect(dist(), `wisp closed from ${d0.toFixed(1)}m`).toBeLessThanOrEqual(2.6)

    // It hovers rather than colliding through: run on and it stays close.
    for (let t = 0; t < 120; t++) world.step()
    expect(dist()).toBeLessThanOrEqual(3.0)
  }, 30_000)
})
