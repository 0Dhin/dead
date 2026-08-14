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
import { configurePanelTexture, panelMaterial } from './material'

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
   * Re-derive the panel's CSS size from the frame's, on every resize.
   *
   * Most panels want a fixed size — a magazine readout is the same size on
   * every monitor, because it is sized against the player's eye rather than
   * the window. A full-screen surface is the exception: a menu that stayed
   * 1280 wide would hang off the sides of a smaller window, and one that
   * stayed 1280 wide on a 4K display would sit in the middle looking lost.
   */
  readonly sizer?: (frameW: number, frameH: number) => { w: number; h: number }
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
}

/** Bow at the ends as a fraction of the panel's half-WIDTH, and at the top and
 *  bottom as a fraction of its half-height.
 *
 *  Scaled by half-WIDTH, and that is the whole reason a first attempt at this
 *  reads as flat: scaling the horizontal bulge by the half-height is the
 *  natural-looking choice and it is nearly a no-op on a wide panel, where a
 *  bulge measured in half-heights is a rounding error across the span. */
const CURVE_X = 0.13
const CURVE_Y = 0.3

const SEG_BOWED = 48
const SEG_BOWED_Y = 8

export class Panel {
  readonly mesh: THREE.Mesh
  readonly canvas: HTMLCanvasElement
  readonly ctx: CanvasRenderingContext2D
  readonly opts: PanelOpts
  /** The panel's live coordinate space. Equal to `opts.cssW/cssH` unless a
   *  `sizer` is re-deriving it from the frame. Read these, not `opts`. */
  cssW: number
  cssH: number
  private readonly texture: THREE.CanvasTexture
  private geom: THREE.BufferGeometry
  private dpr = 1
  /** `rev` of the state at the last paint. Anything else means a repaint is
   *  due — which is what makes a still frame cost nothing. */
  private paintedRev = -1

  constructor(opts: PanelOpts, alpha: UniformNode<'float', number>, scanPhase: UniformNode<'float', number>) {
    this.opts = opts
    this.cssW = opts.cssW
    this.cssH = opts.cssH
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
        cssH: opts.cssH,
        alpha,
        scanPhase,
        bowed: (opts.bow ?? 0) > 0,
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

  /** How far toward the viewer the surface stands at `(u, v)`, both −1..1.
   *  A paraboloid rather than a true cylinder section: over this angular range
   *  the two are indistinguishable, and the paraboloid has no trigonometry, no
   *  pole and no seam. */
  private bulge(u: number, v: number, w: number, h: number): number {
    const b = this.opts.bow ?? 0
    if (b <= 0) return 0
    return b * (CURVE_X * u * u * (w / 2) + CURVE_Y * v * v * (h / 2))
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

    // The backing canvas carries the magnification too, so a scaled-up panel
    // is drawn at more device pixels rather than being stretched.
    this.dpr = Math.max(1, Math.min(3, dpr)) * (this.opts.scale ?? 1)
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
