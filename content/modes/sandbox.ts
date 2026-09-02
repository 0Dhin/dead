import { BODY, dCos, dSin, qIdent, type SpawnSubmitter } from '@schizo/engine'
import { inShell, type Shell } from '../world/layout'
import type { GroundAt } from './kit'
import type { HordeSpawnParams } from '../creatures/kit'

/**
 * SANDBOX — a fixed field of bodies, placed once, with no Director and no
 * waves. Free roam, and the repo's only LIVE performance instrument.
 *
 * WHY IT EXISTS AT ALL, and it is not "a dev flag". Three load-bearing claims
 * in this repo rest on a sweep taken with a static field: `docs/horde.md`
 * gates a phase on "the live `?horde=N` sweep at 800 holds 60 fps standing";
 * `content/world/quality.view.ts` orders the entire graphics-preset table on
 * costs measured at 200, in a file whose premise is that every lever in it is
 * a GPU lever; and the sweep's own headline was that the SIM is the wall and
 * the GPU is not, which is the opposite of what this repo had assumed. That
 * field was deleted in `ffcd6ea` and every one of those numbers became
 * unreproducible.
 *
 * `site/test/horde-bench.test.ts` CANNOT stand in for it. The bench is node:
 * there is no GPU in it, and its own header says the browser measures ≈ 0.6x
 * of its numbers — a rule of thumb, not a measurement. The bench prices the
 * sim; only this prices the frame.
 *
 * THE ARITHMETIC IS RECOVERED, NOT REDERIVED (`git show ffcd6ea`). Three
 * properties below are what make a sweep a measurement rather than a number,
 * and each cost somebody a debugging session — `DENSITY_REF`, the √n field,
 * and `band`. They are commented where they sit.
 *
 * Determinism: pure index arithmetic, `dSin`/`dCos` for trig, no rng and no
 * clock (D1-D3). Bootstrap seeds the hub and the offline sim through the same
 * submitter, so the two must place identical bodies.
 */

/** The golden angle. Sunflower placement — even coverage by area, and no rows
 *  or rings for the eye to lock onto. */
const GOLDEN = 2.399963229728653

/**
 * m — the field starts past every curated spawn, so the fresh-spawn circle at
 * the plaza is never inside a pack's smell range on tick one.
 *
 * EXPORTED for the same reason `CURATED_COUNT` is: the studio's world tool
 * draws this field over the map, and a dev tool that re-typed the radius would
 * be drawing a picture of a number rather than of the field. One definition,
 * or the picture lies the first time the tuning moves.
 */
export const R_IN = 26

/** Zombies per huddle. Seven reads as "a group" at a glance — enough to have a
 *  shape from across the plaza, few enough that one pack is a fight you can
 *  win rather than the whole horde arriving at once. */
const PACK_SIZE = 7

/** m — huddle radius. Seven inside 3.5 m sit ~2.3 m apart: shoulder to
 *  shoulder for a crowd this size, and still clear of CROWD_RADIUS 0.9, so a
 *  pack stands there instead of shoving itself apart on the first tick. */
export const PACK_SPREAD = 3.5

/**
 * The ring population the 58 m base was tuned against — and a FIXED number
 * rather than the horde default, which is the half of this that was got wrong
 * once and is the reason a sweep can be trusted.
 *
 * Read it off the shipped count instead and spacing moves one-for-one WITH the
 * count: when the default went 200 → 100 that silently widened the field,
 * pushing pack centres from a measured 14.0 m apart to 27.1 m and re-opening
 * the "far too spread apart" report the packs exist to answer. Count and
 * spacing are two knobs here, and neither moves the other.
 *
 * ⚠ WHAT THIS DOES **NOT** BUY, because the comment used to claim it did.
 * "Density is `DENSITY_REF / (π · 58²)`, independent of N" is the DISC result,
 * and this is an ANNULUS: `C_IN` is pinned at 29.5 m whatever N is, so the
 * hole does not shrink as the field grows. Measured bodies/m² over the real
 * ring — 100 → 0.084, 200 → 0.026, 400 → 0.020, 800 → 0.018. The shipped
 * default is 5x denser than a sweep at 200, and 200 is 1.4x denser than 800.
 * So a sweep still confounds count with packing, just far less than the flat
 * field it replaced. Read a `?horde` sweep as "this many bodies in THIS
 * arrangement", and do not subtract two sizes and call the difference
 * per-body cost.
 *
 * Exported alongside `R_IN` and `PACK_SPREAD`, so the world tool's overlay
 * computes the same √n outer radius this file does rather than a copy of it.
 */
export const DENSITY_REF = 170

/** The curated pack — the characters, hand-placed. Thirty of them, spread so
 *  the map never feels empty but the fresh-spawn circle starts just outside
 *  every smell range: mid ring plus fill at the edges, warehouse approach, and
 *  truck side. [x, z, height (also scales the spawn drop), extra morph]. */
const PACK: Array<[number, number, number, Record<string, unknown> | undefined]> = [
  // original / character morphs
  [8, 10, 1, undefined],
  [-12, -18, 1.1, { girth: 0.9, arm: { len: 1.15 } }], // the lanky one
  [-16, 8, 0.92, { girth: 1.25 }], // the squat heavy one
  [14, -6, 1.08, { arm: { len: 1.1 } }],
  [-6, 18, 0.96, undefined],
  [20, 4, 1, { girth: 1.15 }],
  [-18, -6, 1.04, undefined],
  [4, -26, 1, { girth: 1.1 }], // the warehouse doorman
  // mid ring
  [12, 16, 0.98, undefined],
  [-22, 12, 1.06, { arm: { len: 1.08 } }],
  [18, -14, 0.94, { girth: 1.1 }],
  [-8, -30, 1.02, undefined],
  [24, -2, 1, { girth: 0.95 }],
  [-14, 22, 0.9, { girth: 1.2 }],
  [6, -12, 1.12, { arm: { len: 1.12 } }],
  [-24, -14, 0.98, undefined],
  [10, -22, 1.04, { girth: 1.05 }],
  [22, 12, 0.96, undefined],
  [-4, 14, 1.08, { girth: 0.9, arm: { len: 1.1 } }],
  [16, 8, 1, { girth: 1.18 }],
  // fill
  [9, -16, 0.97, undefined],
  [-10, 10, 1.03, { girth: 1.08 }],
  [26, 6, 0.99, undefined],
  [-20, -22, 1.05, { arm: { len: 1.05 } }],
  [15, -28, 0.93, { girth: 1.12 }],
  [-28, 2, 1.01, undefined],
  [3, 22, 0.95, { girth: 0.92 }],
  [-15, -8, 1.07, undefined],
  [28, -10, 1, { arm: { len: 1.1 } }],
  [-5, -20, 0.98, { girth: 1.15 }],
]

/**
 * How many of the placed bodies are the hand-authored characters, before the
 * procedural spiral starts.
 *
 * EXPORTED so a test can slice them off without mirroring the number. The
 * curated bodies are exempt from the warehouse exclusion below — one of them
 * is the doorman, standing in it on purpose — and a test that hard-codes 30 to
 * find the boundary is the `TABS = 4` failure in miniature: add a character and
 * a real one gets held to a rule it was never subject to.
 */
export const CURATED_COUNT = PACK.length

/** Fractional part — the morph cycles below ride irrational strides so
 *  neighbours never match. */
const fr = (n: number): number => n - Math.floor(n)

/**
 * m — the outer edge of the field, for `rest` procedurally-placed bodies.
 *
 * A function rather than an expression inline below, because the studio's
 * world tool draws this circle: the radius grows as √n so that a bigger horde
 * is a bigger world rather than a denser one, and an overlay that re-derived
 * that relationship by hand would be one refactor away from drawing a field
 * the mode does not place.
 *
 * `Math.sqrt` is legal here and everywhere in this file — D1 bans the
 * transcendentals whose results differ across platforms (`sin`, `pow`, `exp`),
 * and `sqrt` is IEEE-exact by the standard, which is why the determinism guard
 * does not list it.
 */
export const fieldRadius = (rest: number): number => 58 * Math.sqrt(Math.max(1, rest) / DENSITY_REF)

/**
 * Place `total` bodies and spawn NO Director.
 *
 * `total` is the literal count walking the map, curated pack included — the
 * number you would say out loud, and the number the fps counter is being swept
 * against. That is the whole difference from `survival`, where the same
 * argument is a ceiling the wave quota never reaches.
 */
export function seedSandbox(
  s: SpawnSubmitter,
  total: number,
  shells: readonly Shell[] = [],
  groundAt: GroundAt = () => 0,
): void {
  // EVERY BODY CARRIES `band`, and a field without it is not a field.
  // A zombie derives its own retirement radius from the population it was
  // placed for (`hordeBand`, content/creatures/kit.ts); with no `band` it
  // takes the 95 m default and self-despawns the moment you walk away. The
  // sweep would then measure a crowd that quietly shrinks under it — the
  // failure that looks like a win. It is also why `?horde=800` needs this to
  // keep meaning "800 over a field" rather than "800 packed into 95 m".
  const band = total

  // The curated characters first, and only as far as the count allows — a
  // swept `?horde=8` should be eight bodies, not thirty.
  let placed = 0
  for (const [x, z, height, extra] of PACK) {
    if (placed >= total) break
    s.spawn('zombie', [x, groundAt(x, z) + BODY.capsuleHalf * height + 0.05, z], qIdent(), 0, {
      morph: { height, ...(extra ?? {}) },
      band,
    } satisfies HordeSpawnParams)
    placed++
  }

  // THE FIELD, in PACKS. This used to be one golden-angle sunflower over the
  // whole map — even coverage, no rows — and even coverage is exactly what
  // reads as EMPTY: a uniform field has no shape, every direction looks the
  // same, and a hundred zombies over a hundred metres is a scattering rather
  // than a horde. So the spiral places pack CENTRES and each centre gets a
  // huddle on a spiral of its own: clumps you come upon, open ground between
  // them that makes the clumps read. It is also the arrangement ADR 0012 made
  // cheap — clustering means more of the crowd is crowded, which is the case
  // the depth LOD bounds, so walking into a pack costs about what walking past
  // one does.
  const rest = Math.max(0, total - placed)
  // The outer edge GROWS with the count, so a bigger horde is a bigger world
  // rather than a denser one: area goes as r², so radius goes as √n. A sweep
  // then changes how MANY there are without silently changing how PACKED they
  // are — which would confound the measurement the sweep exists to take.
  const R_OUT = fieldRadius(rest)
  // Centres keep a pack's width clear of R_IN, so no MEMBER lands inside it.
  const C_IN = R_IN + PACK_SPREAD
  const C_OUT = Math.max(C_IN, R_OUT - PACK_SPREAD)
  const packs = Math.max(1, Math.ceil(rest / PACK_SIZE))

  let n = 0
  for (let g = 0; n < rest; g++) {
    // Sunflower disc of pack CENTRES: sqrt spreads rings evenly by area, so
    // the field thins naturally with distance instead of clumping at an edge.
    const gr = C_IN + (C_OUT - C_IN) * Math.sqrt(Math.min(1, g / packs))
    const ga = g * GOLDEN
    const cx = dCos(ga) * gr
    const cz = dSin(ga) * gr
    for (let k = 0; k < PACK_SIZE && n < rest; k++) {
      // …and a small sunflower INSIDE the pack, so a huddle is a huddle and
      // not a ring or a row. The +0.5 keeps one body off the exact centre.
      const mr = PACK_SPREAD * Math.sqrt((k + 0.5) / PACK_SIZE)
      // Rotate each pack's internal spiral by its own index, or every pack in
      // the world would be the same seven-body shape at the same angle.
      const ma = (g * 3 + k) * GOLDEN
      const x = cx + dCos(ma) * mr
      const z = cz + dSin(ma) * mr
      // The map's closed shells, handed over by the world rather than
      // re-typed here. This line used to be the warehouse's box written out by
      // hand — a third copy of four numbers that had no way to notice the
      // building move. See `content/world/layout.ts`.
      if (inShell(shells, x, z)) continue
      const height = 0.9 + 0.22 * fr(n * 0.618033988749895)
      const girth = 0.9 + 0.32 * fr(n * 0.754877666246693)
      const arm = 1 + 0.14 * fr(n * 0.569840290998053)
      s.spawn('zombie', [x, groundAt(x, z) + BODY.capsuleHalf * height + 0.05, z], qIdent(), 0, {
        morph: { height, girth, arm: { len: arm } },
        band,
      } satisfies HordeSpawnParams)
      n++
    }
  }
}
