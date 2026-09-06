// Speed lines (ADR 0115) — the invariants that don't show on a screenshot.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  SAMPLES,
  SPEEDLINE_DEFAULT_INDEX,
  SPEEDLINE_SCALES,
  SpeedLines,
  arcTrim,
  resampleRing,
  strokeGain,
  taperAt,
} from '../src/render/speedlines'
import type { StrokeTaper, Views } from '../src/def'

const TAPERS: StrokeTaper[] = ['comet', 'brush', 'wedge', 'hair']

describe('the taper vocabulary', () => {
  it('never leaves 0..1, at any point along any stroke', () => {
    for (const t of TAPERS) {
      for (let i = 0; i <= 40; i++) {
        const w = taperAt(t, i / 40)
        expect(w, `${t} at u=${i / 40}`).toBeGreaterThanOrEqual(0)
        expect(w, `${t} at u=${i / 40}`).toBeLessThanOrEqual(1)
      }
    }
  })

  it('clamps outside 0..1 rather than running away', () => {
    for (const t of TAPERS) {
      expect(taperAt(t, -3), t).toBe(taperAt(t, 0))
      expect(taperAt(t, 7), t).toBe(taperAt(t, 1))
    }
  })

  /**
   * The profile is the difference between ink and wire, and each name is a
   * claim about the mark's shape. Pinned here because the expressions are
   * short enough to "tidy" and the failure is a silent loss of the look:
   * every taper collapsing toward a constant still draws lines, just bad ones.
   */
  it('each name means what it says', () => {
    // comet: hairline tail, blunt head.
    expect(taperAt('comet', 0)).toBe(0)
    expect(taperAt('comet', 1)).toBeCloseTo(1, 5)
    expect(taperAt('comet', 0.75)).toBeGreaterThan(taperAt('comet', 0.25))
    // wedge: the mirror — thickest where the motion began.
    expect(taperAt('wedge', 0)).toBeCloseTo(1, 5)
    expect(taperAt('wedge', 1)).toBe(0)
    // brush: laid down and lifted — points at both tips, fat in the middle.
    expect(taperAt('brush', 0)).toBeCloseTo(0, 5)
    expect(taperAt('brush', 1)).toBeCloseTo(0, 5)
    expect(taperAt('brush', 0.5)).toBeCloseTo(1, 5)
    // …with SHOULDERS: the exponent under 1 is what stops it being a lens.
    // A plain sine would sit at 0.707 here.
    expect(taperAt('brush', 0.25)).toBeGreaterThan(0.78)
    // hair: even across the middle, just enough tip to not read as cut off.
    expect(taperAt('hair', 0)).toBe(0)
    expect(taperAt('hair', 0.5)).toBe(1)
    expect(taperAt('hair', 0.2)).toBe(1)
  })
})

describe('the gate', () => {
  it('is silent at and below the gate, and full at and above full', () => {
    expect(strokeGain(0, 4, 10)).toBe(0)
    expect(strokeGain(4, 4, 10)).toBe(0)
    expect(strokeGain(10, 4, 10)).toBe(1)
    expect(strokeGain(99, 4, 10)).toBe(1)
  })

  /**
   * SMOOTHSTEPPED, and this is the one place in the system that deliberately
   * is not quantised. The quantisation belongs to a mark's LIFE, where it
   * reads as a cel; on the gate it would read as marks strobing on and off as
   * the player accelerates through a threshold, which reads as a bug.
   */
  it('eases in rather than stepping on at the gate', () => {
    const just = strokeGain(4.3, 4, 10)
    expect(just).toBeGreaterThan(0)
    expect(just).toBeLessThan(0.02)
    let prev = -1
    for (let s = 4; s <= 10; s += 0.25) {
      const g = strokeGain(s, 4, 10)
      expect(g).toBeGreaterThanOrEqual(prev)
      prev = g
    }
  })

  it('survives a degenerate band rather than dividing by zero', () => {
    expect(strokeGain(5, 4, 4)).toBe(1)
    expect(strokeGain(3, 4, 4)).toBe(0)
  })
})

/** A ring holding `n` points on a straight line, one per 1/60 s, ending now. */
function straightRing(n: number, cap: number, now: number, dir: [number, number, number], speed: number) {
  const pts = new Float32Array(cap * 3)
  const ts = new Float32Array(cap)
  let head = 0
  for (let i = 0; i < n; i++) {
    const t = now - (n - 1 - i) / 60
    const d = speed * t
    pts[head * 3] = dir[0] * d
    pts[head * 3 + 1] = dir[1] * d
    pts[head * 3 + 2] = dir[2] * d
    ts[head] = t
    head = (head + 1) % cap
  }
  return { pts, ts, head, count: Math.min(n, cap) }
}

describe('resampling a history ring', () => {
  it('refuses a ring too short to be honest about the arc', () => {
    const out = new Float32Array(8 * 3)
    const r = straightRing(2, 16, 10, [1, 0, 0], 5)
    expect(resampleRing(r.pts, r.ts, r.head, r.count, 16, 10, 0.12, out, 8)).toBe(false)
    expect(out.every((v) => v === 0), 'out is left untouched on refusal').toBe(true)
  })

  /**
   * A body that has just spawned has a full ring of ONE position. Without this
   * guard the first stroke it lays runs from wherever the ring was zeroed —
   * the world origin — to the body, which is a mark hundreds of metres long
   * across the whole map.
   */
  it('refuses when the ring cannot cover the span asked for', () => {
    const out = new Float32Array(8 * 3)
    // Five frames = 0.067 s of history; a 0.4 s span cannot be honoured.
    const r = straightRing(5, 16, 10, [1, 0, 0], 5)
    expect(resampleRing(r.pts, r.ts, r.head, r.count, 16, 10, 0.4, out, 8)).toBe(false)
  })

  it('lays the samples OLDEST first, spanning the window', () => {
    const out = new Float32Array(8 * 3)
    const r = straightRing(16, 16, 10, [1, 0, 0], 6)
    expect(resampleRing(r.pts, r.ts, r.head, r.count, 16, 10, 0.12, out, 8)).toBe(true)
    // Straight line at 6 m/s over 0.12 s = 0.72 m, tail behind the head.
    expect(out[0]).toBeCloseTo(6 * (10 - 0.12), 3)
    expect(out[7 * 3]).toBeCloseTo(60, 3)
    for (let i = 1; i < 8; i++) expect(out[i * 3]).toBeGreaterThan(out[i * 3 - 3])
  })

  /** The ring wraps; the read has to wrap with it, or a stroke jumps to
   *  wherever the buffer happened to start. */
  it('reads correctly across a wrapped ring', () => {
    const out = new Float32Array(8 * 3)
    // 40 pushes into a 16-slot ring: head is mid-buffer and count is capped.
    const r = straightRing(40, 16, 10, [0, 0, 1], 6)
    expect(r.head).not.toBe(0)
    expect(resampleRing(r.pts, r.ts, r.head, r.count, 16, 10, 0.12, out, 8)).toBe(true)
    for (let i = 1; i < 8; i++) expect(out[i * 3 + 2]).toBeGreaterThan(out[i * 3 - 1])
    expect(out[7 * 3 + 2]).toBeCloseTo(60, 3)
  })
})

/** A straight polyline of `n` points, `len` metres along +x. */
function line(n: number, len: number): Float32Array {
  const a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) a[i * 3] = (len * i) / (n - 1)
  return a
}

describe('arclength trimming', () => {
  it('re-spaces a path evenly in arclength and reports its length', () => {
    const out = new Float32Array(SAMPLES * 3)
    const got = arcTrim(line(16, 2), 16, out, SAMPLES, 0)
    expect(got).toBeCloseTo(2, 4)
    for (let i = 0; i < SAMPLES; i++) expect(out[i * 3]).toBeCloseTo((2 * i) / (SAMPLES - 1), 4)
  })

  /**
   * A time-uniform resample bunches its samples wherever the limb SLOWED, so
   * the fat point of a brush stroke lands wherever the animation happened to
   * hesitate. This is the pass that fixes that, and it only fixes it if the
   * spacing really is uniform on an unevenly-sampled input.
   */
  it('evens out a path whose source samples are bunched', () => {
    // Points crowded at the tail, sparse at the head.
    const src = new Float32Array(8 * 3)
    for (let i = 0; i < 8; i++) src[i * 3] = Math.pow(i / 7, 2.5) * 3
    const out = new Float32Array(SAMPLES * 3)
    const got = arcTrim(src, 8, out, SAMPLES, 0)
    expect(got).toBeCloseTo(3, 4)
    const step = 3 / (SAMPLES - 1)
    for (let i = 1; i < SAMPLES; i++) expect(out[i * 3] - out[i * 3 - 3]).toBeCloseTo(step, 3)
  })

  it('holds the head back by a positive gap', () => {
    const out = new Float32Array(SAMPLES * 3)
    const got = arcTrim(line(16, 2), 16, out, SAMPLES, 0.5)
    expect(got).toBeCloseTo(1.5, 4)
    expect(out[(SAMPLES - 1) * 3]).toBeCloseTo(1.5, 4)
    expect(out[0]).toBeCloseTo(0, 4)
  })

  /** A NEGATIVE gap leads past the pose — the overshoot an inker uses — and
   *  the extension has to follow the head's tangent, not the chord. */
  it('overshoots along the head tangent on a negative gap', () => {
    const out = new Float32Array(SAMPLES * 3)
    const got = arcTrim(line(16, 2), 16, out, SAMPLES, -0.6)
    expect(got).toBeCloseTo(2.6, 4)
    expect(out[(SAMPLES - 1) * 3]).toBeCloseTo(2.6, 3)
  })

  it('refuses a path with nothing left after the trim', () => {
    const out = new Float32Array(SAMPLES * 3)
    expect(arcTrim(line(16, 0.4), 16, out, SAMPLES, 0.4)).toBe(0)
    expect(arcTrim(line(16, 0), 16, out, SAMPLES, 0)).toBe(0)
  })
})

describe('the player row', () => {
  it('is a scale with a real off, and defaults to the tuned look', () => {
    expect(SPEEDLINE_SCALES[0], 'the first rung must be a true off').toBe(0)
    expect(SPEEDLINE_SCALES[SPEEDLINE_DEFAULT_INDEX], 'the default is the look as tuned').toBe(1)
    for (let i = 1; i < SPEEDLINE_SCALES.length; i++) {
      expect(SPEEDLINE_SCALES[i]).toBeGreaterThan(SPEEDLINE_SCALES[i - 1])
    }
  })
})

const meshByName = (scene: THREE.Scene, name: string): THREE.Mesh => {
  let found: THREE.Mesh | null = null
  scene.traverse((o) => {
    if (o.name === name) found = o as THREE.Mesh
  })
  expect(found, `${name} should be in the scene`).not.toBeNull()
  return found!
}

/** Every geometry attribute a node graph reads. `traverse` walks the whole
 *  subtree, which is the only honest way to ask what a STAGE depends on —
 *  `site/test/water-tiers.test.ts` asks the same question the same way. */
const attributesIn = (root: unknown): Set<string> => {
  const names = new Set<string>()
  ;(root as { traverse: (f: (n: { _attributeName?: string }) => void) => void }).traverse((n) => {
    if (typeof n._attributeName === 'string') names.add(n._attributeName)
  })
  return names
}

describe('the draw', () => {
  it('is one mesh, alpha-blended, discarding, and never depth-written', () => {
    const scene = new THREE.Scene()
    new SpeedLines(scene, {})
    const mesh = meshByName(scene, 'speed-lines')
    const m = mesh.material as THREE.Material
    expect(m.transparent).toBe(true)
    expect(m.depthWrite, 'a mark must not occlude the world it is drawn over').toBe(false)
    // ADR 0041: no normal attribute, so the transparent edges would otherwise
    // overwrite the AO normal buffer and GTAO would band every stroke.
    expect(m.alphaTest).toBeGreaterThan(0)
    // A stamped mark is seen from either face, and the billboard's cross
    // product flips winding as the camera crosses its plane.
    expect(m.side).toBe(THREE.DoubleSide)
    // NOT additive: ink accumulating would turn a cluster of marks white.
    expect(m.blending).toBe(THREE.NormalBlending)
    // The strokes live in world space under an identity matrix, so object
    // bounds say nothing true about where they are.
    expect(mesh.frustumCulled).toBe(false)
  })

  it('allocates the whole strip up front, so a stamp uploads only its slot', () => {
    const scene = new THREE.Scene()
    new SpeedLines(scene, {})
    const g = meshByName(scene, 'speed-lines').geometry
    const verts = g.getAttribute('position').count
    expect(verts % (SAMPLES * 2), 'every stroke is the same strip').toBe(0)
    // Six indices per quad, SAMPLES-1 quads per stroke.
    expect(g.getIndex()!.count).toBe((verts / (SAMPLES * 2)) * (SAMPLES - 1) * 6)
  })

  /**
   * …and because it is ALWAYS drawn whole, the life has to be spent in the
   * VERTEX stage, not only in the alpha.
   *
   * The buffer is never compacted — that is what makes a stamp free — so the
   * 256 slots are submitted every frame whether or not anything is in them.
   * With the gate in the fragment graph alone, every dead stroke still ran
   * seven quads through the rasterizer and the whole fragment graph (brush,
   * rim, erase sweep, and `softParticleFade`'s depth sample) to arrive at an
   * alpha `alphaTest` then discarded — and MIN_PX holds a dead stroke's drawn
   * width OPEN, so distance never shrinks that bill.
   *
   * The assertion is that the position depends on the LIFE CLOCK (`aClock` is
   * birth/life/steps/erase), which is what a collapse to a degenerate point
   * requires and what a fragment-only gate cannot have.
   */
  it('spends the life in the vertex stage, so a dead stroke rasterizes nothing', () => {
    const scene = new THREE.Scene()
    new SpeedLines(scene, {})
    const mat = meshByName(scene, 'speed-lines').material as THREE.Material & { positionNode?: unknown }
    expect(mat.positionNode, 'the ribbon builds its own vertex position').toBeTruthy()
    expect(
      attributesIn(mat.positionNode),
      'a stroke past its life must collapse, not merely fade — see MIN_PX',
    ).toContain('aClock')
  })
})

/** A world with one entity at `pos`, moving by `step` per tick. */
function fakeWorld(defName: string, pos: [number, number, number], prev: [number, number, number]) {
  return {
    entities: new Map([
      [1, { id: 1, defName, partIds: new Map([['hull', 9]]), animState: 0, animFlags: 0 }],
    ]),
    bodies: new Map([[9, { prevPos: prev, currPos: pos }]]),
  } as never
}

describe('who gets tracked', () => {
  it('ignores every def that does not ask', () => {
    const scene = new THREE.Scene()
    const sl = new SpeedLines(scene, {} as Views)
    sl.frame(fakeWorld('zombie', [0, 0, 0], [0, 0, 0]), 1 / 60, 1, new THREE.Vector3())
    expect(sl.tracked).toBe(0)
  })

  /**
   * The ring is filled EVERY frame, including out of range and at the Off
   * rung. A ring with a hole in it lays its next mark through wherever the
   * body was standing when the player last turned the row back on.
   */
  it('keeps capturing a tracked body that is drawing nothing', () => {
    const views = {
      pawn: { speedLines: { ink: { color: 0xffffff, rim: 0, alpha: 0.5 }, range: 1 } },
    } as unknown as Views
    const sl = new SpeedLines(new THREE.Scene(), views)
    // 200 m away — far past the 1 m range, so nothing may be drawn.
    for (let i = 0; i < 8; i++) sl.frame(fakeWorld('pawn', [200, 0, 0], [200, 0, 0]), 1 / 60, 1, new THREE.Vector3())
    expect(sl.tracked, 'tracked and capturing').toBe(1)
    expect(sl.laid, 'but nothing drawn').toBe(0)
  })

  it('drops a tracker the frame its body stops being in the world', () => {
    const views = { pawn: { speedLines: { ink: { color: 0xffffff, rim: 0, alpha: 0.5 } } } } as unknown as Views
    const sl = new SpeedLines(new THREE.Scene(), views)
    sl.frame(fakeWorld('pawn', [0, 0, 0], [0, 0, 0]), 1 / 60, 1, new THREE.Vector3())
    expect(sl.tracked).toBe(1)
    sl.frame({ entities: new Map(), bodies: new Map() } as never, 1 / 60, 1, new THREE.Vector3())
    expect(sl.tracked).toBe(0)
  })
})

/**
 * WHERE the marks are laid, not just how many.
 *
 * Every count-based assertion in this repo was happy with a bug that put every
 * burst ray about a UNIT VECTOR FROM THE WORLD ORIGIN: `stampBurst` took the
 * body centre in the same scratch vector its first line overwrites with a
 * normalised direction, so `centre` was the direction by the time the rays
 * were placed. It survived a studio look because the only landing anybody had
 * watched touches down within a metre of the origin, and it survived a
 * scenario test because moving a stage's pawn far from the origin just walks
 * it off the ground and it never lands at all.
 *
 * So the placement is pinned HERE, against a fake world whose position is a
 * literal — the one place a body can be four hundred metres out and still be
 * standing on something.
 */
describe('every mark is laid on the body', () => {
  const FAR: [number, number, number] = [300, 5, -420]

  /** Every live stroke's distance from `FAR`, in metres. */
  const spread = (scene: THREE.Scene): number[] => {
    const g = meshByName(scene, 'speed-lines').geometry
    const pos = g.getAttribute('position').array as Float32Array
    const clock = g.getAttribute('aClock').array as Float32Array
    const cap = pos.length / 3 / (SAMPLES * 2)
    const out: number[] = []
    for (let s = 0; s < cap; s++) {
      const base = s * SAMPLES * 2
      if (clock[base * 4 + 1]! <= 0) continue
      for (let i = 0; i < SAMPLES; i++) {
        const v = (base + i * 2) * 3
        out.push(Math.hypot(pos[v]! - FAR[0], pos[v + 1]! - FAR[1], pos[v + 2]! - FAR[2]))
      }
    }
    return out
  }

  const spec = {
    ink: { color: 0xffffff, rim: 0, alpha: 0.5 },
    rate: 12,
    wake: { gate: 2, full: 8, count: 4, spread: 0.8, length: 1.5, width: 0.01, life: 0.3 },
    bursts: { land: { count: 10, inner: 0.8, length: 0.9, width: 0.02, life: 0.3 } },
  }

  it('keeps the wake beside a body four hundred metres from the origin', () => {
    const scene = new THREE.Scene()
    const sl = new SpeedLines(scene, { pawn: { speedLines: spec } } as unknown as Views)
    for (let i = 0; i < 40; i++) {
      const z = FAR[2] + i / 10 // 6 m/s along +z
      sl.frame(fakeWorld('pawn', [FAR[0], FAR[1], z], [FAR[0], FAR[1], z]), 1 / 60, 1, new THREE.Vector3(...FAR))
    }
    const d = spread(scene)
    expect(d.length, 'the wake drew something').toBeGreaterThan(0)
    // Stamped marks are left behind and the body keeps going, so this is a
    // "same neighbourhood" bound, not a tight one. The bug put them 500 m out.
    expect(Math.max(...d), 'the wake is beside the body').toBeLessThan(12)
  })

  it('sprays a burst around the body, not around the origin', () => {
    const scene = new THREE.Scene()
    const sl = new SpeedLines(scene, { pawn: { speedLines: spec } } as unknown as Views)
    // The rig's beats, stubbed: airborne, then feet down — the landing edge.
    let air = true
    sl.beats = () => ({ state: 0, prevState: 0, stateT: 1, skidT: 99, skidSev: 0, pivotT: 99, pivotSev: 0, air })
    // Fall onto FAR, so the tracker has a descent to weigh the landing by.
    for (let i = 0; i < 20; i++) {
      const y = FAR[1] + (20 - i) * 0.1
      sl.frame(fakeWorld('pawn', [FAR[0], y, FAR[2]], [FAR[0], y, FAR[2]]), 1 / 60, 1, new THREE.Vector3(FAR[0] + 4, FAR[1] + 2, FAR[2] + 4))
    }
    const before = sl.laid
    air = false
    for (let i = 0; i < 12; i++) {
      sl.frame(fakeWorld('pawn', FAR, FAR), 1 / 60, 1, new THREE.Vector3(FAR[0] + 4, FAR[1] + 2, FAR[2] + 4))
    }
    expect(sl.laid, 'the touchdown fired a burst').toBeGreaterThan(before)
    expect(Math.max(...spread(scene)), 'the spray is around the body').toBeLessThan(12)
  })
})

/**
 * THE HOUSEKEEPING — three bugs a screenshot cannot show, all found in review.
 *
 * None of them is about how a mark looks. All three are about what happens
 * over TIME: a queue that only ever grows, a wipe that does not reach the GPU,
 * and a mesh left behind in a scene. Every one of them passed the whole suite.
 */
describe('housekeeping', () => {
  const views = {
    pawn: {
      speedLines: {
        ink: { color: 0xffffff, rim: 0, alpha: 0.5 },
        rate: 12,
        range: 8,
        wake: { gate: 2, full: 8, count: 4, spread: 0.8, length: 1.5, width: 0.01, life: 0.3 },
        bursts: { land: { count: 8, inner: 0.8, length: 0.9, width: 0.02, life: 0.2 } },
      },
    },
  } as unknown as Views

  const meshOf = (scene: THREE.Scene): THREE.Mesh | null => {
    let m: THREE.Mesh | null = null
    scene.traverse((o) => { if (o.name === 'speed-lines') m = o as THREE.Mesh })
    return m
  }

  /**
   * Edges are read every frame; only a cel step drains them. A body that is
   * out of range (or quiet, or on the Off rung) never reaches the step, so
   * without a drop the queue grows for as long as it is away — and then fires
   * every stored moment at once on the frame it comes back.
   */
  it('does not hoard moments it could not draw', () => {
    const sl = new SpeedLines(new THREE.Scene(), views)
    // Bounce airborne/grounded far outside the 8 m range: a landing edge every
    // other frame, none of them drawable.
    let air = false
    sl.beats = () => ({ state: 0, prevState: 0, stateT: 1, skidT: 99, skidSev: 0, pivotT: 99, pivotSev: 0, air })
    for (let i = 0; i < 200; i++) {
      air = i % 2 === 0
      sl.frame(fakeWorld('pawn', [500, 0, 0], [500, 0, 0]), 1 / 60, 1, new THREE.Vector3())
    }
    // Reading a private is the point: the queue is the thing that leaked, and
    // its size is not observable any other way.
    const pending = (sl as unknown as { trackers: Map<number, { pending: unknown[] }> }).trackers.get(1)!.pending
    expect(pending.length, 'a hundred undrawable landings must not be stored').toBeLessThan(3)
  })

  /**
   * `reset()` zeroes every life so nothing is alive. It only works if the zero
   * REACHES the GPU: an empty `updateRanges` list is how three is asked for a
   * whole-buffer upload, and with the stamps' ranges still on it the wipe
   * lands on those slots only. Every other slot keeps its old `(birth, life)`,
   * `uTime` goes back to 0, and every dead mark comes back at full opacity.
   */
  it('wipes the whole buffer, not the slots that happen to be listed', () => {
    const scene = new THREE.Scene()
    const sl = new SpeedLines(scene, views)
    for (let i = 0; i < 40; i++) {
      sl.frame(fakeWorld('pawn', [0, 0, i / 10], [0, 0, i / 10]), 1 / 60, 1, new THREE.Vector3())
    }
    const clock = meshOf(scene)!.geometry.getAttribute('aClock') as THREE.BufferAttribute
    expect(clock.updateRanges.length, 'stamping listed some ranges').toBeGreaterThan(0)
    const v = clock.version
    sl.reset()
    expect(clock.updateRanges.length, 'the wipe asks for a whole-buffer upload').toBe(0)
    // `needsUpdate` is write-only on a BufferAttribute (it bumps `version`),
    // so the version is the only way to see that the upload was asked for.
    expect(clock.version, 'and asks for it').toBeGreaterThan(v)
    expect(Array.from(clock.array as Float32Array).every((n) => n === 0), 'every life is zero').toBe(true)
  })

  /** A scrub is reset-and-replay. Seeking twice to the same tick has to draw
   *  the same marks, or the one property the studio's scrub exists for is
   *  gone — and the jitter seed is what decides that. */
  it('replays a scrub identically', () => {
    // ONE instance, reset between passes — which is what a scrub is. A fresh
    // instance per pass would pass this whether or not `reset` puts the jitter
    // back, because the field initialiser already does.
    const scene = new THREE.Scene()
    const sl = new SpeedLines(scene, views)
    const pos = meshOf(scene)!.geometry.getAttribute('position').array as Float32Array
    const pass = (): number[] => {
      sl.reset()
      for (let i = 0; i < 40; i++) {
        sl.frame(fakeWorld('pawn', [0, 0, i / 10], [0, 0, i / 10]), 1 / 60, 1, new THREE.Vector3())
      }
      return Array.from(pos)
    }
    const first = pass()
    expect(first.some((n) => n !== 0), 'the pass drew something to compare').toBe(true)
    expect(pass(), 'the same seek draws the same marks').toEqual(first)
  })

  /** The stage switches scenario by disposing and booting into the SAME scene.
   *  This mesh sets `frustumCulled = false`, so a leaked one is not even
   *  skipped — it draws its last frame's marks over the new world forever. */
  it('takes its mesh out of the scene when disposed', () => {
    const scene = new THREE.Scene()
    const sl = new SpeedLines(scene, views)
    expect(meshOf(scene)).not.toBeNull()
    sl.dispose()
    expect(meshOf(scene), 'nothing left behind').toBeNull()
  })
})

describe('the wake', () => {
  const wakeViews = (extra: Record<string, unknown> = {}) =>
    ({
      pawn: {
        speedLines: {
          ink: { color: 0xffffff, rim: 0, alpha: 0.5 },
          rate: 12,
          wake: { gate: 8, full: 14, count: 4, spread: 0.8, length: 1.5, width: 0.01, life: 0.15 },
          ...extra,
        },
      },
    }) as unknown as Views

  /** Run `frames` at 60 Hz with the body travelling +x at `speed`. */
  const run = (sl: SpeedLines, speed: number, frames: number, flags = 0): void => {
    for (let i = 0; i < frames; i++) {
      const x = (speed * i) / 60
      const w = fakeWorld('pawn', [x, 0, 0], [x, 0, 0]) as unknown as {
        entities: Map<number, { animFlags: number }>
      }
      w.entities.get(1)!.animFlags = flags
      sl.frame(w as never, 1 / 60, 1, new THREE.Vector3())
    }
  }

  it('stays silent below the gate — a walk leaves no mark', () => {
    const sl = new SpeedLines(new THREE.Scene(), wakeViews())
    run(sl, 5, 60)
    expect(sl.laid).toBe(0)
  })

  it('draws above it, and on the cel step rather than every frame', () => {
    const sl = new SpeedLines(new THREE.Scene(), wakeViews())
    run(sl, 12, 60) // one second at 12 Hz → about twelve steps
    expect(sl.laid).toBeGreaterThan(0)
    // Four strokes a step at most, and at 60 fps a 12 Hz clock steps 12 times.
    // Anything near 60 × 4 would mean the step is not gating emission at all.
    expect(sl.laid).toBeLessThanOrEqual(13 * 4)
  })

  /** The times NOT to draw are as much of the design as the times to. */
  it('goes quiet under the mask, and comes straight back', () => {
    const AIM = 1 << 2
    const quiet = new SpeedLines(new THREE.Scene(), wakeViews({ quiet: AIM }))
    run(quiet, 12, 60, AIM)
    expect(quiet.laid).toBe(0)
    const loud = new SpeedLines(new THREE.Scene(), wakeViews({ quiet: AIM }))
    run(loud, 12, 60, 0)
    expect(loud.laid).toBeGreaterThan(0)
  })
})
