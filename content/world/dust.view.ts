import * as THREE from 'three'
import { SpriteNodeMaterial } from 'three/webgpu'
import {
  attribute,
  cameraPosition,
  cameraViewMatrix,
  float,
  mix,
  mx_fractal_noise_vec3,
  oneMinus,
  smoothstep,
  uniform,
  varying,
  vec3,
  vec4,
} from 'three/tsl'
import { radialAlpha, softParticleFade, type View } from '@schizo/client'
import { QUALITY, QUALITY_NAMES, type Quality } from './quality.view'

/**
 * AMBIENT DUST — the motes hanging in the air, and the one particle system in
 * this game that belongs to no entity.
 *
 * ── Why it is not an emitter ──
 *
 * `packages/client/src/render/emitters.ts` is the kit's particle machinery and
 * it is very good, but it is ENTITY-ANCHORED by construction: `EmitterSync`
 * scans `world.entities`, looks each one up in `Views`, and emits at a part or
 * a wheel contact. Every particle in the game so far belongs to a thing —
 * exhaust to a tailpipe, dust to a tyre, a puff to a bullet hole.
 *
 * Ambient dust belongs to the AIR. There is no entity to hang it off, no spawn
 * event to key it to, and nothing to despawn. So it hangs off the environment's
 * `update(EnvFrame)` hook instead — the same seam `soundscape.view.ts` and
 * `volumetric.view.ts` already use for world-level systems that are not
 * entities. That keeps the whole feature inside `content/`.
 *
 * ── Why the CPU does nothing ──
 *
 * A mote's position is a pure function of (its seed, the clock, where the
 * camera is). There is no integration, no velocity to carry, no state to
 * advance — so there is nothing for a CPU particle loop to do. The whole field
 * is one draw call of instanced quads whose vertex shader computes where each
 * mote is, and the per-frame CPU cost is three uniform writes. Contrast
 * `emitters.ts`, which must integrate because ITS particles have a birth, a
 * launch velocity and a drag curve.
 *
 * ── The wrap, which is what makes it affordable ──
 *
 * Motes live on a fixed lattice, drifted by a global wind, folded modulo a box
 * that is CENTRED ON THE CAMERA. Walk anywhere and the dust is already there;
 * a mote leaving through one face is the same mote arriving through the
 * opposite one. The count is therefore constant and independent of world size,
 * there is no spawn/despawn churn, and no distance LOD is needed because the
 * volume travels with you.
 *
 * The fold is why `seedMotes` must stay UNIFORMLY distributed. A seed
 * distribution biased toward (say) the floor would not read as "dust settles":
 * the fold is relative to the camera, so the bias would slide up and down the
 * box as the camera climbed, and you would see a band of density moving with
 * you. Height falloff is therefore a function of WORLD y in the shader
 * (`HEIGHT_FULL`/`HEIGHT_ZERO`), where it is stable, and never a seed bias.
 *
 * ── Why it does not sample the lights ──
 *
 * The obvious next thought is to brighten a mote near a headlight. That work
 * is already done, better, one layer over: `volumetric.view.ts` raymarches the
 * real lighting model with real shadow maps, which is what puts light IN the
 * air. Dust re-deriving a cheap N-light approximation would cost more and
 * disagree with it. What dust adds is what a raymarch cannot: PARALLAX and
 * GRAIN — discrete near-field specks that move against the world as you turn,
 * which is the cue that says "air" rather than "a filter over the picture".
 * The two layers are complementary, and this one deliberately stays the dumb
 * one. If it ever reads flat, the fix to reach for first is the tint pair
 * below, not a light loop.
 *
 * ── Known seam ──
 *
 * The mist in `post.view.ts` is depth-driven, and these sprites do not write
 * depth (transparent particles never can). So a mote is fogged by whatever
 * opaque surface is BEHIND it rather than by its own distance. Every
 * transparent thing in the scene already has this — smoke, tracers — and at a
 * 13 m half-extent against `fogNear: 25` there is nothing to see. Worth
 * knowing before the box is ever widened.
 */

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

/** The volume that travels with the camera (m). Deliberately SMALL: individual
 *  motes only read as motes within ~10 m, and past that the mist and the
 *  volumetric layer are what carry the air. A bigger box would spend instances
 *  on specks under a pixel wide. Y is shorter than XZ because the play space is
 *  — the platform tops out at 3 m. */
const BOX = new THREE.Vector3(26, 12, 26)

/** Fade width at the box faces (m). A mote must reach zero alpha BEFORE the
 *  fold teleports it, or the wrap shows as popping. Must exceed FLOW_AMP,
 *  which can push a mote outward after the fold has been computed. */
const FADE_M = 2.2

/** Global air drift (m/s). Slow enough to read as still air rather than wind;
 *  the slight upward bias is what keeps motes hanging instead of raining. */
const WIND = new THREE.Vector3(0.1, 0.02, -0.06)

/**
 * FALL (ADR 0100) — the one thing this field could not do, and the reason no
 * mood in the game had weather in it.
 *
 * Nintendo described Breath of the Wild's air as three deliberate layers: far
 * distance by particles, mid distance by fog on the Y axis, near field by
 * particles you can be obstructed by. This world had two of them — the mist
 * IS their height fog and this field IS their near layer — and the third was
 * missing, which is why every mood was a colour grade over the same still
 * air. `ashfall` had no ash in it. Its own comment said "the dust nearly
 * doubled, because that is what is falling", and nothing fell.
 *
 * So a mood may now say how fast its air comes down (`Look.fall`, m/s), and
 * it costs one uniform and one term: the fold that already wraps the drift
 * wraps a downward one exactly as well. Nothing else in the field changes.
 *
 * SIZE IS DERIVED rather than authored, and that is a claim rather than a
 * shortcut: a mote you can watch fall is one you can resolve, and one you can
 * resolve is bigger than dust. Ash flakes and snow are millimetres where dust
 * is microns, so the sprite grows with the speed and stops the field reading
 * as fast dust.
 */
const FALL_GROW = 1.9
/** …and how much of the sideways drift a falling mote keeps. A flake that
 *  falls dead straight reads as rain; ash wanders. */
const FALL_DRIFT = 0.55

/** Turbulence: a coherent flow field the motes swim in, sampled at WORLD
 *  position so neighbours drift TOGETHER (an air current) rather than each
 *  jittering alone. Scale is 1/m — 0.18 gives eddies about 5.5 m across, big
 *  enough to see a group of motes move as one. */
const FLOW_SCALE = 0.18
/** How fast the flow field itself evolves (noise units/s). ~0.33 m/s of
 *  apparent creep, which is a room breathing, not a draught. */
const FLOW_SPEED = 0.06
/** Peak displacement the flow may add (m). Bounded on purpose — see FADE_M. */
const FLOW_AMP = 0.35

/** Sprite diameter at spawn (m), picked per mote. Includes the soft halo, so
 *  the solid-looking core is roughly a third of this. */
const SIZE_MIN = 0.012
const SIZE_MAX = 0.045

/** Floor on a mote's drawn size, in device PIXELS. A 2.5 cm mote at 13 m is
 *  ~1.4 px at 1080p, and a sub-pixel sprite does not get smaller — it SCINTILLATES,
 *  flickering as it crosses the sample grid. Clamping the size and paying for
 *  it in alpha (below) is the standard fix and the difference between dust and
 *  a field of fireflies. */
const MIN_PX = 1.6

/** Distance over which a mote fades in as it leaves the lens (m). Without it,
 *  a mote that folds in right at the near plane arrives as a full-screen
 *  smear. */
const NEAR_0 = 0.18
const NEAR_1 = 0.9

/** Depth-soft fade (m) — the `emitters.ts` `soft` trick at a much tighter
 *  radius, because a mote is small: the hard line where a speck's quad cuts
 *  the floor is more visible than the speck. */
const SOFT_FADE_M = 0.25

/** World height (m) where dust starts thinning, and where it is gone. Dust
 *  settles; this is what stops the sky being full of it when you look up. In
 *  WORLD space, not box space — see the header on why. */
const HEIGHT_FULL = 8
const HEIGHT_ZERO = 18

/** The two ends of a mote's value range. Both sit in the night palette's cool
 *  blue-grey family so the field belongs to this world's light rather than
 *  reading as white confetti; the spread is what stops the whole field being
 *  one flat tone.
 *
 *  These are the RESTING pair — what the field looks like with nobody driving
 *  it, which is still the night the game shipped with. A mood overrides them
 *  per frame through `setTint`, and it is the highest-leverage colour in the
 *  whole look for one reason: the mote field is the only part of the picture
 *  that sits centimetres from the lens, so it is the one colour the player is
 *  reading at all times without noticing. `neon` tints it cyan against a
 *  magenta sky and that single choice is most of what makes that mood work. */
export const MOTE_DIM = 0x3a4356
export const MOTE_LIT = 0xa8b4c8

/**
 * Alpha below which a mote fragment is DISCARDED rather than blended
 * ([ADR 0041](../../docs/decisions/0041-a-billboard-discards-or-ao-reads-its-corners.md)).
 *
 * This is what stops the black squares, and it is not about the picture: on
 * the AO tiers the scene pass writes a second attachment (`normal: normalView`
 * in `post.view.ts`), that attachment is NOT alpha-blended, and this quad
 * carries no `normal` attribute. So every fragment of the billboard — corners
 * included, at alpha 0.001 — overwrote the normal buffer with garbage, while
 * `depthWrite: false` left the depth of the ground behind it. GTAO read that
 * mismatch and multiplied a dark patch the exact size of the quad over the
 * composite: a black square with the mote glowing in the middle.
 *
 * `discard` is the honest statement — for the corner of this quad there IS no
 * surface, and alpha blending only ever claimed "adds nothing to the colour".
 * 0.02 against a 0.55 peak keeps ~78 % of the disc radius, so the soft edge
 * survives and only the empty corners go.
 */
const ALPHA_CUTOFF = 0.02

/** Master opacity. Dust is a texture you notice at the edge of attention —
 *  the moment you can point at individual sprites it has failed. */
const OPACITY = 0.55

/**
 * Mote count at density 1.0 (the MEDIUM tier) — over the 8112 m³ box, one mote
 * per ~13 m³, of which the near ~11 m carries most of what reads.
 *
 * 2000 → 620, and the reason is the header's own rule turned back on the
 * field: "the moment you can point at individual sprites it has failed." At
 * 2000 you could. It was tuned as a texture for ONE look and then moods started
 * multiplying it — `goldenhour` and `ashfall` ran it past 1.4× — and what came
 * out was not thicker air, it was visible confetti drifting across the frame.
 * Dust reads as air when it is felt and not counted, and the honest amount for
 * that is a third of what was here.
 *
 * The cut is at the BASE rather than spread across the moods on purpose: the
 * per-mood numbers are a comparison between scenes and they were right relative
 * to each other, so scaling them individually would have re-tuned fourteen
 * looks to fix one. One number, one reason.
 */
const DUST_BASE = 620

/** Falloff exponent of the procedural mote (see `moteAlpha`). 2.2 puts the
 *  half-alpha point near a third of the radius — a soft speck with no visible
 *  rim, which is what an out-of-focus mote looks like. */
const MOTE_FALLOFF = 2.2

// ---------------------------------------------------------------------------
// The seeded field (pure — no three, headlessly testable)
// ---------------------------------------------------------------------------

/** How many motes a density multiplier asks for. */
export function dustCount(density: number): number {
  return Math.max(0, Math.round(DUST_BASE * density))
}

/**
 * THE MOST A MOOD MAY ASK FOR, on top of the tier — and a hard ceiling rather
 * than a suggestion, because overshooting it does not degrade, it BLACKS THE
 * SCREEN.
 *
 * The mote field is instanced, and `instanceCount` is a promise about buffers
 * that were sized once at construction. Ask for more instances than were
 * allocated and WebGPU does not clamp or drop the mesh — it rejects the draw,
 * which invalidates the whole command buffer, which takes the entire frame with
 * it. Every frame. The symptom is a black window with a healthy frame rate, and
 * nothing in the picture to suggest that dust is what did it:
 *
 *   Instance range (first: 0, count: 3570) requires a larger buffer (42840)
 *   than the bound buffer size (36000) of the vertex buffer at slot 1
 *
 * That is not hypothetical — it is what shipped the moment `dustDensity`
 * arrived, and it went unnoticed through three green gates because a test that
 * never draws cannot see it. It is the reason `resize` clamps below AND the
 * reason `site/test/mood.test.ts` refuses a mood that authors past this.
 *
 * 3 rather than 2, and the difference is the point: `ashfall` MULTIPLIES the
 * day's own `dustDensity` rather than replacing it, so its peak is the product
 * of two numbers that move independently — it already clears 2 at the dawn
 * stop. That is how much room a derived mood needs and a hand-authored one does
 * not. `mood.test.ts` is the authority on the actual peak; this is the headroom.
 *
 * It costs 20 bytes per extra instance of buffer that is allocated once and
 * usually not drawn — a few hundred KB for a class of bug that cannot be seen
 * without a GPU.
 */
export const DUST_MOOD_MAX = 3

/** The most any tier AND mood together can ask for — what the buffers are
 *  sized to. Read off `QUALITY` rather than hardcoded, so adding a richer tier
 *  cannot quietly ask for more instances than exist (`dust.test.ts` pins that),
 *  and multiplied by the mood ceiling for the same reason one layer up. */
export function dustAlloc(): number {
  return dustCount(Math.max(...QUALITY_NAMES.map((n) => QUALITY[n].dust)) * DUST_MOOD_MAX)
}

/**
 * Fold a value into [0, m) — the floor-based modulo, the JS twin of the fold
 * the vertex shader does.
 *
 * `%` will not do, in either language: it is the C REMAINDER and keeps the
 * sign of the dividend, so it answers in (-m, m) and collapses every negative
 * input onto the wrong side. Both the wind accumulator here and the
 * camera-relative fold in the shader feed it negatives as a matter of course.
 */
export function foldAxis(v: number, m: number): number {
  return v - m * Math.floor(v / m)
}

/** mulberry32 — the field is SEEDED rather than `Math.random`, so the same
 *  dust arrives every session. This is render domain and native randomness is
 *  legal here (D3 stops at the layer boundary); a fixed field is simply easier
 *  to judge a look against, because a change on screen is then a change you
 *  made. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The per-mote constants: `seed` is the unit-cube lattice position (scaled to
 * the box in the shader), `rand` is (size pick, tint pick).
 *
 * `seed` MUST stay uniform in [0,1) — the fold in the vertex shader assumes it,
 * and a biased field would read as a density band sliding with the camera. See
 * the header.
 */
export function seedMotes(n: number, seed = 0x5eed): { seed: Float32Array; rand: Float32Array } {
  const rng = mulberry32(seed)
  const s = new Float32Array(n * 3)
  const r = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    s[i * 3] = rng()
    s[i * 3 + 1] = rng()
    s[i * 3 + 2] = rng()
    r[i * 2] = rng()
    r[i * 2 + 1] = rng()
  }
  return { seed: s, rand: r }
}

// ---------------------------------------------------------------------------
// The draw
// ---------------------------------------------------------------------------

/** One quad, hand-built. A `PlaneGeometry` would do the same thing and leave a
 *  second geometry owning the buffers this one shares. */
function quad(count: number): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry()
  // prettier-ignore
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -0.5, -0.5, 0,   0.5, -0.5, 0,   0.5, 0.5, 0,   -0.5, 0.5, 0,
  ]), 3))
  // prettier-ignore
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([
    0, 0,   1, 0,   1, 1,   0, 1,
  ]), 2))
  geo.setIndex([0, 1, 2, 0, 2, 3])
  const { seed, rand } = seedMotes(count)
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 3))
  geo.setAttribute('aRand', new THREE.InstancedBufferAttribute(rand, 2))
  geo.instanceCount = count
  return geo
}

export interface Dust {
  /** Once per frame, before the draw. */
  update(view: View, dt: number): void
  /** The mood's two tints, as sRGB hex — the same integers a palette is
   *  written in. Live: a uniform write, no rebuild, no allocation. */
  setTint(dim: number, lit: number): void
  /**
   * The mood's mote population, as a multiplier on whatever the TIER already
   * allows — so the two owners compose rather than fight, and a low tier stays
   * cheap in an ashstorm.
   *
   * Cheap enough to call every frame: `instanceCount` is a draw parameter, so
   * this reallocates nothing and recompiles nothing (the same reason `setTier`
   * is allowed to exist at all). It early-outs on an unchanged count anyway,
   * because the common case is that nothing moved.
   */
  setDensity(scale: number): void
  /** How fast the motes drift, as a multiple of the world's wind. Scales the
   *  same `windSpeed` the clouds and the mist banks read — one wind, and the
   *  air in front of your face agrees with the sky. */
  setWind(scale: number): void
  /** How fast this look's air comes DOWN, in m/s, and how much the motes
   *  GROW with it as a fraction of `FALL_GROW` (`Look.fallSize`; 1 is the
   *  coupling ash was authored under). 0 is the hanging dust every mood had
   *  until rain; ash is around 0.9 at 1, rain 3.2 at 0.12. */
  setFall(speed: number, grow: number): void
  /** On a graphics-preset change. Sets the instance COUNT, which is a draw
   *  parameter — no buffer is reallocated and no shader is recompiled, so this
   *  stays on the right side of ADR 0016 even though it runs from a menu. */
  setTier(q: Quality): void
}

export function makeDust(view: View): Dust {
  const alloc = dustAlloc()
  const geo = quad(alloc)

  // Wind is accumulated on the CPU and folded into [0, BOX) every frame. That
  // fold is invisible downstream — the shader takes the whole thing modulo BOX
  // anyway — and it is what keeps the offset from growing without bound, where
  // float32 would eventually lose the sub-metre precision the drift is made of.
  const wind = new THREE.Vector3()
  const uWind = uniform(new THREE.Vector3())
  // Only the flow field reads this, and it is allowed to grow: at 0.06/s an
  // eight-hour session reaches ~1700, where float32 still resolves 1e-4.
  const uTime = uniform(0)
  // Pixels per metre at one metre of depth — viewport height and FOV, which
  // both change under the player. Passed as a uniform rather than pulled out of
  // the projection matrix in TSL because this is two lines of arithmetic on a
  // camera we already hold.
  const uPx = uniform(600)
  /** How fast this look's air comes down (m/s). 0 is hanging dust. */
  const uFall = uniform(0)
  const uFallGrow = uniform(1)

  const boxN = vec3(BOX.x, BOX.y, BOX.z)
  const halfN = vec3(BOX.x / 2, BOX.y / 2, BOX.z / 2)
  // The type ARGUMENT, not just the string: `attribute`'s node type is a
  // generic parameter, so inferring it from the second argument widens to
  // `string` and every `.mul`/`.x` below stops type-checking.
  const aSeed = attribute<'vec3'>('aSeed', 'vec3')
  const aRand = attribute<'vec2'>('aRand', 'vec2')

  // --- Where the mote is. Lattice, drifted by the wind, folded into a box
  //     centred on the camera.
  //
  //     The fold is written out rather than using `mod`: the operand
  //     (`drift - cameraPosition`) is negative most of the time, and a
  //     C-remainder `%` keeps the sign of the dividend, which would collapse
  //     half the field onto one face. `x - m*floor(x/m)` is the floor-based
  //     definition and is correct for both signs.
  const drift = aSeed.mul(boxN).add(uWind)
  const rel = drift.sub(cameraPosition).add(halfN)
  const local = rel.sub(boxN.mul(rel.div(boxN).floor())) // [0, BOX)
  const centred = local.sub(halfN) // [-BOX/2, +BOX/2)
  const anchor = cameraPosition.add(centred)

  // Coherent turbulence, sampled at the world anchor so nearby motes share a
  // current. Added AFTER the fold, which is why FLOW_AMP must stay under
  // FADE_M: a mote pushed outward past the face would otherwise still be
  // visible when it teleports.
  const flow = mx_fractal_noise_vec3(
    anchor.mul(FLOW_SCALE).add(vec3(uTime.mul(FLOW_SPEED))),
    2,
    2,
    0.5,
    FLOW_AMP,
  )
  const world = anchor.add(flow)

  // --- Size. Below MIN_PX a sprite stops shrinking and starts flickering, so
  //     the size is clamped there and the alpha pays the difference.
  const viewZ = cameraViewMatrix.mul(vec4(world, 1)).z.negate().max(0.001)
  const baseSize = float(SIZE_MIN).add(aRand.x.mul(SIZE_MAX - SIZE_MIN)).mul(float(1).add(uFall.mul(uFallGrow).mul(FALL_GROW)))
  const wantPx = baseSize.mul(uPx).div(viewZ)
  const drawPx = wantPx.max(MIN_PX)
  // Squared, because area goes as size²: a mote held at twice its honest width
  // must be a quarter as bright to put the same light on screen.
  const clampFade = wantPx.div(drawPx).pow(2)

  // --- The fades, all vertex-stage, multiplied into one varying.
  const d = centred.abs()
  const edge = oneMinus(smoothstep(halfN.sub(FADE_M), halfN, d))
  const fade = varying(
    edge.x
      .mul(edge.y)
      .mul(edge.z)
      .mul(smoothstep(NEAR_0, NEAR_1, viewZ))
      .mul(oneMinus(smoothstep(HEIGHT_FULL, HEIGHT_ZERO, world.y)))
      .mul(clampFade),
  )
  const tint = varying(aRand.y)

  const mat = new SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  })
  // ADR 0041 — see ALPHA_CUTOFF. Without this the empty corners of every quad
  // write the AO normal buffer and GTAO paints a black square over each mote.
  mat.alphaTest = ALPHA_CUTOFF
  // `positionNode` is the sprite CENTRE in the mesh's local space; the mesh
  // sits at the origin with an identity matrix, so local IS world here.
  // SpriteNodeMaterial billboards the quad around it in VIEW space, which is
  // what makes this a sprite field rather than 2000 flat cards.
  mat.positionNode = world
  mat.scaleNode = drawPx.mul(viewZ).div(uPx)
  // Hex in, working space out: `THREE.Color` converts from sRGB on set, so
  // these components are already linear and go straight into the node.
  //
  // UNIFORMS rather than baked vec3s, because the mood moves them per frame and
  // a colour baked into the graph could only change by rebuilding it — which is
  // the one thing the frame path may never do (ADR 0016). `setHex` writes the
  // same Color object in place, so driving these allocates nothing.
  const uDim = uniform(new THREE.Color(MOTE_DIM))
  const uLit = uniform(new THREE.Color(MOTE_LIT))
  mat.colorNode = mix(uDim, uLit, tint)
  // The soft disc is the KIT's (radialAlpha) rather than a local copy: a mote
  // is 1.6–8 px, the size at which a mipmapped texture has flattened to a
  // uniform value, so it must be evaluated per fragment — the same reason a
  // blood drop needs it. (This was NOT the black-squares bug, though it was
  // mistaken for it twice. That was the AO normal buffer — ADR 0041, and
  // `ALPHA_CUTOFF` above.)
  mat.opacityNode = radialAlpha(MOTE_FALLOFF)
    .mul(fade)
    .mul(OPACITY)
    // Melt into whatever is behind the mote rather than showing the line where
    // its quad cuts the floor. The kit owns the formula (softParticleFade).
    .mul(softParticleFade(SOFT_FADE_M))

  const mesh = new THREE.Mesh(geo, mat)
  // The volume is defined relative to the camera INSIDE the shader, so the
  // object's own bounds say nothing true about where its pixels land —
  // culling it against them would cull the whole field. Same reason every
  // instanced pool in the renderer sets this.
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false // never moves: the fold does the moving
  mesh.castShadow = false
  mesh.receiveShadow = false
  view.scene.add(mesh)

  const buf = new THREE.Vector2()
  /** The two owners of the mote population, held apart so either can move
   *  without asking the other: the tier's allowance and the mood's multiplier.
   *  `dustCount` is applied to their product, once, whenever either changes. */
  let tierDust = 0
  let moodDust = 1
  /** How fast the field drifts, as a multiple of `WIND` — the mood's
   *  `windSpeed`. */
  let windScale = 1

  const resize = (): void => {
    // CLAMPED TO WHAT WAS ALLOCATED, and this is a safety net rather than a
    // policy: `DUST_MOOD_MAX` sizes `alloc` so a legal mood never reaches the
    // clamp, and a mood that somehow does gets a thinner field instead of a
    // black screen. See `DUST_MOOD_MAX` for what the unclamped version does.
    const n = Math.min(alloc, dustCount(tierDust * moodDust))
    if (n === geo.instanceCount) return
    geo.instanceCount = n
    mesh.visible = n > 0
  }

  let fall = 0
  return {
    update(v: View, dt: number): void {
      if (!mesh.visible) return
      uTime.value += dt
      // ACCUMULATED, and scaled on the way in — so changing the wind changes
      // how fast the motes travel from here on and never where they are now.
      // The same argument, and the same integral, as `PostUniforms.windPhase`.
      wind.addScaledVector(WIND, dt * windScale)
      // …and down. A falling look keeps only part of the sideways drift, so a
      // flake wanders where dust hangs; the fold below wraps y exactly as it
      // wraps x and z, so a mote that leaves the floor of the box arrives at
      // its ceiling and nothing has to be respawned.
      if (fall > 0) {
        wind.y -= fall * dt
        wind.x -= WIND.x * dt * windScale * (1 - FALL_DRIFT)
        wind.z -= WIND.z * dt * windScale * (1 - FALL_DRIFT)
      }
      // Fold each axis back into [0, BOX): invisible to the shader, which takes
      // the whole thing modulo BOX anyway, and it is what keeps `wind` from
      // growing until float32 stops resolving the drift it is made of.
      uWind.value.set(
        (wind.x = foldAxis(wind.x, BOX.x)),
        (wind.y = foldAxis(wind.y, BOX.y)),
        (wind.z = foldAxis(wind.z, BOX.z)),
      )
      v.renderer.getDrawingBufferSize(buf)
      // The motes draw in the SCENE pass, which may be smaller than the buffer
      // (the Resolution row shrinks the world, never the UI's canvas).
      const scene = v.scenePass?.getResolutionScale?.() ?? 1
      uPx.value = (buf.y * scene) / (2 * Math.tan((v.camera.fov * Math.PI) / 360))
    },
    setFall(speed: number, grow: number): void {
      uFallGrow.value = grow
      fall = speed
      uFall.value = speed
    },
    setTint(dim: number, lit: number): void {
      uDim.value.setHex(dim)
      uLit.value.setHex(lit)
    },
    setDensity(scale: number): void {
      if (scale === moodDust) return
      moodDust = scale
      resize()
    },
    setWind(scale: number): void {
      windScale = scale
    },
    setTier(q: Quality): void {
      tierDust = q.dust
      resize()
    },
  }
}
