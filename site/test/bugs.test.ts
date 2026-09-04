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
import { BUGS, BUG_RINGS, CARRION_BODIES, CARRION_EACH, NEAR_FULL, NEAR_GONE } from '../../content/world/bugs.view'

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

describe('flies on the dead', () => {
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
