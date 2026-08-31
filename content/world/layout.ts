import { qAxisAngle, qIdent, type Q4, type SpawnParams, type V3 } from '@schizo/engine'

/**
 * THE MAP, AS DATA — every fixed thing the world starts with, in the order it
 * is spawned.
 *
 * This was twenty-two hand-typed `s.spawn(...)` calls inside `world.ts`, and
 * the reason it is a table now is not that a table is tidier. It is that **the
 * map's coordinates had no single home**, and the code that has to agree with
 * them was keeping its own copies:
 *
 *   · `content/creatures/director/entity.ts` — the warehouse and office AABBs
 *     the director must not spawn inside, re-typed from these positions;
 *   · `content/modes/sandbox.ts` — the warehouse block again, re-typed a third
 *     time, to keep the static field out of it;
 *   · four test files, which is correct and stays (a test that derived its
 *     expectation from the code under test asserts nothing).
 *
 * The duplication was the RIGHT call while the world was a function: P1 says
 * an entity folder is a copy-portable unit, so `director/entity.ts` may not
 * reach into a sibling, and there was nothing else to reach for. It stops
 * being the only call now that the map is data living BESIDE the folders,
 * where a category module is allowed to be (P3) — the world reads the shells
 * off this table and HANDS them to whichever mode owns the population, which
 * is `closedShells()` at the bottom.
 *
 * Two properties are load-bearing and both are easy to break:
 *
 *  1. **ORDER.** `site/test/platform.test.ts` and `site/test/buildings.test.ts`
 *     both find entities by `defName` and take the FIRST match, so the
 *     platform's opening guns must precede the loot guns of the same def.
 *     `site/test/layout.test.ts` pins it, because the comment that used to
 *     say so is the kind of thing a generator quietly sorts away.
 *  2. **ONE PLACEMENT PER LINE**, each line starting `  { def:` and ending
 *     `},`. That is a FILE FORMAT CONTRACT, pinned by `site/test/layout.test.ts`,
 *     and it is what lets the studio's world tool write back without a
 *     TypeScript parser: it replaces whole lines by index and leaves every
 *     other byte — these comments, the named constants below, the blank lines
 *     — exactly as authored. Break the one-per-line rule and a save mangles
 *     the file, which is why the test is not optional.
 *
 * A consequence worth naming: an entry the tool rewrites arrives as pure
 * literals, so `DECK_TOP + STAGE_LIFT` becomes `3.3`. Only the entry you
 * actually moved, and correctly so — a gun dragged off the deck is not at the
 * deck height any more. The arithmetic was never the pin either:
 * `site/test/platform.test.ts` fires a ray straight down onto the deck and
 * asserts the guns rest on what it finds.
 *
 * WHAT IS NOT HERE: the population. A mode owns who is standing on the map
 * (ADR 0042), and `world.ts` makes exactly one call for it after this table
 * is drained. A placement here is scenery, staging or loot — something that
 * is in the same spot in every mode.
 */
export interface Placement {
  /** A def name in `site/manifest.sim.ts`. */
  def: string
  pos: V3
  /**
   * Radians about +Y. Absent means no rotation.
   *
   * A yaw rather than a quaternion because every rotation this world has ever
   * needed is one — the four exit signs are ±90° and everything else is
   * identity. A placement that genuinely needs pitch or roll is the moment to
   * add a `rot?: Q4` beside this, not before.
   */
  yaw?: number
  params?: SpawnParams
  /**
   * This placement is a CLOSED SHELL: the box, RELATIVE to `pos`, that no
   * population authority may put a body inside. `[minX, maxX, minZ, maxZ]`.
   *
   * Relative, not absolute, and that is the whole reason this field exists.
   * The same four numbers used to be hand-typed in world space inside
   * `content/creatures/director/entity.ts` and again inside
   * `content/modes/sandbox.ts` — three copies of one fact, none of which had
   * any way to notice the building moving. Anchored to the placement they
   * belong to, they move with it, which is what makes the studio's world tool
   * safe to drag a warehouse with.
   *
   * Absent means the shell is OPEN and a body inside it is wanted: the car
   * park's bays and the workshop's shop floor are both deliberately spawnable
   * (ADR 0020).
   *
   * ⚠ These are the exact boxes the two hand-copies carried, transcribed
   * rather than re-derived, so this change moves no body. They are NOT a tight
   * fit to the geometry, and `site/test/layout.test.ts` records by how much —
   * see the note there before treating them as measured.
   */
  exclude?: readonly [number, number, number, number]
  /**
   * Why this is here, in the author's own words.
   *
   * The one field a generator must never invent and must never drop: it is
   * where the reasoning went when the arithmetic became a literal. The studio
   * round-trips it untouched.
   */
  note?: string
}

/** m — the platform's deck, from `content/scenery/platform/entity.ts`. Not imported:
 *  P1 forbids reaching into an entity folder, which is exactly why
 *  `site/test/platform.test.ts` exists to pin the two together by raycast. */
const DECK_TOP = 3.0

/** m — how far above a surface a stageable weapon is dropped, so it settles
 *  onto the surface rather than starting inside it. */
const STAGE_LIFT = 0.3

/** rad — a quarter turn. The exit-sign plate sits on local +Z, so a WEST wall
 *  needs −90° for that face to point at the plaza and an EAST wall +90°. */
const QUARTER = 1.5708

export const LAYOUT: readonly Placement[] = [
  // --- THE GROUND EVERY MODE PLAYS ON --------------------------------------
  { def: 'ground', pos: [0, 0, 0] },
  { def: 'platform', pos: [0, 0, 6], note: 'the starting perch, under the spawn circle' },

  // --- THE OPENING GUNS, staged on the deck.
  // FIRST of their def, deliberately: platform.test's find() takes the first
  // match, so a loot copy that overtook one of these would be tested as if it
  // were on the deck. See the header.
  { def: 'deagle', pos: [-1.6, DECK_TOP + STAGE_LIFT, 5.2], note: 'opening gun — platform deck' },
  { def: 'combat-pistol', pos: [-1.6, DECK_TOP + STAGE_LIFT, 6.8], note: 'opening gun — platform deck' },
  { def: 'rifle', pos: [1.6, DECK_TOP + STAGE_LIFT, 6.8], note: 'opening gun — platform deck' },
  // …and the axe, on the same deck, because a weapon nobody can find is a
  // weapon that does not exist: it shipped registered but unplaced, and the
  // only way to hold one was to spawn it by hand.
  { def: 'axe', pos: [1.6, DECK_TOP + STAGE_LIFT, 5.2], note: 'opening weapon — platform deck' },

  // --- THE SHELLS ----------------------------------------------------------
  { def: 'warehouse', pos: [0, 0, -40], exclude: [-22, 22, -22, 18], note: 'closed shell — no body spawns inside' },
  { def: 'carpark', pos: [-56, 0, 22], note: 'open — the ground floor must stay walkable (ADR 0020)' },
  { def: 'workshop', pos: [50, 0, -22], note: 'open — a body on the shop floor is wanted' },
  { def: 'office', pos: [40, 0, 36], exclude: [-8, 8, -7, 7], note: 'closed shell — no body spawns inside' },

  // --- EXIT SIGNS ----------------------------------------------------------
  { def: 'exitsign', pos: [0, 5.7, -24.72], note: 'warehouse, south shutter' },
  { def: 'exitsign', pos: [32.75, 2.75, 36], yaw: -QUARTER, note: 'office, west door, face plaza' },
  { def: 'exitsign', pos: [38.75, 4.55, -22], yaw: -QUARTER, note: 'workshop, west lintel, face plaza' },
  { def: 'exitsign', pos: [-29.8, 3.75, 36], yaw: QUARTER, note: 'car park L1 east, face plaza' },

  // --- LOOT — later spawns of the same defs. See the note on the opening guns.
  { def: 'rifle', pos: [-62, 6.7, 18], note: 'car park L2, west bays' },
  { def: 'combat-pistol', pos: [46, 1.25, -26], note: 'workshop bench' },
  { def: 'deagle', pos: [40, 3.5, 36], note: 'office L2' },
  { def: 'axe', pos: [52, 0.6, -24], note: 'workshop — a tool where tools live' },
  { def: 'axe', pos: [-58, 3.8, 20], note: 'car park L1' },
  { def: 'jetpack', pos: [-64, 6.7, 28], note: 'car park L2, the top deck — the pack is the reward for the climb' },
  { def: 'crate', pos: [48, 0.55, -18] },
  { def: 'crate', pos: [-50, 3.75, 14], note: 'car park L1' },
  { def: 'drum', pos: [54, 0.55, -20] },
  { def: 'drum', pos: [38, 0.55, 32] },

  // --- THE RIDE ------------------------------------------------------------
  // The pickup and its car-hauler, east of the plaza, nose pointed at the
  // warehouse — ready to drive (E takes the wheel, H hitches the trailer).
  { def: 'truck', pos: [10, 0.7, -8] },
  { def: 'trailer', pos: [10, 0.5, -2] },
]

/**
 * A placement's rotation as the spawn op wants it.
 *
 * One definition rather than two that agree: `world.ts` spawns through this
 * and the studio's world tool draws its ghosts through it, so a placement can
 * never be drawn at one angle and spawned at another.
 */
export const rotOf = (p: Placement): Q4 => (p.yaw === undefined ? qIdent() : qAxisAngle([0, 1, 0], p.yaw))

/**
 * A world-space box no body may be spawned inside: `[minX, maxX, minZ, maxZ]`.
 *
 * A plain tuple rather than a named struct because it crosses the spawn-param
 * boundary as JSON on its way to the director, and the flattest thing that
 * survives that trip is the one to send.
 */
export type Shell = [number, number, number, number]

/**
 * Every closed shell on the map, in world space, derived from the table.
 *
 * THE POINT OF THIS FUNCTION is that it is the only place the answer exists.
 * It takes a layout so that the studio's world tool — which edits a WORKING
 * copy the file has not seen yet — draws the boxes through this rather than
 * repeating `pos + offset` in its overlay. A second copy there, in the tool
 * built to end the copies, would have been the worst place for one.
 * Before it, the warehouse's box was written out by hand in `director/entity.ts`
 * and again in `sandbox.ts`, and the office's in the first of those — so moving
 * a building was a three-file change that nothing would have caught if you did
 * one of them. Both readers are handed the answer now (`world.ts` → `seedMode`),
 * which keeps them copy-portable: the director never learns where the warehouse
 * is, it is TOLD where not to spawn.
 */
export const closedShells = (layout: readonly Placement[] = LAYOUT): Shell[] => {
  const out: Shell[] = []
  for (const p of layout) {
    if (!p.exclude) continue
    const [x0, x1, z0, z1] = p.exclude
    out.push([p.pos[0] + x0, p.pos[0] + x1, p.pos[2] + z0, p.pos[2] + z1])
  }
  return out
}

/** Whether a ground point falls inside any of `shells`. The one predicate both
 *  population authorities ask, so neither writes its own bounds arithmetic. */
export const inShell = (shells: readonly Shell[], x: number, z: number): boolean => {
  for (const s of shells) if (x > s[0] && x < s[1] && z > s[2] && z < s[3]) return true
  return false
}
