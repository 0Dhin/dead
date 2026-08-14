import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'

/**
 * This world's regen rule (content/pawn/entity.ts): a hurt pawn heals back
 * to full after REGEN_DELAY_TICKS untouched — which is also what clears the
 * HUD's missing-health vignette floor. A fresh hit inside the window resets
 * the clock (the zombie pack pressing the attack denies recovery).
 */

describe('pawn health regen', () => {
  it('heals to full after the quiet window; a fresh hit denies it', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()

    const st = world.entities.get(pawn)!.state as { health: number }
    const hit = (seqNo: number): void => {
      const p = world.entities.get(pawn)!.ctx.part('body').position()
      world.step([
        {
          seq: seqNo,
          op: {
            t: 'hit', target: pawn, part: 'body',
            point: [p[0], p[1], p[2]], dir: [0, 0, -1],
            amount: 30, impulse: 0, kind: 'bullet', source: 0,
          },
        },
      ])
    }

    hit(900)
    expect(st.health).toBe(70)
    // Inside the delay window nothing heals…
    for (let t = 0; t < 250; t++) world.step()
    expect(st.health).toBe(70)
    // …a fresh hit resets the clock…
    hit(901)
    expect(st.health).toBe(40)
    for (let t = 0; t < 250; t++) world.step()
    expect(st.health).toBe(40)
    // …and a full quiet window heals to max (300 delay + 100/0.35 ≈ 286 heal).
    for (let t = 0; t < 650; t++) world.step()
    expect(st.health).toBe(100)
  }, 30_000)
})
