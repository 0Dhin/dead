/**
 * A panel's material (ADR 0017).
 *
 * Marks on glass and nothing else — there is no background wash, no rim, no
 * glow behind the type. What is here is the one effect that could not exist on
 * a flat overlay, and it acts on the content rather than on any surface behind
 * it.
 */

import * as THREE from 'three'
import { MeshBasicNodeMaterial, type UniformNode } from 'three/webgpu'
import { texture, uniform, uv, vec2, vec3 } from 'three/tsl'

/**
 * How far colour splits at a panel's outer edge, in UV.
 *
 * Tiny on purpose: at a fraction of a pixel it reads as curved glass, and one
 * pixel further it reads as a broken display. It grows with the square of the
 * distance from centre, because that is where the surface is actually bent —
 * a uniform split would be a filter over the panel rather than a property of
 * its shape.
 */
const CHROMA = 0.0015

/** Scanline strength. Deliberately barely there: this is a cue you notice only
 *  when it stops, which is what separates texture from ornament. */
const SCAN = 0.02
/** Panel pixels per scanline. The pitch is the whole ballgame — too fine and
 *  it aliases into broad moiré bands, and the curve makes that worse at the
 *  ends where the effective frequency is already highest. Well under the
 *  sampling limit, always. */
const SCAN_PITCH = 7

export interface PanelMaterialOpts {
  readonly map: THREE.Texture
  /** The panel's own height in CSS px — sets the scanline pitch so the lines
   *  are the same size on every panel rather than stretching with it. */
  readonly cssH: number
  /** Shared across every panel of a surface, so one write hides them all. */
  readonly alpha: UniformNode<'float', number>
  /** Drives the scan drift. Shared for the same reason. */
  readonly scanPhase: UniformNode<'float', number>
  /** Flat panels get no fringe — there is no bend for it to describe. */
  readonly bowed: boolean
}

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
    .mul(o.cssH / SCAN_PITCH)
    .add(o.scanPhase)
    .mul(Math.PI * 2)
    .sin()
    .mul(0.5)
    .add(0.5)

  if (o.bowed) {
    // Sagittal split — away from the centre, exactly as a real lens does. How
    // much a fragment splits depends on where it sits on the bend, which is
    // why this can only exist on geometry.
    const outX = uvw.x.sub(0.5).mul(2).abs()
    const shift = outX.mul(outX).mul(CHROMA)
    const off = vec2(shift.mul(uvw.x.sub(0.5).sign()), 0)
    const r = texture(o.map, uvw.add(off))
    const g = texture(o.map, uvw)
    const b = texture(o.map, uvw.sub(off))
    // Coverage takes the WIDEST of the three, or a fringe gets clipped by the
    // middle sample's alpha — a hard edge exactly where the effect is meant to
    // be softest.
    const cover = r.a.max(g.a).max(b.a)
    const marks = vec3(r.r, g.g, b.b)
    // Scanlines ride the marks and nothing else. With no surface to lie on
    // they would otherwise be lines drawn across empty space.
    mat.colorNode = marks.add(line.mul(SCAN).mul(cover))
    mat.opacityNode = cover.mul(o.alpha)
  } else {
    const t = texture(o.map, uvw)
    mat.colorNode = t.rgb.add(line.mul(SCAN).mul(t.a))
    mat.opacityNode = t.a.mul(o.alpha)
  }
  return mat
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

export { uniform }
