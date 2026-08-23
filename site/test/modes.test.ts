import { describe, expect, it } from 'vitest'
import { LocalSequencer, type Op } from '@schizo/engine'
import { bootstrap } from '../../content/world/world'
import { defs } from '../manifest.sim'
import {
  DEFAULT_MODE,
  HORDE_DEFAULT,
  MODE_IDS,
  MODES,
  isModeId,
  modeOf,
} from '../../content/modes/kit'
import { MODE_LABEL, MODE_UI } from '../../content/modes/kit.view'
import { CURATED_COUNT } from '../../content/modes/sandbox'

/**
 * GAME MODES (ADR 0042) — one mode owns the population, and only one.
 *
 * The invariant this file exists for is the one that got the old bootstrap
 * horde deleted. `ffcd6ea` removed a hand-placed field because it ran
 * UNDERNEATH the Director and "inflated census counts and hid wave progress" —
 * two authorities topping up one population, each blind to the other. The
 * field is back, and the thing that makes it safe is not care: it is that
 * sandbox spawns no Director at all. That is asserted here rather than
 * described in a comment, because a comment is what it was last time.
 *
 * The second invariant is quieter and would fail silently: every hand-placed
 * body must carry `band`. Without it a zombie takes the 95 m default
 * retirement radius and despawns itself the moment the player walks away — so
 * a "fixed" field of 800 would measure as 800, then quietly stop being 800,
 * and the fps sweep it exists to serve would be reading a shrinking crowd.
 */

/** Bootstrap a world's spawn list without stepping physics. Every assertion
 *  here is about WHAT WAS PLACED, so the ops are the subject and a `SimWorld`
 *  would only slow it down. */
type SpawnOp = Extract<Op, { t: 'spawn' }>

const seeded = (opts?: Parameters<typeof bootstrap>[1]) => {
  const seq = new LocalSequencer()
  bootstrap(seq, opts)
  // `drain()` yields ORDERED ENVELOPES (`{ seq, op }`), not bare ops — the
  // ordering is the determinism spine, so the wrapper is the point rather than
  // ceremony. Unwrap it here, once, and the assertions below stay readable.
  const spawns = seq
    .drain()
    .map((e) => e.op)
    .filter((o): o is SpawnOp => o.t === 'spawn')
  return {
    spawns,
    of: (def: string) => spawns.filter((s) => s.def === def),
    count: (def: string) => spawns.filter((s) => s.def === def).length,
  }
}

/** The registry has to accept every def a mode places — a mode that spawns a
 *  name nothing registers would pass every assertion below and die at boot. */
const registryHas = (def: string): boolean => Object.keys(defs).includes(def)

describe('the registry — every mode is reachable and named', () => {
  it('registers a seed for every declared id, and a label and a UI policy for each', () => {
    for (const id of MODE_IDS) {
      expect(MODES[id], `mode '${id}' is declared but has no seed`).toBeDefined()
      expect(typeof MODES[id].seed, `mode '${id}' seed is not callable`).toBe('function')
      expect(MODE_LABEL[id], `mode '${id}' has no human label for the settings row`).toBeTruthy()
      expect(MODE_UI[id], `mode '${id}' declares no HUD policy`).toBeDefined()
      expect(typeof MODE_UI[id].wave, `mode '${id}' HUD policy is not a boolean`).toBe('boolean')
    }
    // The VALUES, not just the keys. `toBeDefined()` alone would pass with
    // sandbox declaring `wave: true`, which is ADR 0042's headline consequence
    // ("sandbox needs no UI code to lose the round card") quietly reversed —
    // and the only other thing that hides the card is not spawning a Director,
    // so the two would silently disagree about why it is hidden.
    expect(MODE_UI.survival.wave, 'survival counts rounds and must show the card').toBe(true)
    expect(MODE_UI.sandbox.wave, 'sandbox has no rounds — the card would paint zeroes').toBe(false)
    // The sim half and the render half read one list. Two lists agree right up
    // until somebody adds a mode to one of them.
    expect(Object.keys(MODES).sort(), 'MODES and MODE_IDS disagree').toEqual([...MODE_IDS].sort())
    expect(Object.keys(MODE_UI).sort(), 'MODE_UI and MODE_IDS disagree').toEqual([...MODE_IDS].sort())
  })

  it('reads an unknown id as the default rather than throwing', () => {
    // This parses a URL and a localStorage value — both editable by a player,
    // both carryable by a stale link. A typo that black-screens the game would
    // be a worse answer than a typo that plays the normal one.
    expect(modeOf('sandbox'), 'a real id should survive the round trip').toBe('sandbox')
    expect(modeOf('nonsense'), 'an unknown id should fall back').toBe(DEFAULT_MODE)
    expect(modeOf(undefined), 'a missing id should fall back').toBe(DEFAULT_MODE)
    expect(modeOf(7), 'a non-string should fall back').toBe(DEFAULT_MODE)
    expect(isModeId('sandbox'), 'the guard should accept a real id').toBe(true)
    expect(isModeId('nonsense'), 'the guard should reject an unknown id').toBe(false)
  })
})

describe('one population authority per mode — never two', () => {
  it('survival seeds a Director and places no bodies of its own', () => {
    const w = seeded()
    expect(w.count('director'), 'survival must seed exactly one Director').toBe(1)
    // The wave queue is the only way a body enters a survival world. A
    // bootstrap that also placed some would be the exact arrangement that
    // inflated the census and hid wave progress.
    expect(w.count('zombie'), 'survival must place no bodies at bootstrap').toBe(0)
  })

  it('sandbox places bodies and seeds NO Director', () => {
    const w = seeded({ mode: 'sandbox', horde: 40 })
    expect(w.count('director'), 'sandbox must not seed a Director — that is the whole rule').toBe(0)
    expect(w.count('zombie'), 'sandbox must place exactly what it was asked for').toBe(40)
  })

  // The two above name their mode, so a THIRD mode that did both would pass
  // them. This one is the invariant itself, swept — which is what
  // `docs/RECIPES.md` promises a new mode is held to for free.
  it('no mode is both director-driven and hand-placed', () => {
    for (const id of MODE_IDS) {
      const w = seeded({ mode: id, horde: 12 })
      const directed = w.count('director') > 0
      expect(
        directed ? w.count('zombie') === 0 : w.count('zombie') > 0,
        `mode '${id}' must own its population one way: a Director with no bodies of ` +
          `its own, or bodies with no Director. It seeded ${w.count('director')} ` +
          `Director(s) and ${w.count('zombie')} zombie(s).`,
      ).toBe(true)
    }
  })

  it('every mode places a def the registry actually knows', () => {
    for (const id of MODE_IDS) {
      for (const s of seeded({ mode: id, horde: 12 }).spawns) {
        expect(registryHas(s.def), `mode '${id}' spawns unregistered def '${s.def}'`).toBe(true)
      }
    }
  })
})

describe('sandbox — the field is a measurement, so its shape is pinned', () => {
  it('places exactly the count asked for, at every size', () => {
    // The number you say out loud is the number that walks the map. This is
    // the property `?horde` lost when the field was deleted, and the reason
    // the toggle read as broken: a director ceiling is not a population.
    for (const n of [0, 1, 8, 30, 100, 400]) {
      expect(seeded({ mode: 'sandbox', horde: n }).count('zombie'), `sandbox horde=${n}`).toBe(n)
    }
  })

  it('gives every body a band, or the field silently shrinks as you walk away', () => {
    const w = seeded({ mode: 'sandbox', horde: 200 })
    for (const s of w.of('zombie')) {
      const band = (s.params as { band?: number } | undefined)?.band
      expect(band, 'a placed body with no band takes the 95 m default and despawns itself').toBe(200)
    }
  })

  it('grows the field with the count instead of packing it tighter', () => {
    // Area goes as r², so radius goes as √n. A sweep has to change how MANY
    // there are without also changing how PACKED they are, or it is measuring
    // two things at once and can attribute the cost to neither.
    const spread = (n: number): number => {
      let far = 0
      for (const s of seeded({ mode: 'sandbox', horde: n }).of('zombie')) {
        const [x, , z] = s.pos
        far = Math.max(far, Math.sqrt(x * x + z * z))
      }
      return far
    }
    const r200 = spread(200)
    const r800 = spread(800)
    expect(r800, 'four times the bodies must reach further out').toBeGreaterThan(r200)
    const ratio = r800 / r200
    expect(ratio, `4x the count should roughly double the radius, got ${ratio.toFixed(2)}x`)
      .toBeGreaterThan(1.5)
    expect(ratio, `4x the count should not much more than double it, got ${ratio.toFixed(2)}x`)
      .toBeLessThan(2.6)

    // …AND AN ABSOLUTE ONE, because the ratio above cannot fail for the
    // regression the field's own comment spends twelve lines warning about.
    // `DENSITY_REF` divides BOTH radii, so it cancels: set it to
    // `HORDE_DEFAULT` — the exact historic bug, which silently widened every
    // field by 30% and stopped `?horde=200` reproducing the 58 m scene every
    // recorded sweep was taken in — and the ratio is unchanged to three
    // decimals while this line moves by 17 m. A sweep compared against a
    // recorded number needs the SCENE pinned, not just its shape.
    expect(r200, `the 200-body field's outer edge moved (DENSITY_REF? R_IN? the 58 m base?)`)
      .toBeGreaterThan(56.6)
    expect(r200, `the 200-body field's outer edge moved (DENSITY_REF? R_IN? the 58 m base?)`)
      .toBeLessThan(58.6)
  })

  it('keeps the warehouse footprint clear of the GENERATED field', () => {
    // Bodies inside the building would be stuck in geometry from tick one, and
    // a sweep would then be pricing a permanent solver argument rather than a
    // crowd.
    //
    // The curated characters are exempt and deliberately so — one of them is
    // "the warehouse doorman" at (4, -26), which is inside the box on purpose.
    // Hand-placed bodies are placed by eye against the real building; only the
    // procedural spiral, which knows nothing about what it is walking over,
    // needs the exclusion. Assert the half the rule is actually about.
    //
    // The boundary comes from the module, not a literal: mirroring `30` here is
    // the `TABS = 4` bug in miniature, and it would fail the same way — add a
    // character near the warehouse and a body that was never subject to the
    // rule gets held to it.
    const zombies = seeded({ mode: 'sandbox', horde: 400 }).of('zombie')
    expect(zombies.length, 'expected the full field for this check').toBe(400)
    for (const s of zombies.slice(CURATED_COUNT)) {
      const [x, , z] = s.pos
      const inside = x > -22 && x < 22 && z > -62 && z < -22
      expect(inside, `a generated body landed inside the warehouse at ${x.toFixed(1)}, ${z.toFixed(1)}`)
        .toBe(false)
    }
  })
})

describe('the horde number keeps its survival meaning', () => {
  it('still reaches the Director as its ceiling', () => {
    // `site/test/horde.test.ts` owns this contract; it is restated here so a
    // modes refactor that quietly stopped forwarding the number fails in the
    // file that changed it.
    for (const n of [400, 120]) {
      const d = seeded({ horde: n }).of('director')[0]
      expect((d?.params as { target?: number } | undefined)?.target, `horde=${n} → target`).toBe(n)
    }
    const d = seeded().of('director')[0]
    expect((d?.params as { target?: number } | undefined)?.target, 'the shipped default').toBe(
      HORDE_DEFAULT,
    )
  })
})

describe('the world under every mode', () => {
  it('places the same ground and the same opening guns whichever mode runs', () => {
    // A mode owns the POPULATION, not the map. A mode that re-placed the
    // warehouse would be a second world wearing a setting's clothes — and the
    // opening guns must stay the first spawns, which `platform.test.ts`
    // depends on when it reaches for the deck.
    const terrain = ['ground', 'platform', 'warehouse', 'carpark', 'workshop', 'office', 'truck', 'trailer']
    for (const id of MODE_IDS) {
      const w = seeded({ mode: id, horde: 20 })
      for (const def of terrain) {
        expect(w.count(def), `mode '${id}' should place exactly one '${def}'`).toBe(1)
      }
      expect(w.spawns[0]?.def, `mode '${id}' must still spawn ground first`).toBe('ground')
    }
  })
})
