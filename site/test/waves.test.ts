import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'
import { WAVE_PAUSE_TICKS, WAVE_VARIANTS, buildWaveQueue, waveHealth, waveHeadshotLethal, waveSize } from '../../content/creatures/waves'

/**
 * THE WAVE SYSTEM (ADR 0036) — the round, and the ledger that scores it.
 *
 * The whole lane shipped with no test of any kind: not the clock, not the
 * clear, not the quotas, not the unlocks, not scoring. What that cost is on
 * record — a pawn that never fired a shot reached wave 9 with 2,310 points,
 * because kills were inferred from entity counts falling and six things remove
 * a body while only two of them are deaths.
 *
 * So the first thing here is that exploit, as a test.
 */

type DirState = {
  wave: number
  waveTarget: number
  waveAlive: number
  waveKills: number
  points: number
  pauseCd: number
  made: number
  spawnQueue: number[]
}

const setup = async (opts: { target: number }) => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
  const dir = seq.spawn('director', [0, 0, 0], qIdent(), 0, { target: opts.target })
  world.step(seq.drain())
  const st = (): DirState => world.entities.get(dir)!.state as unknown as DirState
  const bodies = (): number[] =>
    [...world.entities.values()].filter((e) => e.defName.startsWith('zombie')).map((e) => e.id)
  return { world, seq, pawn, dir, st, bodies }
}

/** Move the pawn far enough that every body retires, repeatedly. The exploit's
 *  shape: never fight, just leave. */
const walkAway = (world: SimWorld, pawn: number, ticks: number): void => {
  const ent = world.entities.get(pawn)!
  const rb = world.bodies.get(ent.partIds.get('body')!)!.rb
  let leg = 0
  for (let t = 0; t < ticks; t++) {
    if (t % 400 === 0) rb.setTranslation({ x: (leg++ % 2 ? 1 : -1) * 500, y: 0.9, z: 0 }, true)
    world.step()
  }
}

describe('the quota — pure arithmetic on the wave number', () => {
  it('every variant first appears on the wave its gate names', () => {
    // THE OFF-BY-TWO this replaced. The tank read
    // `wave >= 5 ? Math.floor((wave - 4) * 0.6) : 0` — and `Math.floor(0.6)`
    // is 0, so the gate said 5 and the first tank walked in on 6. The super
    // was worse: `Math.floor(0.4)` and `Math.floor(0.8)` are both 0, so waves
    // 10 and 11 evaluated the guard, passed it, and produced nothing.
    const firstWaveOf = (defName: string): number => {
      const v = WAVE_VARIANTS.find((x) => x.defName === defName)!
      for (let w = 1; w <= 60; w++) if (v.count(w) > 0) return w
      return 0
    }
    expect(firstWaveOf('zombie')).toBe(1)
    expect(firstWaveOf('zombie-tiny')).toBe(5)
    expect(firstWaveOf('zombie-tank')).toBe(5)
    expect(firstWaveOf('zombie-super')).toBe(10)
  })

  it('never shrinks, and settles rather than growing forever', () => {
    // Monotone, because a wave that is easier than the one before reads as a
    // bug whatever the intent. It does saturate — that is the tick budget
    // talking, and the pace is what escalates past the cap.
    for (let w = 2; w <= 60; w++) {
      expect(waveSize(w), `wave ${w} is not smaller than ${w - 1}`).toBeGreaterThanOrEqual(waveSize(w - 1))
    }
    expect(waveSize(1), 'wave 1 is a handful, not a horde').toBeLessThan(20)
  })

  it('builds a queue of exactly the quota, interleaved rather than in blocks', () => {
    const { queue, total } = buildWaveQueue(12)
    expect(queue).toHaveLength(total)
    expect(total).toBe(waveSize(12))
    // Interleaved: the rarest variant present must appear before the common
    // one is exhausted, or the wave arrives as a second act.
    const firstSuper = queue.indexOf(WAVE_VARIANTS.findIndex((v) => v.defName === 'zombie-super'))
    expect(firstSuper, 'the elite is in wave 12').toBeGreaterThanOrEqual(0)
    expect(firstSuper, 'and does not arrive last').toBeLessThan(queue.length - 1)
  })
})

describe('the ledger — a death is reported, never inferred', () => {
  it('pays NOTHING for a horde you walked away from', async () => {
    // THE EXPLOIT, and the reason waves.ts exists. Measured on the build
    // before it: this exact loop, firing zero shots, reached wave 9 with 2,310
    // points and 217 bodies spawned — the entire cumulative quota, retired at
    // the band and paid for as kills.
    const { world, pawn, st } = await setup({ target: 40 })
    walkAway(world, pawn, 6_000)

    expect(st().made, 'bodies were spawned, so the loop really ran').toBeGreaterThan(30)
    expect(st().points, 'not one point for a body nobody touched').toBe(0)
    expect(st().waveKills, 'and not one kill').toBe(0)
  }, 120_000)

  it('pays for a body you actually killed, on the tick it dies', async () => {
    // The other half: the signal has to survive being made honest. Points used
    // to land when the CORPSE despawned — measured at 454 ticks, 7.57 s, after
    // the shot — so the score ticked up long after the trigger and the last
    // kill of a wave delayed the clear by the same amount.
    const { world, st, bodies } = await setup({ target: 40 })
    for (let t = 0; t < 300 && bodies().length === 0; t++) world.step()
    const victim = bodies()[0]
    expect(victim, 'a body to shoot').toBeDefined()

    const ent = world.entities.get(victim!)!
    const p = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
    const before = st().points
    world.step([
      {
        seq: 9000,
        op: {
          t: 'hit', target: victim!, part: 'body',
          point: [p.x, p.y + 0.6, p.z], dir: [0, 0, -1],
          amount: 500, impulse: 0, kind: 'bullet', source: 0,
        },
      },
    ])
    // The Director censuses on its own cadence (`spawnPeriod`), so allow it a
    // few ticks to drain — but nothing like the 454 it used to take.
    for (let t = 0; t < 30 && st().points === before; t++) world.step()
    expect(st().points, 'the kill paid').toBeGreaterThan(before)
    expect(st().waveKills, 'and counted').toBeGreaterThan(0)
  }, 60_000)
})

describe('the clock', () => {
  it('survives `?horde=0` instead of locking the game at wave 1', async () => {
    // `target` is reachable at 0 — site/main.ts accepts it and world.ts passes
    // it through — and the hard cap read `waveAlive >= st.target`, so `0 >= 0`
    // was true on tick one and every tick after. Nothing spawned, the queue
    // never drained, the clear could never fire, and the HUD painted "WAVE 1"
    // over a game that had ended.
    const { world, st } = await setup({ target: 0 })
    for (let t = 0; t < 1_200; t++) world.step()
    expect(st().made, 'a body still arrives at the smallest possible cap').toBeGreaterThan(0)
  }, 60_000)

  it('names the INCOMING wave through the breather', async () => {
    // The round card: the number bumps at the clear, so the pause already says
    // "WAVE 2" while the map is still empty. Without the pause latch the clear
    // condition stays true for the whole breather and the counter free-runs.
    //
    // The pawn WALKS AWAY to produce a clear, and that is the rule rather than
    // a trick of the harness: a wave is over when the map is empty, and it does
    // not ask how the bodies left. Standing still and firing nothing clears
    // nothing — the zombies simply arrive and mill, which is why this test hung
    // at wave 1 for 4,000 ticks when it was first written that way. Surviving a
    // round advances it; only killing pays for it (see the ledger above).
    const { world, pawn, st } = await setup({ target: 40 })
    const ent = world.entities.get(pawn)!
    const rb = world.bodies.get(ent.partIds.get('body')!)!.rb
    let leg = 0
    for (let t = 0; t < 8_000 && st().pauseCd === 0; t++) {
      if (t % 400 === 0) rb.setTranslation({ x: (leg++ % 2 ? 1 : -1) * 500, y: 0.9, z: 0 }, true)
      world.step()
    }
    expect(st().pauseCd, 'a wave cleared and the breather started').toBeGreaterThan(0)
    expect(st().wave, 'and it already names the next one').toBeGreaterThan(1)
    const naming = st().wave
    for (let t = 0; t < WAVE_PAUSE_TICKS - 2; t++) world.step()
    expect(st().wave, 'the number holds through the pause, never free-runs').toBe(naming)
  }, 120_000)
})

describe('wave durability', () => {
  it('wave 1 keeps authored HP; later waves grow, then cap', () => {
    expect(waveHealth(100, 1)).toBe(100)
    expect(waveHealth(100, 0)).toBe(100)
    expect(waveHealth(100, 6)).toBe(120)
    expect(waveHealth(180, 20)).toBe(270) // 1.5× cap
  })

  it('a headshot dumps the bar only while the variant still allows it', () => {
    expect(waveHeadshotLethal(true, undefined, 99)).toBe(true)
    expect(waveHeadshotLethal(true, 6, 6)).toBe(true)
    expect(waveHeadshotLethal(true, 6, 7)).toBe(false)
    expect(waveHeadshotLethal(false, undefined, 1)).toBe(false)
  })
})
