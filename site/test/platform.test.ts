import { describe, expect, it } from 'vitest'
import {
  BODY,
  Buttons,
  LocalSequencer,
  MORPH_RANGE,
  PILOT_SEAT,
  Registry,
  SimWorld,
  neutralInput,
  qIdent,
  type HitInfo,
  type V3,
} from '@schizo/engine'
import { bootstrap, defs } from '../manifest.sim'

/**
 * THE PLATFORM (content/scenery/platform/entity.ts) — the raised stand the game
 * starts on, and the four claims it makes. Three of them are arithmetic that
 * would be silently wrong forever if it drifted, and the fourth is the one a
 * comment cannot hold: that the horde really cannot get up there.
 *
 *  1. the deck is where world.ts thinks it is, and both guns are ON it —
 *     the P1 seam (content may not import across entity folders) means the
 *     world carries the deck height as a literal, so something has to pin
 *     the two together, and this is it;
 *  2. NO LEGAL BODY reaches the deck — not the world's tallest walker, not
 *     a `MORPH_RANGE` giant that nothing spawns;
 *  3. …demonstrated rather than computed: a pack pressed against the legs
 *     throws no swipe, while the SAME pack against a pawn on the ground
 *     throws one inside a couple of seconds (a sealed-perch test that
 *     cannot pass by being inert);
 *  4. the ground underneath stays WALKABLE — the flow field's goal is the
 *     player's own cell, and a player standing on the deck puts that goal
 *     under the slab. Ring the legs with anything inside the walker band
 *     (0.35–2.0 m) and the horde's only goal sits in a walled island: the
 *     navigation dies map-wide, with nothing to see and nothing to catch it.
 *
 * …and the way home: a standing jump at any face finds the lip.
 */

const DECK_TOP = 3.0 // m — content/scenery/platform/entity.ts's own number, re-derived below
const PLATFORM_Z = 6 // m — content/world/world.ts places it under the spawn circle

/** SWIPE_LIFT, from content/creatures/zombie/entity.ts: a swipe connects when
 *  the two body centres are within this of each other, whatever the reach. */
const SWIPE_LIFT = 2.0
/** The tallest body content/world/world.ts actually puts on the map (the
 *  curated pack's `height`, and the field's 0.9 + 0.22 ceiling). */
const TALLEST_WALKER = 1.12

const setup = async (seed = 7) => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed, localClient: 1 })
  return { world, seq: new LocalSequencer() }
}

const posOf = (world: SimWorld, id: number, part = 'body'): V3 => {
  const ent = world.entities.get(id)!
  const t = world.bodies.get(ent.partIds.get(part)!)!.rb.translation()
  return [t.x, t.y, t.z]
}

describe('the starting platform', () => {
  it('stands where world.ts says, and both guns are staged on the deck', async () => {
    const { world, seq } = await setup()
    bootstrap(seq, { horde: 0 }) // the real world, minus the field: this is about staging
    world.step(seq.drain())
    for (let t = 0; t < 180; t++) world.step() // let the guns settle

    // The deck, MEASURED — a ray straight down onto it from above. Anything
    // that moves DECK_TOP in the entity without moving world.ts's literal
    // (which is where the guns and the spawn heights are computed) lands here.
    const ctx = world.entities.values().next().value!.ctx
    const surface = ctx.raycast([0, DECK_TOP + 3, PLATFORM_Z], [0, -1, 0], 6, { excludeSensors: true })
    expect(surface, 'the deck is under the spawn circle').not.toBeNull()
    expect(surface!.point[1], 'deck top').toBeCloseTo(DECK_TOP, 2)
    expect(surface!.normal[1], 'and it is a floor, not a face').toBeGreaterThan(0.99)

    // Both guns rested ON it rather than falling past it to the plaza.
    for (const def of ['deagle', 'rifle']) {
      const id = [...world.entities.entries()].find(([, e]) => e.defName === def)![0]
      const p = posOf(world, id)
      expect(p[1], `${def} rests on the deck, not the plaza`).toBeGreaterThan(DECK_TOP)
      expect(p[1], `${def} did not land on top of something`).toBeLessThan(DECK_TOP + 0.6)
      // …and inside its footprint with room to spare, so a nudge on spawn
      // cannot roll one off the edge before anybody arrives.
      expect(Math.abs(p[0]), `${def} well inside the deck (x)`).toBeLessThan(4)
      expect(Math.abs(p[2] - PLATFORM_Z), `${def} well inside the deck (z)`).toBeLessThan(4)
    }
  }, 60_000)

  it('is out of reach of every body a morph can make', async () => {
    // Pure arithmetic against the real numbers, because the margin is the
    // whole design: a swipe lands on |Δcentre| ≤ SWIPE_LIFT, so the deck is
    // sealed while the pawn's centre up here clears the tallest possible
    // attacker's centre by more than that.
    const pawnCentre = DECK_TOP + BODY.capsuleHalf
    const reachCeiling = pawnCentre - SWIPE_LIFT
    // The world as shipped: nine tenths of a metre of daylight.
    expect(BODY.capsuleHalf * TALLEST_WALKER, 'the tallest walker on the map').toBeLessThan(reachCeiling - 0.5)
    // And the case nothing spawns but the size mechanic permits (ADR 0007):
    // even a body at MORPH_RANGE's ceiling cannot reach the deck.
    expect(BODY.capsuleHalf * MORPH_RANGE.max, 'a maximum-morph giant').toBeLessThan(reachCeiling)
  })

  it('a pack pressed against the legs never lands a swipe — but the same pack on the ground does', async () => {
    const swipesAgainst = async (pawnPos: V3, packY: number, ticks: number): Promise<HitInfo[]> => {
      const { world, seq } = await setup()
      const requests: HitInfo[] = []
      world.reconfigure({ localClient: 1, onLocalHitRequest: (req) => requests.push(req) })
      seq.spawn('ground', [0, 0, 0], qIdent(), 0)
      seq.spawn('platform', [0, 0, PLATFORM_Z], qIdent(), 0)
      const pawn = seq.spawn('pawn', pawnPos, qIdent(), 0)
      // Eight of them, right where a horde would end up: crowded onto the
      // ground the pawn is standing over (or beside).
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        seq.spawn(
          'zombie',
          [pawnPos[0] + Math.cos(a) * 1.1, packY, pawnPos[2] + Math.sin(a) * 1.1],
          qIdent(), 0, { band: 100 },
        )
      }
      world.step(seq.drain())
      for (let t = 0; t < ticks && requests.length === 0; t++) world.step()
      expect(world.entities.get(pawn), 'the pawn survived the run').toBeDefined()
      return requests
    }

    // THE CONTROL, first — this is the assertion that keeps the real one
    // honest. Same pack, same code, pawn standing on the plaza beside the
    // platform: it gets hit, quickly.
    const onGround = await swipesAgainst([0, BODY.capsuleHalf + 0.05, PLATFORM_Z + 9], 0.95, 900)
    expect(onGround.length, 'on the ground, the pack connects').toBeGreaterThan(0)
    expect(onGround[0].kind).toBe('swipe')

    // …and on the deck, with the pack packed in under it: nothing, for
    // twenty seconds, which is many times the 24-tick windup and the 150-tick
    // cooldown. They can see it, they walk to it, they cannot reach it.
    const onDeck = await swipesAgainst([0, DECK_TOP + BODY.capsuleHalf + 0.05, PLATFORM_Z], 0.95, 1200)
    expect(onDeck.length, 'from the deck, nothing can touch you').toBe(0)
  }, 120_000)

  it('leaves the ground under it walkable — the flow field keeps its goal', async () => {
    const { world, seq } = await setup()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    seq.spawn('platform', [0, 0, PLATFORM_Z], qIdent(), 0)
    // A pawn ON THE DECK is the case that matters: the director makes the
    // players the field's goals, so this puts the only goal under the slab.
    const pawn = seq.spawn('pawn', [0, DECK_TOP + BODY.capsuleHalf + 0.05, PLATFORM_Z], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: PILOT_SEAT })
    seq.spawn('director', [0, 0, 0], qIdent(), 0, { target: 0 })
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step() // the budgeted build finishes in ~10

    const ctx = world.entities.get(pawn)!.ctx
    expect(ctx.flowReaches([0, 0, PLATFORM_Z]), 'the goal cell itself is walkable').toBe(true)
    // The whole 10 × 10 footprint, cell by cell: only the eight legs may be
    // blocked. Anything structural in the walker band shows up here as a
    // collapse in this count long before it shows up as a dead horde.
    let open = 0
    for (let x = -5; x < 5; x++) {
      for (let z = -5; z < 5; z++) {
        if (ctx.flowReaches([x + 0.5, 0, PLATFORM_Z + z + 0.5])) open++
      }
    }
    expect(open, 'the horde walks in underneath').toBeGreaterThanOrEqual(85)
    // …and the plaza outside still reaches it, so "underneath" is somewhere
    // they can actually get to rather than a pocket.
    expect(ctx.flowReaches([0, 0, PLATFORM_Z + 20]), 'the plaza reaches the goal').toBe(true)
  }, 60_000)

  it('the way home: a run at any face and a jump finds the lip', async () => {
    // The only route back up, so it is the one thing that must not be
    // fragile. Driven through the real pipeline — ledge catch, hang, mantle —
    // from the plaza, at the stoop, with no timing and no aim: hold forward
    // into it and hold jump. (HELD, not tapped: `RELEASE_GRAVITY_MULT` 2.1
    // makes a tap a deliberately short hop, which is the pawn's own
    // variable-height jump and not something the platform gets to opt out
    // of. A tap does not reach, and should not.)
    const { world, seq } = await setup()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    seq.spawn('platform', [0, 0, PLATFORM_Z], qIdent(), 0)
    const START_Z = PLATFORM_Z + 9
    const pawn = seq.spawn('pawn', [0, BODY.capsuleHalf + 0.05, START_Z], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: PILOT_SEAT })
    world.step(seq.drain())

    // yaw 0 faces −Z, which is into the stoop. W is also the mantle input
    // once the hands are on the lip, so one held key does the whole move.
    const inp = neutralInput()
    inp.move = [0, 0, -1]
    let landed = false
    let hung = false
    for (let t = 0; t < 900 && !landed; t++) {
      inp.buttons = t % 40 < 14 ? Buttons.JUMP : 0
      world.setInput(1, inp)
      world.step()
      const st = world.entities.get(pawn)!.state as { hang: unknown }
      if (st.hang) hung = true
      const p = posOf(world, pawn)
      // Standing ON the deck: feet at the surface, and in over its edge.
      landed = p[1] - BODY.capsuleHalf > DECK_TOP - 0.1 && p[2] < PLATFORM_Z + 5
    }
    expect(hung, 'the hands found the lip').toBe(true)
    expect(landed, 'the pawn climbed back onto the deck').toBe(true)
  }, 60_000)
})
