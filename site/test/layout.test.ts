import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, geomHalfExtents, type Q4, type V3 } from '@schizo/engine'
import { codeLines } from '../../packages/engine/src/det-guard'
import { LAYOUT, closedShells, rotOf } from '../../content/world/layout'
import { bootstrap, defs } from '../manifest.sim'

/**
 * THE MAP AS DATA — the two properties that are load-bearing and invisible.
 *
 * `content/world/layout.ts` was twenty-two `s.spawn` calls until 2026-08-26.
 * Both of the things that made those calls correct were comments, and both are
 * exactly the kind of thing a code generator quietly destroys — which matters
 * now, because the studio's world tool writes this file.
 *
 *  1. **Order.** Two suites find entities by `defName` and take the first
 *     match. Sort the table and `platform.test.ts` starts asserting that a
 *     rifle in the car park is resting on the platform deck — and passing,
 *     because it is measuring the wrong rifle.
 *  2. **One placement per line.** The write-back replaces whole LINES by
 *     index rather than parsing TypeScript, which is what lets it leave the
 *     file's comments, named constants and blank lines exactly as authored.
 *     A hand-edit that wraps one entry across two lines would make the next
 *     save mangle the file, so the contract is checked here rather than
 *     trusted.
 *
 * The positions themselves are NOT pinned here. `platform.test.ts`,
 * `buildings.test.ts` and `flow.test.ts` already assert what the map has to be
 * true of — by raycast and by reachability, which is the useful question — and
 * a fourth copy of the coordinates would be one more thing to update rather
 * than one more thing checked.
 */

const SRC = fileURLToPath(new URL('../../content/world/layout.ts', import.meta.url))

describe('the layout table', () => {
  it('places the opening guns before the loot copies of the same def', () => {
    // The rule the platform's staging depends on, stated as the tests read it:
    // for every def that appears more than once, the FIRST one is the one on
    // the deck.
    const firstOf = (def: string): number => LAYOUT.findIndex((p) => p.def === def)
    for (const def of ['deagle', 'combat-pistol', 'rifle']) {
      const first = firstOf(def)
      expect(first, `${def} is placed at all`).toBeGreaterThanOrEqual(0)
      expect(LAYOUT[first]!.note, `${def}'s first placement is the staged one`).toMatch(/opening gun/)
    }
    // …and the platform itself is spawned before anything is staged on it, or
    // the guns spend their first ticks falling through where it will be.
    const platform = LAYOUT.findIndex((p) => p.def === 'platform')
    expect(platform).toBeLessThan(firstOf('deagle'))
    expect(platform).toBeLessThan(firstOf('rifle'))
  })

  it('names only defs the sim manifest registers', () => {
    for (const p of LAYOUT) expect(defs[p.def], `${p.def} is a registered def`).toBeDefined()
  })

  it('is one placement per line, so the write-back can replace lines by index', () => {
    // Comments stripped first, through the repo's one definition of that.
    // This rule is about what the FILE contains, and prose describing the rule
    // is not a breach of it — `studio-theme.test.ts` learned the same lesson
    // twice on its own documentation.
    const lines = codeLines(readFileSync(SRC, 'utf8'))
    // The contract in full: an entry line starts with exactly two spaces and
    // `{ def:`, and closes its own object on the same line.
    const entries = lines.filter((l) => l.startsWith('  { def:'))
    expect(entries.length, 'one line per placement').toBe(LAYOUT.length)
    for (const l of entries) expect(l.trimEnd(), `closes on its own line: ${l}`).toMatch(/\},$/)
    // Nothing else may open a placement object — a second, differently
    // indented form would be invisible to the line counter above.
    const stray = lines.filter((l) => /\{\s*def:/.test(l) && !l.startsWith('  { def:'))
    expect(stray, 'no placement is written in another shape').toEqual([])
  })

  it('yaw is the only rotation, and it round-trips through rotOf', () => {
    for (const p of LAYOUT) {
      const q: Q4 = rotOf(p)
      // A yaw-only quaternion has no x or z component; that is what makes the
      // tool able to show one number and write one number back.
      expect(Math.abs(q[0]), `${p.def} has no pitch`).toBeLessThan(1e-9)
      expect(Math.abs(q[2]), `${p.def} has no roll`).toBeLessThan(1e-9)
    }
  })

  it('every closed shell moves with the placement it belongs to', () => {
    // The structural half of the fix, and the one that makes the studio's
    // world tool safe: the boxes are offsets from `pos`, so dragging a
    // building drags its exclusion. Asserted by construction — shift the
    // placement, recompute, and the box has to shift by the same amount.
    const before = closedShells()
    const warehouse = LAYOUT.find((p) => p.def === 'warehouse')!
    const i = LAYOUT.indexOf(warehouse)
    const moved = { ...warehouse, pos: [warehouse.pos[0] + 10, warehouse.pos[1], warehouse.pos[2] - 5] as V3 }
    const shifted = [...LAYOUT.slice(0, i), moved, ...LAYOUT.slice(i + 1)]
      .filter((p) => p.exclude)
      .map((p) => [p.pos[0] + p.exclude![0], p.pos[0] + p.exclude![1], p.pos[2] + p.exclude![2], p.pos[2] + p.exclude![3]])
    expect(shifted[0]).toEqual([before[0]![0] + 10, before[0]![1] + 10, before[0]![2] - 5, before[0]![3] - 5])
  })

  it('the closed shells cover the buildings they name — with one recorded gap', async () => {
    // WHY THIS IS A MEASUREMENT AND NOT AN ASSERTION OF INTENT.
    //
    // The two exclusion boxes were transcribed byte-for-byte from the copies
    // that lived in `director/entity.ts` and `sandbox.ts`, so that giving them
    // one home moved no body. They were never checked against the geometry,
    // and measuring them here is how that stops being true. What came out:
    //
    //   office     shell x 32.80..47.20  z 29.85..42.15   box  32..48 / 29..43
    //              → fully covered, ~0.8 m of margin all round. Correct.
    //   warehouse  shell x -22.20..22.20 z -55.15..-20.30  box -22..22 / -62..-22
    //              → 20 cm of wall outside the box on each side in x, and
    //                **1.70 m of the plaza-facing end outside it in z**, while
    //                the box over-reaches 6.85 m of open ground behind the
    //                building that never needed excluding.
    //
    // The overhang is real: a spawn roll landing in that 1.7 m strip puts a
    // body against the warehouse's north face. It is NOT fixed here, because
    // widening the box moves where the horde arrives, and where the horde
    // arrives is a feel change that wants eyes rather than a refactor's
    // side effect (RULES C2). PLAN carries it.
    //
    // So this asserts the overhang does not GROW. Move a building and forget
    // its box, and the number climbs and this fails — which is the whole
    // reason the boxes are anchored to placements now.
    const WORST_OVERHANG = 1.75 // m — the warehouse's plaza end, as measured

    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const seq = new LocalSequencer()
    bootstrap(seq, { horde: 0 })
    world.step(seq.drain())

    const shells = closedShells()
    const named = LAYOUT.filter((p) => p.exclude)
    expect(shells.length, 'a box per declared shell').toBe(named.length)

    const ents = [...world.entities.values()]
    named.forEach((p, n) => {
      const ent = ents[LAYOUT.indexOf(p)]!
      expect(ent.defName, 'the box belongs to the entity at its index').toBe(p.def)
      // The solid footprint: sensors excluded, since a trigger volume is not
      // something a body can be inside of.
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
      for (const pid of ent.partIds.values()) {
        const rec = world.bodies.get(pid)
        if (!rec || rec.sensor) continue
        const he = geomHalfExtents(rec.geom)
        x0 = Math.min(x0, rec.currPos[0] - he[0]); x1 = Math.max(x1, rec.currPos[0] + he[0])
        z0 = Math.min(z0, rec.currPos[2] - he[2]); z1 = Math.max(z1, rec.currPos[2] + he[2])
      }
      const b = shells[n]!
      const overhang = Math.max(b[0] - x0, x1 - b[1], b[2] - z0, z1 - b[3])
      expect(overhang, `${p.def}: how far its shell reaches outside its no-spawn box`)
        .toBeLessThanOrEqual(WORST_OVERHANG)
    })
  }, 60_000)

  it('bootstrap spawns the table, in the table order', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const seq = new LocalSequencer()
    bootstrap(seq, { horde: 0 })
    world.step(seq.drain())

    // Survival is the default mode and it spawns one bodyless director, so
    // the world is the table plus exactly that.
    const spawned = [...world.entities.values()].map((e) => e.defName)
    expect(spawned.slice(0, LAYOUT.length)).toEqual(LAYOUT.map((p) => p.def))

    // …and each one landed where the table says. Read off the spawn position
    // rather than the settled one: a gun staged 30 cm above the deck has moved
    // by the time physics is done with it, which is the point of staging it.
    const ents = [...world.entities.values()]
    for (let i = 0; i < LAYOUT.length; i++) {
      const p = LAYOUT[i]!
      const ent = ents[i]!
      const body = world.bodies.get(ent.partIds.values().next().value!)!
      const at: V3 = [body.currPos[0], body.currPos[1], body.currPos[2]]
      // Loose: a part sits at its own offset from the entity origin, so this
      // asks "in the right place", not "at the exact origin".
      expect(Math.hypot(at[0] - p.pos[0], at[2] - p.pos[2]), `${p.def} #${i} is near its x/z`).toBeLessThan(30)
    }
  }, 60_000)
})
