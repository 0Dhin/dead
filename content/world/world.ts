import { BODY, dCos, dSin, qIdent, type SpawnSubmitter } from '@schizo/engine'
import type { HordeSpawnParams } from '../creatures/kit'

/**
 * How many zombies walk the map, curated pack included.
 *
 * SWEPT ON REAL HARDWARE (2026-08-12, Chrome/WebGPU, `?horde=N`), standing at
 * spawn with the field quiet — ms per frame, best of three passes:
 *
 * | zombies | sim | rig | GPU | sim+rig | ceiling |
 * |---|---|---|---|---|---|
 * | 100 | 4.4 | 1.4 | 1.6 | 5.9 | ~170 fps |
 * | 200 | 6.4 | 2.1 | 4.0 | 8.5 | ~118 fps |
 * | 500 | 11.6 | 7.0 | 7.0 | 18.5 | ~54 fps |
 * | 800 | 17.7 | 7.0 | 8.1 | 24.7 | ~40 fps |
 *
 * The headline, and it is the opposite of what this repo assumed: **the SIM
 * is the wall, not the GPU.** Sim beats rig beats GPU at every size, and the
 * GPU never passes 8 ms even at 800 bodies and 1.45 M triangles. "Render is
 * the larger half" was wrong.
 *
 * 500 runs, at roughly 50 fps; the room for it is in the per-zombie sim floor
 * (~0.02 ms each), not in drawing them.
 *
 * **Down from 200 to 100 (2026-08-14), and the post stack is why.** That
 * sweep was taken before the night got a frame around it: the picture now
 * carries mist, bloom, a grade, local contrast, ambient occlusion and
 * raymarched light scattering, which together spend ~2.2 ms of GPU that the
 * table above does not know about (docs/performance.md has the per-line
 * split). The horde is the CPU lever and the post stack is the GPU one, so
 * halving the count buys the frame back where it is cheapest: sim+rig falls
 * 8.5 → 5.9 ms, which more than covers what the frame now costs to draw.
 *
 * It is also the better scene. A hundred bodies inside a 40 m fog wall is
 * already more than you can see at once, and the Director maintains pressure
 * by ARRIVAL RATE rather than by standing population (`HORDE_PACE` — "the
 * algorithm adjusts pacing, not difficulty"), so the fight does not get
 * easier, it gets quieter between waves. Which is the point.
 *
 * A CRUSH no longer scales with this number at all: the depth LOD (ADR 0012)
 * keeps ~10 dolls awake whether 40 zombies are on you or 400. Sweep with
 * `?horde=N` rather than guessing — the toggle exists for exactly that
 * (site/main.ts), and ` opens the fps / draws / gpu readout.
 */
const HORDE_DEFAULT = 100

/**
 * Where the starting platform stands, and how high its deck is.
 *
 * Both are LITERALS here rather than imports, and that is the portability
 * rule doing its job: `content/platform/` is an entity folder, so nothing may
 * reach into it (P1) — that is what makes the folder copyable into another
 * site built on this kit. The warehouse's footprint is carried the same way
 * (see the horde's exclusion box below). A comment would rot, so
 * `site/test/platform.test.ts` reads the REAL deck off the spawned entity and
 * fails if these drift from it.
 *
 * The z is the spawn circle's own centre — the pawn already arrived here
 * before there was anything to arrive ON. Keeping the platform under the
 * spawn rather than moving the spawn to the platform leaves every other
 * distance on this map (the truck, the warehouse run, the fresh-spawn circle
 * the curated pack is placed outside of) exactly as it was tuned.
 */
const PLATFORM_Z = 6
const PLATFORM_DECK_TOP = 3.0

/**
 * The starting world — identical everywhere, so it seeds both the hub and
 * the ?offline local sim through the same SpawnSubmitter contract. A curated
 * scene is a feature: items opt into the PALETTE by view data,
 * but what greets a fresh world is a design choice made here, by hand.
 *
 * A deliberately CLEAN scene: this is the PARKOUR + GUNS + DRIVING + ZOMBIES
 * level — the warehouse is the movement course, the plaza stages the weapons,
 * the shamblers walk the map, and the truck + trailer wait at the east edge.
 * Everything that does not serve one of those four has been swept out over
 * time (git has the list); props stay available through the place palette.
 */
export function bootstrap(s: SpawnSubmitter, opts?: { horde?: number }): void {
  s.spawn('ground', [0, 0, 0], qIdent(), 0)
  // THE PLATFORM — where the game starts, a storey over the plaza. It is
  // centred on the spawn circle (site/main.ts's `spawnPos`, site/server.ts's
  // `spawnPoint`), so every arriving pawn drops onto the deck rather than
  // into the field: the opening is a look around, not a scramble. Sealed —
  // no shambler owns a move that gets it up here — and the way back down is
  // stepping off. The way back UP is a run at any face and a jump; the deck's
  // yellow edge is the lip the hands find (content/platform/entity.ts has the
  // arithmetic for all three).
  s.spawn('platform', [0, 0, PLATFORM_Z], qIdent(), 0)
  // The weapons, staged ON the deck, a stride either side of where you land:
  // pistol holsters on a hip, rifle slings across the back (E picks up
  // whichever you're looking at). They start where the player does, because
  // the first thirty seconds of this game should not be a search — the
  // choice it wants to pose is when to go DOWN, and that is not a choice
  // until you are holding something. 0.3 above the deck is the drop they
  // used to take onto the plaza, so they settle the same way.
  s.spawn('deagle', [-1.6, PLATFORM_DECK_TOP + 0.3, PLATFORM_Z - 0.8], qIdent(), 0)
  s.spawn('rifle', [1.6, PLATFORM_DECK_TOP + 0.3, PLATFORM_Z + 0.8], qIdent(), 0)
  // The warehouse (the movement test course, indoors — replaced the gym) —
  // north of the plaza. Beam-tug the overhead door up past its midpoint and
  // the motor glides it open; every obstacle inside brackets one mechanic
  // (vaults, gap jumps, jump ladder, crouch bars, hang wall → rafters,
  // rack-corridor wall-run, monkey bar). Its two giant ceiling fans (the
  // windmill's motor lesson) turn just under the rafter walk — fans and
  // door are PARTS of the building, not separate entities.
  s.spawn('warehouse', [0, 0, -40], qIdent(), 0)
  // The shambler pack (hub-driven, schizo ADR 0013 — the hub claims + scripts
  // them, streaming to all): they wander the map and lurch at whoever strays
  // inside smell range — the guns finally have something that walks toward
  // them. The zombies ARE the population — the wisp def stays registered as
  // the hub-driven lane's proof entity but no longer walks the scene, and its
  // tests spawn it themselves. Three different BODIES (ADR 0007), not three
  // copies: a
  // canonical one, a lanky long-armed one, a squat heavy one.
  // Thirty of them, spread so the map never feels empty but the fresh-spawn
  // circle (r 8 at the plaza) starts just outside every smell range: mid ring
  // plus fill at the edges, warehouse approach, and truck side. [x, z, height
  // (also scales the spawn drop), extra morph].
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
  // How many walk the map in total — every body needs it (see the `band`
  // param below), so it is computed before the first one is placed.
  const TOTAL = Math.max(0, Math.round(opts?.horde ?? HORDE_DEFAULT))
  for (const [x, z, height, extra] of PACK) {
    s.spawn('zombie', [x, BODY.capsuleHalf * height + 0.05, z], qIdent(), 0, {
      morph: { height, ...(extra ?? {}) },
      band: TOTAL,
    } satisfies HordeSpawnParams)
  }
  // The HORDE, in PACKS (ADR 0009 made it affordable: hibernating dolls cost
  // ~0.026 ms/tick each, so hundreds are a plaza's ambience, not a frame
  // budget).
  //
  // This used to be one golden-angle sunflower over the whole field — even
  // coverage, no rows — and even coverage is exactly what reads as EMPTY. A
  // uniform field has no shape to it: every direction looks the same, you are
  // never anywhere in particular, and a hundred zombies spread over a hundred
  // metres is a scattering rather than a horde.
  //
  // So the spiral now places PACK CENTRES, and each centre gets a huddle
  // around it on a spiral of its own. Same total, same determinism (still
  // pure index arithmetic — bootstrap must seed hub and offline identically,
  // and dSin/dCos because this file is sim domain, D1), completely different
  // to walk through: clumps you come upon, and open ground between them that
  // makes the clumps read.
  //
  // It is also the arrangement ADR 0012 made cheap. Clustering means more of
  // the crowd is crowded, which is the case the depth LOD bounds — walking
  // into a pack now costs about what walking past one does.
  //
  // `opts.horde` is the TOTAL walking the map, curated pack included — the
  // number you would say out loud. Solo only, off `?horde=N` (site/main.ts):
  // it exists so the horde size can be SWEPT against the fps counter without
  // a rebuild and a CONTENT re-stamp per number.
  const HORDE = Math.max(0, Math.round(opts?.horde ?? HORDE_DEFAULT) - PACK.length)
  const GOLDEN = 2.399963229728653 // rad — the golden angle
  const R_IN = 26 // m — the field starts past every curated spawn
  /** Zombies per huddle. Seven reads as "a group" at a glance — enough to
   *  have a shape from across the plaza, few enough that one pack is a fight
   *  you can win rather than the whole horde arriving at once. */
  const PACK_SIZE = 7
  /** m — huddle radius. Seven inside 3.5 m sit ~2.3 m apart: shoulder to
   *  shoulder for a crowd this size, and still clear of CROWD_RADIUS 0.9, so
   *  a pack stands there instead of shoving itself apart on the first tick. */
  const PACK_SPREAD = 3.5
  // The field's outer edge GROWS with the count, so a bigger horde is a
  // bigger world rather than a denser one: area goes as r², so radius goes as
  // √n. A sweep then changes how MANY there are without also silently
  // changing how packed they are, which would confound the measurement the
  // sweep exists to take.
  //
  // The BASE came down 92 → 58 in the same pass that added packs. Both halves
  // of "too spread apart" needed answering — the crowd had no local shape AND
  // the field was too big for the number in it.
  //
  // `DENSITY_REF` is the pair's other half, and it is a FIXED number rather
  // than `HORDE_DEFAULT` for a reason found the hard way. The two together
  // set the field's density — `DENSITY_REF / (π · 58²)`, which falls out
  // independent of N, and that is exactly the property the sweep needs. Read
  // off `HORDE_DEFAULT` instead, as it was until this was caught, and the
  // density moves one-for-one with the shipped COUNT: dropping the default
  // 200 → 100 silently halved it, pushing pack centres from a measured 14.0 m
  // apart to 27.1 m and re-opening the "far too spread apart" report the
  // packs exist to answer. It also meant `?horde=200` no longer reproduced
  // the scene every recorded sweep was taken in (a 90 m field, not 58 m).
  //
  // Pinned at 170 — the ring population the 58 m base was tuned against — so
  // COUNT and SPACING are now two knobs instead of one. Retune spacing here;
  // retune the count at `HORDE_DEFAULT`; neither moves the other.
  const DENSITY_REF = 170
  const R_OUT = 58 * Math.sqrt(Math.max(1, HORDE) / DENSITY_REF)
  const fr = (n: number): number => n - Math.floor(n)
  // Centres keep a pack's width clear of R_IN, so no MEMBER lands inside it.
  const C_IN = R_IN + PACK_SPREAD
  const C_OUT = Math.max(C_IN, R_OUT - PACK_SPREAD)
  const packs = Math.max(1, Math.ceil(HORDE / PACK_SIZE))
  let placed = 0
  for (let g = 0; placed < HORDE; g++) {
    // Sunflower disc of pack CENTRES: sqrt spreads rings evenly by area, so
    // the field thins naturally with distance instead of clumping at an edge.
    const gr = C_IN + (C_OUT - C_IN) * Math.sqrt(Math.min(1, g / packs))
    const ga = g * GOLDEN
    const cx = dCos(ga) * gr
    const cz = dSin(ga) * gr
    for (let k = 0; k < PACK_SIZE && placed < HORDE; k++) {
      // …and a small sunflower INSIDE the pack, so a huddle is a huddle and
      // not a ring or a row. The +0.5 keeps one body off the exact centre.
      const mr = PACK_SPREAD * Math.sqrt((k + 0.5) / PACK_SIZE)
      // Rotate each pack's internal spiral by its own index, or every pack in
      // the world would be the same seven-body shape at the same angle.
      const ma = (g * 3 + k) * GOLDEN
      const x = cx + dCos(ma) * mr
      const z = cz + dSin(ma) * mr
      if (x > -22 && x < 22 && z > -62 && z < -22) continue // the warehouse block
      // Morphs cycle on irrational strides so neighbours never match.
      const height = 0.9 + 0.22 * fr(placed * 0.618033988749895)
      const girth = 0.9 + 0.32 * fr(placed * 0.754877666246693)
      const arm = 1 + 0.14 * fr(placed * 0.569840290998053)
      s.spawn('zombie', [x, BODY.capsuleHalf * height + 0.05, z], qIdent(), 0, {
        morph: { height, girth, arm: { len: arm } },
        // A body retires when it is further from the team than the population
        // is wide (`hordeBand`), so it has to know how big the population is.
        // Without this a swept `?horde=800` quietly stopped meaning "800 over
        // a field" and started meaning "800 packed into the default 95 m".
        band: TOTAL,
      } satisfies HordeSpawnParams)
      placed++
    }
  }
  // The pickup + its car-hauler trailer, east of the plaza, nose pointed at
  // the warehouse — ready to drive (E takes the wheel, H hitches the
  // trailer). On the tarmac plaza the truck drives at its tuned premium grip
  // (schizo ADR 0021/0022: the slab's `surface` tag feeds the tyre slip curve).
  s.spawn('truck', [10, 0.7, -8], qIdent(), 0)
  s.spawn('trailer', [10, 0.5, -2], qIdent(), 0)
  // THE DIRECTOR (docs/horde.md phase 2) — bodyless, and the reason the field
  // above is a starting arrangement rather than the whole population. It tops
  // the world back up to this count as bodies retire behind you, spawns them
  // out of sight and mostly behind, and paces how often on L4D's four-state
  // cycle. `target` is the number spawned here, so `?horde=N` still means the
  // number you said out loud — it is now a population the world MAINTAINS
  // rather than one it places once.
  s.spawn('director', [0, 0, 0], qIdent(), 0, { target: TOTAL })
}
