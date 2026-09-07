/**
 * A panel's material (ADR 0017, ADR 0122).
 *
 * Marks on glass — and, since ADR 0122, the GLASS. For its first months this
 * surface was flat emissive marks on an invisible quad, and every attempt to
 * make the curve read harder (a bigger bow, a wider lens, a deeper parallax)
 * landed worse, because the only cue the panel had for being curved was the
 * distortion of its own type. A curved screen in a film interface reads as
 * glass because of material — a body, a rim, a highlight where the surface
 * turns toward the light. So the material is here now, and it is what lets
 * the type stay undistorted while the surface reads as bent.
 *
 * Everything about its LOOK is handed in ({@link GlassSpec}): the package
 * knows "a body that thickens toward the rim, a highlight keyed to the
 * normal, a sweep on reveal" and names no colour of its own.
 */

import * as THREE from 'three'
import { MeshBasicNodeMaterial, type UniformNode } from 'three/webgpu'
import { float, max, min, normalView, smoothstep, texture, uv, vec2, vec3 } from 'three/tsl'

/** Scanline strength. Deliberately barely there: this is a cue you notice only
 *  when it stops, which is what separates texture from ornament. */
const SCAN = 0.02

/**
 * How the glass is lit — one fixed light in VIEW space, from the upper left
 * and a little in front, and the gain the normal's tilt is read at.
 *
 * The bow is shallow by design (a cubic profile whose bend sits in the outer
 * third, ADR 0017), so the normal at a menu's rim leans only ~9° off the
 * camera and ~19° at its top and bottom edges. Read at gain 1 that is a few
 * percent of brightness — invisible. The gain reads the DIRECTION honestly
 * and exaggerates only the amount, which is the trade this material exists to
 * make: the type is never bent harder, the shading says "bent" for it.
 */
export const GLASS_LIGHT = new THREE.Vector3(-0.45, 0.55, 0.7).normalize()
const LIT_GAIN = 5

/**
 * The rim line's width, in panel pixels, and how fast the body's coverage
 * climbs toward the rim (the exponent on the centre→rim distance). A quartic
 * keeps the reading zone at the body's base coverage and spends the darkening
 * on the outer fifth, where the bow is — the same argument as `CURVE_POW`.
 */
const RIM_LINE_PX = 1.4
const EDGE_POW = 4

/**
 * The sweep on reveal: a soft diagonal band of the rim colour that crosses the
 * glass once as the panel materialises, then is gone. `SWEEP_W` is its width
 * as a fraction of the diagonal; it travels from `SWEEP_FROM` to `SWEEP_TO`
 * over the reveal so it enters and leaves the panel completely.
 */
const SWEEP_W = 0.22
const SWEEP_FROM = -0.35
const SWEEP_TO = 1.75

/**
 * What a panel's glass looks like. Colours are hex NUMBERS (three.js
 * materials take hex); coverages are 0..1.
 *
 * A panel with no spec is the old surface: marks alone, no body, no rim.
 */
export interface GlassSpec {
  /** The body's tint, and its coverage at the panel's centre. */
  readonly tint: number
  readonly body: number
  /** Coverage ADDED at the rim — glass darkens where it turns away. */
  readonly edge: number
  /** The rim line and the lit-edge highlight: colour, and strength 0..1. */
  readonly rim: number
  readonly rimStrength: number
  /** Strength of the sweep that crosses the glass on reveal; 0 for none. */
  readonly sweep: number
}

export interface PanelMaterialOpts {
  readonly map: THREE.Texture
  /**
   * Chromatic split at the panel's outer edge, in UV.
   *
   * A UNIFORM, not a constant, and that is the fix for a bug that only a big
   * screen shows. UV is a fraction of the panel, so a fixed value is a fixed
   * fraction — which is a fraction of a pixel on a small panel and several
   * pixels on a large one. When the menu started filling the viewport instead
   * of sitting at a fixed 1100px, every label grew a visible red/cyan ghost:
   * not "curved glass" but "broken display", and worse, actual COLOUR in an
   * interface whose whole argument is that it has none.
   *
   * The panel drives it from its own width so the split is a constant number
   * of PIXELS at any size.
   */
  readonly chroma: UniformNode<'float', number>
  /** Scanlines per unit V — driven by the panel's live height so the lines
   *  stay the same size rather than stretching with it. */
  readonly scanScale: UniformNode<'float', number>
  /** The panel's live size in CSS px, for anything measured in pixels rather
   *  than in UV — the rim line, and the hole's edge. */
  readonly sizePx: UniformNode<'vec2', THREE.Vector2>
  /** Shared across every panel of a surface, so one write hides them all. */
  readonly alpha: UniformNode<'float', number>
  /** This panel's own materialise, 0..1 — multiplies its coverage and drives
   *  the sweep. 1 for a panel that is simply there. */
  readonly reveal: UniformNode<'float', number>
  /** A region of the glass left CLEAR, as UV `(x0, y0, x1, y1)`; all zeros
   *  for none. The marks still draw over it — only the body is lifted. */
  readonly clear: UniformNode<'vec4', THREE.Vector4>
  /**
   * The panel's OWN centre normal against {@link GLASS_LIGHT} — what the lit
   * term is measured from, so that "zero" is the panel's reading zone whatever
   * its yaw and pitch. Without it a panel toed in 16° sits at a constant lean
   * and reads uniformly darker (left) or brighter (right) than its neighbour,
   * which is a rendering of the layout's angles, not of the glass's bend.
   */
  readonly litBase: UniformNode<'float', number>
  /** Drives the scan drift. Shared for the same reason. */
  readonly scanPhase: UniformNode<'float', number>
  /** Flat panels get no fringe — there is no bend for it to describe. */
  readonly bowed: boolean
  readonly glass: GlassSpec | null
}

/** `@types/three` narrows parts of the TSL surface the runtime accepts; one
 *  cast seam per file, as the world's post stack does. */
type F = ReturnType<typeof float>
type V3 = ReturnType<typeof vec3>
const asF = (n: unknown): F => n as F
const asV3 = (n: unknown): V3 => n as V3

export function panelMaterial(o: PanelMaterialOpts): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    // **No blending, and this is not an optimisation.** The pass renders into
    // a target the world's post chain composites with `mix(world, ui, ui.a)`,
    // which wants STRAIGHT (un-premultiplied) colour and coverage. Ordinary
    // alpha blending would leave `rgb` already multiplied by `alpha` in that
    // target and the composite would multiply by it a second time — every mark
    // comes out at its own alpha squared, a 0.76 label lands at 0.58, and the
    // panel reads washed out in a way that does not respond to brightening the
    // ink. Safe because panels never overlap: `ui-layout.test.ts` asserts it.
    blending: THREE.NoBlending,
    // The pass runs AFTER the world's tone map, so these colours are already
    // display-referred. Letting the renderer map them again washes the panel
    // out — the same trap as the colour space below.
    toneMapped: false,
  })

  const uvw = uv()

  const line = uvw.y
    .mul(o.scanScale)
    .add(o.scanPhase)
    .mul(Math.PI * 2)
    .sin()
    .mul(0.5)
    .add(0.5)

  // --- the marks: the canvas, split sagittally on a bowed panel.
  let marks: V3
  let cover: F
  if (o.bowed) {
    // Sagittal split — away from the centre, exactly as a real lens does. How
    // much a fragment splits depends on where it sits on the bend, which is
    // why this can only exist on geometry.
    const outX = uvw.x.sub(0.5).mul(2).abs()
    const shift = outX.mul(outX).mul(o.chroma)
    const off = vec2(shift.mul(uvw.x.sub(0.5).sign()), 0)
    const r = texture(o.map, uvw.add(off))
    const g = texture(o.map, uvw)
    const b = texture(o.map, uvw.sub(off))
    // Coverage takes the WIDEST of the three, or a fringe gets clipped by the
    // middle sample's alpha — a hard edge exactly where the effect is meant to
    // be softest.
    cover = asF(r.a.max(g.a).max(b.a))
    marks = asV3(vec3(r.r, g.g, b.b))
  } else {
    const t = texture(o.map, uvw)
    cover = asF(t.a)
    marks = asV3(t.rgb)
  }
  // Scanlines ride the marks and nothing else. With no surface to lie on they
  // would be lines drawn across empty space.
  const markRgb = marks.add(line.mul(SCAN).mul(cover))

  if (!o.glass) {
    mat.colorNode = markRgb
    mat.opacityNode = cover.mul(o.alpha).mul(o.reveal)
    return mat
  }

  // --- the glass.
  const gl = o.glass
  // DISPLAY-REFERRED, like the marks. `color(hex)` would decode sRGB to linear
  // (ColorManagement is on), but this pass composites after the tone map with
  // a canvas the panel reads as `NoColorSpace` — so a linearised rim lands 6 %
  // under the ink it is meant to match and a linearised night tint is black.
  const tint = asV3(vec3(...displayRgb(gl.tint)))
  const rim = asV3(vec3(...displayRgb(gl.rim)))

  // The surface's lean, read off the REAL normal against a fixed light. Zero
  // where the panel faces the camera square-on (its reading zone), positive
  // on the edge that turns toward the light, negative on the one that turns
  // away — so the bow shows as a highlight along one rim and a deepening
  // along the other, which is what a bent sheet of glass does.
  const n = normalView.normalize()
  const ndl = n.dot(vec3(GLASS_LIGHT.x, GLASS_LIGHT.y, GLASS_LIGHT.z))
  const lit = asF(ndl.sub(o.litBase).mul(LIT_GAIN).clamp(-1, 1))

  // Centre→rim, 0..1 on a square metric so the corners read as rim too.
  const d = max(uvw.x.sub(0.5).abs(), uvw.y.sub(0.5).abs()).mul(2)
  // Distance to the nearest edge in PIXELS, for the rim line.
  const px = vec2(uvw.x.mul(o.sizePx.x), uvw.y.mul(o.sizePx.y))
  const edgePx = min(min(px.x, o.sizePx.x.sub(px.x)), min(px.y, o.sizePx.y.sub(px.y)))
  const rimLine = asF(float(1).sub(smoothstep(RIM_LINE_PX * 0.4, RIM_LINE_PX * 1.3, edgePx)))

  // The hole: a region the body lifts from (the character well), with a
  // one-pixel soft edge so it does not alias against the world.
  const c = o.clear
  const holeEdge = min(
    min(px.x.sub(c.x.mul(o.sizePx.x)), c.z.mul(o.sizePx.x).sub(px.x)),
    min(px.y.sub(c.y.mul(o.sizePx.y)), c.w.mul(o.sizePx.y).sub(px.y)),
  )
  const hasHole = c.z.greaterThan(c.x).and(c.w.greaterThan(c.y))
  const inHole = asF(hasHole.select(smoothstep(-1, 1, holeEdge), float(0)))

  // Body coverage: base at the centre, climbing toward the rim, deeper where
  // the surface turns away from the light, lifted inside the hole.
  const bodyA = asF(
    float(gl.body)
      .add(d.pow(EDGE_POW).mul(gl.edge))
      .add(lit.negate().max(0).mul(gl.edge * 0.6))
      .mul(float(1).sub(inHole))
      .clamp(0, 1),
  )
  // The highlight: the lit rim, plus the hairline at the boundary, both in the
  // rim colour. Strength rides `rimStrength`; the hairline brightens where the
  // edge is lit so it reads as a thickness catching light, not as a border.
  const glow = asF(lit.max(0).mul(d.pow(2)).mul(gl.rimStrength * 0.55))
  const hair = asF(rimLine.mul(gl.rimStrength).mul(lit.mul(0.5).add(0.7)))
  // The sweep: a band across the diagonal, travelling with the reveal and
  // fading as it completes. Nothing once the panel is fully there.
  const proj = uvw.x.mul(0.75).add(uvw.y.mul(0.65))
  const sweepPos = float(SWEEP_FROM).add(o.reveal.mul(SWEEP_TO - SWEEP_FROM))
  const band = asF(float(1).sub(proj.sub(sweepPos).abs().div(SWEEP_W)).max(0))
  const sweep = asF(band.mul(band).mul(float(1).sub(o.reveal)).mul(gl.sweep))
  const lightA = asF(glow.add(hair).add(sweep).clamp(0, 1))

  // Straight-alpha "over": marks over light over body. The composite mixes by
  // the coverage it is handed, so the colour has to be the un-premultiplied
  // average — divide by the total coverage, guarded for the empty case.
  const underA = asF(lightA.add(bodyA.mul(float(1).sub(lightA))))
  const underRgb = asV3(rim.mul(lightA).add(tint.mul(bodyA).mul(float(1).sub(lightA))))
  const totalA = asF(cover.add(underA.mul(float(1).sub(cover))))
  const totalRgb = asV3(markRgb.mul(cover).add(underRgb.mul(float(1).sub(cover))))
  mat.colorNode = totalRgb.div(totalA.max(1e-4))
  mat.opacityNode = totalA.mul(o.alpha).mul(o.reveal)
  return mat
}

/** A hex colour as the display-referred triple this pass wants — no sRGB
 *  decode, for the reason `configurePanelTexture` gives below. */
const displayRgb = (hex: number): [number, number, number] => {
  const c = new THREE.Color().setHex(hex, THREE.NoColorSpace)
  return [c.r, c.g, c.b]
}

/** Configure a canvas-backed texture for this pass. Exported because getting
 *  any of it wrong produces a panel that looks *dim* rather than *misconfigured*,
 *  which is a long afternoon. */
export function configurePanelTexture(t: THREE.Texture, anisotropy: number): void {
  // **No colour-space conversion, which is the opposite of what a texture
  // normally wants.** `SRGBColorSpace` is right for a texture feeding a lit,
  // tone-mapped scene. This pass is on the other side of that boundary: it
  // composites into the chain's output after `renderOutput` has already tone
  // mapped and encoded the frame, so the values it mixes with are
  // display-referred — and a decoded texture hands it linear ones instead.
  // Mid-tones land at roughly their own square: a 0.5 label arrives at 0.21,
  // and the panel looks faint no matter how far the ink is pushed.
  t.colorSpace = THREE.NoColorSpace
  // Panels are read at an angle at their outer thirds, where anisotropic
  // filtering is the difference between crisp micro-caps and mush.
  t.anisotropy = Math.max(1, Math.min(16, anisotropy))
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
}
