import { BODY, dCos, dHash2, dSin, qIdent, type SpawnSubmitter } from '@schizo/engine'
import { inShell, type Shell } from '../world/layout'
import { HORDE_SECTORS, sectorAt, sectorPop, type HordeSpawnParams } from '../creatures/kit'
import { WAVE_VARIANTS } from '../creatures/waves'
import type { GroundAt, WaterAt } from './kit'

/**
 * SANDBOX — a fixed crowd over the whole map, placed once, with no Director
 * and no waves. Free roam, and the repo's only LIVE performance instrument.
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
 * ── WHAT THE FIELD IS NOW (ADR 0102), AND WHAT IT WAS ──
 *
 * It was a sunflower ANNULUS about the origin whose radius grew as √n, and
 * three things were wrong with it once the bowl arrived (ADR 0094):
 *
 *  · **It was a ring 4 m wide.** At the shipped `horde=100` pack centres sat
 *    between 29.5 m and 33.7 m; below about 130 bodies the outer radius fell
 *    UNDER the inner one and the clamp put every pack on one circle. Measured,
 *    not read: `horde=50` placed three packs on a single 29.5 m ring.
 *  · **It covered 2.8% of the map.** The bowl is 512 m across with ~15.7 ha of
 *    standable ground inside r=224; the field held 0.43 ha of it. Every
 *    direction from the plaza looked the same, which is what reads as EMPTY.
 *  · **It was uniform by construction.** Even coverage has no shape, and a
 *    horde with no shape is a scattering.
 *
 * It is now a DENSITY-DRIVEN SCATTER over the whole map: candidate pack sites
 * on a jittered grid, scored by `sectorPop` — the density field the game
 * already computes and this mode never asked — and taken in score order until
 * the count is spent. Some ground is thick, some is nearly clear, the same
 * ground is thick every time you return, and walking is how you find out. It
 * is the structure survival's Director already believes in, so the two modes
 * have stopped disagreeing about where a crowd belongs.
 *
 * ⚠ **WHAT A SWEEP MEASURES CHANGED WITH IT.** The old law was "a bigger horde
 * is a bigger world rather than a denser one" — radius grew as √n so the
 * packing held. On a FIXED map that law cannot hold: the map is the map, so a
 * bigger horde is a denser one, uniformly, everywhere. That is a cleaner
 * confound than the old annulus (whose density ran 0.031/m² at 100 and
 * 0.017 at 800, a 1.8x swing the header used to admit in a footnote) but it is
 * still a confound. Read a `?horde` sweep as "this many bodies over THIS map",
 * and do not subtract two sizes and call the difference per-body cost.
 *
 * A second thing moved with it and matters more: bodies far from you HIBERNATE
 * (~0.02 ms/tick against ~0.12 ragdolling), so 800 spread over 15 ha is a
 * cheaper frame than 800 in a ring. The numbers in `quality.view.ts` were
 * taken in the ring and have not been re-taken here.
 *
 * Determinism: `dHash2` and `dSin`/`dCos`, no rng and no clock (D1-D3).
 * Bootstrap seeds the hub and the offline sim through the same submitter, so
 * the two must place identical bodies — which is why the site score is a hash
 * of WHERE a site is rather than of how many were placed before it.
 */

/** The golden angle. Sunflower placement inside a huddle — no rows or rings
 *  for the eye to lock onto. */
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

/**
 * m — huddle radius. A full pack inside 3.5 m sits ~2.3 m apart: shoulder to
 * shoulder for a crowd this size, and still clear of CROWD_RADIUS 0.9, so a
 * pack stands there instead of shoving itself apart on the first tick.
 */
export const PACK_SPREAD = 3.5

/** The largest huddle a site may hold. Rolled per site and biased small —
 *  `packSize` has the argument. */
const PACK_MAX = 9

/**
 * m — grid pitch for candidate pack sites, and so the closest two pack CENTRES
 * can be placed before jitter moves them. Wide enough that two huddles read as
 * two rather than as one loose crowd; the shipped bowl offers 616 of them out
 * of a 30 × 30 grid, once the spawn circle (205), the slope (73) and the
 * shells (6) have had their say.
 *
 * That is fewer than the biggest sweep can spend — `?horde=2000` wants about
 * 3.2 bodies per site — which is what the thickening pass below is for.
 */
const SITE_PITCH = 15

/** Fraction of a cell a site may wander inside, so the grid never reads as a
 *  grid. The same 0.15/0.7 window `scatter.ts` jitters trees in. */
const SITE_JITTER = 0.7

/**
 * Rise per metre above which no pack stands. The scatter's number, for the
 * same reason: it is the slope at which a thing placed on the ground stops
 * looking like it is standing on it. Sampled over the shipped bowl at 4 m,
 * this keeps 82-100% of every radius band — including the rim, which is most
 * of the map's area and where a pack on the skyline is worth having.
 */
const SLOPE_MAX = 0.42

/**
 * What `sectorPop` returns on the thickest ground, so a site's density scores
 * in roughly [0, 1]. Not `HORDE_SECTORS.dense` (2, the MID-mood count) — the
 * top of the range is `dense × moodMax × 2`, which rounds to 7 and is measured
 * at 6 over the shipped map.
 */
const DENSE_REF = 6

/**
 * How much a site's own coin flip counts against the density field, in the
 * same units the score is (density normalised to ~[0, 1]).
 *
 * It has to be big enough that the thin districts are not simply EMPTY —
 * `sectorPop` quantises to integers, so with no noise a whole district would
 * switch on and off at once and the map would have hard density seams at 128 m
 * intervals. At 0.55 the noise spans about three of those integer steps, which
 * blurs the district edges without dissolving them.
 */
const SITE_NOISE = 0.55

/**
 * How much a site being NEAR counts for, in the score's units.
 *
 * Found by measuring, and it is not a thumb on the scale for the old
 * centre-heavy field. The density map is a property of GROUND, and the ground
 * the plaza sits on happens to be the quietest in the world — three of the
 * four districts it spans are below the mid mood, one of them at the 0.15
 * floor. Scored on density and area alone the shipped `horde=100` put FOUR
 * bodies between 32 m and 128 m and sixty-six past 128 m: you spawn, and the
 * entire horde is somewhere you cannot see.
 *
 * A term that falls linearly to zero at `reach` fixes that without re-centring
 * anything — the near ground stops being the emptiest, and the far ground
 * keeps every bit of its own variation. It also gives the count a shape worth
 * having: a small horde is lively where you are and thins with distance, and a
 * big one fills the map outward from you.
 */
const NEAR_PULL = 0.5

/**
 * m — no tank and no super inside this radius of the spawn circle.
 *
 * They are the two that cannot be dealt with by a pistol and a plan, so
 * meeting one has to be a thing you WALKED TOWARD. 60 m is past the plaza's
 * far edge, so the first elite is always outside the lot you start in.
 */
const ELITE_KEEP = 60

/**
 * THE MIX — what stands at a pack site that is not plain shamblers.
 *
 * Shares are over SITES, and the body shares they produce are near the mix a
 * late survival wave is made of (`waves.ts` at wave 20 is 40 normals, 12
 * tinies, 6 tanks and 3 supers — 66/20/10/5). That table is the only variant
 * mix anybody has balanced, so it is the one to start from rather than a fresh
 * guess. Measured over the shipped map at `horde=400`: **72/23/5/1**.
 *
 * The two elites land BELOW the wave mix, and that is deliberate rather than a
 * miss. A wave's ten percent tanks arrive at you over a minute and then are
 * gone; ten percent of a static field is forty tanks standing on the map at
 * once, one every sixty metres, and every walk becomes a magazine. A mix over
 * AREA and a mix over TIME are not the same quantity even when they are
 * written with the same four numbers.
 *
 * The two placement rules fall straight out of what the variants ARE:
 *
 *  · **Tinies come in twos and threes, inside an ordinary pack.** `waves.ts`
 *    says why — "the fast ones arrive in pairs or they read as one stray
 *    rather than a change in the fight" — and mixed with normals they read as
 *    the runners in a crowd instead of as a separate species of pack.
 *  · **Tanks and supers lead, and stand nearly alone.** A brick with three
 *    escorts is a problem to solve; four bricks is a wall. `cap` is what holds
 *    that, and `keep` is what holds them away from the spawn.
 */
interface PackKind {
  /** The variant this pack is built around. */
  lead: string
  /** How many of the lead, rolled per site in [`least`, `most`]. */
  least: number
  most: number
  /** Bodies in the pack, whatever the size roll said. */
  cap: number
  /** m — no closer to the origin than this. */
  keep: number
  /** Share of pack sites. The remainder are plain `zombie`. */
  share: number
}

const MIX: readonly PackKind[] = [
  { lead: 'zombie-tiny', least: 2, most: 3, cap: PACK_MAX, keep: 0, share: 0.3 },
  { lead: 'zombie-tank', least: 1, most: 1, cap: 3, keep: ELITE_KEEP, share: 0.2 },
  { lead: 'zombie-super', least: 1, most: 1, cap: 1, keep: ELITE_KEEP, share: 0.07 },
]

/**
 * The round every sandbox body belongs to, and it is a DECISION rather than
 * the accident it used to be.
 *
 * Passing no `wave` meant wave 1, which quietly switched two systems off: the
 * powerup drop is gated `wave < 3 → return` (`powerups.ts`), so nothing ever
 * dropped in the one mode where you can farm kills on purpose. Three is the
 * first round that drops, it is inside the zombie's `LETHAL_UNTIL` 6 so the
 * one-tap headshot is still the shipped feel, and `waveHealth` at 3 is +8% —
 * near enough to the authored numbers that what you are shooting is what the
 * tuning describes.
 *
 * Note this is NOT the same claim as the mix above. The mix is modelled on a
 * late wave because that is where the variants all appear at once; the bodies
 * are wave 3 because that is the earliest complete sample of the game. Two
 * different facts that both mention a wave number.
 */
const SANDBOX_WAVE = 3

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
 * procedural field starts.
 *
 * EXPORTED so a test can slice them off without mirroring the number. The
 * curated bodies are exempt from the field's rules entirely — one of them is
 * the warehouse doorman, standing in a closed shell on purpose, and they sit
 * inside `R_IN` because they are the gallery you spawn looking at — and a test
 * that hard-codes 30 to find the boundary is the `TABS = 4` failure in
 * miniature: add a character and a real one gets held to a rule it was never
 * subject to.
 */
export const CURATED_COUNT = PACK.length

/** Fractional part — the morph cycles below ride irrational strides so
 *  neighbours never match. */
const fr = (n: number): number => n - Math.floor(n)

/** A variant's identity height (ADR 0007), from the one table that states it.
 *  Re-typing 1.28 here is how a retuned tank ends up the right size in a wave
 *  and the wrong size in the sandbox. */
const heightOf = (def: string): number => WAVE_VARIANTS.find((v) => v.defName === def)?.height ?? 1

/**
 * Bodies at a site, biased small: `h²` spends most of its range low, so **a
 * third of sites are one body walking alone** and the mean is 3.56. That
 * distribution is the whole of "sometimes sparse, sometimes grouped" — a fixed
 * seven, which is what this was, makes every group the same group.
 *
 * `h * h` rather than a power: D1 bans `Math.pow` along with the other
 * transcendentals whose results differ across platforms, and a square is a
 * multiplication.
 */
const packSize = (h: number): number => 1 + Math.floor(h * h * PACK_MAX)

/** One placed body, before it is a spawn. `sandboxField` returns these and
 *  `seedSandbox` spawns them, so the studio's world tool can draw the FIELD
 *  rather than a picture of the arithmetic it thinks the field uses. */
export interface SandboxBody {
  def: string
  x: number
  z: number
  /** Identity height × this body's variation — the morph, and the spawn drop. */
  height: number
  girth: number
  arm: number
}

/**
 * Times the site list may be walked before the count is given up on.
 *
 * The loop below is bounded by the count, and this is the belt: a site whose
 * every slot falls in a building places nothing, and a sim-domain loop with no
 * ceiling is one bad map away from hanging the tab rather than misplacing a
 * body. Eight passes over 616 sites is ~44,000 slots against a `?horde` capped
 * at 2,000, so reaching it means something is wrong with the map, not with the
 * count.
 */
const MAX_PASSES = 8

/**
 * m of slack past the field's own reach for the retirement band.
 *
 * A body exactly at the edge would be exactly at its own retirement radius and
 * would flicker on the rounding. Ten metres is one pack's width plus change.
 */
const BAND_SLACK = 10

/**
 * Every body this mode places, in a deterministic order.
 *
 * PURE, and handed everything it needs, for the reason `scatterPlacements` is:
 * the studio draws it, a test measures it, and the mode spawns it, and all
 * three have to be looking at the same field. `reach` is the world's own
 * extent — a mode may not go and LOOK where the map ends (ADR 0042), so it is
 * told, exactly as it is told the shells and the ground height.
 */
/** m of water over a site above which nobody is placed there (ADR 0105):
 *  knee-deep, the Director's own limit — a wader is a body, a swimmer is a
 *  body the field cannot route. */
const SITE_WADE_MAX = 0.35

export function sandboxField(
  total: number,
  shells: readonly Shell[],
  groundAt: GroundAt,
  reach: number,
  waterAt: WaterAt = () => -Infinity,
  includeCurated = true,
): SandboxBody[] {
  const out: SandboxBody[] = []

  // The curated characters first, and only as far as the count allows — a
  // swept `?horde=8` should be eight bodies, not thirty.
  // Those gallery positions belong to the original arena. Other maps use
  // only the field, whose candidates respect their supplied shell bounds.
  for (const [x, z, height, extra] of includeCurated ? PACK : []) {
    if (out.length >= total) return out
    const e = extra as { girth?: number; arm?: { len: number } } | undefined
    out.push({ def: 'zombie', x, z, height, girth: e?.girth ?? 1, arm: e?.arm?.len ?? 1 })
  }

  const rest = total - out.length
  if (rest <= 0) return out

  // ── THE CANDIDATE SITES ──
  // A jittered grid over the whole map, scored by how thick the world says
  // this ground is. Everything here is a pure function of WHERE, so the list
  // is the same on the hub and on every client without anything being sent.
  const sites: Array<{
    x: number
    z: number
    gx: number
    gz: number
    score: number
    /** What stands here, and how much of it — decided with the site so the
     *  placement loop below is bookkeeping rather than policy. */
    lead: string
    leads: number
    size: number
  }> = []
  const cells = Math.ceil((reach * 2) / SITE_PITCH)
  for (let gz = 0; gz < cells; gz++) {
    for (let gx = 0; gx < cells; gx++) {
      const jx = dHash2(gx, gz, 811)
      const jz = dHash2(gx, gz, 907)
      const x = -reach + (gx + 0.15 + jx * SITE_JITTER) * SITE_PITCH
      const z = -reach + (gz + 0.15 + jz * SITE_JITTER) * SITE_PITCH
      const r2 = x * x + z * z
      // Off the fresh-spawn circle, inside the world, and out of the
      // buildings. `inShell` is the map's own answer, handed over rather than
      // re-typed — this line used to be the warehouse's box written out by
      // hand (`content/world/layout.ts`).
      if (r2 < R_IN * R_IN || r2 > reach * reach) continue
      if (inShell(shells, x, z)) continue
      // Slope from the ground the world handed over, by finite difference. A
      // mode has no terrain recipe and should not have one; it has the answer
      // to "how high is it here", and asking three times is a gradient.
      const h0 = groundAt(x, z)
      const dx = groundAt(x + 1, z) - h0
      const dz = groundAt(x, z + 1) - h0
      if (dx * dx + dz * dz > SLOPE_MAX * SLOPE_MAX) continue
      if (waterAt(x, z) - h0 > SITE_WADE_MAX) continue
      const [sx, sz] = sectorAt(x, z, HORDE_SECTORS)
      const dens = sectorPop(sx, sz, HORDE_SECTORS) / DENSE_REF
      const near = 1 - Math.sqrt(r2) / reach
      // Which mix row owns this site, if any. Walked as a cumulative share so
      // adding a row cannot silently re-roll the ones above it, and the
      // `keep` test is what holds the two bullet sponges away from the spawn.
      const roll = dHash2(gx, gz, 1103)
      let kind: PackKind | null = null
      let acc = 0
      for (const m of MIX) {
        acc += m.share
        if (roll < acc) {
          if (r2 >= m.keep * m.keep) kind = m
          break
        }
      }
      const size = Math.min(
        kind === null ? PACK_MAX : kind.cap,
        packSize(dHash2(gx, gz, 1201)),
      )
      sites.push({
        x,
        z,
        gx,
        gz,
        score: dens + NEAR_PULL * near + SITE_NOISE * (dHash2(gx, gz, 1009) - 0.5),
        lead: kind?.lead ?? 'zombie',
        leads:
          kind === null
            ? 0
            : Math.min(
                size,
                kind.least + Math.floor(dHash2(gx, gz, 1301) * (kind.most - kind.least + 1)),
              ),
        size,
      })
    }
  }
  // Thickest ground first. Ties break on grid order so the sort cannot depend
  // on the engine's own stability — every replica must walk this list the
  // same way. Growing the horde then FILLS IN more of the map rather than
  // pushing an edge outward, which is what makes the count a dial you can
  // sweep without every body moving.
  sites.sort((a, b) => b.score - a.score || a.gz - b.gz || a.gx - b.gx)

  // ── THE PACKS ──
  // In score order, and walked AGAIN if the count outlasts the map: 616 sites
  // do not hold `?horde=2000` at the mean pack size, and placing fewer bodies
  // than were asked for is the one failure a sweep cannot survive — the fps
  // counter would be reading a number that is not the one in the URL. Later
  // passes add plain shamblers only, at the sunflower's own √ radius, so a
  // thickened pack is a crowd and never a second elite standing inside the
  // first one.
  let n = 0
  const used = new Int32Array(sites.length)
  for (let pass = 0; n < rest && sites.length > 0 && pass < MAX_PASSES; pass++) {
    for (let i = 0; i < sites.length && n < rest; i++) {
      const site = sites[i]!
      const want = pass === 0 ? site.size : PACK_MAX
      for (let j = 0; j < want && n < rest; j++) {
        // `k` counts every body this site has ever taken, so the huddle keeps
        // growing outward across passes instead of restacking on itself.
        const k = used[i]!
        used[i] = k + 1
        // A sunflower INSIDE the pack, so a huddle is a huddle and not a ring
        // or a row, measured against PACK_MAX rather than the size — a pack of
        // two is two bodies standing together, not two bodies 3.5 m apart.
        const mr = PACK_SPREAD * Math.sqrt((k + 0.5) / PACK_MAX)
        // Rotate each pack's internal spiral by its own site, or every pack in
        // the world would be the same shape at the same angle.
        const ma = (site.gx * 3 + site.gz * 7 + k) * GOLDEN
        const x = site.x + dCos(ma) * mr
        const z = site.z + dSin(ma) * mr
        // PER BODY, not per site. A site is a CENTRE and a pack is 3.5 m wide
        // around it — wider still once the thickening pass is running — so a
        // site legally just outside the warehouse put members inside it, stuck
        // in geometry from tick one. Gating the centre is the mistake that
        // looks like the check being present. The slot is skipped rather than
        // moved: the pack keeps its shape and the next pass makes the count up.
        if (inShell(shells, x, z)) continue
        // …and the water, per body for the same reason (ADR 0105): a site on
        // the shelf spreads its pack a stride further in.
        if (waterAt(x, z) - groundAt(x, z) > SITE_WADE_MAX) continue
        const def = k < site.leads ? site.lead : 'zombie'
        const vary = 0.9 + 0.22 * fr(n * 0.618033988749895)
        out.push({
          def,
          x,
          z,
          height: heightOf(def) * vary,
          girth: 0.9 + 0.32 * fr(n * 0.754877666246693),
          arm: 1 + 0.14 * fr(n * 0.569840290998053),
        })
        n++
      }
    }
  }
  return out
}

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
  reach = R_IN,
  waterAt: WaterAt = () => -Infinity,
  includeCurated = true,
): void {
  // EVERY BODY CARRIES ITS RETIREMENT RADIUS, and a field without one is not a
  // field. A zombie retires itself past its band from the nearest pawn; with
  // nothing said it takes the 95 m default and a field spread over a 512 m map
  // deletes four fifths of itself on the first tick it is checked — with no
  // Director here to replace any of it. The sweep would then measure a crowd
  // that quietly shrank under it, which is the failure that looks like a win.
  //
  // `bandRadius` rather than `band`: a mode that places a fixed field over a
  // whole map knows a RADIUS, not a population, and the population channel
  // would have it state 1112 bodies to buy 224 m of band. See
  // `content/creatures/kit.ts`.
  const bandRadius = reach + BAND_SLACK
  for (const b of sandboxField(total, shells, groundAt, reach, waterAt, includeCurated)) {
    s.spawn(b.def, [b.x, groundAt(b.x, b.z) + BODY.capsuleHalf * b.height + 0.05, b.z], qIdent(), 0, {
      morph: { height: b.height, girth: b.girth, arm: { len: b.arm } },
      bandRadius,
      wave: SANDBOX_WAVE,
    } satisfies HordeSpawnParams)
  }
}
