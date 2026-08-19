import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, qRotate, type V3 } from '@schizo/engine'
import { defs } from '../manifest.sim'
import zombieView from '../../content/creatures/zombie/view'
import { CORPSE_LINGER, FADE_TICKS, LIMB_LINGER } from '../../content/creatures/corpse'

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

const OLD_RISE = 600 // the rise-again clock this replaced
const LIMB_HP = 45

/** THE FOUR SHIPPED ZOMBIES. Parameterised because this suite knowing only
 *  one of them is exactly how the drift shipped: the retirement rewrite landed
 *  in `zombie/entity.ts` and the three variants kept running the flat count it
 *  replaced for a whole merge cycle, with these tests green the entire time. */
const ZOMBIE_DEFS = ['zombie', 'zombie-tiny', 'zombie-tank', 'zombie-super'] as const

const setup = async (defName: string = 'zombie') => {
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
  // `detach: true` — the zombie's `LIMB_DETACH` default is off now (a VRM
  // humanoid bone is welded to its parent, so a severed limb cannot travel).
  // The limb clock this file pins is unchanged and still runs whenever
  // something DOES come off, so the harness asks for a body that sheds parts.
  const zombie = seq.spawn(defName, [0, 0.95, 0], qIdent(), 0, { detach: true })
  world.step(seq.drain())
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) world.step(seq.drain())
  }
  tick(30)
  return { world, seq, pawn, zombie, tick }
}

const alive = (world: SimWorld, id: number): boolean => world.entities.get(id) !== undefined
const stateOf = (world: SimWorld, id: number) =>
  world.entities.get(id)!.state as {
    health: number
    gone: number
    limbGone: Record<string, number>
    doll: { severed: string[] }
  }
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

  it.each(ZOMBIE_DEFS)('%s: lands, lies its while, then goes', async (defName) => {
    // THE DRIFT, as a test. Every shipped zombie has to run the SAME clock —
    // rest-gated, so the linger starts when the body stops moving rather than
    // when it died. The variants ran a flat count off `doll.ragTicks`, which
    // increments from the crash whatever the body is doing, so one killed
    // mid-tumble deleted itself in front of you. Nothing failed, because this
    // file only ever spawned `zombie`.
    const { world, seq, pawn, zombie, tick } = await setup(defName)
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, 0, 0), 500)
    expect(stateOf(world, zombie).health, `${defName} died`).toBe(0)

    // The clock does not start until it lands.
    until(tick, () => stateOf(world, zombie).gone > 0)
    expect(alive(world, zombie), `${defName} left before it landed`).toBe(true)

    // It lies there for its linger…
    tick(CORPSE_LINGER - 40)
    expect(alive(world, zombie), `${defName} retired mid-linger`).toBe(true)

    // …and then it is not an entity any more.
    tick(FADE_TICKS + 120)
    expect(alive(world, zombie), `${defName} never left the world`).toBe(false)
  }, 60_000)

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
    tick(FADE_TICKS + 80)
    expect(alive(world, zombie), 'the corpse never left the world').toBe(false)
  })

  it('fades where it lies — the sim never moves it to hide it', async () => {
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, 0, 0), 500)
    until(tick, () => stateOf(world, zombie).gone > CORPSE_LINGER)
    const lay = partY(world, zombie, 'torso')

    // Half way through the dissolve. An earlier cut of this SANK the corpse
    // through the floor, and the fade replaced that: the body has to still be
    // lying exactly where it fell while it goes, because the renderer is what
    // is removing it (content/creatures/zombie/view.ts).
    tick(FADE_TICKS / 2)
    expect(alive(world, zombie), 'gone before it had faded').toBe(true)
    expect(partY(world, zombie, 'torso'), 'the sim moved the corpse').toBeCloseTo(lay, 1)
  })
})

describe('a limb that comes off is on the same clock', () => {
  it('lands, lies, and then goes under', async () => {
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, shotAt(world, zombie, -0.9, 0), LIMB_HP)
    tick()
    expect(stateOf(world, zombie).doll.severed, 'the arm came off').toContain('shoulderL')

    // It lands and lies there — still above the floor, still visible.
    until(tick, () => (stateOf(world, zombie).limbGone.shoulderL ?? 0) > 0)
    const lying = partY(world, zombie, 'armL')
    expect(lying, 'the arm fell through the world instead of landing').toBeGreaterThan(-0.5)
    expect(alive(world, zombie), 'the zombie is still walking around').toBe(true)

    // …and then it goes, while its owner is still alive. That is the case the
    // corpse path cannot cover: only a whole entity can despawn, so once the
    // limb is invisible it stops costing the solver anything instead.
    until(tick, () => (stateOf(world, zombie).limbGone.shoulderL ?? 0) > LIMB_LINGER + FADE_TICKS)
    const st = stateOf(world, zombie)
    expect(st.limbGone.shoulderL, 'the limb clock stalled').toBeGreaterThan(LIMB_LINGER + FADE_TICKS)
    expect(st.health, 'the owner died somewhere in there').toBeGreaterThan(0)
  })
})

describe('the dissolve is decided by the thing itself', () => {
  // The renderer only applies numbers; WHICH bones go and WHEN is the
  // creature's own view driver. It is pure and reads replicated state, so it
  // can be asked directly — no GPU, no scene, no window.
  const drive = zombieView.fade!
  const st = (o: Partial<{ health: number; gone: number; limbGone: Record<string, number>; doll: { severed: string[] } }>) =>
    ({ state: { health: 100, gone: 0, limbGone: {}, doll: { severed: [] }, ...o } })

  it('says nothing at all for a zombie that is alive and intact', () => {
    // The cheap path, and the one nearly every body is on at any moment: null
    // means the renderer writes no fade for this entity.
    expect(drive(st({}))).toBeNull()
    expect(drive(st({ gone: 9999 })), 'a live body is never a corpse').toBeNull()
  })

  it('takes the whole corpse down together, once it has lain its while', () => {
    expect(drive(st({ health: 0, gone: CORPSE_LINGER })), 'faded during the linger').toBeNull()
    expect(drive(st({ health: 0, gone: CORPSE_LINGER + FADE_TICKS / 2 }))).toBeCloseTo(0.5, 6)
    expect(drive(st({ health: 0, gone: CORPSE_LINGER + FADE_TICKS }))).toBe(0)
    // …and never past 0, however long it sits there before the despawn lands.
    expect(drive(st({ health: 0, gone: CORPSE_LINGER + FADE_TICKS * 4 }))).toBe(0)
  })

  it('runs a severed arm on its OWN clock, ahead of the body it came off', () => {
    // The case a whole-entity fade cannot express, and the reason the driver
    // returns a map: shoot an arm off a zombie that walks away, and the arm
    // dissolves while the zombie is still hunting you.
    const out = drive(
      st({ doll: { severed: ['shoulderL'] }, limbGone: { shoulderL: LIMB_LINGER + FADE_TICKS / 2 } }),
    ) as Record<string, number>
    expect(out, 'the limb never faded').not.toBeNull()
    // Exactly the parts SEVER_PARTS said left with that joint — no second list.
    expect(Object.keys(out).sort()).toEqual(['armL', 'foreArmL'])
    expect(out.armL).toBeCloseTo(0.5, 6)
    // …and the rest of the body is untouched: bones the map omits are solid.
    expect(out.head).toBeUndefined()
    expect(out.armR).toBeUndefined()
  })

  it('leaves a limb solid while it is still lying there', () => {
    expect(drive(st({ doll: { severed: ['hipR'] }, limbGone: { hipR: LIMB_LINGER } }))).toBeNull()
  })
})
