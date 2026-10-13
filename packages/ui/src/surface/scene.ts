/**
 * The UI surface: its own scene, its own camera, and the composite that puts
 * it on screen (ADR 0017).
 *
 * ── It is NOT in the world scene, and that is the whole design ────────────
 *
 * The obvious thing is to hang the panels in the world, where they would
 * inherit bloom for free. What they would also inherit is the fog, the colour
 * grade, the selective saturation, the depth of field and the vignette — and
 * a magazine readout that gets bluer as you walk into mist is describing the
 * wrong thing. The vignette is the sharpest case: it exists to close the world
 * in as the player is hurt, and it would darken the corners of a settings menu
 * for the same reason.
 *
 * So the UI has its own scene and its own camera, and **the camera never
 * moves**. That means the panels are screen-locked BY CONSTRUCTION rather than
 * by tracking the game camera each frame — there is no code path by which they
 * can drift, lag a frame behind, or inherit the shake. The world moves
 * underneath them, which is what a display strapped to a person should do.
 *
 * The trade is bloom: nothing accumulates the marks' light, so a panel that
 * wants a glow paints its own.
 */

import * as THREE from 'three'
import type { Node, UniformNode } from 'three/webgpu'
import { mix, pass, screenUV, uniform, vec4 } from 'three/tsl'
import { Panel, type Anchor, type PanelOpts, type SafeInsets } from './panel'

/**
 * Distance from the fixed camera, and the lens.
 *
 * **DIST is genuinely arbitrary and changing it does nothing.** Worth knowing
 * before anyone spends an afternoon on it: `worldPerCssPx` is derived from
 * DIST, so a panel's world size scales with it, and so does its bulge — every
 * ratio that decides what the picture looks like is invariant. Doubling it
 * moves the whole scene twice as far away and twice as large, which is the
 * same image.
 *
 * **FOV is the lens, and it is the only knob here that changes anything.** The
 * same derivation means a panel keeps its SCREEN size at any FOV — the layout
 * is untouched — while its world size, and therefore its bulge and the depth
 * its tilt reaches through, scale with `tan(FOV/2)`. So a wider angle buys
 * stronger foreshortening and a deeper-reading curve on exactly the same
 * layout: a 24 mm lens instead of a 50 mm, pointed at the same set.
 */
const DIST = 10
/**
 * **50°, and widening it was tried and reverted.**
 *
 * The sweep is real and the maths behind it holds — a wider angle does buy
 * stronger foreshortening on an untouched layout. It still looked worse, and
 * the reason is worth writing down because it applies to every future attempt
 * at "more dramatic" here:
 *
 * **The only cue this surface has for being curved is the distortion of its
 * own content.** A curved glass panel in a film interface reads as glass
 * because of specular, a rim highlight, thickness, and what refracts behind
 * it. This one has none of those — it is flat emissive marks on an invisible
 * surface. So the moment the bend gets strong enough to notice, the thing you
 * notice is a sagging baseline and a rotated wordmark, and those read as a
 * rendering fault rather than as a point of view.
 *
 * Which means the ceiling is not in this number. Turning it up harder cannot
 * work; the effect needs MATERIAL cues before it can afford more geometry.
 */
const FOV = 50

/** How far the world is dimmed behind an open menu, as a multiplier.
 *
 *  The menu dims the world DELIBERATELY rather than inheriting the vignette,
 *  which is the difference between a designed backdrop and a side effect.
 *  0.42 (from 0.35): the menu's glass now carries a body of its own (ADR
 *  0122), so the world under the panel lands near where it did, and the
 *  character well — where the glass lifts — shows the body a step brighter
 *  than it used to. Dark enough that white type sits clear of a headlight
 *  cone; light enough that the world is still legibly there — you are not
 *  paused, and the picture should keep saying so. */
const MENU_DIM = 0.42

/** Scan drift, in lines per second. Slow enough to read as a process rather
 *  than as movement. */
const SCAN_SPEED = 0.3

/** `@types/three` models parts of the TSL surface more narrowly than the
 *  runtime does — the same typings gap the world's post stack papers over at
 *  exactly one seam per file. This is that seam. */
type Vec4Tsl = Node<'vec4'>
type Vec3Tsl = Node<'vec3'>
const asVec4 = (n: unknown): Vec4Tsl => n as Vec4Tsl
const asVec3 = (n: unknown): Vec3Tsl => n as Vec3Tsl

const ANCHOR_X: Record<string, number> = { left: 0, center: 0.5, right: 1 }
const ANCHOR_Y: Record<string, number> = { top: 0, center: 0.5, bottom: 1 }

export type { SafeInsets }

function anchorFractions(a: Anchor): { fx: number; fy: number } {
  if (a === 'center') return { fx: 0.5, fy: 0.5 }
  const parts = a.split('-')
  // 'top' / 'bottom' alone centre horizontally; 'left' / 'right' alone centre
  // vertically. Anything hyphenated names both.
  const fy = ANCHOR_Y[parts[0]] ?? 0.5
  const fx = parts.length > 1 ? (ANCHOR_X[parts[1]] ?? 0.5) : (ANCHOR_X[parts[0]] ?? 0.5)
  return { fx, fy }
}

/**
 * Where a panel's leading edge lands on one axis, in CSS px, before the
 * caller's offset.
 *
 * An EDGE anchor (fraction 0 or 1) lands on the SAFE edge — inside the notch
 * and the home indicator. A CENTRED axis (0.5) lands on the true middle of the
 * frame, never the middle of the safe area: the notch is on one side only, so
 * centring in the safe area slid the crosshair off the screen centre that every
 * shot and every pick is aimed through (aim is camera-orientation based).
 */
export function anchorEdgePx(frame: number, insetLo: number, insetHi: number, f: number, size: number): number {
  if (f === 0.5) return (frame - size) / 2
  const safe = Math.max(1, frame - insetLo - insetHi)
  return insetLo + f * safe - f * size
}

export class UiSurface {
  readonly scene = new THREE.Scene()
  readonly camera: THREE.PerspectiveCamera
  /**
   * Everything hangs off this, and it NEVER MOVES.
   *
   * There used to be a second, rotating group: a damped lag on the look, so
   * the panels swung a little as the player turned. It is the motion The
   * Division is praised for and it did not survive contact with this game —
   * see ADR 0017's addendum. The angle is what carries the effect; the
   * movement only made a readout hard to find.
   */
  readonly root = new THREE.Group()
  /** Fades the entire UI. One write hides everything. */
  readonly alpha: UniformNode<'float', number> = uniform(1)
  /** Multiplies the world behind the UI. 1 = untouched. */
  readonly dim: UniformNode<'float', number> = uniform(1)
  /**
   * A full-frame edge wash, 0 = none.
   *
   * Generic on purpose — this is "tint the edges of the frame", not "show
   * damage". It exists because some things a HUD must say cannot be a panel:
   * an edge gradient covers the whole screen, and painting one onto a canvas
   * the size of the frame would mean re-rasterising a megapixel of smooth
   * gradient on every frame of its decay. As a uniform it is free, and the
   * graph is still built exactly once (ADR 0011).
   */
  readonly tint: UniformNode<'float', number> = uniform(0)
  readonly tintColor = uniform(new THREE.Color(1, 1, 1))
  readonly scanPhase: UniformNode<'float', number> = uniform(0)

  private readonly panels: Panel[] = []
  private passNode: ReturnType<typeof pass> | null = null
  private frameW = 1
  private frameH = 1
  private dpr = 1
  private anisotropy = 4
  private dimTarget = 1
  private readonly reducedMotion: boolean

  constructor() {
    this.camera = new THREE.PerspectiveCamera(FOV, 2, 0.1, 100)
    this.reducedMotion =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    this.scene.add(this.root)
  }

  /** The viewer asked for less motion. Read by anything that would otherwise
   *  animate a panel's arrival (the scan drift already honours it here). */
  get prefersReducedMotion(): boolean {
    return this.reducedMotion
  }

  /** Add a panel. It is placed immediately, so a panel created after the first
   *  resize is correct on the frame it appears rather than one later. */
  panel(opts: PanelOpts): Panel {
    const p = new Panel(opts, this.alpha, this.scanPhase)
    this.panels.push(p)
    this.root.add(p.mesh)
    this.layoutPanel(p)
    return p
  }

  /** World units per CSS pixel at the panels' distance. The one place this
   *  conversion happens — see the note in `panel.ts` about one texel being one
   *  screen pixel. */
  private get worldPerCssPx(): number {
    return (2 * DIST * Math.tan((FOV * Math.PI) / 360)) / Math.max(1, this.frameH)
  }

  /**
   * The SAFE AREA (CSS px): how far each edge of the frame is under a notch,
   * a rounded corner or a home indicator. Anchored panels land inside it;
   * the camera frame itself is untouched, so a centred panel stays centred
   * on the screen and only the edges move in. Zero everywhere on a desk.
   */
  private insets: SafeInsets = { left: 0, top: 0, right: 0, bottom: 0 }

  resize(cssWidth: number, cssHeight: number, dpr: number, maxAnisotropy = 4, insets?: SafeInsets): void {
    this.frameW = Math.max(1, cssWidth)
    this.frameH = Math.max(1, cssHeight)
    this.dpr = dpr
    this.anisotropy = maxAnisotropy
    if (insets) this.insets = insets
    this.camera.aspect = this.frameW / this.frameH
    this.camera.updateProjectionMatrix()
    for (const p of this.panels) this.layoutPanel(p)
  }

  /**
   * Re-place one panel after the caller wrote `offset` (or size). Resize
   * already walks every panel; this is the per-panel door a floating stick
   * needs so it can sit under a thumb without rebuilding the whole surface.
   */
  layout(p: Panel): void {
    this.layoutPanel(p)
  }

  private layoutPanel(p: Panel): void {
    const u = this.worldPerCssPx
    // A responsive panel re-derives its geometry from the frame before
    // anything is measured against it.
    if (p.opts.responsive) {
      const r = p.opts.responsive(this.frameW, this.frameH, this.insets)
      if (r.w !== undefined) p.cssW = Math.max(1, Math.round(r.w))
      if (r.h !== undefined) p.cssH = Math.max(1, Math.round(r.h))
      if (r.scale !== undefined) p.scale = Math.max(0.05, r.scale)
      if (r.offset !== undefined) p.offset = r.offset
    }
    const { fx, fy } = anchorFractions(p.opts.anchor)
    const [ox, oy] = p.offset
    // The panel's own anchor corner lands on the frame's, plus the offset.
    const magPx = p.scale
    const ins = this.insets
    const leftPx = anchorEdgePx(this.frameW, ins.left, ins.right, fx, p.cssW * magPx) + ox
    const topPx = anchorEdgePx(this.frameH, ins.top, ins.bottom, fy, p.cssH * magPx) + oy
    const centreX = leftPx + (p.cssW * magPx) / 2
    const centreY = topPx + (p.cssH * magPx) / 2

    // `scale` magnifies the footprint only — the panel's own coordinate space
    // is untouched, so its layout is identical at every scale.
    const w = p.cssW * u * magPx
    const h = p.cssH * u * magPx
    // Pushed BACK by exactly the bulge, so the NEAREST part of a bowed panel —
    // its corners, where both curve terms peak — lands at DIST. The sign is not
    // cosmetic: the other way round the corners sit at DIST − bulge, and since
    // projected size goes as 1/z the whole panel is magnified by however much
    // curvature was dialled in. It overflows its own footprint, which reads as
    // a layout bug rather than as the curve being too strong.
    const pos = new THREE.Vector3(
      (centreX - this.frameW / 2) * u,
      -(centreY - this.frameH / 2) * u,
      -DIST - p.maxBulge(w, h),
    )
    p.place(w, h, pos, this.dpr, this.anisotropy)
  }

  /**
   * Advance the things that move without a repaint — the scan drift and the
   * menu's dim. Separate from painting because it happens every frame and the
   * repaint does not, which is the whole point of them being uniforms.
   */
  tick(dt: number): void {
    if (!this.reducedMotion) this.scanPhase.value = (this.scanPhase.value + dt * SCAN_SPEED) % 1
    // The dim eases rather than snapping — a menu that blacks the world out on
    // the frame it opens reads as a load screen.
    const k = 1 - Math.exp(-9 * Math.max(0, dt))
    this.dim.value += (this.dimTarget - this.dim.value) * k
  }

  /** Ask for the world behind the UI to be dimmed (menu open) or not. */
  setDimmed(on: boolean): void {
    this.dimTarget = on ? MENU_DIM : 1
  }

  /**
   * Hang the UI on the end of a world's post chain.
   *
   * Called from the world's post-graph builder, and it must be the LAST
   * operation — everything upstream is the world's look, and none of it may
   * reach the UI. The pass is created once and reused across tier rebuilds, so
   * a graphics-preset change does not leak a render target per switch.
   */
  composite(node: unknown): Vec4Tsl {
    if (!this.passNode) {
      this.passNode = pass(this.scene, this.camera)
      // No MRT: nothing downstream wants the UI's normals or depth, and asking
      // for them costs two more full-size targets.
      this.passNode.setMRT(null)
    }
    const src = asVec4(node)
    const ui = this.passNode.getTextureNode()
    let world = asVec3(asVec3(src.rgb).mul(this.dim))
    // The edge wash goes UNDER the panels, not over them: it is a thing
    // happening to the world, and a readout that reddened with it would be
    // reporting its own decoration.
    const d = asVec3(screenUV.sub(0.5).mul(2)).length()
    // Hugging the EDGES, not spreading from the middle. A falloff that starts at
    // 0.42 covers most of the frame by the time it is at strength — measured
    // live, it read as the screen being flooded rather than rimmed, which is
    // the difference between a warning and a punishment.
    world = asVec3(mix(world, asVec3(this.tintColor), d.smoothstep(0.68, 1.3).mul(this.tint)))
    // `alpha` is already in every panel's coverage (`panelMaterial`); applying
    // it here too ran every fade at alpha² — the title's leave and the HUD's
    // arrival were steeper than the curves they claimed (ADR 0122's review).
    return asVec4(vec4(mix(world, asVec3(ui.rgb), ui.a), src.a))
  }

  /**
   * Take a panel off the surface and free it.
   *
   * The counterpart to {@link panel}, and it exists because not every panel
   * is for the whole session: a screen shown once at the start (a title) owns
   * the two largest canvases in the app and will never draw again, and on a
   * device whose whole budget is counted in megapixels that is not a thing to
   * leave resident. Hiding it is not enough — an invisible panel keeps its
   * canvas, its texture and its geometry, and `resize` goes on re-placing it.
   *
   * Removing rather than only disposing, and both here rather than at the
   * caller: a disposed panel still in the list would be RESURRECTED by the
   * next resize (`place` rebuilds the geometry and re-uploads the texture),
   * which is a bug with no symptom until somebody turns their phone.
   */
  remove(p: Panel): void {
    const i = this.panels.indexOf(p)
    if (i < 0) return
    this.panels.splice(i, 1)
    this.root.remove(p.mesh)
    p.dispose()
  }

  /** Panel meshes, for the pointer router to raycast. */
  get meshes(): readonly THREE.Mesh[] {
    return this.panels.filter((p) => p.visible).map((p) => p.mesh)
  }

  panelOf(mesh: THREE.Object3D): Panel | null {
    return this.panels.find((p) => p.mesh === mesh) ?? null
  }

  dispose(): void {
    for (const p of this.panels) p.dispose()
    this.panels.length = 0
  }
}
