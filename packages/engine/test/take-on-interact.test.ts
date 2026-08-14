import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { LocalSequencer, Registry, SimWorld, box, defineEntity, qIdent } from '../src/index'

/**
 * EntityDef.takeOnInteract (schizo ADR 0010): `ctx.interact` takes authority over
 * an opted-in target — but ONLY when the interacting script's entity is
 * held by this client (the maybeTake guard). That makes the presser the
 * single writer, so an onInteract that mutates script state (behavior
 * modes) streams instead of forking the neutral copy on every other
 * replica.
 */

const setup = async () => {
  const registry = new Registry()
  registerAll(registry)
  // A commandable target: E mutates its script state, so it opts in.
  registry.register(
    'commandable',
    defineEntity({
      parts: { body: { geometry: box(0.4, 0.4, 0.4), density: 100, friction: 0.5 } },
      state: { hits: 0 },
      takeOnInteract: true,
      onInteract(ctx) {
        ;(ctx.state as { hits: number }).hits++
      },
    }),
  )
  // Control: same handler, no flag — interact must never claim it.
  registry.register(
    'plain',
    defineEntity({
      parts: { body: { geometry: box(0.4, 0.4, 0.4), density: 100, friction: 0.5 } },
      state: { hits: 0 },
      onInteract(ctx) {
        ;(ctx.state as { hits: number }).hits++
      },
    }),
  )
  const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  const taken: number[] = []
  world.reconfigure({ localClient: 1, onLocalTake: (id) => taken.push(id) })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const caller = seq.spawn('crate', [0, 0.5, 0], qIdent(), 0)
  const target = seq.spawn('commandable', [1, 0.3, 0], qIdent(), 0)
  const control = seq.spawn('plain', [-1, 0.3, 0], qIdent(), 0)
  world.step(seq.drain())
  for (let t = 0; t < 60; t++) world.step() // settle
  return { world, taken, caller, target, control }
}

describe('takeOnInteract', () => {
  it('a held caller takes the opted-in target, then the handler runs', async () => {
    const { world, taken, caller, target } = await setup()
    world.takeAuthority(caller) // stand-in for "my possessed pawn"
    taken.length = 0

    world.entities.get(caller)!.ctx.interact({ entityId: target, part: 'body' })

    const ent = world.entities.get(target)!
    expect(world.effectiveHolder(ent)).toBe(1) // presser is the single writer
    expect(taken).toEqual([target]) // claim went up the reliable lane
    expect((ent.state as { hits: number }).hits).toBe(1) // handler ran on the new holder
  })

  it('a NEUTRAL caller never takes — its interact runs everywhere', async () => {
    const { world, taken, caller, target } = await setup()
    // No takeAuthority: the caller script is neutral (runs on every replica).
    world.entities.get(caller)!.ctx.interact({ entityId: target, part: 'body' })

    const ent = world.entities.get(target)!
    expect(world.effectiveHolder(ent)).toBeNull()
    expect(taken).toEqual([])
    expect((ent.state as { hits: number }).hits).toBe(1) // handler itself still runs
  })

  it('without the flag, interact stays claim-free (opt-in, not a new default)', async () => {
    const { world, taken, caller, control } = await setup()
    world.takeAuthority(caller)
    taken.length = 0

    world.entities.get(caller)!.ctx.interact({ entityId: control, part: 'body' })

    const ent = world.entities.get(control)!
    expect(world.effectiveHolder(ent)).toBeNull()
    expect(taken).toEqual([])
    expect((ent.state as { hits: number }).hits).toBe(1)
  })
})
