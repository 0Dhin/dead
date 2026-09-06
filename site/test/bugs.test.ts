// The insects' structural contracts (ADR 0101). Everything here is pure JS —
// a trace is a node graph and a ring is a table — so the whole bestiary can be
// built and measured without a GPU.
//
// What this cannot cover is the only thing that matters about an insect:
// whether it MOVES right. The thesis of the whole system is that a butterfly
// is a flight path rather than a model, and a path is exactly what a test and
// a screenshot are both blind to (RULES C2/C3). ADR 0101 records what looking
// found; these are the things looking would not.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { pass } from 'three/tsl'
import { bodyIdOf, type SimWorld } from '@schizo/engine'
import type { View } from '@schizo/client'
import { BUGS, BUG_RINGS, CARRION_BODIES, CARRION_EACH, NEAR_FULL, NEAR_GONE, makeCarrion } from '../../content/world/bugs.view'
import { windowFor } from '../../content/world/lattice.view'
import { GRASS_DEFAULT_INDEX, GRASS_TIERS, QUALITY } from '../../content/world/quality.view'

/** What a preset and a Grass row make between them — the number every
 *  `minGrass` on this list is compared against. */
const effective = (name: 'off' | 'low' | 'medium' | 'high', row: number): number =>
  QUALITY[name].grass * GRASS_TIERS[row]!.density
const outAt = (d: number) => (d > 0 ? BUG_RINGS.filter((r) => r.minGrass <= d) : [])

describe('the bestiary', () => {
  it('gives every ring a species that exists', () => {
    for (const r of BUG_RINGS) expect(BUGS[r.bug], r.bug).toBeDefined()
  })

  it('gives every species somewhere to be', () => {
    const used = new Set(BUG_RINGS.map((r) => r.bug))
    for (const id of Object.keys(BUGS)) expect(used.has(id), `${id} is out somewhere`).toBe(true)
  })

  it('keeps every window wider than twice its reach', () => {
    // The lattice's own rule: the window is a square and the ring is a disc,
    // so a reach past half the window fades the field against a corner.
    for (const r of BUG_RINGS) expect(r.w * r.spacing, `${r.bug}`).toBeGreaterThan(2 * r.out1)
  })

  it('sizes every record for what its ring can produce', () => {
    // Insects are sparse by design, so these have enormous headroom — which is
    // the point: the cap exists to stop `atomicMin` clipping, and a ring that
    // is anywhere near it is a ring whose density is wrong.
    for (const r of BUG_RINGS) {
      const cells = 1 / r.spacing ** 2
      const area = Math.PI * r.out1 ** 2
      expect(r.cap[0] * r.cap[1], `${r.bug}`).toBeGreaterThan(area * cells * Math.min(1, r.density))
    }
  })

  it('keeps a species out for the day and one for the night at every tier that has any', () => {
    // The bestiary is a ladder now (`BugRing.minGrass`), and the bottom rung
    // is chosen by the CLOCK: a tier whose only insect is a butterfly has a
    // dead world for half of every cycle. `night`/`day` are not readable from
    // a table, so the proxy is the species — the firefly is the night's and
    // the butterfly is the day's, by their own `where` gates.
    const low = outAt(effective('low', GRASS_DEFAULT_INDEX)).map((r) => r.bug)
    expect(low, 'the night has something in it').toContain('firefly')
    expect(low, 'and so does the day').toContain('butterfly')
    expect(low.length, 'and LOW is a handful, not a bestiary').toBeLessThan(BUG_RINGS.length / 2)
    // Nothing the tiers above LOW show today may disappear.
    expect(outAt(effective('medium', GRASS_DEFAULT_INDEX)).length).toBe(BUG_RINGS.length)
    expect(outAt(effective('high', GRASS_DEFAULT_INDEX)).length).toBe(BUG_RINGS.length)
    expect(outAt(effective('high', 1)).length, 'HIGH at Sparse too').toBe(BUG_RINGS.length)
    expect(outAt(0).length, 'and none with no field at all').toBe(0)
  })

  it('never draws fewer species as the Grass row goes up', () => {
    const counts = GRASS_TIERS.map((_, i) => outAt(effective('low', i)).length)
    expect(counts[0]).toBe(0)
    for (let i = 1; i < counts.length; i++) expect(counts[i]!).toBeGreaterThanOrEqual(counts[i - 1]!)
  })

  it('keeps a narrowed window wider than the reach it was narrowed for', () => {
    // The window follows the Grass row's reach now, so a row that pulls the
    // field in launches fewer threads instead of rejecting more. The lattice's
    // square-window rule has to survive the shrink.
    for (const t of GRASS_TIERS) {
      if (t.reach <= 0) continue
      for (const r of BUG_RINGS) {
        const w = windowFor(r.w, t.reach)
        expect(w % 2, `${r.bug} window stays even`).toBe(0)
        expect(w * r.spacing, `${r.bug} at reach ${t.reach}`).toBeGreaterThan(2 * r.out1 * t.reach)
      }
    }
  })

  it('keeps insects rare, because a meadow is not an infestation', () => {
    // Every one of these is a probability per cell. Past a few per cent the
    // field stops reading as "something is alive here" and starts reading as
    // a plague — which is a different game.
    for (const r of BUG_RINGS) {
      const perM2 = r.density / r.spacing ** 2
      expect(perM2, `${r.bug} per m²`).toBeLessThan(1)
    }
  })
})

describe('the bodies', () => {
  it('is wider than tall wherever that is what the animal is', () => {
    // A butterfly is wider than tall; a dragonfly is a long thin lozenge. The
    // aspect is the only thing separating their silhouettes at ten pixels.
    for (const [id, b] of Object.entries(BUGS)) {
      expect(b.aspect, `${id} aspect`).toBeGreaterThan(0)
      expect(b.aspect, `${id} aspect`).toBeLessThanOrEqual(1)
    }
    expect(BUGS.dragonfly!.aspect).toBeLessThan(BUGS.butterfly!.aspect)
    expect(BUGS.butterfly!.aspect).toBeLessThan(BUGS.midge!.aspect)
  })

  it('keeps every body inside a few centimetres', () => {
    // These are billboards at one to ten pixels. A body past ~5 cm of
    // half-width is one that will read as a leaf blowing past the lens.
    for (const [id, b] of Object.entries(BUGS)) {
      expect(b.size[0], `${id}`).toBeGreaterThan(0)
      expect(b.size[1], `${id}`).toBeLessThan(0.05)
      expect(b.size[1], `${id} range`).toBeGreaterThanOrEqual(b.size[0])
    }
  })

  it('flaps only what has visible wings, and never past closed', () => {
    // The flap squeezes the body's WIDTH. Past 1 it would invert, and the
    // first cut at 0.85 spent most of the cycle as a vertical slab.
    for (const [id, b] of Object.entries(BUGS)) {
      expect(b.flap, `${id} flap`).toBeGreaterThanOrEqual(0)
      expect(b.flap, `${id} flap`).toBeLessThan(0.8)
      if (b.flap > 0) expect(b.flapHz, `${id} flaps at a rate`).toBeGreaterThan(0)
    }
    // A midge at one pixel has no wings worth drawing.
    expect(BUGS.midge!.flap).toBe(0)
  })

  it('glows only at night, and only where it should', () => {
    const glowing = Object.entries(BUGS).filter(([, b]) => b.glow > 0).map(([id]) => id)
    expect(glowing).toEqual(['firefly'])
  })

  it('fades before you can inspect it', () => {
    // The cone keeps everything in front of the camera, including what is a
    // hand's breadth from the lens — where a 1.5 cm insect is thirty pixels of
    // flat colour, which is what the first cut looked like. Breath of the
    // Wild's ambient insects vanish as you approach for the same reason.
    expect(NEAR_GONE).toBeGreaterThan(0)
    expect(NEAR_FULL).toBeGreaterThan(NEAR_GONE)
    expect(NEAR_GONE).toBeLessThan(2)
  })
})

/** A world of nothing but zombies standing where they are put, which counts
 *  how often anybody walks its entity list. */
const flyWorld = (n: number) => {
  let scans = 0
  const entities = new Map<number, { id: number; defName: string }>()
  const bodies = new Map<number, unknown>()
  for (let i = 1; i <= n; i++) {
    entities.set(i, { id: i, defName: 'zombie' })
    bodies.set(bodyIdOf(i, 0), { ghosted: false, currPos: [i * 0.5, 0, 0] })
  }
  const world = {
    entities: {
      values: () => {
        scans++
        return entities.values()
      },
      size: entities.size,
    },
    bodies,
  } as unknown as SimWorld
  return { world, scans: () => scans }
}

const flyView = (): View => {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
  return {
    scene,
    camera,
    scenePass: pass(scene, camera),
    post: { outputColorTransform: true, outputNode: null, needsUpdate: false },
    renderer: { getDrawingBufferSize: (t: THREE.Vector2) => t.set(1920, 1080), compute: () => {} },
    render: () => {},
  } as unknown as View
}

describe('flies on the dead', () => {
  it('walks the entities on a cadence, and the bodies every frame', () => {
    // The membership scan — a walk of every entity in the world with a name
    // test on each — used to run EVERY FRAME, one of four such scans in the
    // world systems. A corpse that arrives 100 ms late at 34 m is a cloud
    // nobody has ever noticed; a cloud that steps after a walking body at 10 Hz
    // is one everybody would. So membership is slow and position is not.
    const view = flyView()
    const carrion = makeCarrion(view)
    const { world, scans } = flyWorld(40)
    carrion.setTier(QUALITY.high, GRASS_DEFAULT_INDEX)
    for (let f = 0; f < 12; f++) carrion.update(view, world, 1 / 60)
    expect(scans(), 'twelve frames, not twelve scans').toBeLessThanOrEqual(3)
    expect(scans(), 'but it does scan').toBeGreaterThan(0)
  })

  it('scans on the first frame after a tier turns it back on', () => {
    // Otherwise the cloud hangs over wherever the bodies were when the row
    // was switched off, for as long as the cadence lasts.
    const view = flyView()
    const carrion = makeCarrion(view)
    const { world, scans } = flyWorld(8)
    carrion.setTier(QUALITY.high, GRASS_DEFAULT_INDEX)
    carrion.update(view, world, 1 / 60)
    const first = scans()
    carrion.setTier(QUALITY.off, GRASS_DEFAULT_INDEX)
    carrion.setTier(QUALITY.high, GRASS_DEFAULT_INDEX)
    carrion.update(view, world, 1 / 60)
    expect(scans()).toBe(first + 1)
  })

  it('fits one draw', () => {
    // The whole point of dealing flies out among the nearest bodies rather
    // than giving each body its own emitter: at three hundred zombies that
    // would be three hundred draws.
    expect(CARRION_BODIES * CARRION_EACH).toBeLessThanOrEqual(256)
  })

  it('carries enough flies to read as a cloud', () => {
    expect(CARRION_EACH).toBeGreaterThan(6)
  })
})
