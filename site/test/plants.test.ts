// The plant vocabulary's contracts (ADR 0099). Geometry building is pure JS —
// a `PlantMesh` is topology, not metres — so the whole species table can be
// built and measured here without a GPU.
//
// Three of these exist because they caught something that was already on
// screen and wrong:
//
//   1. A species' PARTS are metres, not fractions of its height. The field
//      multiplies height by a zone noise, a clump lot, a swell and moisture,
//      and the first cut scaled petals by the result — an umbel that drew the
//      long straw came out 2.5 m tall carrying a floret the size of a plate.
//   2. A floret is a DIAMOND. A quad's four vertices are all at its ends, so
//      a shader taper meant to pinch them into a lozenge pinches the whole
//      thing into a bar — which is what the spike looked like: signposts.
//   3. The drift bands must PARTITION. A gap between two bands is ground
//      where the bloom field says flowers and no ring grows any.
//
// What this cannot cover: whether a fern reads as bracken. That is a
// real-hardware question (RULES C2/C3) and ADR 0099 records what looking
// found.
import { describe, expect, it } from 'vitest'
import { PLANTS, PlantMesh, TAG } from '../../content/world/plants.view'
import { RINGS } from '../../content/world/grass.view'

/** The ceiling `grass.view.ts` clamps the field's height modulation to for
 *  anything that is not grass. Mirrored here rather than exported, because a
 *  test that imports the number it is checking checks nothing. */
const MODUL_MAX = 1.3

describe('the species table', () => {
  it('gives every ring a species that exists', () => {
    for (const r of RINGS) expect(PLANTS[r.plant], r.plant).toBeDefined()
  })

  it('builds every species with the four attributes the field reads', () => {
    for (const [id, p] of Object.entries(PLANTS)) {
      const g = p.geometry()
      for (const a of ['position', 'aPart', 'aFade']) {
        expect(g.getAttribute(a), `${id}.${a}`).toBeDefined()
      }
      // `aFade` is not decoration: the cel material reads it unconditionally,
      // and a geometry without one feeds the alpha test zeros and discards
      // every fragment — a plant that is drawn, counted, and invisible.
      const fade = g.getAttribute('aFade')!
      expect(fade.count, `${id} aFade count`).toBe(g.getAttribute('position')!.count)
      for (let i = 0; i < fade.count; i++) expect(fade.getX(i)).toBe(1)
      expect(g.getIndex(), `${id} is indexed`).not.toBeNull()
      g.dispose()
    }
  })

  it('keeps every species inside a vertex budget', () => {
    // The field draws thousands of these. A species past ~90 vertices is one
    // that should have been a scatter entity instead.
    for (const [id, p] of Object.entries(PLANTS)) {
      const g = p.geometry()
      expect(g.getAttribute('position')!.count, `${id}`).toBeLessThanOrEqual(90)
      g.dispose()
    }
  })

  it('never lets the field inflate a flower into a shrub', () => {
    // `vigour` is how much of the field's height noise a species takes, and
    // the clamp bounds the rest. Grass may be anything; anything else has a
    // plausible ceiling, and 2.8 m is the tallest plant on the list actually
    // getting to be itself — a bulrush. The guard is against the failure that
    // shipped, which was an umbel at two and a half metres because five
    // noises multiplied.
    for (const [id, p] of Object.entries(PLANTS)) {
      // A stone and a lily pad are not plants OF the field: the pebble's
      // height is its own and the pad's is the water's depth (ADRs 0120/0121),
      // so neither takes any of the field's opinion.
      if (p.rigid || p.floats) {
        expect(p.vigour, `${id} takes none of the field's height`).toBe(0)
        continue
      }
      expect(p.vigour, `${id} vigour`).toBeGreaterThan(0)
      expect(p.vigour, `${id} vigour`).toBeLessThanOrEqual(1)
      if (p.vigour >= 1) continue
      expect(p.height[1] * MODUL_MAX, `${id} at its tallest`).toBeLessThanOrEqual(2.8)
    }
  })

  it('lets light through foliage and not through petals', () => {
    // Back-scatter is the key transmitted through a thin leaf. A head made of
    // petals is already the brightest thing in the frame and blows into bloom
    // if it is lit from behind as well. This was a threshold on `tilt`, which
    // silently denied the FERN a glow — the one species most obviously made
    // of thin translucent leaves.
    // …nor through a stone, nor a pad lying on water with a flower on it.
    const opaque = new Set(['disc', 'globe', 'pebble', 'lily'])
    for (const [id, p] of Object.entries(PLANTS)) {
      expect(p.glow, id).toBe(!opaque.has(id))
    }
  })

  it('lights grass with the ground and nothing else', () => {
    // A field lit by ONE normal is what makes it read as a surface under the
    // cel bands rather than as ten thousand cards (ADR 0094). Only things
    // that are OBJECTS rather than surfaces may tilt off it.
    for (const [id, p] of Object.entries(PLANTS)) {
      // A FLOATING species is the other exemption, and the opposite one: a pad
      // takes the WATER's normal rather than the terrain's (ADR 0121, the
      // `floats` branch in `grass.view.ts`), so `tilt` — which is a fraction
      // of the ground's — is not consulted for it at all.
      if (p.floats) {
        expect(p.tilt, `${id} does not tilt off a normal it never reads`).toBe(0)
        continue
      }
      if (id.startsWith('blade')) expect(p.tilt, id).toBe(0)
      else expect(p.tilt, id).toBeGreaterThan(0)
      expect(p.tilt, id).toBeLessThan(1)
    }
  })
})

describe('the mesh builder', () => {
  it('makes a floret a diamond, not a rectangle', () => {
    // Four vertices in a rhombus. A rectangle standing on a stem reads as a
    // signpost, and a shader taper cannot rescue it: every vertex of a quad
    // is at one of its ends, so pinching the ends pinches the whole quad into
    // a bar. This is the shape test that stops that coming back.
    const g = new PlantMesh().disc(0, 1).build()
    const p = g.getAttribute('position')!
    expect(p.count).toBe(4)
    const pts = [...Array(4)].map((_, i) => [p.getX(i), p.getY(i)])
    // One vertex at each end of the long axis, two at the waist.
    expect(pts.filter(([, y]) => y === 0.5).map(([x]) => x).sort()).toEqual([-1, 1])
    expect(pts.filter(([x]) => x === 0).map(([, y]) => y).sort()).toEqual([0, 1])
    g.dispose()
  })

  it('seams a tube so it closes', () => {
    // `sides + 1` columns, the last a duplicate of the first — a tube that
    // wrapped by index instead would need a different index pattern for its
    // last quad, which is the kind of thing that shows up as one missing
    // triangle in a cattail.
    const g = new PlantMesh().tube(5, 3, 0.5).build()
    expect(g.getAttribute('position')!.count).toBe(6 * 4)
    expect(g.getIndex()!.count).toBe(5 * 3 * 6)
    g.dispose()
  })

  it('tags every vertex with the rule that places it', () => {
    const g = new PlantMesh().stem(2).sweep(1, 0, 1).disc(0, 1).tube(4, 1, 0.5).build()
    const p = g.getAttribute('position')!
    const tags = new Set<number>()
    for (let i = 0; i < p.count; i++) tags.add(p.getZ(i))
    expect([...tags].sort()).toEqual([TAG.stem, TAG.sweep, TAG.disc, TAG.tube].sort())
    g.dispose()
  })
})

describe('the species drifts', () => {
  /** Every ring that partitions a habitat between species declares `drift`;
   *  the bands are the second argument pair of its `band(...)` call. Read
   *  from the source, because the bands live inside a closure. */
  const bands = () => {
    const src = RINGS.filter((r) => r.drift === true).map((r) => r.habitat.toString())
    return src
      .map((s) => /band\(g,\s*([0-9.]+),\s*([0-9.]+)\)/.exec(s))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => [Number(m[1]), Number(m[2])] as [number, number])
      .sort((a, b) => a[0] - b[0])
  }

  it('partitions the whole drift field, with no gap and no hole at either end', () => {
    // A gap is ground the bloom field says is flowery and no ring grows
    // anything on. The drift is a noise in [0, 1]; both ends have to be owned.
    const b = bands()
    expect(b.length).toBeGreaterThanOrEqual(4)
    expect(b[0]![0]).toBe(0)
    expect(b[b.length - 1]![1]).toBe(1)
    for (let i = 1; i < b.length; i++) expect(b[i]![0], `band ${i} starts where ${i - 1} ends`).toBe(b[i - 1]![1])
  })

  it('gives every band real width, so no species is a rounding error', () => {
    for (const [lo, hi] of bands()) expect(hi - lo).toBeGreaterThan(0.15)
  })
})

describe('the habitats', () => {
  it('gives every species somewhere of its own', () => {
    // Two rings on the same plant is fine (the gutter line is a spike), but a
    // species with no ring at all is a species nobody will ever see.
    const used = new Set(RINGS.map((r) => r.plant))
    for (const id of Object.keys(PLANTS)) expect(used.has(id), `${id} grows somewhere`).toBe(true)
  })

  it('keeps the sward off the tarmac except where it has cracked', () => {
    // The plaza is a lot people left, not a lawn. The only route for a blade
    // onto the deck is the crack mask, and if `sward` ever stops referring to
    // it, grass covers the plaza.
    const src = RINGS.find((r) => r.plant === 'blade')!.habitat.toString()
    expect(src).toMatch(/crack/)
    expect(src).toMatch(/paved/)
  })
})
