import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { attribute, cameraPosition, cameraViewMatrix, mix, oneMinus, positionGeometry, smoothstep, step, uniform, vec4 } from 'three/tsl'
import type { EntityInst, SimWorld } from '@schizo/engine'
import type { BurstStrokes, SpeedLinesSpec, StrokeInk, StrokeMoment, StrokeTaper, Views } from '../def'
import { colorToLinear, softParticleFade } from './puff'
import { readSettingIndex } from '../ui/hud'

/**
 * SPEED LINES (ADR 0115) — the drawn marks a fast body leaves behind.
 *
 * One primitive, three uses. A STROKE is a stamped, camera-facing, tapered
 * ribbon with a life; `content` decides whether a given stroke is a limb's arc
 * (動線), the air a body pushed (流線) or the punctuation on one moment
 * (集中線). The mechanism never learns those words — it draws strokes.
 *
 * ── WHAT MAKES IT READ AS DRAWN, IN ORDER OF HOW MUCH IT MATTERS ──
 *
 * Every one of these was arrived at from the craft rather than from the
 * graphics, and the first two are worth more than the other five together.
 *
 *  1. **A STROKE IS A STAMP, NOT A FOLLOWER.** This is the whole difference
 *     between an anime smear and a CG trail, and it is one line of code. A
 *     trail renderer keeps its tail attached to the moving thing, so the ribbon
 *     wobbles and slides and reads as jelly. A cel's speed line is INK ON THE
 *     PLATE: it is laid down once, it does not move again, and the character
 *     runs out from under it. Nothing here is re-positioned after birth.
 *  2. **THE CEL STEP.** Strokes are born on a quantised clock (`rate`, ~12 Hz)
 *     and their fade steps down in whole levels (`ink.steps`), so a mark is
 *     there, then fainter, then gone. A smoothly interpolated alpha is the
 *     loudest possible tell that a computer drew it — the same reason Arc
 *     System Works animate character rigs at 15 fps inside a 60 fps game.
 *     Every family on one body steps TOGETHER, because a hand-drawn frame
 *     carries all of its marks at once.
 *  3. **THE WIDTH IS A CURVE.** A constant-width line is wire. `StrokeTaper`
 *     is the vocabulary; the width is written per sample, so the profile costs
 *     nothing at draw time.
 *  4. **TWO VALUES, NOT ONE.** A bright core inside a darker rim survives any
 *     background. Single-colour ink is at the mercy of the sky.
 *  5. **THE GAP.** A motion line does not touch the thing it belongs to
 *     (`LimbStrokes.gap`). Welded to the hand it reads as a growth.
 *  6. **THE ARC, NOT THE VECTOR.** A limb swings; the mark follows the swing.
 *     `LimbStrokes.travel` is how much of the body's own displacement is kept
 *     on top of that — at 1 every limb becomes the same horizontal streak.
 *  7. **RESTRAINT.** Short lives, low counts, hard gates. The effect must be
 *     OFF most of the time or the eye stops seeing it inside a second.
 *
 * ── WHAT IT IS NOT ──
 *
 * There is no screen-space focus-line vignette here, and that is a decision
 * rather than an omission (ADR 0115). A vignette is anchored to the LENS; the
 * ask was for marks that come off the character and show what the character
 * did. The burst family does the 集中線 job in world space, where it stays
 * pinned to the body it belongs to and survives the camera moving.
 *
 * ── COST ──
 *
 * One draw call, one mesh, no render target, no readback. The geometry is
 * fixed at build; a stamp writes ~16 vertices' worth of attributes and nothing
 * is touched again until the slot is reused. The vertex shader does the
 * billboarding, so a moving camera costs zero CPU. Per body per frame the CPU
 * cost is one ring push per tracked bone.
 *
 * And on the GPU, a dead slot costs a vertex and no fragments: the whole
 * buffer is always submitted (there is no compaction — that is what makes a
 * stamp free), so the life gate is applied to the POSITION and a stroke past
 * its life collapses to a degenerate point. `STROKE_CAP` is therefore a
 * ceiling on what is drawn, not a floor under what is paid for.
 */

// ---------------------------------------------------------------------------
// The shape of a stroke
// ---------------------------------------------------------------------------

/**
 * Samples along one stroke's centreline. Eight is the number where a swung
 * arc stops showing its corners; at four a hand's sweep reads as a bent stick,
 * and past twelve nothing changes but the buffer.
 */
export const SAMPLES = 8

/** Concurrent strokes across the whole world. A sprinting pawn with all three
 *  families live spends about 20; the rest is headroom for a crowd. */
const STROKE_CAP = 256

/**
 * Timestamped points kept per tracked point.
 *
 * Sized off the LONGEST window anything asks for, which is not a limb's
 * `span` (a tenth of a second) but the wake's acceleration read: two
 * back-to-back `WAKE_WIN` windows, 0.28 s. At 120 Hz that is 34 samples, so 40
 * leaves a margin and costs 480 bytes a ring. Undersize it and the surge
 * silently stops firing on exactly the machines that render fastest.
 */
const HIST = 40

/** The window the wake measures its speed over. Long enough to be a speed
 *  rather than a frame's jitter, short enough that a launch is still inside
 *  it when the marks are laid. */
const WAKE_WIN = 0.14

/** Intermediate points a ring is resampled to before the arclength pass. More
 *  than SAMPLES so the arclength measure has something to measure. */
const DENSE = 16

/** What `ink.steps: 0` is written into the buffer as. Visually continuous, and
 *  it keeps the shader free of a branch it would run per fragment. */
const CONTINUOUS_STEPS = 64

/** Metres over which a stroke melts into the geometry behind it, so a mark
 *  laid across a wall does not show the hard line where the ribbon meets it. */
const SOFT_FADE_M = 0.3

/**
 * Alpha below which a fragment is DISCARDED (ADR 0041). The ribbon carries no
 * normal attribute, so on the AO tiers its transparent edges would otherwise
 * overwrite the normal buffer and GTAO would paint a dark band along every
 * stroke.
 */
const ALPHA_CUTOFF = 0.02

/** Metres of arc below which a stroke is not worth drawing — under this it is
 *  a dot, and a dot at these opacities is noise. */
const MIN_ARC = 0.05

/**
 * The narrowest a stroke may DRAW, in pixels, however far away it is.
 *
 * Not an optimisation — the thing that makes the effect exist at distance.
 * The first cut authored the wake at 8 mm of half-width and multiplied it by
 * the gain, and the live buffer at a sprint six metres from the lens held
 * strokes 1.1 to 4.6 mm ACROSS: a quarter of a pixel to one pixel. On screen
 * that is not a thin line, it is a row of grey specks that crawl as the camera
 * moves, and no amount of tuning the metre value fixes it, because the metre
 * value is not what the eye is reading.
 *
 * So the same trade `dust.view.ts` makes for its motes (`MIN_PX`, with the
 * measurement): hold the width at this floor and pay for it in ALPHA, so a
 * stroke that has shrunk past legibility fades out instead of turning into
 * aliasing. Linear rather than dust's squared compensation, because a stroke
 * held wider covers proportionally more screen along ONE axis, not two.
 *
 * It floors LIVE strokes only. A floor held under a dead one is a bill with
 * nothing on the other side of it, which is why the life gate had to move to
 * the vertex stage — see `positionNode`.
 */
const MIN_PX = 2.2

/**
 * The rim's width in PIXELS, on each edge — one pen width, the way an inker
 * would draw an outline.
 *
 * Constant in screen space rather than a fraction of the mark, because a
 * fraction is invisible on anything the size these marks actually are (see the
 * note in the fragment graph). 1.2 is the smallest that survives being
 * antialiased against a bright sky and still leaves a core inside a mark only
 * `MIN_PX` wide, where `StrokeInk.core` takes over as the floor.
 */
const RIM_PX = 1.2

/**
 * How much of a mark's WIDTH and OPACITY the gain is allowed to take.
 *
 * The gain scales four things at once — how many marks, how long, how wide,
 * how opaque — and multiplying all four is what made a half-strength sprint
 * read as no sprint at all: 0.5 × 0.5 × 0.5 is an eighth of a mark.
 *
 * An inker does not draw a line at thirty per cent width. They draw FEWER
 * lines. So count keeps the whole range and these two get a floor: every mark
 * that is drawn at all is drawn at a weight worth reading, and the gain says
 * how many there are and how far they run.
 */
const WEIGHT_FLOOR = 0.55

/** `floor + (1 − floor) × gain` — see {@link WEIGHT_FLOOR}. */
const weight = (gain: number): number => WEIGHT_FLOOR + (1 - WEIGHT_FLOOR) * Math.min(1, gain)

/**
 * The acceleration (m/s²) at which `WakeStrokes.surge` is fully spent.
 *
 * 22 is a little over twice gravity: a sprint launch, a jetpack cutting in, a
 * fall that has just started. Under it the surge scales in; over it the wake
 * would only get denser, and there is nothing above this the player will ever
 * survive to look at.
 */
const SURGE_FULL = 22

/**
 * Update ranges allowed to pile up on one attribute before the whole buffer is
 * uploaded instead. See the note in `stamp`.
 */
const RANGE_CAP = 48

/** The jitter's starting point. Named so `reset()` can put it back — a scrub
 *  that draws different marks on the second visit to the same tick is not a
 *  scrub. */
const SEED = 0x5eed

/** Sine bow across a straight stroke, as a fraction of its length. A ruled
 *  line is the other way a mark gives itself away; this is small enough to
 *  read as a hand rather than as a curve. */
const BOW = 0.035

// ---------------------------------------------------------------------------
// The player's row
// ---------------------------------------------------------------------------

/** Settings key for the Speed Lines row. Bare — `writeSetting` namespaces it.
 *  Framework-owned and POLLED, the `AVATARS_SETTING_KEY` pattern: the row's
 *  `onSelect` does no work and a pick lands on the next frame. */
export const SPEEDLINES_SETTING_KEY = 'gfx.speedlines'

/**
 * What each rung multiplies count, width and opacity by.
 *
 * Stylisation is a taste, not a performance tier — this row exists because a
 * player who does not want anime marks on their screen must be able to say so,
 * not because the effect is expensive (it is one draw call). Hence a scale
 * rather than an on/off: `Subtle` is for someone who wants the read without
 * the statement.
 */
export const SPEEDLINE_SCALES = [0, 0.55, 1, 1.5] as const

/** Default rung — `Full`, the tuned look. A stylisation shipped at half
 *  strength is a stylisation nobody has seen. */
export const SPEEDLINE_DEFAULT_INDEX = 2

/** The live scale, polled. Module-private: content declares the row, the
 *  framework reads it. */
function speedLineScale(): number {
  return SPEEDLINE_SCALES[readSettingIndex(SPEEDLINES_SETTING_KEY, SPEEDLINE_SCALES.length, SPEEDLINE_DEFAULT_INDEX)]
}

// ---------------------------------------------------------------------------
// Pure geometry — everything below runs headless and is pinned by tests
// ---------------------------------------------------------------------------

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)
const smooth01 = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

/**
 * The half-width profile, tail (u = 0) to head (u = 1), normalised to 1 at the
 * fat point.
 *
 * Written as expressions rather than sampled from a table because each one is
 * a statement about what kind of mark this is, and a table of magic numbers
 * would hide that. See {@link StrokeTaper} for what each name means.
 */
export function taperAt(taper: StrokeTaper, u: number): number {
  const t = clamp01(u)
  switch (taper) {
    // Hairline tail into a blunt head: rises steeply, then plateaus.
    case 'comet':
      return Math.pow(t, 0.55)
    // Laid down and lifted — fat shoulders, points at both tips. The exponent
    // under 1 is what gives it shoulders rather than a lens shape.
    case 'brush':
      return Math.pow(Math.sin(Math.PI * t), 0.62)
    // The mirror of comet: thickest where the motion BEGAN, drawn to a point.
    case 'wedge':
      return Math.pow(1 - t, 0.55)
    // Even, with just enough tip to stop it reading as a cut-off bar.
    case 'hair':
      return Math.min(1, Math.sin(Math.PI * t) * 3.2)
  }
}

/**
 * How hard this family should draw at `speed`, 0..1.
 *
 * SMOOTHSTEPPED, deliberately, even though everything else about the effect is
 * quantised. The quantisation belongs to the mark's LIFE, where it reads as a
 * cel; on the gate it would read as marks flickering on and off as the player
 * accelerates through a threshold, which reads as a bug.
 */
export function strokeGain(speed: number, gate: number, full: number): number {
  if (speed <= gate) return 0
  if (full <= gate) return 1
  return smooth01((speed - gate) / (full - gate))
}

/** Catmull-Rom on one axis — the interpolation a resampled path needs so a
 *  swung arc stays an arc between the frames that recorded it. */
const crom = (p0: number, p1: number, p2: number, p3: number, t: number): number => {
  const t2 = t * t
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t2 * t)
}

/**
 * Resample a ring of timestamped points into `out`, OLDEST FIRST, uniform in
 * time over the last `span` seconds ending at `now`.
 *
 * `head` is one past the newest entry (the ring's write cursor) and `count` is
 * how many entries are valid, both modulo `cap`. Returns false when the ring
 * cannot cover the span — too few frames, or a body that has just spawned —
 * and leaves `out` untouched, which is what keeps a first frame from stamping
 * a stroke through the origin.
 */
export function resampleRing(
  pts: Float32Array,
  ts: Float32Array,
  head: number,
  count: number,
  cap: number,
  now: number,
  span: number,
  out: Float32Array,
  samples: number,
): boolean {
  if (count < 3 || span <= 0) return false
  // k = 0 is the OLDEST valid entry. `+ cap` because `head - count` is
  // negative until the ring has wrapped once — and while it is, the two
  // expressions agree, which is exactly why an off-by-a-lap here survives
  // every test that only ever runs a full ring.
  const idx = (k: number): number => (head - count + k + cap) % cap
  const oldest = ts[idx(0)]
  const start = Math.max(oldest, now - span)
  if (now - start < span * 0.35) return false // not enough history yet to be honest about the arc
  for (let s = 0; s < samples; s++) {
    const want = start + ((now - start) * s) / (samples - 1)
    // Walk to the pair straddling `want`. Linear rather than binary: `count`
    // is twenty and this runs per stroke, not per sample of a long curve.
    let j = 0
    while (j < count - 2 && ts[idx(j + 1)] < want) j++
    const t1 = ts[idx(j)]
    const t2 = ts[idx(j + 1)]
    const f = t2 > t1 ? clamp01((want - t1) / (t2 - t1)) : 0
    const i0 = idx(Math.max(0, j - 1))
    const i1 = idx(j)
    const i2 = idx(j + 1)
    const i3 = idx(Math.min(count - 1, j + 2))
    for (let a = 0; a < 3; a++) {
      out[s * 3 + a] = crom(pts[i0 * 3 + a], pts[i1 * 3 + a], pts[i2 * 3 + a], pts[i3 * 3 + a], f)
    }
  }
  return true
}

/**
 * Re-space a polyline so its points are uniform in ARCLENGTH, and pull the
 * head back by `trim` metres (negative pushes it past the end, along the last
 * tangent — the overshoot an inker uses to lead a pose).
 *
 * Uniform in arclength rather than in time because the taper is a function of
 * position ALONG the mark: time-uniform samples bunch wherever the limb slowed,
 * so the fat point of a brush stroke lands wherever the animation happened to
 * hesitate. Returns the drawn length in metres — 0 when there is nothing left
 * after the trim.
 */
export function arcTrim(src: Float32Array, n: number, out: Float32Array, m: number, trim: number): number {
  const seg = new Float32Array(n) // cumulative length at each source point
  let total = 0
  for (let i = 1; i < n; i++) {
    total += Math.hypot(src[i * 3] - src[i * 3 - 3], src[i * 3 + 1] - src[i * 3 - 2], src[i * 3 + 2] - src[i * 3 - 1])
    seg[i] = total
  }
  if (total <= 1e-5) return 0
  const want = total - trim
  if (want <= MIN_ARC) return 0
  // The tangent at the head, for the overshoot case.
  const tx = (src[(n - 1) * 3] - src[(n - 2) * 3]) / Math.max(1e-6, seg[n - 1] - seg[n - 2])
  const ty = (src[(n - 1) * 3 + 1] - src[(n - 2) * 3 + 1]) / Math.max(1e-6, seg[n - 1] - seg[n - 2])
  const tz = (src[(n - 1) * 3 + 2] - src[(n - 2) * 3 + 2]) / Math.max(1e-6, seg[n - 1] - seg[n - 2])
  for (let s = 0; s < m; s++) {
    const d = (want * s) / (m - 1)
    if (d >= total) {
      const over = d - total
      out[s * 3] = src[(n - 1) * 3] + tx * over
      out[s * 3 + 1] = src[(n - 1) * 3 + 1] + ty * over
      out[s * 3 + 2] = src[(n - 1) * 3 + 2] + tz * over
      continue
    }
    let j = 0
    while (j < n - 2 && seg[j + 1] < d) j++
    const f = seg[j + 1] > seg[j] ? (d - seg[j]) / (seg[j + 1] - seg[j]) : 0
    for (let a = 0; a < 3; a++) out[s * 3 + a] = src[j * 3 + a] + (src[(j + 1) * 3 + a] - src[j * 3 + a]) * f
  }
  return want
}

// ---------------------------------------------------------------------------
// Per-body memory
// ---------------------------------------------------------------------------

/** One tracked body's rings and edges. Allocated once per entity, never per
 *  frame — this runs for every drawn character every rAF. */
interface Tracker {
  /** Ring of the body centre, and the clock each sample was taken at. Shared
   *  by every bone, because they are captured in the same pass. */
  body: Float32Array
  ts: Float32Array
  /**
   * The tracked bones and their rings, indexed together and NOT a Map.
   *
   * `for (const [name, ring] of map)` allocates an entry array per bone per
   * frame, and the capture loop below it is the one path that runs for every
   * drawn body on every rAF. Two parallel arrays iterate by index and allocate
   * nothing; the list is fixed at the tracker's birth, so there is no lookup
   * to lose either.
   */
  boneNames: readonly string[]
  boneRings: Float32Array[]
  head: number
  count: number
  /** Emission phase, 0..1 of a cel step. */
  phase: number
  /** Edges: what the rig said last frame. */
  lastState: number
  lastAir: boolean
  lastSkid: number
  lastPivot: number
  /** How fast the body was DESCENDING (m/s, positive down) just before the
   *  feet came down — the weight a landing's punctuation is scaled by. */
  fallVy: number
  /**
   * Moments seen since the last cel step, waiting for one.
   *
   * They have to be QUEUED, and finding out why cost a jump. Edges are read
   * every frame and marks are laid on the step, so at 12 Hz against 60 fps
   * four frames in five see the edge on a frame that lays nothing — and by the
   * next frame `lastState`/`lastAir` have moved on and the edge is simply
   * gone. `jump arc` produced two strokes in five seconds: the take-off fired
   * on a step by luck twice and was dropped every other time.
   */
  pending: Array<{ moment: StrokeMoment; sev: number }>
  /** Frame stamp for the drop sweep. */
  seen: number
}

/** The rig's beats, as this system needs them — the shape `RigRenderer.beatsOf`
 *  returns, narrowed to what a mark is hung on. Injected rather than imported
 *  so the system stays testable with no rig at all. */
export interface StrokeBeats {
  state: number
  prevState: number
  stateT: number
  skidT: number
  skidSev: number
  pivotT: number
  pivotSev: number
  /** Feet off the ground. The rig's own flag — see `RigRenderer.beatsOf`. */
  air: boolean
}

/**
 * The descent band (m/s, positive down) a landing's weight is read against —
 * and deliberately NOT the rig's `SOFT_VY`/`HARD_VY`, which are tuned for how
 * far the absorb pose FOLDS. A mark answers a different question: 1.5 m/s is
 * the slowest touchdown worth punctuating at all and 10 is a drop nobody
 * walks away from casually.
 */
const LAND_SOFT = 1.5
const LAND_HARD = 10
/** …and the weight even the gentlest touchdown gets. A jump that marks the
 *  push-off and nothing on the way down reads as an effect that broke. */
const LAND_FLOOR = 0.3

/** `AnimState.WIND` — the grounded wind-up whose END is the push-off (ADR
 *  0083). Spelled as a constant rather than imported so this module keeps its
 *  one engine import to types. */
const STATE_WIND = 8
/** `AnimState.WALLRUN` / `WALLCLIMB` — leaving either is the wall moment. */
const STATE_WALLRUN = 4
const STATE_WALLCLIMB = 10

// ---------------------------------------------------------------------------
// The draw
// ---------------------------------------------------------------------------

export class SpeedLines {
  /** THE clock every stroke's life is measured against — one uniform, so no
   *  two strokes can disagree about what time it is. */
  private uTime = uniform(0)
  /** Pixels per metre at one metre of depth — the drawing buffer's height and
   *  the vertical FOV, both of which move under the player. Two lines of
   *  arithmetic on a camera the caller already holds, so a uniform rather than
   *  pulled out of the projection matrix in TSL (`dust.view.ts`'s reasoning). */
  private uPx = uniform(600)
  private time = 0

  private geo: THREE.BufferGeometry
  private aPos: THREE.BufferAttribute
  private aTan: THREE.BufferAttribute
  private aEdge: THREE.BufferAttribute // side, halfWidth, u
  private aClock: THREE.BufferAttribute // birth, life, steps, erase
  private aInk: THREE.BufferAttribute // core rgb (linear), alpha
  private aRim: THREE.BufferAttribute // rim rgb (linear), core fraction
  private head = 0

  /** The attributes a stamp touches, paired with their item size — hoisted
   *  because `stamp` runs per MARK and rebuilding this array there was one
   *  more allocation in a path that is not allowed any. */
  private attrs: ReadonlyArray<readonly [THREE.BufferAttribute, number]>
  private mesh: THREE.Mesh
  private trackers = new Map<number, Tracker>()
  private frameNo = 0
  /** Strokes laid since construction — monotonic, unlike the ring head, which
   *  wraps at `STROKE_CAP` and used to be what this reported. */
  private everLaid = 0

  /**
   * Where a bone is DRAWN, injected by the app (`RigRenderer.drawnBonePos`).
   *
   * The DRAWN position, not the prim one: with a VRM bound the visible hand is
   * not where the prim bone is, and a mark that leaves the wrong hand is worse
   * than no mark. Unset (tests, a rig-less app) and the limb family simply
   * draws nothing, which is the honest failure — there is no body-anchored
   * fallback that would be an arc.
   */
  bones: ((entityId: number, bone: string, out: THREE.Vector3) => boolean) | null = null

  /** The rig's beats, injected the same way. Unset, the burst family is
   *  silent and the other two are unaffected. */
  beats: ((entityId: number) => StrokeBeats | null) | null = null

  // Scratch — nothing in the frame path allocates.
  private dense = new Float32Array(DENSE * 3)
  private denseBody = new Float32Array(DENSE * 3)
  private path = new Float32Array(SAMPLES * 3)
  private vBone = new THREE.Vector3()
  /**
   * The body's interpolated centre this frame — its OWN scratch, and it has to
   * be.
   *
   * It used to be `vA`, which the families then reuse as working space, and
   * `stampBurst`'s first line is `vA.subVectors(centre, cam).normalize()`
   * with `centre` aliasing `vA` — so every ray was laid about a UNIT VECTOR
   * from the world origin instead of about the body. Invisible in the one
   * scenario it was looked at in (`hard land` touches down within a metre of
   * the origin, so the wrong answer and the right one overlapped), and
   * `speedline-moments.test.ts` counted strokes rather than placing them, so
   * nothing failed. It is pinned now.
   */
  private vCentre = new THREE.Vector3()
  private vA = new THREE.Vector3()
  private vB = new THREE.Vector3()
  private vC = new THREE.Vector3()

  /** Deterministic per-stamp jitter. Seeded and advanced by hand rather than
   *  `Math.random` so a recorded session redraws the same marks — this is
   *  render-only, but "why do the lines look different this run" is a question
   *  nobody should have to answer while tuning. */
  private seed = SEED

  constructor(
    scene: THREE.Scene,
    private views: Views,
  ) {
    const verts = STROKE_CAP * SAMPLES * 2
    this.geo = new THREE.BufferGeometry()
    this.aPos = new THREE.BufferAttribute(new Float32Array(verts * 3), 3)
    this.aTan = new THREE.BufferAttribute(new Float32Array(verts * 3), 3)
    this.aEdge = new THREE.BufferAttribute(new Float32Array(verts * 3), 3)
    this.aClock = new THREE.BufferAttribute(new Float32Array(verts * 4), 4)
    this.aInk = new THREE.BufferAttribute(new Float32Array(verts * 4), 4)
    this.aRim = new THREE.BufferAttribute(new Float32Array(verts * 4), 4)
    for (const a of [this.aPos, this.aTan, this.aEdge, this.aClock, this.aInk, this.aRim]) {
      a.setUsage(THREE.DynamicDrawUsage)
    }
    this.geo.setAttribute('position', this.aPos)
    this.geo.setAttribute('aTan', this.aTan)
    this.geo.setAttribute('aEdge', this.aEdge)
    this.geo.setAttribute('aClock', this.aClock)
    this.geo.setAttribute('aInk', this.aInk)
    this.geo.setAttribute('aRim', this.aRim)
    // The index pattern never changes — every stroke is the same strip — so it
    // is built once and uploaded once.
    const idx = new Uint32Array(STROKE_CAP * (SAMPLES - 1) * 6)
    let w = 0
    for (let s = 0; s < STROKE_CAP; s++) {
      const base = s * SAMPLES * 2
      for (let i = 0; i < SAMPLES - 1; i++) {
        const a = base + i * 2
        idx[w++] = a
        idx[w++] = a + 1
        idx[w++] = a + 2
        idx[w++] = a + 1
        idx[w++] = a + 3
        idx[w++] = a + 2
      }
    }
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1))

    const tan = attribute<'vec3'>('aTan', 'vec3')
    const edge = attribute<'vec3'>('aEdge', 'vec3')
    const clock = attribute<'vec4'>('aClock', 'vec4')
    const ink = attribute<'vec4'>('aInk', 'vec4')
    const rim = attribute<'vec4'>('aRim', 'vec4')

    // --- WHERE THE VERTEX GOES. The centreline is baked; the ribbon's width
    //     axis is rebuilt against the live camera every frame, which is what
    //     lets a stamped mark stay face-on for free while the camera swings.
    const eye = cameraPosition.sub(positionGeometry).normalize()
    const raw = tan.cross(eye)
    // |unit × unit| is sin of the angle between them, so this doubles as the
    // EDGE-ON fade below: a ribbon whose tangent points at the lens has no
    // width to show and should vanish rather than flicker as a sliver.
    const sinT = raw.length()
    const axis = raw.div(sinT.max(1e-3))
    // --- THE PIXEL FLOOR (see MIN_PX). Below it a stroke stops being a line
    //     and starts being aliasing, so the width is held and the alpha pays.
    const viewZ = cameraViewMatrix.mul(vec4(positionGeometry, 1)).z.negate().max(0.001)
    const wantPx = edge.y.mul(this.uPx).div(viewZ)
    const drawPx = wantPx.max(MIN_PX)
    const halfW = drawPx.mul(viewZ).div(this.uPx)
    const thinFade = wantPx.div(drawPx).min(1)
    // --- THE LIFE, read by BOTH stages. `steps` is never 0 (the CPU writes
    //     CONTINUOUS_STEPS for a smooth fade), so the quantisation costs a
    //     floor and no branch. `alive` is up here rather than down with the
    //     rest of the fade because the VERTEX stage needs it: see the collapse
    //     under `positionNode`.
    const t = this.uTime.sub(clock.x).max(0)
    const alive = oneMinus(step(clock.y, t)) // a zeroed slot has life 0 → born dead
    const mat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      // A stroke laid across the world is seen from either face, and the
      // cross-product above flips winding as the camera crosses its plane.
      side: THREE.DoubleSide,
      // The ink is a VALUE on the plate, not a light source. Additive would
      // make every overlap brighter than the last and turn a cluster of marks
      // into a white blob — the same trap `flame.view.ts` documents.
      //
      // No `toneMapped: false`, which the first cut carried: on this renderer
      // the flag is inert — `toneMapped` appears nowhere in three's node path,
      // only in its WebGL helpers — and even if it worked it would be wrong.
      // The scene pass renders linear and `content/world/post.view.ts` calls
      // `renderOutput` for everything at once, so a material that opted out
      // would be the only thing in the world not sitting in the same exposure
      // as the world. It is the only material in the kit that ever set it.
      blending: THREE.NormalBlending,
    })
    mat.alphaTest = ALPHA_CUTOFF // ADR 0041
    // --- WHERE THE VERTEX GOES, and — `.mul(alive)` — WHETHER IT GOES AT ALL.
    //
    // A dead slot keeps its baked centreline and the buffer is always drawn
    // whole (no compaction — that is what makes a stamp free), so gated in the
    // alpha alone, a stroke from a fight that ended twenty seconds ago still
    // rasterizes seven quads and runs the whole fragment graph — brush, rim,
    // erase sweep, `softParticleFade`'s depth sample — to be discarded at the
    // end. MIN_PX makes it worse: the floor holds a dead stroke's drawn width
    // open, so distance never shrinks the bill.
    //
    // Multiplied by `alive`, all 16 of a dead stroke's vertices land on the
    // origin, its triangles are degenerate and no fragment is emitted. `alive`
    // is exactly 1 while a stroke lives, so a live one — MIN_PX floor, taper,
    // billboard and all — is bit-for-bit what it was.
    mat.positionNode = positionGeometry.add(axis.mul(edge.x.mul(halfW))).mul(alive)

    const k = t.div(clock.y.max(1e-3)).min(1)
    const kq = k.mul(clock.z).floor().div(clock.z)
    const fade = oneMinus(kq)
    // --- THE ERASE SWEEP: the tail is consumed first, so the mark retracts
    //     toward where the limb went instead of dissolving where it lies.
    const cut = kq.mul(clock.w)
    const along = smoothstep(cut, cut.add(0.14), edge.z)

    // --- ACROSS the ribbon, IN PIXELS. The rim is the whole reason the ink has
    //     two values, and as a FRACTION of the half-width it was never
    //     actually drawn: with the core ending at 0.52 and the brush's alpha
    //     already falling from 0.66, the band where the rim is both its own
    //     colour and fully opaque was 14 % of a half-width — and a limb mark
    //     six metres out is 2.6 px of half-width, so the rim was 0.4 of a
    //     pixel. Visible in a zoom as a dark line on one edge and nothing on
    //     the other, which is what a sub-pixel feature looks like.
    //
    //     An inker does not scale the outline with the stroke; it is one pen
    //     width whatever the mark. So the rim is a constant RIM_PX inside the
    //     edge, the core is whatever is left, and the authored `ink.core` is
    //     the FLOOR that keeps a thin mark from going all rim.
    const acrossPx = edge.x.abs().mul(drawPx)
    const coreEdge = drawPx.sub(RIM_PX).max(drawPx.mul(rim.w))
    const core = oneMinus(smoothstep(coreEdge.sub(0.7), coreEdge.add(0.3), acrossPx))
    // …and just under a pixel of edge, so the outline antialiases instead of
    // stair-stepping. In pixels for the same reason as the rim.
    const brush = oneMinus(smoothstep(drawPx.sub(0.9), drawPx, acrossPx))

    mat.colorNode = mix(rim.xyz, ink.xyz, core)
    mat.opacityNode = ink.w
      .mul(brush)
      .mul(along)
      .mul(fade)
      .mul(alive)
      .mul(smoothstep(0.1, 0.32, sinT))
      .mul(thinFade)
      .mul(softParticleFade(SOFT_FADE_M))

    this.attrs = [
      [this.aPos, 3],
      [this.aTan, 3],
      [this.aEdge, 3],
      [this.aClock, 4],
      [this.aInk, 4],
      [this.aRim, 4],
    ] as const
    const mesh = new THREE.Mesh(this.geo, mat)
    this.mesh = mesh
    mesh.name = 'speed-lines'
    // The strokes live in world space with an identity matrix, so nothing
    // about the object's bounds says anything true about where they are.
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    // After the opaque world and the other transparents: a mark is the last
    // thing laid on the plate. Nothing else in the kit sets an order, so any
    // positive value does this; the number is a placeholder for the day one
    // does, not a position in a scheme. Occlusion is still the depth test's —
    // this only decides who blends over whom where both are in front.
    mesh.renderOrder = 3
    scene.add(mesh)
  }

  /**
   * Fill `vB`/`vC` with an orthonormal pair perpendicular to `vA` (which must
   * already be unit).
   *
   * The wake scatters its marks across the travel axis and a burst sprays
   * across the view axis; both need the same two vectors and both had the same
   * four lines, including the same `|y| > 0.9` guard against picking a seed
   * that is parallel to the axis and cross-producting to zero.
   */
  private basisAcrossVA(): void {
    this.vB.set(0, 1, 0)
    if (Math.abs(this.vA.y) > 0.9) this.vB.set(1, 0, 0)
    this.vB.crossVectors(this.vA, this.vB).normalize()
    this.vC.crossVectors(this.vA, this.vB).normalize()
  }

  /** 0..1, advanced by hand — see `seed`. */
  private rand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0
    return this.seed / 4294967296
  }

  /** `lo`..`hi`. */
  private range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.rand()
  }

  /**
   * The frame. Runs after the rig has posed (the bones it reads are this
   * frame's) and after the camera has moved (bursts spray in the screen
   * plane, which needs to know where the lens is).
   */
  frame(world: SimWorld, dt: number, alpha: number, cam: THREE.Vector3, pxPerMetre?: number): void {
    this.time += dt
    this.uTime.value = this.time
    // The pixel floor needs to know how big a metre is. Optional so a headless
    // test and a stage with no camera of its own keep working; the default is
    // a 1080-tall buffer at the stock 58° vertical FOV.
    if (pxPerMetre !== undefined && pxPerMetre > 0) this.uPx.value = pxPerMetre
    this.frameNo++
    const scale = speedLineScale()
    for (const ent of world.entities.values()) {
      const spec = this.views[ent.defName]?.speedLines
      if (!spec) continue
      this.body(world, ent, spec, dt, alpha, cam, scale)
    }
    // Drop sweep — a tracker for a body that despawned or stopped being drawn.
    for (const [id, tr] of this.trackers) {
      if (tr.seen !== this.frameNo) this.trackers.delete(id)
    }
  }

  /** One body's capture, then its emission. */
  private body(
    world: SimWorld,
    ent: EntityInst,
    spec: SpeedLinesSpec,
    dt: number,
    alpha: number,
    cam: THREE.Vector3,
    scale: number,
  ): void {
    const hullId = ent.partIds.values().next().value as number | undefined
    const hb = hullId !== undefined ? world.bodies.get(hullId) : undefined
    if (!hb) return
    // The interpolated centre, so the rings agree with what was drawn — the
    // pools and the rig both draw at `alpha`, and a mark stamped off the tick
    // pose lags the body it came from by up to a tick.
    this.vCentre.set(
      hb.prevPos[0] + (hb.currPos[0] - hb.prevPos[0]) * alpha,
      hb.prevPos[1] + (hb.currPos[1] - hb.prevPos[1]) * alpha,
      hb.prevPos[2] + (hb.currPos[2] - hb.prevPos[2]) * alpha,
    )

    let tr = this.trackers.get(ent.id)
    if (!tr) {
      tr = {
        body: new Float32Array(HIST * 3),
        ts: new Float32Array(HIST),
        boneNames: spec.limbs?.bones ?? [],
        boneRings: (spec.limbs?.bones ?? []).map(() => new Float32Array(HIST * 3)),
        head: 0,
        count: 0,
        phase: 0,
        lastState: ent.animState,
        lastAir: false,
        lastSkid: 99,
        lastPivot: 99,
        fallVy: 0,
        pending: [],
        seen: this.frameNo,
      }
      this.trackers.set(ent.id, tr)
    }
    tr.seen = this.frameNo

    // --- CAPTURE. Always, even out of range and even at scale 0: a ring with
    //     a hole in it stamps a mark through wherever the body was standing
    //     when the player last turned the row on.
    const h = tr.head
    tr.body[h * 3] = this.vCentre.x
    tr.body[h * 3 + 1] = this.vCentre.y
    tr.body[h * 3 + 2] = this.vCentre.z
    tr.ts[h] = this.time
    for (let bi = 0; bi < tr.boneRings.length; bi++) {
      const ring = tr.boneRings[bi]!
      if (this.bones?.(ent.id, tr.boneNames[bi]!, this.vBone)) {
        ring[h * 3] = this.vBone.x
        ring[h * 3 + 1] = this.vBone.y
        ring[h * 3 + 2] = this.vBone.z
      } else {
        // No pose this frame (too far to rig, an unbound avatar's first
        // frame): hold the last sample rather than record the origin.
        const p = (h - 1 + HIST) % HIST
        ring[h * 3] = ring[p * 3]
        ring[h * 3 + 1] = ring[p * 3 + 1]
        ring[h * 3 + 2] = ring[p * 3 + 2]
      }
    }
    tr.head = (h + 1) % HIST
    if (tr.count < HIST) tr.count++

    // --- EDGES. Read every frame, so a burst is never missed to a step that
    //     happened to fall elsewhere; they are queued onto the step below.
    const beats = this.beats?.(ent.id) ?? null
    // How fast it is coming down, from the ring rather than from a velocity
    // the drawn body may not agree with. Held while AIRBORNE so the landing
    // below still has it on the frame the feet arrive, by which time the
    // descent has already been stopped by the floor.
    if (beats?.air === true && tr.count >= 2) {
      const h = (tr.head - 1 + HIST) % HIST
      const p = (tr.head - 2 + HIST) % HIST
      const gap = tr.ts[h]! - tr.ts[p]!
      if (gap > 1e-4) tr.fallVy = Math.max(0, (tr.body[p * 3 + 1]! - tr.body[h * 3 + 1]!) / gap)
    }
    this.queueMoments(tr, ent, beats)
    tr.lastState = ent.animState
    if (beats) {
      tr.lastAir = beats.air
      tr.lastSkid = beats.skidT
      tr.lastPivot = beats.pivotT
    }

    /**
     * The three ways a body draws nothing this frame — the row is Off, it is
     * doing something that must not be interrupted (`SpeedLinesSpec.quiet`),
     * or it is too far away to resolve a mark.
     *
     * All three DROP the queue, and that is the fix for a leak rather than a
     * nicety. `queueMoments` runs every frame and only a cel step drains it,
     * so a body that spends a minute out of range accumulates a minute of
     * take-offs and landings and then fires all of them on the frame it comes
     * back — and the array grows without bound in the meantime. Punctuation
     * that could not be drawn when it happened is punctuation gone.
     *
     * They are checked AFTER the capture and the edge read, which is the part
     * that must not be skipped: the ring would get a hole in it, and
     * `lastState`/`lastAir` would go stale and fire a spurious edge on resume.
     */
    const range = spec.range ?? 60
    if (
      scale <= 0 ||
      (spec.quiet !== undefined && (ent.animFlags & spec.quiet) !== 0) ||
      this.vCentre.distanceToSquared(cam) > range * range
    ) {
      tr.pending.length = 0
      return
    }

    // --- THE CEL STEP. One stamp per frame at most: a step that fell behind
    //     catches up by dropping frames, never by drawing two cels at once.
    tr.phase += dt * (spec.rate ?? 12)
    const stepping = tr.phase >= 1
    if (stepping) tr.phase = tr.phase % 1

    // A burst fires on the NEXT step rather than on the frame the edge landed.
    // Inside a twelfth of a second that is imperceptible, and it is what keeps
    // every mark on a body sharing one cel.
    if (stepping) {
      for (const m of tr.pending) {
        const burst = spec.bursts?.[m.moment]
        if (burst) this.stampBurst(spec, m.moment, burst, this.vCentre, cam, tr, m.sev * scale)
      }
      tr.pending.length = 0
      this.stampLimbs(spec, tr, scale)
      this.stampWake(spec, tr, scale)
    } else if (tr.pending.length > 0) {
      // A queued moment PULLS the next step forward rather than waiting for
      // it. Inside a twelfth of a second nobody can see the difference, and
      // punctuation that lands a fifth of a second after the impact is not
      // punctuation.
      tr.phase = 1
    }
  }

  /**
   * Read this frame's edges onto the tracker's queue. Every one of them is an
   * edge the rig already found — nothing here re-derives an event, only its
   * weight.
   */
  private queueMoments(tr: Tracker, ent: EntityInst, beats: StrokeBeats | null): void {
    const state = ent.animState
    // The push-off: the grounded wind-up ENDING is the frame the feet leave
    // (ADR 0083), and it is the only signal that separates a jump from a body
    // that simply walked off an edge.
    if (tr.lastState === STATE_WIND && state !== STATE_WIND) tr.pending.push({ moment: 'takeoff', sev: 1 })
    if (
      (tr.lastState === STATE_WALLRUN || tr.lastState === STATE_WALLCLIMB) &&
      state !== STATE_WALLRUN &&
      state !== STATE_WALLCLIMB
    ) {
      tr.pending.push({ moment: 'wall', sev: 1 })
    }
    if (!beats) return
    /**
     * THE LANDING — the airborne edge, weighed by the descent this system
     * measured itself.
     *
     * The rig's own `land` beat was the obvious source and is the wrong one:
     * its clock only resets above `SOFT_VY` (4 m/s), because the absorb POSE
     * must not fold a body that stepped off a kerb. Right for the pose, and it
     * means an ORDINARY JUMP never fires it — the `jump arc` scenario lands
     * with no beat at all. A jump that leaves a mark going up and none coming
     * down reads as broken, so the event is the rig's (feet down) and the
     * weight is the fall.
     */
    if (tr.lastAir && !beats.air) {
      const sev = Math.min(1, Math.max(0, (tr.fallVy - LAND_SOFT) / (LAND_HARD - LAND_SOFT)))
      // Floored, not gated: every touchdown gets SOME punctuation, because the
      // alternative is a jump whose landing is silent. A step off a kerb draws
      // the floor and a two-storey drop draws all of it.
      tr.pending.push({ moment: 'land', sev: LAND_FLOOR + (1 - LAND_FLOOR) * sev })
      tr.fallVy = 0
    }
    // A rig beat clock RESETS to zero on its edge and counts up after, so a
    // clock that went backwards is a fresh one. Reading the clock rather than
    // re-deriving the event is what keeps the mark on the same instant the
    // pose is reacting to.
    if (beats.skidT < tr.lastSkid && beats.skidSev > 0.05) tr.pending.push({ moment: 'skid', sev: beats.skidSev })
    if (beats.pivotT < tr.lastPivot && beats.pivotSev > 0.05) tr.pending.push({ moment: 'pivot', sev: beats.pivotSev })
  }

  // -------------------------------------------------------------------------
  // The three families
  // -------------------------------------------------------------------------

  /** 動線 — each named bone's own arc, lifted off the body's travel by
   *  `travel` and held off the bone by `gap`. */
  private stampLimbs(spec: SpeedLinesSpec, tr: Tracker, scale: number): void {
    const L = spec.limbs
    if (!L) return
    const ink = inksOf(spec).limbs
    const taper = L.taper ?? 'brush'
    // The body's own path over the same window, so the travel can be taken
    // back out of the bone's.
    if (!resampleRing(tr.body, tr.ts, tr.head, tr.count, HIST, this.time, L.span, this.denseBody, DENSE)) return
    const bx = this.denseBody[(DENSE - 1) * 3]
    const by = this.denseBody[(DENSE - 1) * 3 + 1]
    const bz = this.denseBody[(DENSE - 1) * 3 + 2]
    for (const ring of tr.boneRings) {
      if (!resampleRing(ring, tr.ts, tr.head, tr.count, HIST, this.time, L.span, this.dense, DENSE)) continue
      // How fast the bone moved IN THE BODY'S FRAME over the window — the
      // question "is the ANIMATION fast", which is not the same question as
      // "is the body fast" and is the one this family answers.
      let rel = 0
      for (let i = 1; i < DENSE; i++) {
        const dx = this.dense[i * 3] - this.dense[i * 3 - 3] - (this.denseBody[i * 3] - this.denseBody[i * 3 - 3])
        const dy = this.dense[i * 3 + 1] - this.dense[i * 3 - 2] - (this.denseBody[i * 3 + 1] - this.denseBody[i * 3 - 2])
        const dz = this.dense[i * 3 + 2] - this.dense[i * 3 - 1] - (this.denseBody[i * 3 + 2] - this.denseBody[i * 3 - 1])
        rel += Math.hypot(dx, dy, dz)
      }
      rel /= Math.max(1e-3, L.span)
      const gain = strokeGain(rel, L.gate, L.full)
      if (gain <= 0.02) continue
      // Take back the share of the body's travel the mark is not keeping.
      const w = 1 - L.travel
      for (let i = 0; i < DENSE; i++) {
        this.dense[i * 3] += w * (bx - this.denseBody[i * 3])
        this.dense[i * 3 + 1] += w * (by - this.denseBody[i * 3 + 1])
        this.dense[i * 3 + 2] += w * (bz - this.denseBody[i * 3 + 2])
      }
      // `arcTrim` is the single authority on "too short to draw" (MIN_ARC);
      // it answers 0 rather than making every caller re-apply the threshold.
      if (arcTrim(this.dense, DENSE, this.path, SAMPLES, L.gap) <= 0) continue
      // A limb mark's LENGTH is already speed-proportional by construction —
      // the path is the distance the bone actually covered in `span`, so a
      // faster hand draws a longer mark with no gain in it at all. That is
      // why the gain here only touches weight, and why it is floored: the
      // shape carries the speed, the ink only has to stay ink.
      this.stamp(
        this.path,
        L.width * weight(gain) * scale * this.range(0.8, 1.15),
        taper,
        ink,
        L.life * this.range(0.85, 1.15),
        weight(gain) * this.range(0.85, 1.1),
      )
    }
  }

  /**
   * The body's straight-line speed over the window ENDING `back` seconds ago,
   * with the travel direction left in `vA` (un-normalised) when `back` is 0.
   *
   * Two calls make an acceleration without keeping any state: the difference
   * between the last window and the one before it. State was the alternative
   * and it is worse here — a per-tracker `lastSpeed` is sampled on the CEL
   * STEP, so its dt is whatever the step happened to be, and the surge would
   * read differently at 30 and 144 fps for no reason the player could name.
   */
  private windowSpeed(tr: Tracker, back: number): number {
    if (!resampleRing(tr.body, tr.ts, tr.head, tr.count, HIST, this.time - back, WAKE_WIN, this.denseBody, DENSE)) {
      return -1
    }
    const dx = this.denseBody[(DENSE - 1) * 3] - this.denseBody[0]
    const dy = this.denseBody[(DENSE - 1) * 3 + 1] - this.denseBody[1]
    const dz = this.denseBody[(DENSE - 1) * 3 + 2] - this.denseBody[2]
    if (back === 0) this.vA.set(dx, dy, dz)
    return Math.hypot(dx, dy, dz) / WAKE_WIN
  }

  /** 流線 — straight marks in the air the body just went through. */
  private stampWake(spec: SpeedLinesSpec, tr: Tracker, scale: number): void {
    const W = spec.wake
    if (!W) return
    // The acceleration read FIRST: it walks the older half of the ring, and
    // the current window's resample below is what leaves `denseBody` holding
    // the points the marks are actually placed against.
    const surgeAmt = W.surge ?? 0
    const prev = surgeAmt > 0 ? this.windowSpeed(tr, WAKE_WIN) : -1
    const speed = this.windowSpeed(tr, 0)
    if (speed < 0) return
    // Only the POSITIVE half. Decelerating is the skid's moment and it has its
    // own device; doubling the wake into a stop would draw the air rushing
    // forward out of a body that is stopping.
    const accel = prev >= 0 ? Math.max(0, (speed - prev) / WAKE_WIN) : 0
    const surge = surgeAmt > 0 ? 1 + surgeAmt * smooth01(accel / SURGE_FULL) : 1
    const gain = Math.min(1.6, strokeGain(speed, W.gate, W.full) * surge)
    if (gain <= 0.02) return
    this.vA.normalize() // travel direction
    this.basisAcrossVA() // …and two axes across it, to scatter off the silhouette

    const ink = inksOf(spec).wake
    const taper = W.taper ?? 'comet'
    // The surge buys MARKS, not fatter marks: `gain` may pass 1, and a stroke
    // scaled past its authored width reads as the ink getting heavier rather
    // than as more of it. Density is what the eye reads as "faster".
    const draw = Math.min(1, gain)
    // …and the marks it does buy are drawn at a weight worth reading. The
    // COUNT above keeps the whole range; see WEIGHT_FLOOR for why length is
    // the only other thing the gain is allowed to scale outright.
    const w = weight(draw)
    const n = Math.max(1, Math.round(W.count * gain * scale))
    const cx = this.denseBody[(DENSE - 1) * 3]
    const cy = this.denseBody[(DENSE - 1) * 3 + 1]
    const cz = this.denseBody[(DENSE - 1) * 3 + 2]
    for (let s = 0; s < n; s++) {
      const a = this.rand() * Math.PI * 2
      // sqrt of a uniform, so the scatter is even over the DISC rather than
      // crowding the axis — which is where the body is, and where a mark
      // drawn through the silhouette reads as a scar.
      const r = W.spread * (0.45 + 0.55 * Math.sqrt(this.rand()))
      const ox = Math.cos(a) * r
      const oy = Math.sin(a) * r
      // Behind the body by a random share of the mark's own length, so the
      // heads do not line up into a comb.
      const len = W.length * (0.55 + 0.45 * draw) * this.range(0.6, 1.35)
      const back = len * this.range(0.05, 0.7)
      const hx = cx + this.vB.x * ox + this.vC.x * oy - this.vA.x * back
      const hy = cy + this.vB.y * ox + this.vC.y * oy - this.vA.y * back
      const hz = cz + this.vB.z * ox + this.vC.z * oy - this.vA.z * back
      // A shallow bow across the line: a ruled mark is the other way a stroke
      // gives itself away. Bowed along a RANDOM perpendicular rather than a
      // fixed one — with a single axis every wake in a shot bends in the same
      // plane, and from side on that plane is edge-on and the bow does not
      // exist at all, which is exactly the angle a sprint is watched from.
      const bow = len * BOW * this.range(-1, 1)
      const ba = this.rand() * Math.PI * 2
      const bx = this.vB.x * Math.cos(ba) + this.vC.x * Math.sin(ba)
      const by = this.vB.y * Math.cos(ba) + this.vC.y * Math.sin(ba)
      const bz = this.vB.z * Math.cos(ba) + this.vC.z * Math.sin(ba)
      for (let i = 0; i < SAMPLES; i++) {
        const u = i / (SAMPLES - 1)
        const d = (1 - u) * len // u = 0 is the TAIL, furthest back
        const b = Math.sin(Math.PI * u) * bow
        this.path[i * 3] = hx - this.vA.x * d + bx * b
        this.path[i * 3 + 1] = hy - this.vA.y * d + by * b
        this.path[i * 3 + 2] = hz - this.vA.z * d + bz * b
      }
      this.stamp(
        this.path,
        W.width * w * scale * this.range(0.7, 1.25),
        taper,
        ink,
        W.life * this.range(0.8, 1.2),
        w * this.range(0.7, 1.1),
      )
    }
  }

  /** 集中線 — the punctuation, radial from the body on one moment. */
  private stampBurst(
    spec: SpeedLinesSpec,
    moment: StrokeMoment,
    B: BurstStrokes,
    centre: THREE.Vector3,
    cam: THREE.Vector3,
    tr: Tracker,
    sev: number,
  ): void {
    if (sev <= 0.02) return
    const inks = inksOf(spec)
    // A burst always has an entry (`inksOf` walks the table); the fallback is
    // for a caller that fires a moment the spec does not declare.
    const ink = inks.bursts[moment] ?? inks.limbs
    const taper = B.taper ?? 'wedge'
    // The screen plane, so a radial spray reads as radial from every angle —
    // the one place this system borrows the camera's frame, and the reason it
    // still does not need a post pass.
    this.vA.subVectors(centre, cam).normalize()
    this.basisAcrossVA()
    // …and the travel axis, for the share of the spray that has a direction.
    const along = B.along ?? 0
    let tx = 0
    let ty = 1
    let tz = 0
    if (along > 0 && tr.count >= 3) {
      const h = (tr.head - 1 + HIST) % HIST
      const p = (tr.head - 3 + HIST) % HIST
      const dx = tr.body[h * 3] - tr.body[p * 3]
      const dy = tr.body[h * 3 + 1] - tr.body[p * 3 + 1]
      const dz = tr.body[h * 3 + 2] - tr.body[p * 3 + 2]
      const m = Math.hypot(dx, dy, dz)
      if (m > 1e-4) {
        tx = dx / m
        ty = dy / m
        tz = dz / m
      }
    }
    const n = Math.max(1, Math.round(B.count * sev))
    // A whole turn split evenly, then jittered — an evenly-spaced spray reads
    // as a compass rose and a purely random one clumps. Stratified is what an
    // inker's hand does.
    const step = (Math.PI * 2) / n
    for (let s = 0; s < n; s++) {
      const a = step * (s + this.range(0.15, 0.85))
      let dx = this.vB.x * Math.cos(a) + this.vC.x * Math.sin(a)
      let dy = this.vB.y * Math.cos(a) + this.vC.y * Math.sin(a)
      let dz = this.vB.z * Math.cos(a) + this.vC.z * Math.sin(a)
      if (along > 0) {
        dx += (tx - dx) * along
        dy += (ty - dy) * along
        dz += (tz - dz) * along
        const m = Math.hypot(dx, dy, dz) || 1
        dx /= m
        dy /= m
        dz /= m
      }
      const inner = B.inner * this.range(0.85, 1.3)
      const len = B.length * (0.5 + 0.5 * Math.min(1, sev)) * this.range(0.55, 1.4)
      for (let i = 0; i < SAMPLES; i++) {
        const u = i / (SAMPLES - 1)
        const d = inner + len * u
        this.path[i * 3] = centre.x + dx * d
        this.path[i * 3 + 1] = centre.y + dy * d
        this.path[i * 3 + 2] = centre.z + dz * d
      }
      this.stamp(
        this.path,
        B.width * weight(sev) * this.range(0.7, 1.3),
        taper,
        ink,
        B.life * this.range(0.8, 1.2),
        weight(sev) * this.range(0.8, 1.1),
      )
    }
  }

  // -------------------------------------------------------------------------
  // The write
  // -------------------------------------------------------------------------

  /**
   * Lay one stroke into the ring — the ONLY place vertices are written, and
   * the only place `time` is read as a birth. After this the mark never moves
   * again; that is the whole design (see the header).
   */
  private stamp(
    path: Float32Array,
    halfWidth: number,
    taper: StrokeTaper,
    ink: Ink,
    life: number,
    alphaScale: number,
  ): void {
    const slot = this.head
    this.head = (this.head + 1) % STROKE_CAP
    this.everLaid++
    const base = slot * SAMPLES * 2
    const pos = this.aPos.array as Float32Array
    const tanA = this.aTan.array as Float32Array
    const edge = this.aEdge.array as Float32Array
    const clock = this.aClock.array as Float32Array
    const inkA = this.aInk.array as Float32Array
    const rimA = this.aRim.array as Float32Array
    const alpha = ink.alpha * alphaScale
    for (let i = 0; i < SAMPLES; i++) {
      const u = i / (SAMPLES - 1)
      // The tangent is a central difference, so an interior sample's ribbon
      // aligns with the curve rather than with the segment behind it — the
      // difference between a smooth arc and a chain of flat facets.
      const a = Math.max(0, i - 1)
      const b = Math.min(SAMPLES - 1, i + 1)
      let tx = path[b * 3] - path[a * 3]
      let ty = path[b * 3 + 1] - path[a * 3 + 1]
      let tz = path[b * 3 + 2] - path[a * 3 + 2]
      const m = Math.hypot(tx, ty, tz)
      if (m > 1e-6) {
        tx /= m
        ty /= m
        tz /= m
      } else {
        tx = 0
        ty = 1
        tz = 0
      }
      const w = halfWidth * taperAt(taper, u)
      for (let side = 0; side < 2; side++) {
        const v = base + i * 2 + side
        pos[v * 3] = path[i * 3]
        pos[v * 3 + 1] = path[i * 3 + 1]
        pos[v * 3 + 2] = path[i * 3 + 2]
        tanA[v * 3] = tx
        tanA[v * 3 + 1] = ty
        tanA[v * 3 + 2] = tz
        edge[v * 3] = side === 0 ? -1 : 1
        edge[v * 3 + 1] = w
        edge[v * 3 + 2] = u
        clock[v * 4] = this.time
        clock[v * 4 + 1] = life
        clock[v * 4 + 2] = ink.steps
        clock[v * 4 + 3] = ink.erase
        inkA[v * 4] = ink.cr
        inkA[v * 4 + 1] = ink.cg
        inkA[v * 4 + 2] = ink.cb
        inkA[v * 4 + 3] = alpha
        rimA[v * 4] = ink.rr
        rimA[v * 4 + 1] = ink.rg
        rimA[v * 4 + 2] = ink.rb
        rimA[v * 4 + 3] = ink.core
      }
    }
    // Only the touched slot is re-uploaded — `updateRanges` is what keeps the
    // whole 360 KB buffer off the bus every time one mark is laid. The list is
    // built here and cleared by the renderer AFTER it uploads
    // (`WebGPUAttributeUtils`), so it only grows while nothing has drawn.
    //
    // Which is a real case: `packages/stage`'s scrub replays hundreds of ticks
    // between two draws, and every stamp adds six entries. Past RANGE_CAP the
    // per-range `writeBuffer` calls cost more than the one whole-buffer upload
    // that an EMPTY list asks three for, so the list is dropped instead.
    const n = SAMPLES * 2
    for (const [attr, itemSize] of this.attrs) {
      if (attr.updateRanges.length >= RANGE_CAP) attr.clearUpdateRanges()
      else attr.addUpdateRange(base * itemSize, n * itemSize)
      attr.needsUpdate = true
    }
  }

  /**
   * Forget every body and wipe every live mark.
   *
   * The stage's reset-and-replay scrub needs this for the same reason
   * `RigRenderer.reset` does, and there is a nice consequence: because a
   * stroke is a STAMP with a life measured on this system's own clock, a
   * replay from tick 0 lays the marks in order and the early ones expire on
   * the way past. Seeking to tick t therefore shows exactly the marks that are
   * alive at tick t, with no special case at all — the same property that
   * makes the goldens' reset-and-replay honest.
   */
  reset(): void {
    this.trackers.clear()
    ;(this.aClock.array as Float32Array).fill(0) // life 0 = born dead
    // CLEAR THE RANGES FIRST, and this is not tidiness — an empty list is how
    // three is asked for a WHOLE-buffer upload. With the stamps' ranges still
    // on it, the wipe reaches only the slots that happened to be listed, every
    // other slot keeps its old `(birth, life)` on the GPU, and `uTime` going
    // back to 0 makes `t = max(0, 0 − birth)` zero — so `alive` is 1 and every
    // dead mark in the buffer comes back at full opacity. Seen as 22 surviving
    // ranges in a test before this line existed.
    this.aClock.clearUpdateRanges()
    this.aClock.needsUpdate = true
    this.head = 0
    this.everLaid = 0
    this.time = 0
    this.uTime.value = 0
    // …and the jitter, so a scrub is repeatable. A seek is reset-and-replay,
    // and without this seeking twice to the same tick drew different marks —
    // which quietly undoes the one property the studio's scrub is FOR.
    this.seed = SEED
  }

  /**
   * Take the marks out of the scene and free the buffers.
   *
   * `packages/stage` switches scenario by disposing a stage and booting the
   * next into the SAME scene, and its own `dispose` carries the scar from the
   * last time a render object was left behind: the old pools stayed in the
   * scene frozen at their last frame, drawn over the new stage. This mesh sets
   * `frustumCulled = false`, so a leaked one is not even skipped.
   */
  dispose(): void {
    this.mesh.removeFromParent()
    this.geo.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.trackers.clear()
  }

  /** Strokes laid since construction or the last `reset` — the tuning readout,
   *  and what a test counts. NOT the ring head, which wraps at `STROKE_CAP`
   *  and made this quietly wrong for any run long enough to matter. */
  get laid(): number {
    return this.everLaid
  }

  /**
   * Lay one long-lived stroke of every taper across the camera's view — the
   * tuning loop, reached as `__schizo.speedLines.probe()`.
   *
   * It exists for the same reason `__schizo.blood.wound()` does, and the
   * reason is stated in that file: this look can only be judged live, and the
   * alternative to a console call is sprinting past a wall thirty times hoping
   * to catch a mark at the angle you wanted to see it at. Marks in play live
   * for a sixth of a second, which is correct and is useless for deciding
   * whether the rim reads against the sky.
   *
   * `life` is the one thing it lies about: the strokes hold for `hold` seconds
   * so they can be walked around and photographed. Everything else — the ink,
   * the taper, the step quantisation, the brush edge, the billboarding — is
   * exactly what the game draws.
   */
  probe(authored: StrokeInk, at: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, hold = 8): void {
    // Through the same resolver the families use, so what is on screen is the
    // ink the game would draw and not a second interpretation of the defaults.
    const ink = resolveInk(authored, undefined)
    const tapers: StrokeTaper[] = ['comet', 'brush', 'wedge', 'hair']
    tapers.forEach((taper, row) => {
      for (let i = 0; i < SAMPLES; i++) {
        const u = i / (SAMPLES - 1)
        // A shallow arc rather than a bar: a taper's shoulders and the
        // billboard's twist along a curve are both invisible on a straight
        // line, and they are most of what there is to judge.
        const bend = Math.sin(Math.PI * u) * 0.25
        this.path[i * 3] = at.x + right.x * (u - 0.5) * 1.6 + up.x * (bend + (1.5 - row) * 0.35)
        this.path[i * 3 + 1] = at.y + right.y * (u - 0.5) * 1.6 + up.y * (bend + (1.5 - row) * 0.35)
        this.path[i * 3 + 2] = at.z + right.z * (u - 0.5) * 1.6 + up.z * (bend + (1.5 - row) * 0.35)
      }
      this.stamp(this.path, 0.03, taper, ink, hold, 1)
    })
    console.log(`[schizo] speed lines: 4 tapers laid for ${hold}s — comet, brush, wedge, hair, top to bottom`)
  }

  /** Tracked bodies right now. */
  get tracked(): number {
    return this.trackers.size
  }
}

/**
 * One family's ink, resolved once: overrides folded in, colours converted to
 * linear, every default filled.
 *
 * A flat record rather than the authored `StrokeInk` because `stamp` runs per
 * MARK and the honest version of it allocated five objects each time — an
 * object spread for the override, two `THREE.Color`s and two arrays inside
 * `colorToLinear`. Small, and exactly the habit the renderer's hot paths ban.
 */
interface Ink {
  cr: number
  cg: number
  cb: number
  alpha: number
  rr: number
  rg: number
  rb: number
  core: number
  steps: number
  erase: number
}

/**
 * A spec's three inks, resolved.
 *
 * Keyed on the SPEC object, which is per def and never rebuilt, so this runs
 * once per def for the life of the app. A `WeakMap` rather than a field so a
 * def that is never spawned costs nothing and one that despawns is collectable.
 */
const inkCache = new WeakMap<SpeedLinesSpec, SpecInks>()

interface SpecInks {
  limbs: Ink
  wake: Ink
  bursts: Partial<Record<StrokeMoment, Ink>>
}

/** A family's ink over the spec's, field by field — the `flame()` shape: the
 *  defaults are the point, and an override says only what differs. The
 *  DEFAULTS for `core`/`steps`/`erase` live here and nowhere else. */
function resolveInk(base: StrokeInk, over: Partial<StrokeInk> | undefined): Ink {
  const k = over ? { ...base, ...over } : base
  const [cr, cg, cb] = colorToLinear(k.color)
  const [rr, rg, rb] = colorToLinear(k.rim)
  return {
    cr, cg, cb,
    rr, rg, rb,
    alpha: k.alpha,
    core: k.core ?? 0.5,
    // 0 means "no quantisation", which the shader would need a branch for; it
    // is written as a step count nobody can see instead.
    steps: k.steps === undefined ? 3 : k.steps > 0 ? k.steps : CONTINUOUS_STEPS,
    erase: k.erase ?? 0.7,
  }
}

/** This spec's three inks, built on first use and kept. */
function inksOf(spec: SpeedLinesSpec): SpecInks {
  let inks = inkCache.get(spec)
  if (inks) return inks
  const bursts: Partial<Record<StrokeMoment, Ink>> = {}
  for (const [moment, b] of Object.entries(spec.bursts ?? {})) {
    if (b) bursts[moment as StrokeMoment] = resolveInk(spec.ink, b.ink)
  }
  inks = {
    limbs: resolveInk(spec.ink, spec.limbs?.ink),
    wake: resolveInk(spec.ink, spec.wake?.ink),
    bursts,
  }
  inkCache.set(spec, inks)
  return inks
}
