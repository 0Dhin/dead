import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, type HitInfo } from '@schizo/engine'
import { bootstrap } from '../../content/world/world'
import { defs } from '../manifest.sim'
import { HORDE_LOD, askHibernate, estimateRanks } from '../../content/creatures/kit'
import type { Ctx } from '@schizo/engine'
import type { PlayerState } from '@schizo/body'

/**
 * The HORDE contract (ADR 0012) — what a crowd of creatures does that one
 * of them does not, and what it is allowed to cost.
 *
 * The distance LOD (ADR 0009) is structurally unable to help here: a crush is
 * inside every radius, so distance says "keep all of them" at the moment that
 * costs the most. Measured before this: 60 zombies packed into 3.5 m ran at
 * 92 ms/tick with all 60 dolls awake. These are the rules that fixed it, and
 * the ones that keep it honest while they do.
 */

type ZState = PlayerState & { windup: number; seen: number; trail: number; lsx: number; lsz: number }

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, seq }
}

const stateOf = (world: SimWorld, id: number): ZState =>
  world.entities.get(id)!.state as unknown as ZState

const posOf = (world: SimWorld, id: number): [number, number, number] => {
  const ent = world.entities.get(id)!
  const t = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
  return [t.x, t.y, t.z]
}

describe('the crowd rule: a doll behind other bodies sleeps', () => {
  it('a crush keeps a handful of dolls, not all of them', async () => {
    const { world, seq } = await setup()
    // The scenario the whole thing exists for: a mob converged on a standing
    // pawn. Not a tidy queue — they encircle now, so who stands behind whom is
    // decided by the crowd itself, which is exactly what the rule must cope
    // with. The contract is a RATIO, because the individual who happens to
    // hold the front changes every few ticks.
    const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    const mob: number[] = []
    for (let i = 0; i < 30; i++) {
      const r = 0.5 * Math.sqrt(i + 1)
      const a = i * 2.399963229728653 // golden angle — an even disc, no rows
      mob.push(seq.spawn('zombie', [Math.cos(a) * r, 0.9, Math.sin(a) * r], qIdent(), 0))
    }
    world.step(seq.drain())
    for (let t = 0; t < 240; t++) world.step()

    const awake = mob.filter((id) => stateOf(world, id).doll.hibernating !== true).length
    // Someone is always physical — the ones in your face, and anyone
    // mid-swing. A crush that slept ENTIRELY would have nothing to hit you.
    expect(awake, 'the front of the crowd keeps its body').toBeGreaterThan(0)
    // …and most of it is not. Before this rule every one of the 30 stayed
    // awake, because every one of them could see the pawn.
    expect(awake, 'but the crowd behind it does not').toBeLessThan(mob.length / 2)
  })

  it('a hunting zombie is NOT kept awake by the hunt alone — that was the bug', async () => {
    // The old policy vetoed hibernation on `st.seen === 1`. Every zombie in a
    // crush can see you, so the veto held for all of them at once and the LOD
    // never engaged. A trail must still not hold off the CROWD rule.
    const st = { doll: { mode: 0, hibernating: false, hibernate: false } } as unknown as PlayerState
    askHibernate(st, HORDE_LOD, { nearestPawn: 3, busy: false, trail: true, ranksAhead: 4 })
    expect(st.doll.hibernate, 'deep in the crowd and hunting: still sleeps').toBe(true)

    // …but a trail DOES still hold off the distance rule inside `trailDist`,
    // so a zombie shot just out of sight wakes up and walks over with a live
    // body. Read off the policy, never off a literal: this assertion used to
    // say 40 m, which is how it went on passing while that radius was the
    // thing keeping a whole wave awake (see the sleep-on-the-way-in test).
    const far = { doll: { mode: 0, hibernating: false, hibernate: false } } as unknown as PlayerState
    askHibernate(far, HORDE_LOD, {
      nearestPawn: HORDE_LOD.trailDist - 1,
      busy: false,
      trail: true,
      ranksAhead: 0,
    })
    expect(far.doll.hibernate, 'sniped from range: walks over awake').toBe(false)
  })

  it('never traps a doll asleep — the wake threshold cannot reach zero', async () => {
    // The hysteresis eases the threshold down by one while asleep. At
    // hideRanks 1 that would be 0, `ranksAhead >= 0` is true of everything,
    // and a doll that fell asleep could never wake. The clamp is the fix; the
    // sweep that chose hideRanks found the bug.
    const lod = { ...HORDE_LOD, hideRanks: 1 }
    const st = {
      doll: { mode: 0, hibernating: true, hibernate: true },
    } as unknown as PlayerState
    askHibernate(st, lod, { nearestPawn: 3, busy: false, trail: true, ranksAhead: 0 })
    expect(st.doll.hibernate, 'a clear line wakes it, at every hideRanks').toBe(false)
  })

  it('a wound-up strike keeps its body whatever the crowd says', async () => {
    // The hard veto. A swipe throws a real impulse; sleeping mid-windup would
    // leave the swing with nothing to throw it with.
    const st = { doll: { mode: 0, hibernating: false, hibernate: false } } as unknown as PlayerState
    askHibernate(st, HORDE_LOD, { nearestPawn: 1, busy: true, trail: true, ranksAhead: 4 })
    expect(st.doll.hibernate).toBe(false)
  })
})

describe('the attack budget', () => {
  it('caps how many of a crush wind up at once, without capping the crush', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    // A ring inside ATTACK_RANGE: without a budget every one of these winds
    // up on the same tick and eight telegraphs land as one wall.
    const ring: number[] = []
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      ring.push(seq.spawn('zombie', [Math.cos(a) * 1.1, 0.9, Math.sin(a) * 1.1], qIdent(), 0))
    }
    world.step(seq.drain())

    let peak = 0
    let everSwung = 0
    for (let t = 0; t < 600; t++) {
      world.step()
      let n = 0
      for (const id of ring) if (stateOf(world, id).windup !== 0) n++
      if (n > peak) peak = n
      everSwung += n > 0 ? 1 : 0
    }
    // HORDE_ATTACK is 2. The budget is a concurrency cap, so this is exact.
    expect(peak, 'never more than the budget mid-windup').toBeLessThanOrEqual(2)
    // …and it must not have simply switched the horde off: they still attack,
    // just spread out. (Throughput is unchanged — a token is held for the
    // 24-tick windup against a 150-tick personal cooldown.)
    expect(everSwung, 'the horde still swings').toBeGreaterThan(60)
  })

  it('is per world: two worlds in one process do not share tokens (ADR 0027)', async () => {
    // The budgets are world state keyed on `ctx.worldKey`. Before that key
    // they were module globals, which the bench's back-to-back worlds and any
    // multi-room host would have shared — a crush in world A spending world
    // B's tokens through nothing but module identity. Two identical crushes
    // ticked ALTERNATELY (same tick numbers, worst case for a tick-keyed
    // global) must each behave exactly like a crush running alone.
    const build = async () => {
      const { world, seq } = await setup()
      const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
      seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
      const ring: number[] = []
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2
        ring.push(seq.spawn('zombie', [Math.cos(a) * 1.1, 0.9, Math.sin(a) * 1.1], qIdent(), 0))
      }
      world.step(seq.drain())
      return { world, ring }
    }
    const a = await build()
    const b = await build()

    let peakA = 0
    let peakB = 0
    let swungA = 0
    let swungB = 0
    for (let t = 0; t < 600; t++) {
      a.world.step()
      b.world.step()
      let nA = 0
      let nB = 0
      for (const id of a.ring) if (stateOf(a.world, id).windup !== 0) nA++
      for (const id of b.ring) if (stateOf(b.world, id).windup !== 0) nB++
      peakA = Math.max(peakA, nA)
      peakB = Math.max(peakB, nB)
      swungA += nA > 0 ? 1 : 0
      swungB += nB > 0 ? 1 : 0
    }
    // Shared tokens would show as one world starved (12 contenders against a
    // budget of 2 split across worlds): each world alone must still reach the
    // full budget AND keep swinging as much as the solo crush above does.
    expect(peakA, 'world A fills its own budget').toBe(2)
    expect(peakB, 'world B fills its own budget').toBe(2)
    expect(swungA, 'world A swings like a solo crush').toBeGreaterThan(60)
    expect(swungB, 'world B swings like a solo crush').toBeGreaterThan(60)
  })
})

describe('encirclement', () => {
  it('flows around the mark but still closes on it', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    const z = seq.spawn('zombie', [0, 0.9, 9], qIdent(), 0)
    world.step(seq.drain())

    const start = posOf(world, z)
    const d0 = Math.hypot(start[0], start[2])
    let maxLateral = 0
    for (let t = 0; t < 480; t++) {
      world.step()
      maxLateral = Math.max(maxLateral, Math.abs(posOf(world, z)[0]))
    }
    const end = posOf(world, z)
    const d1 = Math.hypot(end[0], end[2])

    // It must swing OFF the direct line — that is the whole point, and the
    // straight-line walk had no lateral travel at all.
    expect(maxLateral, 'takes a slot off the direct line').toBeGreaterThan(0.5)
    // …and it must still arrive. A ring that never closes is a carousel.
    expect(d1, 'and closes anyway').toBeLessThan(d0 - 5)
  })
})

/**
 * THE HORDE SIZE KNOB, after the field went away.
 *
 * `bootstrap` used to place the whole population by hand: a curated pack of 30
 * plus a sunflower of pack centres whose radius grew as √n, and the tests here
 * pinned the count, the density and the between-pack gap. `ffcd6ea` deleted
 * all of it — the wave director owns the population now, spawns it around the
 * team as rounds arrive, and a world that also placed a hundred bodies at
 * origin would just be inflating the census and the first frame's cost.
 *
 * So the knob still exists and still means what it says out loud; what it
 * reaches is different. It is now the director's CEILING, handed over at spawn
 * as `target` — how many bodies may be alive at once, not how many get placed.
 * That is the contract worth pinning, and the old one cannot be: there is no
 * field left to measure the density of.
 */
describe('the horde size knob', () => {
  /** Everything `bootstrap` submits, without building a world. */
  const submitted = (opts?: { horde?: number }) => {
    const seq = new LocalSequencer()
    bootstrap(seq, opts)
    // drain() hands back sequenced envelopes, not bare ops.
    return (seq.drain() as unknown as {
      op: { t: string; def?: string; params?: Record<string, unknown> }
    }[]).map((e) => e.op)
  }

  it('places NO bodies — the director owns the population', () => {
    // The regression this replaces a whole describe block to catch: a
    // bootstrap horde standing at origin is a hundred dolls the wave never
    // asked for, a census that never reads zero, and a wave that can never
    // report itself CLEAR because twelve of its own are indistinguishable
    // from a hundred somebody else placed.
    for (const horde of [undefined, 0, 100, 800]) {
      const creatures = submitted(horde === undefined ? undefined : { horde })
        .filter((op) => op.t === 'spawn' && op.def?.startsWith('zombie'))
      expect(creatures, `horde=${horde}: bootstrap placed a body`).toHaveLength(0)
    }
  })

  it('hands the count to the director as its ceiling', () => {
    const directorOf = (opts?: { horde?: number }) => {
      const ds = submitted(opts).filter((op) => op.t === 'spawn' && op.def === 'director')
      expect(ds, 'exactly one director, always').toHaveLength(1)
      return ds[0]!.params as { target: number }
    }
    // The knob is the number you would say out loud — the whole reason it is
    // a knob rather than a constant is sweeping it against the fps readout.
    expect(directorOf({ horde: 400 }).target).toBe(400)
    expect(directorOf({ horde: 120 }).target).toBe(120)
    // …and the shipped default is a literal on purpose: changing it should be
    // a deliberate act with a test to update, the way the CONTENT stamp is.
    expect(directorOf().target).toBe(100)
  })

  it('a nonsense count still builds a world', () => {
    // It is a debug knob reached from a query string, so it takes whatever a
    // URL bar can produce. The floor is 0, never negative — a negative ceiling
    // would read as "no body may exist" on one comparison and "all of them" on
    // the next, depending on which side of the `>=` it landed.
    expect((submitted({ horde: 0 }).find((op) => op.def === 'director')!.params as { target: number }).target).toBe(0)
    expect((submitted({ horde: -5 }).find((op) => op.def === 'director')!.params as { target: number }).target).toBe(0)
    // Fractional rounds rather than propagating into a comparison.
    expect((submitted({ horde: 7.6 }).find((op) => op.def === 'director')!.params as { target: number }).target).toBe(8)
  })
})

describe('reach has a ceiling', () => {
  /**
   * Runs a zombie at a pawn PINNED at `height` and collects its swipe
   * requests. In solo, `ctx.requestHit` hands the op to onLocalHitRequest for
   * the app to sequence, so the REQUEST is the thing to assert — and it is
   * the better assertion here anyway, since the gate under test decides
   * whether the swipe is thrown at all.
   */
  const swipesAt = async (height: number) => {
    const { world, seq } = await setup()
    const requests: HitInfo[] = []
    world.reconfigure({ localClient: 1, onLocalHitRequest: (req) => requests.push(req) })
    const pawn = seq.spawn('pawn', [0, height, 0.6], qIdent(), 0)
    const z = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    const rb = world.bodies.get(world.entities.get(pawn)!.partIds.get('body')!)!.rb
    for (let t = 0; t < 900; t++) {
      // Hold it up there: fly mode, or a rafter. The pawn script integrates
      // gravity, so without this the case under test lasts about a second.
      rb.setTranslation({ x: 0, y: height, z: 0.6 }, true)
      world.step()
    }
    return { swipes: requests.filter((r) => r.kind === 'swipe').length, zombieAt: posOf(world, z) }
  }

  it('cannot claw a flying pawn out of the air', async () => {
    // Every range in the zombie brain is horizontal — sqrt(dx^2 + dz^2) —
    // which is right for walking toward a target on a ramp and flatly wrong
    // for hitting one. With no vertical term a pawn hovering 30 m up read as
    // distance ZERO to the crowd below, and got mauled in mid-air.
    const { swipes } = await swipesAt(30)
    expect(swipes, 'not one swing thrown at the sky').toBe(0)
  }, 30_000)

  it('still mauls one standing on the ground', async () => {
    // The control that keeps the fix honest: a height gate that switched the
    // swipe off altogether would pass the test above and ruin the game.
    const { swipes } = await swipesAt(0.9)
    expect(swipes, 'in reach, and swinging').toBeGreaterThan(0)
  }, 30_000)

  it('still gathers underneath — the hunt is horizontal on purpose', async () => {
    // The good half of the old behaviour, kept: they know where you are and
    // wait below. Only the arm got a ceiling, not the nose.
    const { zombieAt } = await swipesAt(30)
    expect(Math.hypot(zombieAt[0], zombieAt[2] - 0.6), 'stood under the mark').toBeLessThan(2)
  }, 30_000)
})

describe('a trail does not hold a doll awake across the whole map', () => {
  it('vetoes hibernation near the mark and lets go past trailDist', () => {
    // The fix for a measured 5x regression, and it had no test. ADR 0009 lets
    // a `seen` mark hold a doll awake so a creature shot from across the map
    // arrives with a live body. Right for a few investigators — catastrophic
    // once the Director MARKS its spawns, because then every body it sends
    // carries `seen`: 800 zombies ran 378 awake dolls instead of 6, and the
    // tick went 12.9 -> 65.0 ms.
    const st = { doll: { mode: 0, hibernate: false, hibernating: false } } as unknown as ZState

    // Inside trailDist: the trail speaks, the doll stays awake.
    askHibernate(st, HORDE_LOD, {
      nearestPawn: HORDE_LOD.trailDist - 1,
      busy: false,
      trail: true,
    })
    expect(st.doll.hibernate, 'a trail near the action keeps its body').toBe(false)

    // Past it: the body walks its errand asleep. The reason this is free is
    // ADR 0009's own measurement — what a live doll buys (the arms-out reach)
    // is invisible past ~16 m at prim scale.
    askHibernate(st, HORDE_LOD, {
      nearestPawn: HORDE_LOD.trailDist + 1,
      busy: false,
      trail: true,
    })
    expect(st.doll.hibernate, 'a trail across the map does not').toBe(true)

    // …and the hard veto still outranks both.
    askHibernate(st, HORDE_LOD, {
      nearestPawn: HORDE_LOD.trailDist + 1,
      busy: true,
      trail: true,
    })
    expect(st.doll.hibernate, 'busy is still absolute').toBe(false)
  })

  it('cannot reach past the band the OTHER rules cover', () => {
    // The structural rule the 40 m bound broke, and the reason that break was
    // invisible: there are exactly two ways a doll may sleep, and between them
    // they must cover every distance.
    //
    //  · `far` — but the trail vetoes it, out to `trailDist`.
    //  · `hidden` — but `ranksAhead` is a by-product of the creature's GAZE
    //    ray, which the zombie only casts inside SENSE_RANGE (12 m). Past
    //    that every body reports 0 ranks ahead, whatever is standing in
    //    front of it.
    //
    // So a `trailDist` above `sleepDist` opens a shell where a marked body is
    // neither far nor hidden and NOTHING can sleep it. At 40 that shell was
    // 20-40 m — three times the area of the disc inside it — and the Director
    // marks every body it spawns, so a wave filled it by construction.
    expect(
      HORDE_LOD.trailDist,
      'above wakeDist, or the veto is a no-op the distance rule already does',
    ).toBeGreaterThan(HORDE_LOD.wakeDist)
    expect(
      HORDE_LOD.trailDist,
      'at or under sleepDist, or it opens a shell no rule can reach',
    ).toBeLessThanOrEqual(HORDE_LOD.sleepDist)
  })
})

describe('estimateRanks — the rayless depth sense for the arrival band', () => {
  // Pure geometry, so a fake peers index is the whole harness: viewer at the
  // origin looking down +x, peers placed by hand. The corridor is deliberately
  // barely wider than the capsule the real gaze ray collides with — the
  // conservative error is UNDER-counting (a doll kept awake), never a doll
  // popping at 15 m.
  const fake = (pts: Array<[number, number]>): Ctx =>
    ({
      peers: () => pts.map(([x, z], i) => ({ entityId: i + 1, x, y: 0.9, z })),
    }) as unknown as Ctx

  it('counts bodies ahead in the corridor; ignores beside, behind and wide', () => {
    const ctx = fake([
      [1.5, 0], // dead ahead — counts
      [3, 0.3], // ahead, inside the corridor — counts
      [2, 1.2], // ahead but wide of the sightline — no
      [-1.5, 0], // behind — no
      [0.3, 0.1], // shoulder-to-shoulder, not AHEAD — no
    ])
    expect(estimateRanks(ctx, [0, 0.9, 0], 1, 0)).toBe(2)
  })

  it('an empty corridor is depth zero', () => {
    expect(estimateRanks(fake([]), [0, 0.9, 0], 1, 0)).toBe(0)
  })
})

describe('the arrival band is not a depth blind spot', () => {
  it('a body walled off by a crowd at 15 m sleeps; a lone one at 15 m does not', async () => {
    // Inside sleepDist (20) but outside SENSE_RANGE (12) the gaze ray never
    // runs, so before `estimateRanks` every doll here ran at full price
    // whatever stood in front of it — the 12–20 m blind spot, measured as the
    // largest remaining horde cost (approach-100 p95). This pins the fix
    // end-to-end: depth now sleeps a walled-off body in the band, and depth
    // alone never sleeps an exposed one.
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    // A huddle 15 m down +x…
    for (let i = 0; i < 12; i++) {
      const r = 0.45 * Math.sqrt(i + 1)
      const a = i * 2.399963229728653
      seq.spawn('zombie', [15 + Math.cos(a) * r, 0.9, Math.sin(a) * r], qIdent(), 0)
    }
    // …the probe behind it on the same sightline, and the control alone on
    // the OTHER side of the pawn: same distance, empty corridor.
    const probe = seq.spawn('zombie', [17.8, 0.9, 0], qIdent(), 0)
    const control = seq.spawn('zombie', [-15, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())

    let slept = -1
    for (let t = 0; t < 300 && slept < 0; t++) {
      world.step()
      if (stateOf(world, probe).doll.hibernating === true) slept = t
    }
    expect(slept, 'the walled-off probe hibernated').toBeGreaterThanOrEqual(0)
    // …by DEPTH, not by distance or retirement: still standing in the band.
    const pp = posOf(world, probe)
    const pd = Math.hypot(pp[0], pp[2])
    expect(pd, 'still outside sense range').toBeGreaterThan(12.5)
    expect(pd, 'still inside sleepDist — distance did not do this').toBeLessThan(HORDE_LOD.sleepDist)
    expect(stateOf(world, control).doll.hibernating, 'the exposed body keeps its doll').toBe(false)

    // And it STAYS down while the wall stands: the shared hysteresis
    // (hideRanks − 1 to remain asleep) absorbs rank shuffle. One wake is
    // tolerated — the huddle genuinely disperses as it wanders — a strobe
    // would be several.
    let wakes = 0
    let prev = true
    for (let t = 0; t < 180; t++) {
      world.step()
      const h = stateOf(world, probe).doll.hibernating === true
      if (prev && !h) wakes++
      prev = h
    }
    expect(wakes, 'no strobing at the corridor edge').toBeLessThanOrEqual(1)
  }, 30_000)
})

describe('`seen` and `trail` are two flags because they are two meanings', () => {
  // One flag used to carry both "there is a spot worth walking to" (navigation)
  // and "that walk is worth watching" (the LOD's trail veto), and three
  // horde-scale regressions in a row came from one side changing under the
  // other. These pin the LIFECYCLE both flags share today — set together by a
  // mark, a gaze or a shot; cleared together on arrival — and the one place
  // their CONSEQUENCES already differ: navigation works at any distance, the
  // trail only speaks inside `trailDist`.

  it('the factory: a mark seeds both flags, no mark seeds neither', async () => {
    const { world, seq } = await setup()
    const bare = seq.spawn('zombie', [0, 0.9, 0], qIdent(), 0)
    const marked = seq.spawn('zombie', [10, 0.9, 0], qIdent(), 0, { mark: [3, 4] })
    world.step(seq.drain())
    const b = stateOf(world, bare)
    expect([b.seen, b.trail], 'placed knowing nothing: stands around').toEqual([0, 0])
    const m = stateOf(world, marked)
    expect([m.seen, m.trail], 'placed with a mark: walks in watched').toEqual([1, 1])
    expect([m.lsx, m.lsz], 'the mark IS the last-seen spot').toEqual([3, 4])
  })

  it('a snipe from beyond trailDist: navigates asleep, wakes entering the band, arrival clears both', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    // 27 m out: beyond sleepDist 20 with room for wander drift, no mark — a
    // loiterer. Settled just long enough to hibernate without drifting far.
    const z = seq.spawn('zombie', [27, 0.9, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 120; t++) world.step()
    const st = stateOf(world, z)
    expect(st.doll.hibernating, 'unwatched loiterer hibernates').toBe(true)
    expect(st.seen, 'nothing to walk to yet').toBe(0)

    // Snipe it from the pawn — the shot travels radially outward, so its
    // back-path plants a mark SENSE_RANGE toward the shooter: ~|p|−12 ≈ 15 m
    // out, comfortably inside trailDist. Sets seen AND trail.
    const p = posOf(world, z)
    const hl = Math.hypot(p[0], p[2])
    world.step([
      {
        seq: 900,
        op: {
          t: 'hit', target: z, part: 'body',
          point: [p[0], p[1], p[2]], dir: [p[0] / hl, 0, p[2] / hl],
          amount: 10, impulse: 10, kind: 'bullet', source: 0,
        },
      },
    ])
    expect(st.seen, 'the shot is a navigation fact').toBe(1)
    expect(st.trail, '…and a visibility promise').toBe(1)

    // Beyond trailDist the promise cannot be kept, so the body walks the far
    // half of its trail ASLEEP — this is the trailDist fix, at the
    // integration level.
    for (let t = 0; t < 90; t++) world.step()
    expect(st.doll.hibernating, 'walks the far half of the trail hibernated').toBe(true)
    const mid = posOf(world, z)
    expect(Math.hypot(mid[0], mid[2]), 'and it really is walking in').toBeLessThan(hl - 1)

    // Crossing into trailDist, the trail veto starts to speak: the doll wakes
    // while the walk continues. Then the mark is reached and BOTH flags drop —
    // the trail goes cold as one thing.
    let wokeInsideBand = false
    for (let t = 0; t < 1400 && st.seen === 1; t++) {
      world.step()
      const q = posOf(world, z)
      const d = Math.hypot(q[0], q[2])
      if (d < HORDE_LOD.trailDist - 1 && st.doll.hibernating === false) wokeInsideBand = true
    }
    expect(wokeInsideBand, 'woke on the near half of the walk').toBe(true)
    expect(st.seen, 'arrival: the trail went cold').toBe(0)
    expect(st.trail, '…for the LOD too, as one thing').toBe(0)
  }, 30_000)
})

describe('a marked wave sleeps on the way in', () => {
  it('a crowd walking toward you is not more expensive than one on top of you', async () => {
    // THE CASE NO BENCH SCENE MODELLED. `crush` piles bodies at 4 m, where the
    // gaze ray runs and the depth LOD sleeps four fifths of them. A WAVE is the
    // opposite geometry — strung out beyond SENSE_RANGE, every body carrying
    // the Director's `mark` — and it was running every doll it had for the
    // whole walk in. Measured at 50 bodies approaching from 45 m: 8.2 ms/tick
    // sustained for ~20 s of walking, against 2.7 ms once the same crowd was
    // standing on the pawn. The horde was three times more expensive at 25 m
    // than in your face, which is the shape a player reports as "it gets laggy
    // when there are a lot of them around".
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    const wave: number[] = []
    for (let i = 0; i < 24; i++) {
      const a = i * 2.399963229728653
      // 40 m: outside `sleepDist`, well outside SENSE_RANGE. SEARCH is
      // faster now; 30 m walked into the band in 5 s and the LOD pin
      // became a speed pin.
      wave.push(
        seq.spawn('zombie', [Math.cos(a) * 40, 0.9, Math.sin(a) * 40], qIdent(), 0, {
          // Exactly what content/creatures/director/entity.ts passes. It is the
          // whole difference: without it these same bodies always slept.
          mark: [0, 0],
        }),
      )
    }
    world.step(seq.drain())
    for (let t = 0; t < 300; t++) world.step()

    const awake = wave.filter((id) => stateOf(world, id).doll.hibernating !== true)
    expect(awake.length, `${awake.length} of ${wave.length} dolls awake at 40 m`).toBe(0)
    // …and they really are still out there walking, not asleep because they
    // retired or arrived. A test that passed by losing the wave would be worse
    // than no test.
    for (const id of wave) {
      const [x, , z] = posOf(world, id)
      expect(Math.hypot(x, z), 'still outside the visible band').toBeGreaterThan(HORDE_LOD.sleepDist)
    }
    expect(wave.every((id) => world.entities.has(id)), 'nobody retired').toBe(true)
  })
})
