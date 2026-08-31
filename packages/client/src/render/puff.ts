import * as THREE from 'three'
import { cameraFar, cameraNear, linearDepth, oneMinus, pow, smoothstep, uv, viewportLinearDepth } from 'three/tsl'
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

/**
 * FLAME SPRITE — a radial disc whose edge is chewed up by value noise, so a
 * plume reads as tongues rather than as a stack of identical soft blobs.
 *
 * The soft radial `puffTexture` is a SMOKE sprite and looks like one: every
 * particle is the same shape, and additive blending stacks them into an even
 * gradient with no structure at any distance. Fire has structure — that is
 * most of what separates it from a glow.
 *
 * Bigger than the puff (64 vs 32) because these carry detail worth resolving
 * and are drawn large; the puff's shrink to 32 was to reduce undersampling
 * shimmer on a blob with no detail to lose, and that argument runs the other
 * way here.
 *
 * Same two defect fixes as the puff, and for the same reasons: no mipmaps (a
 * mip averages the structure flat, which is the whole point of the texture),
 * and a `DataTexture` so RGB stays white where alpha is zero (a canvas is
 * premultiplied and would leave a dark halo on every sprite).
 *
 * DETERMINISTIC — a hash, not `Math.random`. Not for the sim's sake (this is
 * render-only), but so the texture is the same every run: a sprite sheet that
 * reshuffles per session is one nobody can tune against, and the emitter
 * already varies each particle with its own random rotation and size.
 */
const FLAME_SIZE = 64
/** Octaves of value noise. Three is where the edge stops reading as one wobble
 *  and starts reading as tongues; a fourth is invisible at sprite scale. */
const FLAME_OCTAVES = 3
/** How much the noise eats into the disc. At 1 the sprite breaks into islands
 *  and the plume sparkles; this leaves a solid core with a ragged rim. */
const FLAME_BITE = 0.55

/** Deterministic 2D value hash → 0..1. */
const hash2 = (x: number, y: number): number => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return n - Math.floor(n)
}

/** Smooth value noise at a grid frequency. */
const vnoise = (x: number, y: number): number => {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  // Smoothstep the cell fraction, or the lattice shows as a visible grid.
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const a = hash2(xi, yi)
  const b = hash2(xi + 1, yi)
  const c = hash2(xi, yi + 1)
  const d = hash2(xi + 1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

let flameCached: THREE.DataTexture | null = null

export function flameTexture(): THREE.DataTexture {
  if (flameCached) return flameCached
  const n = FLAME_SIZE
  const data = new Uint8Array(n * n * 4)
  const h = n / 2
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      // The disc, exactly as the puff builds it — corners always zero, so a
      // billboard never shows its own outline (ADR 0041's neighbour).
      const r = Math.min(1, Math.hypot(x + 0.5 - h, y + 0.5 - h) / h)
      const disc = Math.pow(1 - r, PUFF_FALLOFF)
      // fbm, sampled in the sprite's own uv so it does not swim.
      let noise = 0
      let amp = 1
      let freq = 3
      let norm = 0
      for (let o = 0; o < FLAME_OCTAVES; o++) {
        noise += vnoise((x / n) * freq, (y / n) * freq) * amp
        norm += amp
        amp *= 0.5
        freq *= 2.1 // not 2 — an integer ratio lines the octaves' lattices up
      }
      noise /= norm
      // Bite into the disc with the noise, hardest at the RIM: the core of a
      // flame is solid and it is the edge that tears.
      const a = disc * (1 - FLAME_BITE * (1 - noise) * r)
      const i = (y * n + x) * 4
      data[i] = 255
      data[i + 1] = 255
      data[i + 2] = 255
      data[i + 3] = Math.max(0, Math.min(255, Math.round(a * 255)))
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat)
  tex.needsUpdate = true
  tex.generateMipmaps = false
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  flameCached = tex
  return tex
}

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
