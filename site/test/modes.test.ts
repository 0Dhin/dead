import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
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
import { CURATED_COUNT, R_IN } from '../../content/modes/sandbox'
import { HORDE_SIZES, hordeIndexOf, hordeOf } from '../../content/modes/kit'
import { populatedReach } from '../../content/world/world'
import { TERRAIN } from '../../content/world/terrain'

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
 * body must carry a retirement radius that COVERS THE FIELD IT IS IN. Without
 * one a zombie takes the 95 m default and despawns itself the moment the
 * player walks away — so a "fixed" field of 800 would measure as 800, then
 * quietly stop being 800, and the fps sweep it exists to serve would be
 * reading a shrinking crowd. Since ADR 0102 the field covers a 448 m bowl and
 * that default would delete four fifths of it on the first tick, so the
 * assertion below is against the field's own reach rather than a constant.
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

/**
 * Every body a mode placed, whatever KIND it is.
 *
 * Sandbox places four defs since ADR 0102, and `count('zombie')` is the
 * assertion that quietly stopped meaning "the horde": it would have read a
 * field of 400 as 288 and called the count contract broken, or — worse, the
 * other way round — passed while a variant went missing. A def-name prefix is
 * the one thing all four share, and `waves.ts` already names them that way.
 */
const bodies = (w: ReturnType<typeof seeded>): SpawnOp[] =>
  w.spawns.filter((o) => o.def.startsWith('zombie'))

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
    expect(bodies(w).length, 'sandbox must place exactly what it was asked for').toBe(40)
  })

  // The two above name their mode, so a THIRD mode that did both would pass
  // them. This one is the invariant itself, swept — which is what
  // `docs/RECIPES.md` promises a new mode is held to for free.
  it('no mode is both director-driven and hand-placed', () => {
    for (const id of MODE_IDS) {
      const w = seeded({ mode: id, horde: 12 })
      const directed = w.count('director') > 0
      expect(
        directed ? bodies(w).length === 0 : bodies(w).length > 0,
        `mode '${id}' must own its population one way: a Director with no bodies of ` +
          `its own, or bodies with no Director. It seeded ${w.count('director')} ` +
          `Director(s) and ${bodies(w).length} zombie(s).`,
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
  const reach = populatedReach(TERRAIN)
  const radii = (w: ReturnType<typeof seeded>): number[] =>
    bodies(w).map((s) => Math.sqrt(s.pos[0] * s.pos[0] + s.pos[2] * s.pos[2]))

  it('places exactly the count asked for, at every size', () => {
    // The number you say out loud is the number that walks the map. This is
    // the property `?horde` lost when the field was deleted, and the reason
    // the toggle read as broken: a director ceiling is not a population.
    //
    // 2000 is in the list on purpose. The map holds 616 pack sites and the
    // mean pack is about three bodies, so the biggest sweep asks for more than
    // the ground offers — the thickening pass is what keeps the promise, and
    // without this line it could regress to "as many as fit" with nothing to
    // notice but an fps number that was never comparable.
    for (const n of [0, 1, 8, 30, 100, 400, 2000]) {
      expect(bodies(seeded({ mode: 'sandbox', horde: n })).length, `sandbox horde=${n}`).toBe(n)
    }
  })

  it('gives every body a retirement radius that covers the field it is in', () => {
    // The invariant that would fail SILENTLY, and the one ADR 0102 had to fix
    // before anything else: a field spread over the bowl with the 95 m default
    // deletes four fifths of itself on the first tick it is checked, and there
    // is no Director here to replace any of it. The sweep would then be reading
    // a crowd that shrank under it — the failure that looks like a win.
    const w = seeded({ mode: 'sandbox', horde: 400 })
    let far = 0
    for (const s of bodies(w)) {
      const p = s.params as { bandRadius?: number } | undefined
      expect(p?.bandRadius, 'a placed body with no bandRadius takes the 95 m default').toBeGreaterThan(
        reach,
      )
      far = Math.max(far, Math.sqrt(s.pos[0] * s.pos[0] + s.pos[2] * s.pos[2]))
    }
    // …and the radius has to cover the field it was actually given, not merely
    // be larger than the default. Asserting against the placed edge is what
    // couples the two: widen the field and forget the band, and this fails.
    const band = (bodies(w)[0]?.params as { bandRadius?: number }).bandRadius ?? 0
    expect(far, `the field reaches ${far.toFixed(0)} m and the band is ${band} m`).toBeLessThan(band)
  })

  it('spreads over the whole map instead of a ring at the origin', () => {
    // What ADR 0102 was for. The field this replaced put the shipped default
    // in an annulus 4 m wide — pack centres between 29.5 m and 33.7 m — and
    // covered 2.8% of a 512 m bowl. The two assertions are the two halves of
    // "spread": bodies at every distance, and no distance holding most of them.
    const w = seeded({ mode: 'sandbox', horde: 400 })
    const rs = radii(w)
    const bands = [R_IN, 64, 128, 192, reach]
    for (let i = 0; i < bands.length - 1; i++) {
      const n = rs.filter((r) => r >= bands[i]! && r < bands[i + 1]!).length
      expect(n, `nothing placed between ${bands[i]} m and ${bands[i + 1]} m`).toBeGreaterThan(10)
    }
    const median = [...rs].sort((a, b) => a - b)[rs.length >> 1]!
    expect(median, `half the horde is inside ${median.toFixed(0)} m — the old field's whole extent`)
      .toBeGreaterThan(64)
    expect(median, 'the horde has drifted off the playable middle entirely').toBeLessThan(reach * 0.8)
  })

  it('is thicker on the ground the world says is thick', () => {
    // The field is scored by `sectorPop`, so density is a property of PLACE
    // and the same ground is thick every time you return. Without that the
    // scatter would be even coverage with extra steps, which is the thing that
    // reads as empty. Compared as halves of the map so the assertion cannot be
    // satisfied by the near-field term alone.
    const rsq = 96 * 96
    const inRing = (w: ReturnType<typeof seeded>, quadrant: number): number =>
      bodies(w).filter((s) => {
        const [x, , z] = s.pos
        if (x * x + z * z < rsq) return false
        return (x >= 0 ? 1 : 0) + (z >= 0 ? 2 : 0) === quadrant
      }).length
    const w = seeded({ mode: 'sandbox', horde: 800 })
    const q = [0, 1, 2, 3].map((i) => inRing(w, i))
    const lo = Math.min(...q)
    const hi = Math.max(...q)
    expect(hi / Math.max(1, lo), `quadrants beyond 96 m hold ${q.join(' / ')} — too even to read`)
      .toBeGreaterThan(1.25)
  })

  it('keeps the two bullet sponges away from the spawn circle', () => {
    // A tank is 180 HP and a super 280 — neither is a thing a fresh spawn with
    // a pistol deals with, so meeting one has to be a place you WALKED TO. The
    // number is the mode's `ELITE_KEEP`; asserted as "past the plaza" rather
    // than mirrored, so retuning it cannot break this by being correct.
    for (const s of bodies(seeded({ mode: 'sandbox', horde: 800 }))) {
      if (s.def !== 'zombie-tank' && s.def !== 'zombie-super') continue
      const [x, , z] = s.pos
      const r = Math.sqrt(x * x + z * z)
      expect(r, `a ${s.def} stands ${r.toFixed(0)} m from the spawn`).toBeGreaterThan(56)
    }
  })

  it('places all four kinds, and mostly the ordinary one', () => {
    // Sandbox is where you go to LOOK at a thing, and for the whole life of the
    // mode three of the four zombies could not be looked at: it spawned the
    // string 'zombie' twice and nothing else.
    const w = seeded({ mode: 'sandbox', horde: 400 })
    const share = (def: string): number =>
      bodies(w).filter((s) => s.def === def).length / bodies(w).length
    for (const def of ['zombie', 'zombie-tiny', 'zombie-tank', 'zombie-super']) {
      expect(share(def), `no ${def} in a field of 400`).toBeGreaterThan(0)
    }
    // The shamblers stay the body of the crowd. A mix that drifted toward the
    // elites would turn a walk across the map into a magazine, which is the
    // reason the shares sit below a late wave's (see the mode's MIX table).
    expect(share('zombie'), 'the ordinary zombie must still be most of the field').toBeGreaterThan(0.6)
    expect(share('zombie-tank') + share('zombie-super'), 'too many bullet sponges').toBeLessThan(0.15)
  })

  it('keeps the warehouse footprint clear of the GENERATED field', () => {
    // Bodies inside the building would be stuck in geometry from tick one, and
    // a sweep would then be pricing a permanent solver argument rather than a
    // crowd.
    //
    // The curated characters are exempt and deliberately so — one of them is
    // "the warehouse doorman" at (4, -26), which is inside the box on purpose.
    // Hand-placed bodies are placed by eye against the real building; only the
    // procedural field, which knows nothing about what it is walking over,
    // needs the exclusion. Assert the half the rule is actually about.
    //
    // The boundary comes from the module, not a literal: mirroring `30` here is
    // the `TABS = 4` bug in miniature, and it would fail the same way — add a
    // character near the warehouse and a body that was never subject to the
    // rule gets held to it.
    const placed = bodies(seeded({ mode: 'sandbox', horde: 400 }))
    expect(placed.length, 'expected the full field for this check').toBe(400)
    for (const s of placed.slice(CURATED_COUNT)) {
      const [x, , z] = s.pos
      const inside = x > -22 && x < 22 && z > -62 && z < -22
      expect(inside, `a generated body landed inside the warehouse at ${x.toFixed(1)}, ${z.toFixed(1)}`)
        .toBe(false)
    }
  })

  it('places the same field twice — the hub and the client must agree', () => {
    // Bootstrap runs on the hub and on the offline sim through the same
    // submitter, and nothing reconciles them if they disagree. The scatter is
    // a pure function of WHERE, so this is cheap to guarantee and cheap to
    // check; a placement that reached for `ctx.rng` or a running counter would
    // fail here rather than as a divergent world minutes into a match.
    const a = bodies(seeded({ mode: 'sandbox', horde: 200 }))
    const b = bodies(seeded({ mode: 'sandbox', horde: 200 }))
    expect(a.map((s) => `${s.def}@${s.pos.join(',')}`)).toEqual(
      b.map((s) => `${s.def}@${s.pos.join(',')}`),
    )
  })
})

describe('the horde size row — the rungs the menu offers', () => {
  it('offers the shipped default as one of its rungs', () => {
    // The row writes an INDEX, so a default that is not on the ladder means a
    // fresh profile shows one number and plays another.
    expect(HORDE_SIZES).toContain(HORDE_DEFAULT)
    expect(hordeOf(hordeIndexOf(HORDE_DEFAULT))).toBe(HORDE_DEFAULT)
  })

  it('reads an off-ladder or nonsense value as the default', () => {
    // Both coercions face a URL and a localStorage value, either of which a
    // player can edit and a stale link can carry.
    for (const bad of [-1, 99, 1.5, NaN, undefined, null, 'four']) {
      expect(hordeOf(bad), `hordeOf(${String(bad)})`).toBe(HORDE_DEFAULT)
    }
    expect(hordeIndexOf(137), 'a swept count is not a rung and must not move the row')
      .toBe(hordeIndexOf(HORDE_DEFAULT))
  })

  it('is a ladder that only goes up', () => {
    for (let i = 1; i < HORDE_SIZES.length; i++) {
      expect(HORDE_SIZES[i]!, `rung ${i}`).toBeGreaterThan(HORDE_SIZES[i - 1]!)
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
    const terrain = ['terrain', 'platform', 'warehouse', 'workshop', 'office', 'truck', 'trailer']
    for (const id of MODE_IDS) {
      const w = seeded({ mode: id, horde: 20 })
      for (const def of terrain) {
        expect(w.count(def), `mode '${id}' should place exactly one '${def}'`).toBe(1)
      }
      expect(w.spawns[0]?.def, `mode '${id}' must still spawn the ground first`).toBe('terrain')
    }
  })
})

/**
 * THE TRAPDOOR THAT COST TWO "WHERE ARE THE ZOMBIES?" REPORTS.
 *
 * `?horde=` used to be written through to `HORDE_KEY` so a link and the
 * Settings → Gameplay row could not disagree. That row is gone (ADR 0119), so
 * the agreement became one-way: `?horde=0` is a legal, blessed value — "an
 * empty map is how you look at the landscape" (`content/modes/kit.ts`) — and
 * one visit made every later bare URL an empty world, in survival too, where
 * the number is the Director's ceiling. Nothing in the game could change it
 * back.
 *
 * `site/main.ts` boots the whole app on import, so it cannot be imported here
 * to be asked a question — the pattern `multiplayer-off.test.ts` explains:
 * read the source and assert the RELATIONSHIP. Deliberately loose. It cannot
 * prove the boot is correct; it can prove this particular door is still shut.
 */
describe('a swept ?horde belongs to its tab', () => {
  const main = readFileSync(fileURLToPath(new URL('../main.ts', import.meta.url)), 'utf8')

  it('does not persist the horde count', () => {
    // Every `writeSetting` in the boot, and none of them may be the horde's.
    // `?mode`, `?avatars` and `?fps` legitimately persist: each has a settings
    // row that can undo it. The horde has none.
    const writes = [...main.matchAll(/writeSetting\(\s*([A-Za-z_]+)/g)].map((m) => m[1])
    expect(writes.length, 'the boot still persists some settings').toBeGreaterThan(0)
    expect(writes, 'a horde swept from the URL must not outlive the tab').not.toContain('HORDE_KEY')
  })

  it('still READS the remembered count, so a future row would work', () => {
    // PLAN §2.5 wants the count back on the title's Play list. When it lands
    // it writes this key, and the boot has to keep honouring it.
    expect(main).toMatch(/readSettingIndex\(HORDE_KEY/)
  })

  it('says so when a remembered count seeds nobody', () => {
    // The safety net for a profile that stored a 0 before the write-through
    // was removed: an empty world has to explain itself, because no row can.
    expect(main).toMatch(/horde === 0/)
    expect(main).toMatch(/seeds NOBODY/)
  })
})
