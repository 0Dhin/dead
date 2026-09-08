import { box } from '@schizo/engine'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { color, float, normalView, positionViewDirection } from 'three/tsl'
import type { BoneDef, ParticleEmitter, ViewDef } from '@schizo/client/def'
import { HAFT_DOTS, HEAD_DOTS } from './cloud.view'
import { ACTION_CATCH, ACTION_IMPACT, ACTION_THROW, AxeFlags, EDGE_POINT } from './entity'
import hitUrl from './hit.wav?url'
import throwUrl from './throw.wav?url'

/**
 * THE LOOK — an axe with no mesh in it at all.
 *
 * Every other weapon in this game is a wood-and-steel build of prims riding a
 * hidden collider. This one is 208 DOTS riding the same hidden collider, and
 * the silhouette is what the gaps between them describe. The cloud, the bake
 * and the longer haft are `cloud.view.ts`; this file is what the dots are
 * made of and what burns off them.
 *
 * ── THREE DECISIONS, AND THE ONE THAT COST SOMETHING ─────────────────────
 *
 *  · **A DOT IS A BOX.** `sphere(r)` is the obvious prim and it is the wrong
 *    one by two orders of magnitude: the pool tessellates a sphere at 24×16,
 *    so 208 of them is 158,000 triangles for one axe — more than the horde it
 *    is thrown at. A box is 12, the whole cloud is ~2,500, and every box in
 *    the world already shares ONE instanced pool (`geomKey` returns a bare
 *    'box'), so the axe costs no new draw call either. At 11 mm a cube on
 *    screen is a speck; nobody has ever seen its corners.
 *
 *  · **THE HEAD'S DOTS ARE BIGGER.** Uniform specks read as dust in a line.
 *    The size step at the eye is what makes the cloud read as a HEAD on a
 *    HAFT at the distance you actually throw from, and it is doing the work
 *    the colour cannot — both halves are white, because Axe Arcade's cloud is
 *    white in every channel and matching the reference was the ask.
 *
 *  · **THE DOTS THEMSELVES BLOOM.** They did not, for one build: a rig bone
 *    could not carry a material at all, so a static skin was always the stock
 *    cel one and the only light on this weapon came from its emitters. That is
 *    fixed at the framework, not worked around here — `acquireVirtual` now
 *    takes the def's material like its parts always could (ADR 0124) — and
 *    `DOT_GLOW` below is what the fix buys: every dot is unlit HDR white, over
 *    the post chain's bloom threshold, so the cloud glows standing still and
 *    is not merely bright.
 *
 *    The consequence to know: a `colorNode` REPLACES the colour chain, per-
 *    instance colours included. Every dot is therefore the same white, and the
 *    head/haft distinction is carried entirely by dot SIZE — which was already
 *    doing most of that work, and is why the sizes are not a detail.
 */

/** Axe Arcade's cloud is `COL_DATA` all 255 — white, in every channel, head
 *  and haft alike. Copied rather than reinterpreted: the reference was the
 *  ask, and a tinted haft is a different weapon's look.
 *
 *  Kept as the pool's per-instance colour even though `DOT_GLOW` overrides it,
 *  because the override is a property of the MATERIAL and this is what the
 *  dots are: strip the glow and the cloud is still the right colour. */
const DOT = 0xffffff
const DOT_HAFT = 0xffffff

/**
 * THE GLOW — unlit white past the bloom threshold, with a fresnel rim.
 *
 * The same seam and the same shape as the exit sign's plate (schizo ADR 0016):
 * a `MeshBasicNodeMaterial` whose `colorNode` is authored in HDR, so the post
 * chain's bloom (>1.15) picks it up. 1.9 is chosen against that number rather
 * than by eye — comfortably over it at every angle, well under the runaway
 * white the flame ramps taught (ADR 0080), and the fresnel adds up to 0.9 more
 * at grazing angles.
 *
 * The fresnel is doing real work here that it only decorates on a flat plate.
 * A cloud of 208 identical cubes lit identically is a flat sheet of dots; the
 * rim term makes each cube's silhouette edge brighter than its face, so the
 * dots read as ROUND, glowing points and the cloud gets depth from nothing but
 * the angle each cube happens to sit at.
 *
 * Unlit on purpose: this axe is a light SOURCE. A dot that dims because the
 * sun is behind it is a dot made of matter.
 */
/** The floor of the HDR authored below — exported so the arithmetic can be
 *  pinned. A material's SHAPE is not testable; whether its dimmest possible
 *  fragment still clears the bloom threshold is, and that is the difference
 *  between "glows" and "is a slightly bright cube" (ADR 0080's lesson, applied
 *  the other way round). */
export const DOT_HDR = 1.9
/** …and what the rim adds on top at a grazing angle. */
export const DOT_HDR_RIM = 0.9

const DOT_GLOW = (): unknown => {
  const mat = new MeshBasicNodeMaterial()
  const fresnel = normalView.dot(positionViewDirection).saturate().oneMinus().pow(2)
  mat.colorNode = color(0xffffff).mul(float(DOT_HDR).add(fresnel.mul(DOT_HDR_RIM)))
  return mat
}

/** Metres. The head's speck is half again the haft's — see the header. */
const HEAD_DOT = 0.016
const HAFT_DOT = 0.011

const dots = (
  list: readonly (readonly [number, number, number])[],
  prefix: string,
  size: number,
  color: number,
): Record<string, BoneDef> => {
  const out: Record<string, BoneDef> = {}
  const geom = box(size, size, size) // ONE geom object, shared by every dot
  for (let i = 0; i < list.length; i++) {
    const p = list[i]!
    out[`${prefix}${i}`] = { geom, pivot: [p[0], p[1], p[2]], offset: [0, 0, 0], color }
  }
  return out
}

/**
 * TWO NAMED DOTS among the anonymous ones, and they earn their names by being
 * the emitters' anchors.
 *
 * `ParticleEmitter.bone` wants a bone that exists in the drawn rig; indexing
 * into the cloud (`h47`) would be an emitter that silently moves the next time
 * the cloud is re-baked with a different seed. These two are authored, so a
 * re-bake cannot move them.
 */
const ANCHORS: Record<string, BoneDef> = {
  edge: { geom: box(HEAD_DOT, HEAD_DOT, HEAD_DOT), pivot: EDGE_POINT, offset: [0, 0, 0], color: DOT },
  core: { geom: box(HAFT_DOT, HAFT_DOT, HAFT_DOT), pivot: [0, -0.1, 0], offset: [0, 0, 0], color: DOT_HAFT },
}

/**
 * COOLING, LIKE A FLAME RAMP HAS TO (ADR 0080, and the rule
 * `site/test/flame-ramps.test.ts` states): an emissive emitter multiplies by
 * 2.6, so only the first stop or two may sit over the bloom threshold of
 * 1.15. Authored past it throughout, the trail is a white smear at every age
 * and the gradient nobody can see is the one that was drawn.
 *
 * Cold rather than hot, which is the departure from FLAME and the point:
 * this is not burning, it is a thing made of light shedding some.
 */
const SPARK: readonly number[] = [0xffffff, 0x9fc4ff, 0x3f63b4, 0x16244a, 0x070b16]

const flying = (f: number): boolean => (f & AxeFlags.FLYING) !== 0

const motes: ParticleEmitter = {
  bone: 'core',
  // Low. This is the axe BREATHING in the hand — a speck every few frames, so
  // it reads as alive without becoming a torch you are trying to aim past.
  rate: 26,
  drive: (s) => (flying(s.animFlags) ? 0 : 0.85),
  color: 0xffffff,
  ramp: [...SPARK],
  emissive: true,
  size: [0.03, 0.005],
  life: 0.5,
  buoyancy: 0.35,
  spread: 0.22,
  opacity: 0.5,
  // Fully inherited: a speck shed by a carried axe should travel WITH it for
  // the moment it lives, or the carry leaves a dotted line behind the player.
  inherit: 1,
  sizeJitter: 0.5,
}

const trail: ParticleEmitter = {
  bone: 'edge',
  /** Hard. In flight the axe should be the brightest thing in the plaza — the
   *  trail is how a phantom body with no contacts still reads as MASS. */
  rate: 240,
  drive: (s) => (flying(s.animFlags) ? ((s.animFlags & AxeFlags.CHAINING) !== 0 ? 1 : 0.8) : 0),
  color: 0xffffff,
  ramp: [...SPARK],
  emissive: true,
  size: [0.075, 0.012],
  life: 0.34,
  buoyancy: 0.1,
  spread: 0.5,
  opacity: 0.65,
  // Short of 1, and that IS the trail: fully inherited, every speck rides
  // along and the axe flies inside a rigid ball of light. Decoupled, they
  // fall behind at the speed it is travelling, which is a streak.
  inherit: 0.25,
  sizeJitter: 0.4,
}

export default {
  rig: {
    pose: 'static',
    // The collider is a proxy for a cloud — never drawn.
    hideParts: ['body'],
    // No `partMotion`: there is nothing on this weapon that slides. The whole
    // axe moves, which is the pin's job and the flight's.
    bones: {
      ...ANCHORS,
      ...dots(HEAD_DOTS, 'h', HEAD_DOT, DOT),
      ...dots(HAFT_DOTS, 's', HAFT_DOT, DOT_HAFT),
    },
  },
  /** Every dot, and the hidden collider with them — one factory, one pool, one
   *  draw call for the whole weapon (ADR 0124). */
  material: DOT_GLOW,
  emitters: { motes, trail },
  /**
   * Three ids, and they are three because the ear has to be able to tell the
   * throw from the cut from the catch WITHOUT looking — the axe spends most of
   * its life somewhere the camera is not. Placeholders, standing where a real
   * whoosh and a real chop belong (see ASSETS.md); the catch is the throw's
   * own sample, quieter and close, because a caught axe is the same wood
   * moving less.
   */
  audio: {
    throw: { src: throwUrl, rateJitter: 0.05, refDistance: 14, volume: 0.8, onAction: ACTION_THROW },
    cut: { src: hitUrl, rateJitter: 0.11, refDistance: 16, volume: 0.95, onAction: ACTION_IMPACT },
    catch: { src: throwUrl, rateJitter: 0.08, refDistance: 6, volume: 0.4, onAction: ACTION_CATCH },
  },
  /**
   * What a cut looks like, and `tracer: false` is the load-bearing line here
   * for the same reason it is on the melee axe (ADR 0074): the whole impact
   * chord — burst, bleed, hitmarker, kill confirm, camera, rumble — hangs off
   * the generic shot record, and what an AXE must not also get is a bullet
   * streak leaving it and a muzzle flash on its bit.
   *
   * No `kick.pitch`/`yaw`: those write the real look accumulator, and this
   * weapon is not even in your hands when it lands. The camera's whole share
   * is the involuntary FOV flinch — and a smaller one than the melee axe's,
   * because a chain can land six of these in under a second and six 2.4°
   * punches in a row is a camera nobody can aim.
   */
  shot: {
    tracer: false,
    kick: { fov: 1.2 },
    rumble: { strong: 0.5, weak: 0.3, ms: 90 },
  },
} satisfies ViewDef
