import { qAxisAngle, qIdent, type Q4, type SpawnParams, type V3 } from '@schizo/engine'
import { TERRAIN } from './terrain'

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
 *  1. **ORDER.** The platform is spawned BEFORE anything staged on it, or the
 *     opening kit spends its first ticks falling through where the deck will
 *     be. `site/test/platform.test.ts` and `site/test/buildings.test.ts` also
 *     find entities by `defName` and take the FIRST match, which is only
 *     unambiguous while each item def appears once — see the staging block.
 *     `site/test/layout.test.ts` pins both, because a comment that says so is
 *     the kind of thing a generator quietly sorts away.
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
 * is drained. A placement here is scenery or staging — something that is in
 * the same spot in every mode.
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
   * Absent means the shell is OPEN and a body inside it is wanted: the
   * workshop's shop floor is deliberately spawnable (ADR 0020).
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

/**
 * m — the platform's deck, from `content/scenery/platform/entity.ts`. Not
 * imported: P1 forbids reaching into an entity folder, which is exactly why
 * `site/test/platform.test.ts` exists to pin the two together by raycast.
 *
 * EXPORTED because the site stands the pawn on it (ADR 0119). It used to
 * spawn a metre above the deck and drop, which is invisible behind a loading
 * cover and is the first thing you see on a title screen; `site/main.ts`
 * adds the body's own capsule half to this instead. One definition of where
 * the deck is, still checked by raycast rather than by agreement.
 */
export const DECK_TOP = 3.0

/** m — how far above a surface a stageable weapon is dropped, so it settles
 *  onto the surface rather than starting inside it. */
const STAGE_LIFT = 0.3

/** rad — a quarter turn. The exit-sign plate sits on local +Z, so a WEST wall
 *  needs −90° for that face to point at the plaza and an EAST wall +90°. */
const QUARTER = 1.5708

export const LAYOUT: readonly Placement[] = [
  // --- THE GROUND EVERY MODE PLAYS ON --------------------------------------
  // The recipe is `./terrain.ts` (ADR 0094); the studio edits THAT file for
  // the ground and this line stays put — a moved terrain is a different world.
  { def: 'terrain', pos: [0, 0, 0], params: TERRAIN as unknown as SpawnParams, note: 'the ground — content/world/terrain.ts is the recipe' },
  { def: 'platform', pos: [0, 0, 6], note: 'the starting perch, under the spawn circle' },

  // --- THE OPENING KIT, staged on the deck --------------------------------
  // ONE OF EACH ITEM, AND NOTHING LOOSE ANYWHERE ELSE — the buildings used to
  // hold a spare of every gun and the plaza a scatter of crates and drums.
  // Which also settles the header's rule 1 by construction: with one placement
  // per def there is no second copy for a sort to promote past the staged one.
  // `buildings.test.ts` asserts the rule, so putting loot back is a red test
  // and a decision rather than a drag in the studio.
  //
  // The weapons box the deck's centre at ±1.6 and the pack sits north of them.
  // NOT in the middle: that is where `site/test/platform.test.ts` fires its ray
  // down to measure the deck top, so anything staged there is what the ray
  // finds and the deck reads as having moved.
  { def: 'deagle', pos: [-1.6, DECK_TOP + STAGE_LIFT, 5.2], note: 'opening gun — platform deck' },
  { def: 'combat-pistol', pos: [-1.6, DECK_TOP + STAGE_LIFT, 6.8], note: 'opening gun — platform deck' },
  { def: 'rifle', pos: [1.6, DECK_TOP + STAGE_LIFT, 6.8], note: 'opening gun — platform deck' },
  { def: 'axe', pos: [1.6, DECK_TOP + STAGE_LIFT, 5.2], note: 'opening weapon — platform deck' },
  { def: 'particle-axe', pos: [0, DECK_TOP + STAGE_LIFT, 7.6], note: 'the throwing axe — deck, SOUTH of the guns and clear of the deck-measuring ray at z=6' },
  { def: 'jetpack', pos: [0, DECK_TOP + STAGE_LIFT, 4], note: 'opening gear — platform deck, north of the guns' },

  // --- THE SHELLS ----------------------------------------------------------
  { def: 'warehouse', pos: [0, 0, -40], exclude: [-22, 22, -22, 18], note: 'closed shell — no body spawns inside' },
  { def: 'workshop', pos: [50, 0, -22], note: 'open — a body on the shop floor is wanted' },
  { def: 'office', pos: [40, 0, 36], exclude: [-8, 8, -7, 7], note: 'closed shell — no body spawns inside' },

  // --- EXIT SIGNS ----------------------------------------------------------
  { def: 'exitsign', pos: [0, 5.7, -24.72], note: 'warehouse, south shutter' },
  { def: 'exitsign', pos: [32.75, 2.75, 36], yaw: -QUARTER, note: 'office, west door, face plaza' },
  { def: 'exitsign', pos: [38.75, 4.55, -22], yaw: -QUARTER, note: 'workshop, west lintel, face plaza' },

  // --- THE RIDE ------------------------------------------------------------
  // The pickup and its car-hauler, east of the plaza, nose pointed at the
  // warehouse — ready to drive (E takes the wheel, H hitches the trailer).
  // The wheelchair is parked at the foot of the platform instead of out here,
  // because it is the one vehicle you meet on foot: it does 2.6 m/s and the
  // walk out to the truck would be most of a minute of it.
  { def: 'truck', pos: [10, 0.7, -8] },
  { def: 'trailer', pos: [10, 0.5, -2] },
  // …and the chair, beside the platform under the spawn circle: close enough
  // to be the first thing a player tries, west of the deck so it is not under
  // the staged guns. Unrotated, so its nose (−Z) faces the open plaza.
  { def: 'wheelchair', pos: [-223.25, 28, 5.4], note: 'the chair — E to sit; nose at the plaza like the truck' },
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
