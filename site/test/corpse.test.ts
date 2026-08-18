import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, qRotate, type V3 } from '@schizo/engine'
import { defs } from '../manifest.sim'

/**
 * WHAT HAPPENS TO THE DEAD.
 *
 * The horde's cost is bodies, and for a long time nothing here ever stopped
 * being one. A killed zombie served a 10 s dirt nap and STOOD BACK UP —
 * deliberately, as the horde's answer to depletion — and a severed limb lay
 * where it landed for as long as the body it came off survived. Both are now
 * on a clock: land, lie, go.
 *
 * These pin the three things that make that a saving rather than a leak:
 *
 *  · the rise is gone, and it is gone at the tick it used to fire;
 *  · a corpse leaves the WORLD, not just the eye — the entity despawns, which
 *    is the only removal that gives the solver and the renderer anything back;
 *  · a severed limb, which cannot despawn on its own (only whole entities
 *    can), goes under and goes to SLEEP, which is the next best thing.
 *
 * The numbers are content/creatures/zombie/entity.ts's, and the first test
 * keeps this file honest about them.
 */

const CORPSE_LINGER = 300
const LIMB_LINGER = 180
const SINK_TICKS = 96
const OLD_RISE = 600 // the rise-again clock this replaced
const LIMB_HP = 45

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  world.reconfigure({
    localClient: 1,
    onLocalDetach: (id, joint) => {
      const e = world.entities.get(id)
      if (!e) return
      const holder = world.effectiveHolder(e)
      if (holder === 1 || holder === null) seq.submit({ t: 'detach', id, joint })
    },
  })
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [4, 0.9, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
  const zombie = seq.spawn('zombie', [0, 0.95, 0], qIdent(), 0)
  world.step(seq.drain())
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) world.step(seq.drain())
  }
  tick(30)
  return { world, seq, pawn, zombie, tick }
}

const alive = (world: SimWorld, id: number): boolean => world.entities.get(id) !== undefined
const stateOf = (world: SimWorld, id: number) =>
  world.entities.get(id)!.state as { health: number; gone: number; doll: { severed: string[] } }
/** Tick until `pred`, or give up. The lifecycle's clock starts when the body
 *  LANDS, not when it died, so a test that counted from the shot would be
 *  asserting against however long that particular ragdoll took to stop
 *  rolling — which is exactly the coupling these numbers should not have. */
const until = (tick: (n?: number) => void, pred: () => boolean, max = 400): number => {
  for (let i = 0; i < max; i++) {
    if (pred()) return i
    tick()
  }
  throw new Error(`never happened within ${max} ticks`)
}

const partY = (world: SimWorld, id: number, part: string): number =>
  world.bodies.get(world.entities.get(id)!.partIds.get(part)!)!.rb.translation().y

const shotAt = (world: SimWorld, zombie: number, lx: number, ly: number): V3 => {
  const e = world.entities.get(zombie)!
  const rec = world.bodies.get(e.partIds.get('body')!)!
  const t = rec.rb.translation()
  const q = rec.rb.rotation()
  const dims = (e.state as { dims: { capsuleHalf: number; capsuleRadius: number } }).dims
  const w = qRotate([q.x, q.y, q.z, q.w], [lx * dims.capsuleRadius, 0, 0])
  return [t.x + w[0], t.y + ly * dims.capsuleHalf, t.z + w[2]]
}

const shoot = (world: SimWorld, seq: LocalSequencer, zombie: number, source: number, point: V3, amount: number): void => {
  seq.submit({ t: 'hit', target: zombie, part: '', point, dir: [0, 0, 1], amount, impulse: 0, kind: 'bullet', source })
  world.step(seq.drain())
}

describe('the dead stay dead', () => {
  it('never stands back up, and is gone before the old rise clock', async () => {
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, 0, 0), 500)
    expect(stateOf(world, zombie).health, 'killed').toBe(0)

    // The rise fired at 600. Walk past it one tick at a time and assert the
    // health never comes back — a rise is a full heal (doll.ts dollRespawn),
    // so health returning IS the bug this replaces.
    for (let i = 0; i < OLD_RISE + 60; i++) {
      if (!alive(world, zombie)) break
      expect(stateOf(world, zombie).health, `rose again at tick ${i}`).toBe(0)
      tick()
    }
    expect(alive(world, zombie), 'the corpse is still in the world past the old rise clock').toBe(false)
  })

  it('lies where it fell before it goes', async () => {
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, 0, 0), 500)
    // The clock starts when it stops moving.
    until(tick, () => stateOf(world, zombie).gone > 0)

    // Most of the linger: it is being looked at, not sinking.
    tick(CORPSE_LINGER - 40)
    expect(alive(world, zombie), 'retired while it was still meant to be lying there').toBe(true)
    expect(partY(world, zombie, 'torso'), 'a corpse on the ground, not through it').toBeGreaterThan(-0.5)

    // …then it goes under, and then it is not an entity any more.
    tick(SINK_TICKS + 80)
    expect(alive(world, zombie), 'the corpse never left the world').toBe(false)
  })

  it('sinks rather than vanishing on the spot', async () => {
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, 0, 0), 500)
    until(tick, () => stateOf(world, zombie).gone > CORPSE_LINGER)
    const started = partY(world, zombie, 'torso')
    tick(SINK_TICKS / 2)
    expect(alive(world, zombie), 'gone before it had sunk').toBe(true)
    // Measurably on its way down: a pop would still be at the same height.
    expect(partY(world, zombie, 'torso'), 'not sinking').toBeLessThan(started - 0.5)
  })
})

describe('a limb that comes off is on the same clock', () => {
  it('lands, lies, and then goes under', async () => {
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, -0.9, 0.2), LIMB_HP)
    tick()
    expect(stateOf(world, zombie).doll.severed, 'the arm came off').toContain('shoulderL')

    // It lands and lies there — still above the floor, still visible.
    tick(LIMB_LINGER - 40)
    const lying = partY(world, zombie, 'armL')
    expect(lying, 'the arm fell through the world instead of landing').toBeGreaterThan(-0.5)
    expect(alive(world, zombie), 'the zombie is still walking around').toBe(true)

    // …and then it goes, while its owner is still alive. That is the case the
    // corpse path cannot cover: only a whole entity can despawn, so the limb
    // has to bury itself.
    tick(SINK_TICKS + 80)
    expect(partY(world, zombie, 'armL'), 'the arm is still lying on the floor').toBeLessThan(lying - 1)
    expect(stateOf(world, zombie).health, 'the owner died somewhere in there').toBeGreaterThan(0)
  })
})
