import * as THREE from 'three'
import { cameraFar, cameraNear, float, linearDepth, max, oneMinus, pow, smoothstep, uv, vec2, viewportLinearDepth } from 'three/tsl'
import type { Node } from 'three/webgpu'

/**
 * Soft radial sprite texture — a square point reads as confetti; a radial
 * gradient reads as a puff. Shared by the continuous emitters (exhaust + tyre
 * dust) AND by `fx.ts`'s combat bursts. Built once, memoized.
 *
 * Two things here are defect fixes. Both are real and both were found while
 * chasing something else — the "black squares" turned out to be the AO normal
 * buffer, not the texture ([ADR 0041](../../../../docs/decisions/0041-a-billboard-discards-or-ao-reads-its-corners.md)).
 * They stay because they cause their own, subtler artifacts:
 *
 *  1. **Mipmaps are off.** `CanvasTexture` inherits `generateMipmaps = true`
 *     and `minFilter = LinearMipmapLinearFilter`, and these sprites go SMALL —
 *     a 0.09 m smoke puff at 50 m is under 2 px. At that size the sampler
 *     picks a mip where box-averaging has flattened the radial gradient into
 *     one uniform value (measured: 0 % alpha contrast at 2x2 and below), so a
 *     distant puff draws as a flat block. Averaging a blob down to one texel
 *     is what a mip level IS, so no gradient survives it. Off, with
 *     `LinearFilter`, the shape holds at every size. The cost is undersampling
 *     shimmer when a sprite is far smaller than the source, which is why the
 *     source dropped 64 -> 32: it halves that ratio, and a soft radial blob
 *     has no detail to lose.
 *
 *  2. **It is a `DataTexture`, so RGB stays white on every texel — including
 *     the fully transparent ones.** A canvas *cannot* hold white-transparent:
 *     its backing store is PREMULTIPLIED, so writing (255,255,255,0) stores
 *     (0,0,0,0) and the colour is gone. Bilinear filtering blends RGB
 *     independently of alpha, so a texel just inside the rim got pulled toward
 *     black while its alpha was still non-zero — a dark halo on every sprite
 *     that takes its colour from `map`. Writing the bytes directly is the only
 *     way to keep colour where alpha is zero; it also makes this DOM-free, so
 *     it is testable in node without stubbing a canvas.
 *
 * The ideal is no texture at all — evaluate the falloff per fragment, exact at
 * any size with no sampling grid to lose the shape to, as
 * `content/world/dust.view.ts` does. That needs a node material, so it is not
 * available to the plain `SpriteMaterial` paths here.
 */
const PUFF_SIZE = 32
/** Falloff exponent: 1 at the centre, 0 at the inscribed edge. Tuned to sit
 *  close to the gradient stops this replaced (~0.55 alpha at half radius). */
const PUFF_FALLOFF = 1.6

let cached: THREE.DataTexture | null = null

export function puffTexture(): THREE.DataTexture {
  if (cached) return cached
  const data = new Uint8Array(PUFF_SIZE * PUFF_SIZE * 4)
  const h = PUFF_SIZE / 2
  for (let y = 0; y < PUFF_SIZE; y++) {
    for (let x = 0; x < PUFF_SIZE; x++) {
      // 0 at the centre, 1 at the inscribed edge — a DISC, so the quad's
      // corners are always zero and a billboard never shows its own outline.
      const r = Math.min(1, Math.hypot(x + 0.5 - h, y + 0.5 - h) / h)
      const i = (y * PUFF_SIZE + x) * 4
      data[i] = 255
      data[i + 1] = 255
      data[i + 2] = 255
      data[i + 3] = Math.round(Math.pow(1 - r, PUFF_FALLOFF) * 255)
    }
  }
  const tex = new THREE.DataTexture(data, PUFF_SIZE, PUFF_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType)
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.needsUpdate = true
  cached = tex
  return cached
}

/**
 * The soft radial disc, per FRAGMENT: 1 at the quad's centre, 0 at its
 * inscribed edge, so a billboard is a disc and its corners are always empty.
 *
 * The same argument as the ideal named in this file's header, and the reason
 * `content/world/dust.view.ts` reaches for it: evaluated in the shader there
 * is no sampling grid to lose the shape to — exact at 1 px and at 200 px —
 * where a mipmapped texture flattens to a uniform value at the sizes a mote or
 * a blood drop is actually drawn. Costs a few ALU ops instead of a fetch.
 *
 * `falloff` is the exponent: higher is a tighter core. Only materials that can
 * take a node can use this; the plain `SpriteMaterial` paths still need
 * `puffTexture()` above.
 */
export function radialAlpha(falloff: number): Node<'float'> {
  const r = uv().sub(0.5).length().mul(2)
  return pow(oneMinus(r.saturate()), falloff)
}

/**
 * A FLAME TONGUE, per fragment — the shape a stretched billboard needs so a
 * plume reads as fire rather than as a row of circles (ADR 0080).
 *
 * A disc is the wrong silhouette for flame at any density. Fire tapers: wide
 * and round where the fuel is, drawn to a point as it cools. So this is a
 * TEARDROP in the quad's own uv — the falloff radius shrinks along +v — and
 * with the emitter's velocity stretch turning the quad to point down the
 * plume, each particle draws a tongue lying along its own motion.
 *
 * ── WHY THIS IS NOT A TEXTURE ──
 *
 * The same argument `radialAlpha` makes, plus one more. Per fragment there is
 * no sampling grid to lose the shape to, and — the reason it matters here — a
 * STRETCHED quad samples a texture anisotropically, so a sprite scaled 4:1
 * smears its texels into visible streaks along the stretch axis. An expression
 * evaluated in uv space is exact at any aspect.
 *
 * `taper` is how sharply it narrows: 0 is `radialAlpha`'s disc, 1 comes to a
 * point at the tail. The head stays round, which is what keeps the base of the
 * flame reading as a source rather than as an arrow.
 */
export function flameAlpha(falloff: number, taper: number): Node<'float'> {
  const p = uv().sub(0.5).mul(2) // −1..1, origin at the quad's centre
  // v runs 0 at the head to 1 at the tail. `sub` not `add`: three's sprite uv
  // has v increasing upward, and the stretch below points +v down the plume.
  const t = p.y.add(1).mul(0.5).saturate()
  // The half-width the tongue is allowed at this point along its length.
  const width = oneMinus(t.mul(taper))
  /**
   * An ELLIPSE — `length` of the squeezed offset, not `max` of its components.
   *
   * The first cut used `max(|x/width|, |y|)`, which is Chebyshev distance, and
   * Chebyshev distance is a SQUARE. Every particle drew as a hard-edged box,
   * and a column of them read as a stack of little crates — visibly worse than
   * the round sprite it replaced. Found by looking at it, which is the only way
   * it was ever going to be found: the shape is not in any assertion, and the
   * word "teardrop" in the comment was doing the reassuring.
   *
   * The guard is against a zero divide at the tip, which would take the
   * fragment to NaN and punch a hole rather than come to a point.
   */
  const r = vec2(p.x.div(max(width, float(0.05))), p.y).length()
  return pow(oneMinus(r.saturate()), falloff)
}

/**
 * The depth-soft particle fade: 0 where this fragment sits on the opaque scene
 * behind it, rising to 1 once it is `metres` in front of it. Multiply into a
 * particle's `opacityNode` and a billboard melts into the floor instead of
 * showing the hard line where its quad intersects.
 *
 * ONE definition because the expression is not guessable. `viewportLinearDepth`
 * and `linearDepth()` are both NORMALISED, so the difference has to be scaled
 * back to metres by the depth range before it can be compared against one —
 * omit that and the fade silently becomes an on/off step. Both particle
 * systems in the kit and the ambient dust field in `content/` want it, so it
 * is exported rather than copied (the same seam `skyGradientNode` and friends
 * use to hand content a composable node).
 *
 * Fragment-stage: it samples the depth texture, so it cannot be hoisted into a
 * varying.
 */
export function softParticleFade(metres: number): Node<'float'> {
  return smoothstep(0, metres, viewportLinearDepth.sub(linearDepth()).mul(cameraFar.sub(cameraNear)))
}

const smooth01 = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)

/**
 * Linear-space rgb of an sRGB hex — what a `THREE.Color` material would have
 * uploaded, so a per-instance `aTint` attribute reads identically to a plain
 * `material.color`. Every decal layer in the renderer needs it (skids, bullet
 * holes, blood), which is why it lives here beside the other shared bits
 * rather than a fourth time in the fourth file.
 */
export function colorToLinear(hex: number): [number, number, number] {
  const c = new THREE.Color(hex)
  return [c.r, c.g, c.b]
}

/**
 * Tire-tread ALPHA texture for the skid decal (white RGB; the mark colour comes
 * from the material). Alpha is soft at the WIDTH edges (v) so a mark melts into
 * the ground instead of showing a hard rectangle, has a few longitudinal RIBS
 * across the width (so it reads as tyre tread, not a bar), and a gentle
 * lengthwise (u) unevenness that returns to the same value at u=0/1 so
 * consecutive segments seam cleanly. Built once, memoized.
 *
 * DELIBERATELY UNLIKE `puffTexture` above, on both counts. It KEEPS its
 * mipmaps: a skid is a large ground decal read at grazing angles over many
 * metres, which is the regime mips exist for — stripping them here would
 * trade a square nobody can see for shimmer everybody can. And it stays a
 * `CanvasTexture` because `skids.ts` reads only its ALPHA (the mark's colour
 * rides the `aTint` instanced attribute), so a premultiplied backing store
 * losing RGB where alpha is zero costs it nothing.
 */
let skidCached: THREE.CanvasTexture | null = null

export function skidTexture(): THREE.CanvasTexture {
  if (skidCached) return skidCached
  const W = 96
  const H = 48
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const img = g.createImageData(W, H)
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1) // across the WIDTH
    const edge = smooth01(Math.min(v, 1 - v) / 0.22) // soft outer ~22%
    const ribs = 0.62 + 0.38 * Math.abs(Math.cos(v * Math.PI * 3.5)) // ~3 tread ribs + grooves
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1) // along the LENGTH (seam-safe: sin returns to 0 at u=0/1)
      const lengthVar = 0.85 + 0.15 * Math.sin(u * Math.PI * 2)
      const a = clamp01(edge * ribs * lengthVar)
      const i = (y * W + x) * 4
      img.data[i] = 255
      img.data[i + 1] = 255
      img.data[i + 2] = 255
      img.data[i + 3] = Math.round(a * 255)
    }
  }
  g.putImageData(img, 0, 0)
  skidCached = new THREE.CanvasTexture(c)
  return skidCached
}

/** What an unused or expired decal slot's matrix is: zero scale, far below the
 *  world. Every instanced ring parks the same way (bullet holes, casings,
 *  tyre marks), so it is composed once, here, beside the textures they share. */
export const PARKED = new THREE.Matrix4().compose(
  new THREE.Vector3(0, -1000, 0),
  new THREE.Quaternion(),
  new THREE.Vector3(0, 0, 0),
)
