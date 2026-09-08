import { describe, expect, it } from 'vitest'
import { Buttons, LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'
import { HAFT_DOTS, HEAD_DOTS } from '../../content/weapons/particle-axe/cloud.view'
import { AXE_LENGTH, HEAD_FLOOR } from '../../content/weapons/particle-axe/entity'
import { LAYOUT } from '../../content/world/layout'

/**
 * THE PARTICLE AXE — the chain is the weapon, so the chain is the test.
 *
 * What is worth pinning here is exactly one claim, and it is a claim no unit
 * test of any single file can make: **one throw into a group damages more than
 * the thing it hit.** Every part of that sentence crosses a seam — the pawn's
 * THROW bit reaches the item as `w.drop`, the item flies itself over a
 * phantom body, `ctx.peers` finds the neighbours, `ctx.requestHit` routes into
 * the zombie's own `onHit`, and the pawn's automatic pickup is what catches it
 * coming back. Any one of those going quiet leaves the axe looking fine and
 * doing nothing, which is the failure this exists to catch.
 *
 * The cloud and the ramp get cheap arithmetic assertions beside it, for the
 * two things about them that CAN be wrong silently: a re-bake that loses the
 * long haft, and a ramp authored so bright the gradient is invisible (ADR
 * 0080 — the mistake that stood for three rounds on the flames).
 */

const HDR = 2.6 // emitters.ts — what an `emissive` emitter multiplies by
const BLOOM = 1.15 // content/world/view.ts — where the post chain blooms

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const seq = new LocalSequencer()
  const world: SimWorld = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  // The solo hit lane, verbatim from `client/src/net/authority.ts`: in solo
  // `ctx.requestHit` hands the op to the app to SEQUENCE, so a harness without
  // this sees every cut land and no damage arrive — which is exactly how this
  // test first failed, and worth stating because it looks like a weapon bug.
  world.reconfigure({
    localClient: 1,
    onLocalHitRequest: (req) => {
      const target = world.entities.get(req.target)
      if (target?.def.onHit) seq.submit({ t: 'hit', ...req })
    },
  })
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [0, 1.2, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())

  const run = (ticks: number, frame = neutralInput()): void => {
    for (let t = 0; t < ticks; t++) {
      world.setInput(1, frame)
      world.step(seq.drain())
    }
  }
  return { world, seq, pawn, run }
}

const stateOf = (world: SimWorld, id: number): Record<string, unknown> =>
  world.entities.get(id)!.state as Record<string, unknown>

describe('the particle axe chains', () => {
  it('one throw into a group cuts more than the one it hit', async () => {
    const { world, seq, pawn, run } = await setup()
    run(60) // land and settle

    // The axe at the pawn's feet — the automatic pickup takes it with empty
    // hands, which is the same route a player takes to it on the deck.
    seq.spawn('particle-axe', [0, 1, 0.4], qIdent(), 0)
    run(45)
    const held = (stateOf(world, pawn).weapon as { entityId: number } | null)?.entityId
    expect(held, 'the pawn never picked the axe up').toBeTruthy()

    // A CLUMP, not a line: the first cut is the one the throw aims at, and
    // the other two are inside CHAIN_RADIUS of it — which is the whole
    // geometry the chain exists to reward.
    const mob = [
      seq.spawn('zombie', [0, 1.2, -7], qIdent(), 0),
      seq.spawn('zombie', [1.6, 1.2, -8.4], qIdent(), 0),
      seq.spawn('zombie', [-1.4, 1.2, -8.8], qIdent(), 0),
    ]
    run(20)
    const before = mob.map((id) => stateOf(world, id).health as number)
    expect(before.every((h) => h > 0), 'the mob did not spawn healthy').toBe(true)

    // THROW. One press, edge-detected by the pawn.
    run(1, { ...neutralInput(), buttons: Buttons.THROW })
    run(200)

    const after = mob.map((id) => (stateOf(world, id).health as number) ?? 0)
    const cut = after.filter((h, i) => h < before[i]!).length
    expect(cut, 'the throw hit nothing at all').toBeGreaterThan(0)
    expect(cut, 'the axe hit one zombie and did NOT chain to its neighbours').toBeGreaterThan(1)
    // …and the chain is meant to CLEAR the clump, not chip it: CHAIN_DAMAGE is
    // authored at a normal zombie's full health for exactly this reason.
    expect(after.filter((h) => h === 0).length, 'the chain wounded the group but killed nobody').toBeGreaterThan(1)
  })

  it('comes back — a thrown axe is lent, not spent', async () => {
    const { world, seq, pawn, run } = await setup()
    run(60)
    const axe = seq.spawn('particle-axe', [0, 1, 0.4], qIdent(), 0)
    run(45)
    run(1, { ...neutralInput(), buttons: Buttons.THROW })

    // Mid-flight it is genuinely gone from the hands — the throw is a real
    // commitment, not an animation.
    run(20)
    expect(stateOf(world, pawn).weapon, 'the axe never left the hand').toBe(null)
    expect(stateOf(world, axe).phase, 'the axe is not flying').not.toBe(0)

    // …and it lands back in them, with nothing in the world to hit. The wide
    // window is deliberate: it covers the outbound leg, the range cutoff, the
    // return and the pickup's own hysteresis, and asserting the OUTCOME rather
    // than a tick count is what keeps this from breaking on a tuning pass.
    run(400)
    expect(stateOf(world, axe).phase, 'the axe never finished its flight').toBe(0)
    expect(stateOf(world, pawn).weapon, 'the axe came home and was not caught').not.toBe(null)
  })

  it('is staged in the world exactly once, like every other item', () => {
    const staged = LAYOUT.filter((p) => p.def === 'particle-axe')
    expect(staged.length, 'the throwing axe is not on the deck, or is on it twice').toBe(1)
  })
})

describe('the cloud is still an axe with a long handle', () => {
  it('keeps a head at the top and a longer haft under it', () => {
    const headYs = HEAD_DOTS.map((p) => p[1])
    const haftYs = HAFT_DOTS.map((p) => p[1])
    expect(Math.min(...headYs), 'a head dot fell below the eye').toBeGreaterThanOrEqual(HEAD_FLOOR - 1e-6)
    expect(Math.max(...haftYs), 'a haft dot climbed into the head').toBeLessThan(HEAD_FLOOR + 1e-6)

    const head = Math.max(...headYs) - Math.min(...headYs)
    const haft = Math.max(...haftYs) - Math.min(...haftYs)
    // THE WHOLE POINT OF THE RE-BAKE. The source model is a hatchet — head and
    // handle within a hair of each other. A THROWN axe wants the haft to be
    // the long half, and a re-bake that quietly drops the stretch would leave
    // the weapon looking almost right.
    expect(haft, 'the handle is no longer the long half — the stretch was lost').toBeGreaterThan(head * 1.8)
    // Crown to butt, not the two spans added: there is a small gap at the eye
    // where the source model has no points, and adding the spans hides it.
    const crown = Math.max(...headYs)
    const butt = Math.min(...haftYs)
    expect(crown - butt, 'the cloud no longer spans the collider').toBeCloseTo(AXE_LENGTH, 2)
  })

  it('spreads its bit across Z, the way this game holds a weapon', () => {
    // The quarter-turn in the bake. The source spreads the blade along X; this
    // game's weapon frame puts the cutting face on -Z, and getting this
    // backwards is an axe that swings and throws edge-on to nothing.
    const spread = (i: 0 | 2): number => {
      const v = HEAD_DOTS.map((p) => p[i])
      return Math.max(...v) - Math.min(...v)
    }
    expect(spread(2), 'the bit is not the wide axis — the cloud was not turned').toBeGreaterThan(spread(0) * 1.5)
  })
})

describe('the spark ramp cools', () => {
  it('lets only the head bloom', () => {
    const ramp = (views['particle-axe']!.emitters!.trail!.ramp ?? []) as number[]
    expect(ramp.length, 'the trail lost its ramp').toBeGreaterThan(2)
    const luma = (hex: number): number =>
      0.2126 * (((hex >> 16) & 0xff) / 255) * HDR +
      0.7152 * (((hex >> 8) & 0xff) / 255) * HDR +
      0.0722 * ((hex & 0xff) / 255) * HDR
    expect(luma(ramp[0]!), 'the head does not clear the bloom threshold').toBeGreaterThan(BLOOM)
    for (let i = 2; i < ramp.length; i++) {
      expect(luma(ramp[i]!), `stop ${i} still blooms — the gradient is invisible`).toBeLessThan(BLOOM)
    }
    for (let i = 1; i < ramp.length; i++) {
      expect(luma(ramp[i]!), `stop ${i} is brighter than the one before it`).toBeLessThan(luma(ramp[i - 1]!))
    }
  })
})
