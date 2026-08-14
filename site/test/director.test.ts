import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent, qRotate } from '@schizo/engine'
import { defs } from '../manifest.sim'
import { HORDE_PACE, HORDE_POP, nominalPop, sectorAt, sectorPop } from '../../content/creatures/kit'

/**
 * THE DIRECTOR (docs/horde.md phase 2) — the horde as a flow rather than a
 * stock. What needs pinning is not that it spawns things, but the three
 * promises that make a flow feel like an endless crowd instead of a popcorn
 * machine:
 *
 *  · the population is MAINTAINED, not placed once;
 *  · nobody ever watches a body arrive;
 *  · and the rate is the only thing pacing ever changes.
 */

type DirState = { target: number; pace: number; intensity: number; made: number }

const setup = async (opts: { target: number; pawnAt?: [number, number, number] }) => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', opts.pawnAt ?? [0, 0.9, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
  const dir = seq.spawn('director', [0, 0, 0], qIdent(), 0, { target: opts.target })
  world.step(seq.drain())
  return { world, seq, pawn, dir }
}

const zombies = (world: SimWorld): number[] =>
  [...world.entities.values()].filter((e) => e.defName === 'zombie').map((e) => e.id)

const posOf = (world: SimWorld, id: number): [number, number, number] => {
  const ent = world.entities.get(id)!
  const t = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
  return [t.x, t.y, t.z]
}

describe('the director maintains a population', () => {
  it('fills an empty world up to its target, and then stops', async () => {
    const { world, dir } = await setup({ target: 10 })
    expect(zombies(world).length, 'starts empty — bootstrap is not involved here').toBe(0)
    for (let t = 0; t < 400; t++) world.step()
    expect(zombies(world).length, 'filled to target').toBe(10)
    // …and does not keep going. A director that overshoots its own target is
    // a population leak with a nice name.
    for (let t = 0; t < 200; t++) world.step()
    expect(zombies(world).length).toBe(10)
    expect((world.entities.get(dir)!.state as unknown as DirState).made).toBeGreaterThanOrEqual(10)
  }, 60_000)

  it('never lets a body arrive where somebody could watch it', async () => {
    // The whole illusion depends on this one property. L4D computes it as a
    // set-membership test against potentially-visible nav areas; ours is
    // distance, which the night fog (25 m near plane) and SENSE_RANGE 12 make
    // sufficient — but the distance has to actually hold, every time.
    const { world, pawn } = await setup({ target: 24 })
    let checked = 0
    const seen = new Set<number>()
    for (let t = 0; t < 600; t++) {
      world.step()
      const p = posOf(world, pawn)
      for (const z of zombies(world)) {
        // Judge a body only on the tick it first appears: after that it is
        // walking toward you on purpose, which is the entire point of it.
        if (seen.has(z)) continue
        seen.add(z)
        checked++
        const q = posOf(world, z)
        expect(
          Math.hypot(q[0] - p[0], q[2] - p[2]),
          'a spawn landed inside the fog line',
        ).toBeGreaterThanOrEqual(HORDE_POP.spawnMin - 0.5)
      }
    }
    expect(checked, 'the test actually saw some spawns').toBeGreaterThan(0)
  }, 60_000)

  it('spawns mostly BEHIND the team, but not exclusively', async () => {
    // 75 % behind is Valve's number and the reasoning is theirs: you are
    // looking forward. The other quarter matters just as much — a horde you
    // can outrun by walking backwards is a horde with a bug.
    const { world, pawn } = await setup({ target: 40 })
    const pawnEnt = world.entities.get(pawn)!
    const pawnBody = world.bodies.get(pawnEnt.partIds.get('body')!)!
    let behind = 0
    let ahead = 0
    const seen = new Set<number>()
    for (let t = 0; t < 900; t++) {
      pawnBody.rb.setTranslation({ x: 0, y: 0.9, z: 0 }, true) // hold still
      world.step()
      // Read the pawn's ACTUAL facing rather than assuming it: the nose is -Z
      // in the BODY frame, and the body is free to be turned any which way.
      const r = pawnBody.rb.rotation()
      const f = qRotate([r.x, r.y, r.z, r.w], [0, 0, -1])
      for (const z of zombies(world)) {
        if (seen.has(z)) continue
        seen.add(z)
        const q = posOf(world, z)
        // Behind = the spawn direction opposes the facing.
        if (q[0] * f[0] + q[2] * f[2] < 0) behind++
        else ahead++
      }
    }
    expect(behind + ahead, 'enough spawns to judge a ratio').toBeGreaterThan(25)
    expect(behind).toBeGreaterThan(ahead)
    expect(ahead, 'and the front is never sealed off').toBeGreaterThan(0)
  }, 60_000)
})

describe('the population follows the team', () => {
  it('re-forms around a player who has moved on, and lets the old crowd go', async () => {
    // THE REGRESSION THIS FILE EXISTS FOR. Both halves failed live, and
    // neither showed in any other test here:
    //  · nothing retired, because `seen` is set the moment a zombie lays eyes
    //    on you and cleared only on ARRIVAL, so a horde that watched you once
    //    walked toward a memory across the map and never became eligible;
    //  · nothing spawned, because the director counted the WORLD's zombies
    //    ("two hundred alive, nothing to do") while all two hundred stood
    //    half a kilometre behind the player.
    // Together they meant the horde simply stayed where you left it.
    const { world, seq, pawn } = await setup({ target: 16 })
    const pawnBody = world.bodies.get(world.entities.get(pawn)!.partIds.get('body')!)!
    for (let i = 0; i < 16; i++) {
      const a = i * 2.399963229728653
      seq.spawn('zombie', [Math.cos(a) * 6, 0.95, Math.sin(a) * 6], qIdent(), 0)
    }
    world.step(seq.drain())
    // Let them all SEE the player, so every one carries a trail.
    for (let t = 0; t < 120; t++) world.step()
    // (The director will have topped up a couple of its own during those
    // ticks — this set is "everyone who was here before we left", whoever
    // placed them.)
    const original = new Set(zombies(world))
    expect(original.size).toBeGreaterThanOrEqual(16)

    // …and now walk away, a long way.
    for (let t = 0; t < 1200; t++) {
      pawnBody.rb.setTranslation({ x: 600, y: 1, z: 600 }, true)
      world.step()
    }

    const now = zombies(world)
    const p = posOf(world, pawn)
    const near = now.filter((z) => {
      const q = posOf(world, z)
      return Math.hypot(q[0] - p[0], q[2] - p[2]) <= HORDE_POP.despawnDist
    })
    expect(near.length, 'a crowd re-formed around where the player IS').toBeGreaterThan(8)
    // Nearly all of the old crowd is gone. Not *all*: a body still walking to
    // a mark it has not reached yet is legitimately employed — it retires when
    // it arrives, finds nobody, and drops the trail. Spawned 52-78 m out at
    // SEARCH_SPEED, that walk can outlast this window, and a straggler or two
    // finishing its errand is the system working, not leaking.
    const survivors = now.filter((z) => original.has(z))
    expect(survivors.length, 'the abandoned crowd retired').toBeLessThan(original.size * 0.2)

    // …AND THEY COME TO YOU. Being placed near somebody is not the same as
    // being sent at them: our zombies see 12 m and the spawn band is 52-78 m,
    // so without the `mark` a correctly-placed crowd just MILLS — watched
    // exactly that live, nearest still 35 m out after forty seconds. The mark
    // rides the spawn op and seeds a trail, so the wave walks in.
    const nearestNow = (): number => {
      const c = posOf(world, pawn)
      let m = Infinity
      for (const z of zombies(world)) {
        const q = posOf(world, z)
        m = Math.min(m, Math.hypot(q[0] - c[0], q[2] - c[2]))
      }
      return m
    }
    const before = nearestNow()
    for (let t = 0; t < 2400; t++) {
      pawnBody.rb.setTranslation({ x: 600, y: 1, z: 600 }, true)
      world.step()
    }
    const after = nearestNow()
    expect(after, 'the wave closed in').toBeLessThan(before)
    expect(after, 'and got close enough to matter').toBeLessThan(HORDE_POP.spawnMin * 0.5)
  }, 180_000)
})

describe('the population is capped, not just steered', () => {
  it('never exceeds its target while the team crosses the map', async () => {
    // L4D's `z_common_limit` is a ceiling on bodies ALIVE, not on bodies near
    // you, and the difference bites exactly here: driving across the map fills
    // the band ahead while the bodies behind are still walking to their marks
    // and have not retired yet. Without the hard cap the two halves race and
    // the total climbs — the `driving` bench scene measured 270 alive against
    // a target of 200, sustained.
    const { world, pawn } = await setup({ target: 14 })
    const pawnBody = world.bodies.get(world.entities.get(pawn)!.partIds.get('body')!)!
    let peak = 0
    for (let leg = 0; leg < 8; leg++) {
      // A long jump each leg — faster than anything can retire.
      const x = leg * 140
      for (let t = 0; t < 260; t++) {
        pawnBody.rb.setTranslation({ x, y: 1, z: 0 }, true)
        world.step()
        peak = Math.max(peak, zombies(world).length)
      }
    }
    // A burst may land on the tick the count is taken, so the ceiling is the
    // target plus one burst — never the runaway the cap exists to stop.
    expect(peak, 'the population stayed bounded').toBeLessThanOrEqual(14 + HORDE_POP.spawnBurst)
  }, 180_000)
})

describe('a split team is fed on both sides', () => {
  it('places bodies around EACH pawn, not in the gap between them', async () => {
    // The centroid bug: averaging the team into one anchor is right for one
    // player and quietly broken for two. With the party 110 m apart the ring
    // of spawn spots straddles the empty ground BETWEEN them, so bodies land
    // where nobody is, fall outside the per-pawn census that decides whether
    // more are wanted, and the director spawns forever into a gap.
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const a = seq.spawn('pawn', [-120, 0.9, 0], qIdent(), 1)
    const b = seq.spawn('pawn', [120, 0.9, 0], qIdent(), 2)
    seq.submit({ t: 'possess', id: a, client: 1, seat: '' } as never)
    seq.submit({ t: 'possess', id: b, client: 2, seat: '' } as never)
    seq.spawn('director', [0, 0, 0], qIdent(), 0, { target: 24 })
    world.step(seq.drain())
    const ba = world.bodies.get(world.entities.get(a)!.partIds.get('body')!)!
    const bb = world.bodies.get(world.entities.get(b)!.partIds.get('body')!)!
    for (let t = 0; t < 900; t++) {
      ba.rb.setTranslation({ x: -120, y: 0.9, z: 0 }, true)
      bb.rb.setTranslation({ x: 120, y: 0.9, z: 0 }, true)
      world.step()
    }

    const pa = posOf(world, a)
    const pb = posOf(world, b)
    let nearA = 0
    let nearB = 0
    for (const z of zombies(world)) {
      const q = posOf(world, z)
      if (Math.hypot(q[0] - pa[0], q[2] - pa[2]) <= HORDE_POP.despawnDist) nearA++
      else if (Math.hypot(q[0] - pb[0], q[2] - pb[2]) <= HORDE_POP.despawnDist) nearB++
    }
    const total = zombies(world).length
    expect(nearA, 'the first player has a horde').toBeGreaterThan(3)
    expect(nearB, 'so does the second').toBeGreaterThan(3)
    // The decisive one, and the reason the two counts above are not enough:
    // spawning around the CENTROID also puts some bodies within reach of a
    // pawn by luck. What it cannot do is put nearly ALL of them there — it
    // rings the empty ground between the two players. Nobody should be
    // stranded in the gap.
    expect(nearA + nearB, 'almost nobody is spawned into the gap').toBeGreaterThan(total * 0.9)
    // …and the population is bounded. The runaway this bug caused was the
    // census never being satisfied, so it spawned every cycle forever.
    expect(total, 'not a runaway').toBeLessThanOrEqual(24 + HORDE_POP.spawnBurst)
  }, 120_000)
})

describe('a body retires itself once nobody could meet it', () => {
  it('drops one left far behind, and keeps one nearby', async () => {
    const { world, seq } = await setup({ target: 0 })
    const near = seq.spawn('zombie', [4, 0.95, 0], qIdent(), 0)
    const far = seq.spawn('zombie', [HORDE_POP.despawnDist + 25, 0.95, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 30; t++) world.step()
    expect(world.entities.has(far), 'walked away from — retired').toBe(false)
    expect(world.entities.has(near), 'still someone to meet — kept').toBe(true)
  }, 30_000)

  it('does NOT empty the world when there is no pawn at all', async () => {
    // `best` is Infinity with nobody to hunt, and a naive distance test would
    // retire the entire horde on one tick — an empty map, permanently.
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    for (let i = 0; i < 6; i++) seq.spawn('zombie', [i * 3, 0.95, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) world.step()
    expect(zombies(world).length, 'a world with no players still has a world in it').toBe(6)
  }, 30_000)
})

describe('pacing changes the rate, never the zombie', () => {
  it('builds to a peak under pressure and then opens a valley', async () => {
    const { world, seq, dir, pawn } = await setup({ target: 30 })
    const pawnEnt = world.entities.get(pawn)!
    const pawnBody = world.bodies.get(pawnEnt.partIds.get('body')!)!
    const pawnSt = pawnEnt.state as { health: number; t: { MAX_HEALTH: number } }
    // A crowd pressed against the player — the state the pacing exists to
    // notice. Spawned by hand: this test is about the director's reaction,
    // not about how they got there.
    for (let i = 0; i < 14; i++) {
      const a = i * 2.399963229728653
      seq.spawn('zombie', [Math.cos(a) * 2.2, 0.95, Math.sin(a) * 2.2], qIdent(), 0)
    }
    world.step(seq.drain())

    const st = (): DirState => world.entities.get(dir)!.state as unknown as DirState
    expect(st().pace, 'starts building').toBe(0)
    for (let t = 0; t < 400; t++) {
      pawnBody.rb.setTranslation({ x: 0, y: 0.9, z: 0 }, true)
      pawnSt.health = pawnSt.t.MAX_HEALTH // survive long enough to be measured
      world.step()
    }
    expect(st().intensity, 'a crowd on you IS the signal').toBeGreaterThan(HORDE_PACE.relaxAt)
    expect(st().pace, 'past build-up').toBeGreaterThan(0)

    // Now leave. Intensity must fall — and only once it has does the relax
    // clock start, which is the state L4D adds and everyone else forgets.
    for (let t = 0; t < 2000; t++) {
      pawnBody.rb.setTranslation({ x: 400, y: 0.9, z: 400 }, true)
      pawnSt.health = pawnSt.t.MAX_HEALTH
      world.step()
    }
    expect(st().intensity, 'quiet decays it').toBeLessThanOrEqual(HORDE_PACE.relaxAt)
    expect([2, 3], 'faded, or already relaxing').toContain(st().pace)
  }, 120_000)
})

/**
 * THE POPULATION LEDGER (docs/horde-procgen.md A1; kit.ts `sectorPop`).
 *
 * L4D's wanderers are an integer per nav area. Ours are a pure function of
 * where the ground is, because a generated character is a seed and therefore
 * costs nothing to forget — so what these tests pin is not a data structure,
 * it is the two properties that make the horde a place rather than a ring:
 * thin ground stays thin, and the nominal population is not the frame's
 * problem.
 */
describe('the horde is a property of PLACE', () => {
  // Two real locations, found by sweeping `nominalPop` over a 121×121 grid of
  // district centres and taking the extremes, skipping the box the director
  // refuses to spawn in. They are fixtures OF the hash: change
  // HORDE_SECTORS and these move, which is exactly why the test asserts
  // against `nominalPop` rather than against hardcoded body counts.
  const THIN: [number, number, number] = [3840, 0.9, 1600]
  const THICK: [number, number, number] = [384, 0.9, -2688]

  it('gives the same ground the same population, every time it is asked', () => {
    // The property that replaces a stored ledger. If this ever stops holding,
    // "the world remembers how thick it was here" stops holding with it — and
    // so does determinism, since two replicas would disagree about capacity.
    for (const [sx, sz] of [[0, 0], [-1, -1], [7, -13], [-240, 91], [3, 100000]]) {
      const a = sectorPop(sx, sz)
      expect(sectorPop(sx, sz), `sector ${sx},${sz} is not stable`).toBe(a)
      expect(Number.isInteger(a) && a >= 0, `sector ${sx},${sz} = ${a}`).toBe(true)
    }
    // …and the grid does not seam at the origin. `(-1 / 16) | 0` is 0, which
    // would make the sector straddling x=0 twice as wide — a bug you would
    // only ever notice as a strange double-density strip through spawn.
    expect(sectorAt(-0.001, 0)[0]).toBe(-1)
    expect(sectorAt(0.001, 0)[0]).toBe(0)
  })

  it('holds a nominal population far past what it will ever materialize', () => {
    // The whole point of counts: population is O(sectors), so the number the
    // world contains and the number the tick pays for are different numbers.
    // A 1 km square is a small world by the standards of the thing this is
    // for, and it already holds an order of magnitude more than the shipped
    // horde ever puts bodies on the ground for.
    const km = nominalPop(0, 0, 500)
    expect(km, 'a 1 km world holds far more than it materializes').toBeGreaterThan(HORDE_POP.target * 8)
    expect(nominalPop(THICK[0], THICK[2], 95)).toBeGreaterThan(nominalPop(THIN[0], THIN[2], 95) * 4)
  })

  it('maintains fewer bodies on thin ground than on thick, at the same target', async () => {
    // THE property. Before this, `target` was a quota the director filled
    // wherever you stood, so every direction was the same and arriving
    // somewhere new felt like arriving nowhere. Now `target` is a ceiling and
    // the ground decides.
    const target = 120
    const settle = async (at: [number, number, number]) => {
      const { world } = await setup({ target, pawnAt: at })
      for (let t = 0; t < 900; t++) world.step()
      return zombies(world).length
    }
    const thin = await settle(THIN)
    const thick = await settle(THICK)
    const thinGround = nominalPop(THIN[0], THIN[2], HORDE_POP.despawnDist)
    expect(thinGround, 'the fixture is still thin ground').toBeLessThan(target)
    // Measured at this tuning: thin settles at 60 against a ground that holds
    // 57, thick fills to the ceiling at 120. Two assertions, one per half of
    // the mechanism, because they can fail independently:
    //
    // THE GROUND BINDS where the world is thin. The small overshoot is real
    // and expected — `want` is checked every `spawnPeriod` and a burst may be
    // in flight, and occupancy is measured where bodies ARE, so a body that
    // has walked out of its sector is briefly counted nowhere.
    expect(thin, `thin ground overfilled (it holds ${thinGround})`).toBeLessThanOrEqual(Math.round(thinGround * 1.2))
    // THE CEILING BINDS where the world is generous, which is the right way
    // round: geography must never cost us the frame budget we already have.
    expect(thick, 'thick ground did not fill to the target').toBeGreaterThanOrEqual(Math.round(target * 0.9))
  }, 120_000)

  it('still spawns before the flow field can answer anything', async () => {
    // The fallback cascade, and the reason it exists. The strict pass asks
    // `ctx.flowReaches`, which is a much better walkability test than a
    // hardcoded box — but the field is built lazily around the players and is
    // empty for the world's first ticks. A hard gate on a structure that
    // starts empty is a horde that never arrives, so this pins that the second
    // pass carries it: bodies exist long before any field could be finished.
    const { world } = await setup({ target: 20 })
    for (let t = 0; t < 12; t++) world.step()
    expect(zombies(world).length, 'nothing arrived while the field was empty').toBeGreaterThan(0)
  }, 60_000)
})
