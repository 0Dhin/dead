/**
 * One panel: a canvas painted in its own CSS-pixel space, mapped onto a quad
 * that sits at an angle in the UI scene (ADR 0017).
 *
 * ── One texel is one screen pixel, and everything depends on it ───────────
 *
 * A panel declares its size in CSS pixels and is then placed so it occupies
 * exactly that much of the frame. If the two disagree, **every mark on the
 * panel is silently rescaled** — and the symptom looks like the type being the
 * wrong size rather than like a mapping bug, which is a long way to travel for
 * a division. `worldPerCssPx` on the surface is the one place that conversion
 * happens; nothing here invents its own.
 */

import * as THREE from 'three'
import type { UniformNode } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { GLASS_LIGHT, configurePanelTexture, panelMaterial, type GlassSpec } from './material'

/** CSS px each frame edge is unsafe by — see `UiSurface.resize`. */
export interface SafeInsets {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export type Anchor =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'left'
  | 'center'
  | 'right'
  | 'bottom-left'
  | 'bottom'
  | 'bottom-right'

export interface PanelOpts {
  /** The panel's own coordinate space, in CSS px. The layout and the painter
   *  both work in this. */
  readonly cssW: number
  readonly cssH: number
  readonly anchor: Anchor
  /** CSS px from the anchor: +x right, +y down. */
  readonly offset?: readonly [number, number]
  /**
   * Degrees. This is THE angle — the thing that makes the UI read as part of
   * the scene rather than as a sticker on the frame.
   *
   * Positive yaw turns the panel's right edge away from the viewer. The
   * convention that makes a layout look composed rather than random is to toe
   * every panel IN toward the centre of the frame, so the set reads as a
   * shallow cockpit wrapped around the player.
   */
  readonly yaw?: number
  readonly pitch?: number
  /** 0 = flat, 1 = the full concave bow. Bowed panels get the chromatic
   *  fringe; flat ones do not, because there is no bend to describe. */
  readonly bow?: number
  /**
   * Magnify the panel on screen WITHOUT changing its coordinate space.
   *
   * This is what a "HUD scale" setting must do, and the obvious alternative is
   * wrong in a way that is easy to miss: scaling `cssW`/`cssH` instead gives
   * the layout more ROOM at the same type size, so the readout does not get
   * bigger — it gets emptier — and every fixed offset inside it drifts away
   * from the edge it was measured against. Scaling the world footprint leaves
   * the layout untouched and simply makes it larger in the frame, which is
   * what the player asked for. The backing canvas grows with it, so magnifying
   * costs resolution nowhere.
   */
  readonly scale?: number
  /**
   * Re-derive size, magnification and offset from the frame, on every resize.
   *
   * ONE hook rather than three, because they are one decision: a responsive
   * panel that recomputed its size but not its margin drifts away from the
   * edge it was measured against, and one that recomputed its scale but not
   * its size fills a different fraction of every monitor. Whatever it omits
   * keeps the static value declared above.
   *
   * This is where an interface stops being a fixed number of pixels and starts
   * being a fraction of somebody's screen — which is the difference between a
   * UI that looks designed on a laptop and lost on a 4K display.
   */
  readonly responsive?: (frameW: number, frameH: number, insets: SafeInsets) => PanelLayout
  /**
   * The glass this panel is drawn on (ADR 0122) — a tinted body that thickens
   * toward the rim, a highlight keyed to the surface normal, a sweep on
   * reveal. Omit for marks alone, which is right for anything that must be
   * geometrically true (a reticle) or is not a surface at all (a stick).
   */
  readonly glass?: GlassSpec
}

/** What {@link PanelOpts.responsive} may re-derive. Omitted fields keep the
 *  panel's static values. */
export interface PanelLayout {
  /** Design-space size in CSS px — the coordinates the layout works in. */
  readonly w?: number
  readonly h?: number
  /** Footprint magnification; does not touch the coordinate space. */
  readonly scale?: number
  /** CSS px from the anchor, in FRAME space. */
  readonly offset?: readonly [number, number]
}

/** Bow at the ends as a fraction of the panel's half-WIDTH, and at the top and
 *  bottom as a fraction of its half-height.
 *
 *  Scaled by half-WIDTH, and that is the whole reason a first attempt at this
 *  reads as flat: scaling the horizontal bulge by the half-height is the
 *  natural-looking choice and it is nearly a no-op on a wide panel, where a
 *  bulge measured in half-heights is a rounding error across the span. */
const CURVE_X = 0.17
const CURVE_Y = 0.38

/**
 * **The profile exponent — the knob that separates "more curve" from "more
 * dramatic edges", which are not the same request.**
 *
 * The surface was a paraboloid: depth ∝ u². A parabola distributes its bend
 * evenly, so turning the coefficient up bends the MIDDLE of the panel as hard
 * as the rim — and the middle is where the type is. That is why a stronger
 * bow read as worse rather than as more: it was buying drama at the rim by
 * charging the reading zone for it.
 *
 * Raising the exponent changes the SHAPE rather than the amount. At |u| = 1
 * the depth is identical whatever the power, so the rim is untouched; at
 * |u| = 0.5 a cubic is half the depth of a parabola and a quartic a quarter.
 * The panel goes flat where it is read and keeps everything it had where it is
 * only seen.
 *
 * 3 rather than 4: past a cubic the transition starts to read as a crease
 * rather than a curve, which is a different (and cheaper-looking) effect.
 */
const CURVE_POW = 3

/**
 * How far colour splits at the panel's edge, in PIXELS of its own canvas.
 *
 * Sub-pixel on purpose. Below about half a pixel the split reads as the edge
 * of a mark softening — which is what curved glass does — and above it, it
 * reads as chromatic fringing, which is what a broken monitor does. It is also
 * the only place hue enters this interface at all, so it has to stay under the
 * threshold where a viewer can name the colour.
 */
const CHROMA_PX = 0.35
/** Panel pixels per scanline. The pitch is the whole ballgame — too fine and
 *  it aliases into broad moiré bands, and the curve makes that worse at the
 *  ends where the effective frequency is already highest. Well under the
 *  sampling limit, always. */
const SCAN_PITCH = 7


/**
 * Where the materialise starts, as a scale about the panel's centre. Three
 * percent: enough that the panel visibly ARRIVES from a little further away,
 * too little to read as a zoom. Depth parallax as a permanent look was tried
 * and rejected (ADR 0017); a transient on reveal is a different thing — it
 * sells the surface having depth on the one frame that question is asked.
 */
const REVEAL_SCALE_FROM = 0.97

/** Scratch for the centre normal in `place`. */
const FACING = new THREE.Vector3()

// Denser than a parabola needs. The profile is now cubic, so nearly all of
// its bend happens in the outer third — a coarse grid would facet exactly
// where the curve is most visible.
const SEG_BOWED = 64
const SEG_BOWED_Y = 12

export class Panel {
  readonly mesh: THREE.Mesh
  readonly canvas: HTMLCanvasElement
  readonly ctx: CanvasRenderingContext2D
  readonly opts: PanelOpts
  /** The panel's LIVE geometry. Equal to the static `opts` values unless
   *  `responsive` is re-deriving them from the frame. Read these, not `opts`. */
  cssW: number
  cssH: number
  scale: number
  offset: readonly [number, number]
  private readonly texture: THREE.CanvasTexture
  private geom: THREE.BufferGeometry
  private readonly chroma: UniformNode<'float', number> = uniform(0)
  private readonly scanScale: UniformNode<'float', number> = uniform(1)
  private readonly sizePx: UniformNode<'vec2', THREE.Vector2> = uniform(new THREE.Vector2(1, 1))
  private readonly revealU: UniformNode<'float', number> = uniform(1)
  private readonly clearU: UniformNode<'vec4', THREE.Vector4> = uniform(new THREE.Vector4(0, 0, 0, 0))
  private readonly litBase: UniformNode<'float', number> = uniform(GLASS_LIGHT.z)
  private dpr = 1
  /** `rev` of the state at the last paint. Anything else means a repaint is
   *  due — which is what makes a still frame cost nothing. */
  private paintedRev = -1

  constructor(opts: PanelOpts, alpha: UniformNode<'float', number>, scanPhase: UniformNode<'float', number>) {
    this.opts = opts
    this.cssW = opts.cssW
    this.cssH = opts.cssH
    this.scale = opts.scale ?? 1
    this.offset = opts.offset ?? [0, 0]
    this.canvas = document.createElement('canvas')
    const c = this.canvas.getContext('2d')
    if (!c) throw new Error('@schizo/ui: a panel needs a 2D context')
    this.ctx = c
    this.texture = new THREE.CanvasTexture(this.canvas)
    configurePanelTexture(this.texture, 4)
    this.geom = this.build(1, 1)
    this.mesh = new THREE.Mesh(
      this.geom,
      panelMaterial({
        map: this.texture,
        chroma: this.chroma,
        scanScale: this.scanScale,
        sizePx: this.sizePx,
        alpha,
        reveal: this.revealU,
        clear: this.clearU,
        litBase: this.litBase,
        scanPhase,
        bowed: (opts.bow ?? 0) > 0,
        glass: opts.glass ?? null,
      }),
    )
    // A UI panel is always in front of the camera by construction, and its
    // bounding sphere is meaningless once the root is being rotated by the
    // drift — culling it can only ever be wrong.
    this.mesh.frustumCulled = false
  }

  get visible(): boolean {
    return this.mesh.visible
  }

  /** Hiding a panel culls it from the pass entirely, which is how the menu
   *  costs nothing while closed. */
  set visible(v: boolean) {
    this.mesh.visible = v
  }

  /**
   * How far the panel has MATERIALISED, 0..1 (ADR 0122).
   *
   * Two things ride it and neither rebuilds anything: the coverage (a
   * uniform) and a small scale about the panel's own centre (the mesh's
   * scale — the geometry is untouched, so the layout the raycast sees is the
   * same one the painter drew). The glass's reveal sweep reads the same
   * number. A panel that is simply there sits at 1.
   */
  setReveal(r: number): void {
    const k = Math.max(0, Math.min(1, r))
    this.revealU.value = k
    const sc = REVEAL_SCALE_FROM + (1 - REVEAL_SCALE_FROM) * k
    this.mesh.scale.setScalar(sc)
  }

  /**
   * Leave a region of the GLASS clear, in the panel's own CSS px, or none.
   * The marks still draw there; only the body lifts — this is how a menu keeps
   * a window onto the world (the character well) on a panel that otherwise
   * has a body.
   */
  setClear(r: { x: number; y: number; w: number; h: number } | null): void {
    if (!r || r.w <= 0 || r.h <= 0) {
      this.clearU.value.set(0, 0, 0, 0)
      return
    }
    const w = Math.max(1, this.cssW)
    const h = Math.max(1, this.cssH)
    // Texture V runs bottom-up while the layout runs top-down, so the rect's
    // vertical span flips — the material reads `uv()` and the canvas paints
    // with `y` down, and getting this backwards puts the hole at the wrong end.
    this.clearU.value.set(r.x / w, 1 - (r.y + r.h) / h, (r.x + r.w) / w, 1 - r.y / h)
  }

  /** How far toward the viewer the surface stands at `(u, v)`, both −1..1.
   *  A paraboloid rather than a true cylinder section: over this angular range
   *  the two are indistinguishable, and the paraboloid has no trigonometry, no
   *  pole and no seam. */
  private bulge(u: number, v: number, w: number, h: number): number {
    const b = this.opts.bow ?? 0
    if (b <= 0) return 0
    // `abs` then power, so an odd exponent stays symmetric about the centre.
    const fu = Math.pow(Math.abs(u), CURVE_POW)
    const fv = Math.pow(Math.abs(v), CURVE_POW)
    return b * (CURVE_X * fu * (w / 2) + CURVE_Y * fv * (h / 2))
  }

  /** The maximum bulge, reached at the corners where both terms peak. */
  maxBulge(w: number, h: number): number {
    return this.bulge(1, 1, w, h)
  }

  private build(w: number, h: number): THREE.BufferGeometry {
    const bowed = (this.opts.bow ?? 0) > 0
    const nx = bowed ? SEG_BOWED : 1
    const ny = bowed ? SEG_BOWED_Y : 1
    const pos: number[] = []
    const uvs: number[] = []
    const idx: number[] = []
    for (let j = 0; j <= ny; j++) {
      const v = (j / ny) * 2 - 1
      for (let i = 0; i <= nx; i++) {
        const u = (i / nx) * 2 - 1
        pos.push((u * w) / 2, (-v * h) / 2, this.bulge(u, v, w, h))
        uvs.push(i / nx, 1 - j / ny)
      }
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i
        const b = a + 1
        const c = a + nx + 1
        const d = c + 1
        idx.push(a, c, b, b, c, d)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    g.setIndex(idx)
    g.computeVertexNormals()
    return g
  }

  /**
   * Size the quad and the canvas. Called by the surface, which owns the
   * CSS-px→world conversion.
   *
   * `dpr` is the renderer's CURRENT pixel ratio so the texture matches the
   * buffer it will be sampled into: overshooting wastes memory, undershooting
   * is visible.
   */
  place(worldW: number, worldH: number, pos: THREE.Vector3, dpr: number, anisotropy: number): void {
    this.geom.dispose()
    this.geom = this.build(worldW, worldH)
    this.mesh.geometry = this.geom
    this.mesh.position.copy(pos)
    this.mesh.rotation.set(
      THREE.MathUtils.degToRad(this.opts.pitch ?? 0),
      THREE.MathUtils.degToRad(this.opts.yaw ?? 0),
      0,
    )
    // The glass's lit term is measured from THIS panel's own facing, or a
    // toed-in readout reads as a constant lean rather than as a bend.
    this.litBase.value = FACING.set(0, 0, 1).applyEuler(this.mesh.rotation).dot(GLASS_LIGHT)

    // The backing canvas carries the magnification too, so a scaled-up panel
    // is drawn at more device pixels rather than being stretched.
    // Both are re-derived from the LIVE size, or a responsive panel's fringe
    // and scanlines stretch with it.
    this.chroma.value = CHROMA_PX / Math.max(1, this.cssW)
    this.scanScale.value = this.cssH / SCAN_PITCH
    this.sizePx.value.set(Math.max(1, this.cssW), Math.max(1, this.cssH))

    this.dpr = Math.max(1, Math.min(3, dpr)) * this.scale
    const pw = Math.round(this.cssW * this.dpr)
    const ph = Math.round(this.cssH * this.dpr)
    const resized = this.canvas.width !== pw || this.canvas.height !== ph
    this.canvas.width = pw
    this.canvas.height = ph
    // **Dispose on a size change, or the panel ghosts.** Re-uploading a canvas
    // whose dimensions changed does not reallocate the GPU texture behind it:
    // the new image goes into the old allocation and whatever the previous,
    // larger canvas left outside it stays there. It reads as the panel being
    // drawn twice rather than as a texture-lifetime problem.
    if (resized) this.texture.dispose()
    configurePanelTexture(this.texture, anisotropy)
    // A resize clears the canvas, so whatever was drawn is gone whatever `rev`
    // says.
    this.paintedRev = -1
  }

  /**
   * Repaint if the state moved. Cheap to call every frame — and it is called
   * every frame, which is the point: the painter is a pure function of state,
   * so a frame that changes nothing does no work at all.
   */
  paint(rev: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): boolean {
    if (rev === this.paintedRev) return false
    this.paintedRev = rev
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    this.ctx.clearRect(0, 0, this.cssW, this.cssH)
    draw(this.ctx, this.cssW, this.cssH)
    this.texture.needsUpdate = true
    return true
  }

  /** Force the next `paint` to draw regardless of `rev` — after a token change
   *  or any other reason the same state should look different. */
  invalidate(): void {
    this.paintedRev = -1
  }

  dispose(): void {
    this.geom.dispose()
    this.texture.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
  }
}
