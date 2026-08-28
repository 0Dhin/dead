import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, type V3 } from '@schizo/engine'
import { defs } from '../manifest.sim'
import zombieView from '../../content/creatures/zombie/view'
import {
  CORPSE_CAP,
  CORPSE_FROZEN_STRIDE,
  CORPSE_LINGER,
  CORPSE_SOLID,
  CORPSE_SOLID_MAX,
  FADE_TICKS,
  LIMB_LINGER,
  retireTotal,
} from '../../content/creatures/corpse'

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
    frozen: number
    phantom: number
    doll: { severed: string[]; mode: number }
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


/** ADR 0069 re-baseline: aim at the PART, not a capsule band — struck-part
 *  selection is geometric now, so the harness says which flesh it means (a
 *  band-center shot on a walking body legitimately crosses a swung thigh,
 *  and with `detach: true` that severed a hip, whose corpse deliberately
 *  never freezes — the doll driver keeps its debris colliding). */
const partAim = (world: SimWorld, zombie: number, part: string): V3 => {
  const e = world.entities.get(zombie)!
  const rec = world.bodies.get(e.partIds.get(part)!)!
  const t = rec.rb.translation()
  return [t.x, t.y, t.z]
}

const shoot = (world: SimWorld, seq: LocalSequencer, zombie: number, source: number, point: V3, amount: number): void => {
  seq.submit({ t: 'hit', target: zombie, part: '', point, dir: [0, 0, 1], amount, impulse: 0, kind: 'bullet', source })
  world.step(seq.drain())
}

describe('the dead stay dead', () => {
  it('never stands back up, and does leave in the end', async () => {
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, partAim(world, zombie, 'torso'), 500)
    expect(stateOf(world, zombie).health, 'killed').toBe(0)

    // The rise fired at tick 600. Walk the corpse's WHOLE life a tick at a time
    // and assert the health never comes back — a rise is a full heal (doll.ts
    // dollRespawn), so health returning IS the bug this replaces. The walk now
    // covers the freeze as well, which is the second way a corpse could rise:
    // the frozen tier switches `driveDoll` off, so `ragdollTick`'s get-up
    // failsafe is a thing a corpse can no longer reach.
    let sawFrozen = false
    for (let i = 0; i < retireTotal(CORPSE_LINGER) + 120; i++) {
      if (!alive(world, zombie)) break
      const st = stateOf(world, zombie)
      expect(st.health, `rose again at tick ${i}`).toBe(0)
      if (st.frozen === 1) sawFrozen = true
      tick()
    }
    expect(sawFrozen, 'the corpse never reached the frozen tier').toBe(true)
    expect(alive(world, zombie), 'the corpse never left the world').toBe(false)
  }, 60_000)

  it.each(ZOMBIE_DEFS)('%s: lands, lies its while, then goes', async (defName) => {
    // THE DRIFT, as a test. Every shipped zombie has to run the SAME clock —
    // rest-gated, so the linger starts when the body stops moving rather than
    // when it died. The variants ran a flat count off `doll.ragTicks`, which
    // increments from the crash whatever the body is doing, so one killed
    // mid-tumble deleted itself in front of you. Nothing failed, because this
    // file only ever spawned `zombie`.
    const { world, seq, pawn, zombie, tick } = await setup(defName)
    shoot(world, seq, zombie, pawn, partAim(world, zombie, 'torso'), 500)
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
    shoot(world, seq, zombie, pawn, partAim(world, zombie, 'torso'), 500)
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
    shoot(world, seq, zombie, pawn, partAim(world, zombie, 'torso'), 500)
    until(tick, () => stateOf(world, zombie).gone > CORPSE_LINGER, retireTotal(CORPSE_LINGER))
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
    shoot(world, seq, zombie, pawn, partAim(world, zombie, 'foreArmL'), LIMB_HP)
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

/**
 * THE FOUR TIERS (content/creatures/corpse.ts). A corpse used to be the most
 * expensive body in the game — 210–292 µs/tick against a live crusher's 31–60,
 * with 0 of 560 parts asleep, because a 13-part jointed ragdoll rings below the
 * sleep threshold forever and never leaves the solver. That cost is what kept
 * the linger at 1.5 s, which is what "they fade too fast" was.
 *
 * These pin the way out and the two things it must not break: the body must
 * actually LEAVE the solver, it must come BACK when something touches it, and
 * the horde-wide cap must remove bodies by dissolving the farthest rather than
 * popping whichever one asked first.
 */
describe('a settled corpse leaves the solver', () => {
  const partPos = (world: SimWorld, id: number, part: string): V3 => {
    const t = world.bodies.get(world.entities.get(id)!.partIds.get(part)!)!.rb.translation()
    return [t.x, t.y, t.z]
  }
  const isPhantom = (world: SimWorld, id: number, part: string): boolean =>
    (world.bodies.get(world.entities.get(id)!.partIds.get(part)!)! as { phantom?: boolean }).phantom === true

  it.each(ZOMBIE_DEFS)('%s: freezes after its stacking window, and stays put', async (defName) => {
    const { world, seq, pawn, zombie, tick } = await setup(defName)
    shoot(world, seq, zombie, pawn, partAim(world, zombie, 'torso'), 500)

    // TIER 2 — SOLID. It has landed and it is still dynamic, because the next
    // body to drop has to land ON it and not through it. This window is the
    // whole reason a pile is a pile.
    until(tick, () => stateOf(world, zombie).gone > 0)
    expect(stateOf(world, zombie).frozen, `${defName} froze before its window`).toBe(0)
    expect(isPhantom(world, zombie, 'torso'), `${defName} demoted while still solid`).toBe(false)

    // TIER 3 — FROZEN. Phantom: fixed-type and colliderless, so the ringing
    // island is out of the solver entirely.
    until(tick, () => stateOf(world, zombie).frozen === 1, CORPSE_SOLID + 240)
    for (const part of ['pelvis', 'torso', 'head', 'armL', 'shinR']) {
      expect(isPhantom(world, zombie, part), `${defName}: ${part} is still in the solver`).toBe(true)
    }

    // …and frozen means frozen: the pose it settled into is the pose it keeps.
    // A drifting corpse would be a corpse sliding across the floor for 45 s.
    const before = partPos(world, zombie, 'torso')
    tick(120)
    const after = partPos(world, zombie, 'torso')
    for (let i = 0; i < 3; i++) {
      expect(after[i], `${defName} drifted while frozen`).toBeCloseTo(before[i]!, 5)
    }
  }, 60_000)

  it('a shot corpse comes back into the solver, moves, and freezes again', async () => {
    // The one thing the cheap tier must never cost: a corpse you cannot shoot
    // is a corpse you stop shooting at. `onHit` promotes the phantom and clears
    // the freeze latch, so the impulse lands on a real ragdoll.
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, partAim(world, zombie, 'torso'), 500)
    until(tick, () => stateOf(world, zombie).frozen === 1, CORPSE_SOLID + 300)
    const before = partPos(world, zombie, 'torso')

    // Colliderless means the BROADPHASE cannot see it, so the shot has to come
    // through the phantom sweep the weapons kit opts its rays into (ADR 0047).
    // Assert both halves at the seam the guns actually use: the plain ray
    // misses, the opted-in one does not.
    const from: V3 = [before[0]! - 4, before[1]!, before[2]!]
    expect(world.raycast(from, [1, 0, 0], 8), 'a plain ray should not see a phantom').toBeNull()
    expect(
      world.raycast(from, [1, 0, 0], 8, undefined, undefined, { phantoms: true }),
      'the guns cannot see the corpse they are shooting at',
    ).not.toBeNull()

    seq.submit({
      t: 'hit', target: zombie, part: '', point: before, dir: [1, 0, 0],
      amount: 5, impulse: 400, kind: 'bullet', source: pawn,
    })
    world.step(seq.drain())
    expect(stateOf(world, zombie).frozen, 'the shot did not thaw it').toBe(0)
    expect(isPhantom(world, zombie, 'torso'), 'still colliderless after a hit').toBe(false)

    tick(20)
    const after = partPos(world, zombie, 'torso')
    const moved = Math.abs(after[0]! - before[0]!) + Math.abs(after[2]! - before[2]!)
    expect(moved, 'the shove landed on nothing').toBeGreaterThan(0.05)

    // …and it settles back down into the cheap tier rather than staying hot.
    until(tick, () => stateOf(world, zombie).frozen === 1, CORPSE_SOLID + 300)
    expect(isPhantom(world, zombie, 'torso'), 'never re-froze after the shove').toBe(true)
  }, 60_000)

  it('a heavy mover thaws it — a truck does not drive through the dead', async () => {
    // ADR 0047's other promote, which a corpse could never reach because the
    // dead branch returns before the phantom decision. Without it a colliderless
    // body is a body a truck passes through, which is the one thing a field of
    // corpses must not be.
    const { world, seq, pawn, zombie, tick } = await setup()
    shoot(world, seq, zombie, pawn, partAim(world, zombie, 'torso'), 500)
    until(tick, () => stateOf(world, zombie).frozen === 1, CORPSE_SOLID + 300)

    const at = partPos(world, zombie, 'torso')
    const truck = seq.spawn('truck', [at[0]! - 9, 0.4, at[2]!], qIdent(), 0)
    tick(2)
    const recs = [...world.entities.get(truck)!.partIds.values()]
      .map((b) => world.bodies.get(b)!)
      .filter((r) => !r.fixed)
    // Driven at its own top speed, the way the horde bench sweeps one: every
    // part, so the assembly keeps its speed instead of grinding to a halt.
    // Counting FLIPS as well as the end state: the first cut of this thawed
    // the body and re-froze it on the very next tick, all the way in — a
    // broadphase remove and re-insert every stride for the whole approach,
    // which is the cost ADR 0047 is most careful about. `CORPSE_THAW_HOLD` is
    // what makes an approach one flip.
    let flips = 0
    let was = stateOf(world, zombie).frozen
    for (let i = 0; i < CORPSE_FROZEN_STRIDE * 8; i++) {
      for (const r of recs) r.rb.setLinvel({ x: 14, y: 0, z: 0 }, true)
      tick()
      const now = stateOf(world, zombie).frozen
      if (now !== was) flips++
      was = now
    }
    expect(stateOf(world, zombie).frozen, 'the truck drove through a phantom').toBe(0)
    expect(isPhantom(world, zombie, 'torso'), 'still colliderless in front of a truck').toBe(false)
    expect(flips, 'the body flickered between regimes as the truck came in').toBe(1)
  }, 60_000)
})

/**
 * A FIELD OF THE DEAD: `n` zombies spiralled out to `radius` metres around a
 * possessed pawn at the origin, then killed on one tick.
 *
 * The two horde-wide budgets below — the solid ceiling and the cap — are both
 * about what happens when a lot of bodies drop at once, so they want the same
 * world and differ only in what they assert about it. Everything stays inside
 * the retirement band (95 m), so nothing leaves for a reason neither test is
 * about.
 */
const field = async (n: number, radius: number, seed: number) => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed, localClient: 1 })
  const seq = new LocalSequencer()
  world.reconfigure({ localClient: 1 })
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
  const ids: number[] = []
  for (let i = 0; i < n; i++) {
    // Golden-angle spiral: a crowd and not a queue, with no two bodies dropped
    // on top of each other, and the distance rising smoothly with the index —
    // which is what lets the cap test say "the farthest went first".
    const a = i * 2.4
    const r = 3 + (radius - 3) * (i / n)
    ids.push(seq.spawn('zombie', [Math.cos(a) * r, 0.95, Math.sin(a) * r], qIdent(), 0))
  }
  world.step(seq.drain())
  const tick = (k = 1): void => { for (let i = 0; i < k; i++) world.step(seq.drain()) }
  for (const id of ids) {
    const t = world.bodies.get(world.entities.get(id)!.partIds.get('body')!)!.rb.translation()
    seq.submit({
      t: 'hit', target: id, part: '', point: [t.x, t.y + 0.5, t.z], dir: [0, 0, 1],
      amount: 500, impulse: 0, kind: 'bullet', source: pawn,
    } as never)
  }
  tick(1)
  /** Horizontal metres from the pawn, which stands at the origin. */
  const dist = (id: number): number => {
    const t = world.bodies.get(world.entities.get(id)!.partIds.get('body')!)!.rb.translation()
    return Math.sqrt(t.x * t.x + t.z * t.z)
  }
  /** Have they all come to rest? The clock is rest-gated, so `gone > 0` is the
   *  only honest "it has landed". */
  const allLanded = (): boolean => ids.every((i) => (stateOf(world, i)?.gone ?? 0) > 0)
  return { world, ids, tick, dist, allLanded }
}

describe('the solid ceiling', () => {
  it('a mass kill does not leave the whole wave in the solver', async () => {
    // Tier 2 is bounded by TIME (`CORPSE_SOLID`), which is the right shape for
    // a kill RATE and no shape at all for a truck through a pack: seven bodies
    // on one tick, or a whole wave cleared at once, would each hold a dynamic
    // slot for the full window at ~0.2 ms. `CORPSE_SOLID_MAX` drains the OLDEST
    // one a tick until the field is back under the ceiling.
    const N = CORPSE_SOLID_MAX * 3
    const { world, ids, tick, allLanded } = await field(N, 11, 5)
    for (let i = 0; i < 400 && !allLanded(); i++) tick()
    // Enough for the drain (one a tick, and it has been running since the
    // twelfth body settled), and short of the window, which the first
    // assertion below guards.
    tick(30)

    const held = ids.filter((i) => stateOf(world, i).gone > 0 && stateOf(world, i).frozen === 0)
    const oldest = Math.max(...ids.map((i) => stateOf(world, i).gone))
    // The discriminating assertion is the first: no body has served its window
    // yet, so the only thing that can have taken these out of the solver is the
    // ceiling. Without it all thirty-six would still be dynamic.
    expect(oldest, 'the natural window expired — this measures the wrong thing').toBeLessThan(CORPSE_SOLID)
    expect(held.length, `${held.length} bodies still dynamic, ceiling is ${CORPSE_SOLID_MAX}`)
      .toBeLessThanOrEqual(CORPSE_SOLID_MAX + 4)
    // …and it drained rather than culled: nothing was deleted to get there.
    expect(ids.filter((i) => world.entities.get(i) !== undefined).length, 'a body was culled').toBe(N)
  }, 120_000)
})

describe('the corpse cap', () => {
  it('dissolves the FARTHEST corpses, and only as many as it must', async () => {
    // Over `CORPSE_CAP`, one corpse a tick starts its dissolve — the farthest
    // one there is, because the removal a player never sees is the removal
    // behind them. Nothing pops: eviction moves the CLOCK to the start of the
    // fade, so the body still dissolves on the same curve it always did.
    const OVER = 4
    const n = CORPSE_CAP + OVER
    const { world, ids, tick, dist } = await field(n, 60, 11)

    // Walk it, watching every body: a corpse must never LEAVE the world
    // without having been through the fade first. That is the whole promise
    // of the cap — the population is held by dissolving the far field, not by
    // deleting whichever body asked first.
    const lastGone = new Map<number, number>()
    const present = new Set(ids)
    const popped: number[] = []
    // Long enough for every body to land, the drain to run, and the first
    // evicted bodies to finish a whole fade and go.
    for (let i = 0; i < CORPSE_SOLID + FADE_TICKS + 120; i++) {
      tick()
      for (const id of [...present]) {
        const e = world.entities.get(id)
        if (e === undefined) {
          present.delete(id)
          if ((lastGone.get(id) ?? 0) < CORPSE_LINGER) popped.push(id)
          continue
        }
        lastGone.set(id, (e.state as { gone: number }).gone)
      }
    }
    expect(popped.length, `${popped.length} corpses vanished without dissolving`).toBe(0)

    const live = [...present]
    const dissolving = live.filter((i) => stateOf(world, i).gone >= CORPSE_LINGER)
    const lying = live.filter((i) => stateOf(world, i).gone < CORPSE_LINGER)

    // The cap is held, and held by a DRAIN rather than a cull: the number still
    // lying should sit AT the cap rather than under it.
    expect(lying.length, 'the cap was not held').toBeLessThanOrEqual(CORPSE_CAP)
    expect(lying.length, 'the drain overshot — the field emptied itself').toBeGreaterThan(CORPSE_CAP - OVER - 4)
    expect(dissolving.length + (n - live.length), 'nothing was evicted at all').toBeGreaterThan(0)

    // …and everything it took was out at the far edge of the field.
    const sorted = live.map(dist).sort((a, b) => a - b)
    const p80 = sorted[Math.floor(sorted.length * 0.8)]!
    for (const id of dissolving) {
      expect(dist(id), `a NEAR corpse was evicted (${dist(id).toFixed(1)} m, p80 ${p80.toFixed(1)} m)`)
        .toBeGreaterThanOrEqual(p80)
    }
  }, 120_000)
})
