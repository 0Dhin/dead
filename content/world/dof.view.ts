import * as THREE from 'three'
import {
  NodeMaterial,
  NodeUpdateType,
  QuadMesh,
  RenderTarget,
  RendererUtils,
  TempNode,
} from 'three/webgpu'
import type { Node, TextureNode, UniformNode } from 'three/webgpu'
import {
  Fn,
  If,
  Loop,
  convertToTexture,
  cos,
  float,
  int,
  interleavedGradientNoise,
  ivec2,
  luminance,
  mix,
  outputStruct,
  passTexture,
  property,
  screenCoordinate,
  sin,
  texture,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec4,
} from 'three/tsl'

/**
 * GATHER DEPTH OF FIELD — the tile-dilated gather (docs/gather-dof.md),
 * replacing three's `DepthOfFieldNode` and the aim-ramp mix that patched it.
 *
 * What the addon could not give us, in the order it hurt:
 *
 *  · an EXACT resting picture — its composite blended by CoC alone, so zero
 *    bokeh still replaced most of the frame with a half-res copy of itself.
 *    Here CoC is scaled by the aim ramp at the SOURCE, so at rest every tile
 *    reads "nothing to gather" and the composite hands the source pixel
 *    through untouched. The invariant is structural, not a mix.
 *  · resting COST — its 64+16 taps ran at full kernel reach every frame
 *    (~1.2 ms). Here the gather loop hides behind a per-pixel tile test, so
 *    an all-sharp frame pays five nearly-empty passes.
 *  · a sane mid-band — partially-defocused pixels blend toward a properly
 *    weighted half-res gather, not a `max()`-dilated blob chain.
 *  · HDR bokeh — this runs in LINEAR, before the tone map (the addon ran in
 *    display space), so the muzzle flash makes discs instead of grey smears,
 *    and a defocused highlight still feeds bloom like any bright thing.
 *
 * The near field gathers through the DILATED tile CoC, which is what lets a
 * foreground arm's blur spread past its own silhouette — the one thing a
 * plain gather structurally cannot do.
 *
 * All CoC values live in HALF-RES PIXELS everywhere (the gather's working
 * resolution); the composite works in the same units. One unit, no factor-2
 * bugs between passes.
 */

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

/** Kernel ceiling, in half-res pixels (≈2× that on screen). Where the whole
 *  cost/blur trade lives: radius costs nothing until a tile asks for it. */
const MAX_COC = 12

/** Full-res pixels per CoC tile. 16 keeps the tile pass trivial; the DILATE
 *  pass must then reach ±2 tiles (32 full-res px) to cover MAX_COC's screen
 *  reach of ~24 full-res px — `dof.test.ts` pins that inequality. */
const TILE_PX = 16

/** The gather kernel: three rings on the unit disc. 48 taps at full radius —
 *  the addon spent 80 every frame regardless; these hide behind the tile
 *  test and the per-pixel IGN rotation turns ring aliasing into noise the
 *  half→full bilinear upsample then eats. */
const RINGS: Array<{ taps: number; r: number }> = [
  { taps: 8, r: 0.38 },
  { taps: 16, r: 0.7 },
  { taps: 24, r: 1 },
]

/** Where the far field starts owning the pixel, in half-res CoC px — below
 *  this the source is sharp enough that replacing it buys nothing. */
const FAR_BLEND_LO = 0.4
const FAR_BLEND_HI = 1.6

/** Near-field coverage ramp: how much gathered foreground weight it takes to
 *  own a pixel. Low end above zero so one stray tap cannot haze a sharp
 *  background; high end below one so a genuinely covered pixel commits. */
const NEAR_COV_LO = 0.12
const NEAR_COV_HI = 0.75

/** Karis highlight weight (1/(1+luma)) tames HDR fireflies in the prefilter;
 *  this floor keeps a genuinely bright disc from being averaged into grey. */
const KARIS_FLOOR = 0.05

type FloatTsl = ReturnType<typeof float>
const asFloat = (n: unknown): FloatTsl => n as FloatTsl

const _quadMesh = /*@__PURE__*/ new QuadMesh()
const _size = /*@__PURE__*/ new THREE.Vector2()
let _rendererState: unknown

/** The kernel as data: x, y on the unit disc, z = the tap's radius fraction
 *  (its distance from centre), so the shader never recomputes a length. */
function kernelOffsets(): THREE.Vector3[] {
  const out: THREE.Vector3[] = []
  for (const ring of RINGS) {
    for (let i = 0; i < ring.taps; i++) {
      const a = (i / ring.taps) * Math.PI * 2
      out.push(new THREE.Vector3(Math.cos(a) * ring.r, Math.sin(a) * ring.r, ring.r))
    }
  }
  return out
}
const KERNEL = kernelOffsets()

export class GatherDofNode extends TempNode {
  static get type(): string {
    return 'GatherDofNode'
  }

  textureNode: TextureNode
  viewZNode: Node
  focusNode: UniformNode<'float', number>
  focalLengthNode: number
  bokehNode: Node

  private _cocRT = new RenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType })
  private _tileRT = new RenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType })
  private _dilateRT = new RenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType })
  private _halfRT = new RenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType })
  private _gatherRT = new RenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType, count: 2 })
  private _compositeRT = new RenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType })

  private _cocMaterial = new NodeMaterial()
  private _tileMaterial = new NodeMaterial()
  private _dilateMaterial = new NodeMaterial()
  private _prefilterMaterial = new NodeMaterial()
  private _gatherMaterial = new NodeMaterial()
  private _compositeMaterial = new NodeMaterial()

  /** Internal sampling handles — value-swapped never, sized with the RTs. */
  private _cocTex = texture(this._cocRT.texture)
  private _tileTex = texture(this._tileRT.texture)
  private _dilateTex = texture(this._dilateRT.texture)
  private _halfTex = texture(this._halfRT.texture)
  private _farTex = texture(this._gatherRT.textures[0] as THREE.Texture)
  private _nearTex = texture(this._gatherRT.textures[1] as THREE.Texture)

  private _invFull = uniform(new THREE.Vector2())
  private _invHalf = uniform(new THREE.Vector2())
  private _invTiles = uniform(new THREE.Vector2())
  private _fullSize = uniform(new THREE.Vector2(1, 1))
  private _textureNode = passTexture(this as never, this._compositeRT.texture)

  constructor(
    textureNode: TextureNode,
    viewZNode: Node,
    focusNode: UniformNode<'float', number>,
    focalLength: number,
    bokehNode: Node,
  ) {
    super('vec4')
    this.textureNode = textureNode
    this.viewZNode = viewZNode
    this.focusNode = focusNode
    this.focalLengthNode = focalLength
    this.bokehNode = bokehNode
    this.updateBeforeType = NodeUpdateType.FRAME
    this._gatherRT.textures[0].name = 'GatherDof.Far'
    this._gatherRT.textures[1].name = 'GatherDof.Near'
  }

  /** The signed-CoC texture (half-res px), for anything downstream that
   *  wants to know how defocused a pixel is — the local-contrast gate reads
   *  it so grit fades exactly where focus does (docs/gather-dof.md §2). */
  getCocTextureNode(): TextureNode {
    return this._cocTex
  }

  setSize(width: number, height: number): void {
    const hw = Math.max(1, Math.round(width / 2))
    const hh = Math.max(1, Math.round(height / 2))
    const tw = Math.max(1, Math.ceil(width / TILE_PX))
    const th = Math.max(1, Math.ceil(height / TILE_PX))
    this._invFull.value.set(1 / width, 1 / height)
    this._invHalf.value.set(1 / hw, 1 / hh)
    this._invTiles.value.set(1 / tw, 1 / th)
    this._fullSize.value.set(width, height)
    this._cocRT.setSize(width, height)
    this._compositeRT.setSize(width, height)
    this._tileRT.setSize(tw, th)
    this._dilateRT.setSize(tw, th)
    this._halfRT.setSize(hw, hh)
    this._gatherRT.setSize(hw, hh)
  }

  override updateBefore(frame: { renderer: unknown }): undefined {
    const renderer = frame.renderer as Parameters<typeof RendererUtils.resetRendererState>[0]
    const map = this.textureNode.value as THREE.Texture
    const image = map.image as { width: number | null; height: number | null }
    // Frame 1: the input RTT was constructed with a NULL size (it sizes
    // itself only in its own later update), so ask the renderer what the
    // RTT is about to become instead of baking 1/null into every pass.
    let w = image.width ?? 0
    let h = image.height ?? 0
    if (!(w > 0) || !(h > 0)) {
      const size = (renderer as unknown as { getDrawingBufferSize(t: THREE.Vector2): THREE.Vector2 }).getDrawingBufferSize(_size)
      w = size.x
      h = size.y
    }
    if (!(w > 0) || !(h > 0)) return
    this.setSize(w, h)

    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState as never)
    renderer.setClearColor(0x000000, 0)

    const passes: Array<[NodeMaterial, RenderTarget, string]> = [
      [this._cocMaterial, this._cocRT, 'GatherDof [ CoC ]'],
      [this._tileMaterial, this._tileRT, 'GatherDof [ TileMax ]'],
      [this._dilateMaterial, this._dilateRT, 'GatherDof [ Dilate ]'],
      [this._prefilterMaterial, this._halfRT, 'GatherDof [ Prefilter ]'],
      [this._gatherMaterial, this._gatherRT, 'GatherDof [ Gather ]'],
      [this._compositeMaterial, this._compositeRT, 'GatherDof [ Composite ]'],
    ]
    for (const [material, target, name] of passes) {
      _quadMesh.material = material
      _quadMesh.name = name
      renderer.setRenderTarget(target)
      _quadMesh.render(renderer)
    }

    RendererUtils.restoreRendererState(renderer, _rendererState as never)
  }

  override setup(builder: unknown): Node {
    const ctx = (builder as { getSharedContext(): unknown }).getSharedContext() as never
    // ── CoC: signed half-res pixels. The aim ramp scales it HERE, which is
    //    the whole resting-sharpness invariant: bokeh 0 ⇒ CoC 0 everywhere ⇒
    //    every tile empty ⇒ composite passes the source through exactly.
    this._cocMaterial.colorNode = Fn(() => {
      const signed = asFloat(this.viewZNode).negate().sub(this.focusNode)
      const mag = asFloat(signed.abs().smoothstep(0, this.focalLengthNode))
      const coc = asFloat(mag.mul(MAX_COC).mul(asFloat(this.bokehNode).clamp(0, 1)).mul(signed.sign()))
      return vec4(coc, 0, 0, 1)
    })().context(ctx)
    this._cocMaterial.needsUpdate = true

    // ── TileMax: per tile, the largest |CoC| and the largest NEAR CoC in its
    //    16×16 block — the gather's radius budget and the near field's reach.
    this._tileMaterial.colorNode = Fn(() => {
      // INTEGER texel loads, not samples: bilinear over a SIGNED field lets a
      // −12 near texel cancel against a +12 far neighbour and a one-texel
      // silhouette feature vanish from both maxes, deactivating its tile.
      const maxAbs = float(0).toVar()
      const maxNear = float(0).toVar()
      const base = ivec2(int(asFloat(screenCoordinate.x).floor().mul(TILE_PX)), int(asFloat(screenCoordinate.y).floor().mul(TILE_PX)))
      Loop(TILE_PX, ({ i }) => {
        Loop(TILE_PX, ({ i: j }) => {
          const tx = int(asFloat(int(base.x).add(i)).clamp(0, asFloat(this._fullSize.x).sub(1)))
          const ty = int(asFloat(int(base.y).add(j)).clamp(0, asFloat(this._fullSize.y).sub(1)))
          const c = asFloat(this._cocTex.load(ivec2(tx, ty) as unknown as Node<'uvec2'>).r)
          maxAbs.assign(maxAbs.max(c.abs()))
          maxNear.assign(maxNear.max(c.negate()))
        })
      })
      return vec4(maxAbs, maxNear.max(0), 0, 1)
    })().context(ctx)
    this._tileMaterial.needsUpdate = true

    // ── Dilate: 5×5 tiles, so blur can REACH past its own tile. ±2 tiles is
    //    32 full-res px, which covers MAX_COC's true screen reach (12 HALF-res
    //    px ≈ 24 full-res) — a 3×3 did not, and the shortfall showed as a
    //    tile-quantised halo edge crawling with the camera.
    this._dilateMaterial.colorNode = Fn(() => {
      // `_invTiles` is a UNIFORM on purpose: a plain-JS read here would bake
      // whatever size the RT had when the material first built (1×1, on
      // frame 1) into the shader as a constant, forever.
      const maxAbs = float(0).toVar()
      const maxNear = float(0).toVar()
      Loop(5, ({ i }) => {
        Loop(5, ({ i: j }) => {
          const o = vec2(asFloat(float(i)).sub(2), asFloat(float(j)).sub(2))
          const t = this._tileTex.sample(uv().add(o.mul(this._invTiles)))
          maxAbs.assign(maxAbs.max(asFloat(t.r)))
          maxNear.assign(maxNear.max(asFloat(t.g)))
        })
      })
      return vec4(maxAbs, maxNear, 0, 1)
    })().context(ctx)
    this._dilateMaterial.needsUpdate = true

    // ── Prefilter: half res, 4 taps, Karis-weighted so an HDR spark becomes
    //    a stable disc instead of a flickering firefly. Carries CoC in alpha.
    this._prefilterMaterial.colorNode = Fn(() => {
      // The doc's two lines, both present now: Karis tames HDR fireflies,
      // and the |CoC| weight keeps a silhouette block's SHARP parents from
      // bleeding their colour into the blur the gather then smears disc-wide
      // (a mixed block leans toward its defocused texels). The stored CoC is
      // the same weighted average, so colour and CoC describe the same taps.
      const acc = vec4(0).toVar()
      const cocAcc = float(0).toVar()
      const offsets = [
        [-0.5, -0.5],
        [0.5, -0.5],
        [-0.5, 0.5],
        [0.5, 0.5],
      ]
      for (const [dx, dy] of offsets) {
        const o = vec2(dx, dy).mul(this._invFull)
        const tap = this.textureNode.sample(uv().add(o))
        const tapCoc = asFloat(this._cocTex.sample(uv().add(o)).r)
        const w = asFloat(
          float(1)
            .div(asFloat(luminance(tap.rgb)).add(1))
            .max(KARIS_FLOOR)
            .mul(tapCoc.abs().add(0.25)),
        )
        acc.addAssign(vec4(tap.rgb.mul(w), w))
        cocAcc.addAssign(tapCoc.mul(w))
      }
      const rgb = acc.rgb.div(acc.a.max(1e-4))
      const coc = asFloat(cocAcc.div(acc.a.max(1e-4)))
      return vec4(rgb, coc)
    })().context(ctx)
    this._prefilterMaterial.needsUpdate = true

    // ── Gather: scatter-as-gather over the kernel, near and far separately,
    //    radius from the dilated tile, IGN-rotated per pixel. The tile test
    //    is the cost story: a sharp tile never enters the loop.
    const kernel = uniformArray(KERNEL)
    const farOut = property('vec4')
    const nearOut = property('vec4')
    this._gatherMaterial.colorNode = Fn(() => {
      farOut.assign(vec4(0))
      nearOut.assign(vec4(0))
      const tile = this._dilateTex.sample(uv())
      const radius = asFloat(tile.r)
      If(radius.greaterThanEqual(0.5), () => {
        const angle = asFloat(interleavedGradientNoise(screenCoordinate.xy)).mul(Math.PI * 2)
        const ca = asFloat(cos(angle))
        const sa = asFloat(sin(angle))
        const farAcc = vec4(0).toVar()
        const nearAcc = vec4(0).toVar()
        // Centre tap: distance 0, so it always covers itself.
        const centre = this._halfTex.sample(uv())
        const cCoc = asFloat(centre.a)
        farAcc.addAssign(vec4(centre.rgb, 1).mul(asFloat(cCoc.sign().max(0))))
        nearAcc.addAssign(vec4(centre.rgb, 1).mul(asFloat(cCoc.negate().sign().max(0))))
        Loop(KERNEL.length, ({ i }) => {
          const k = kernel.element(i)
          const ox = asFloat((k as unknown as { x: FloatTsl }).x)
          const oy = asFloat((k as unknown as { y: FloatTsl }).y)
          const len = asFloat((k as unknown as { z: FloatTsl }).z)
          const rot = vec2(ox.mul(ca).sub(oy.mul(sa)), ox.mul(sa).add(oy.mul(ca)))
          const tapDist = asFloat(len.mul(radius))
          const tap = this._halfTex.sample(uv().add(rot.mul(radius).mul(this._invHalf)))
          const tapCoc = asFloat(tap.a)
          // A tap contributes where its own blur circle covers the centre —
          // that is what "scatter as gather" means, and it is what keeps a
          // sharp silhouette from being smeared into the blur behind it.
          // TSL's `a.step(b)` is 1 iff a ≥ b (the callee is x, not the
          // edge — the reverse of GLSL). tapCoc.step(0): far taps only.
          const farW = asFloat(tapCoc.sub(tapDist).add(1).clamp(0, 1).mul(tapCoc.step(0)))
          farAcc.addAssign(vec4(tap.rgb.mul(farW), farW))
          const nearC = asFloat(tapCoc.negate().max(0))
          // Gated on the tap actually BEING near: without it the +1 soft
          // edge admits in-focus taps whenever tapDist < 1, and the coverage
          // blend then softens sharp pixels on every blur fringe — the
          // resting-sharpness regression class this module exists to kill.
          const nearW = asFloat(nearC.sub(tapDist).add(1).clamp(0, 1).mul(nearC.step(1e-4)))
          nearAcc.addAssign(vec4(tap.rgb.mul(nearW), nearW))
        })
        farOut.assign(vec4(farAcc.rgb.div(farAcc.a.max(1e-4)), cCoc.smoothstep(FAR_BLEND_LO, FAR_BLEND_HI)))
        const nearCov = asFloat(nearAcc.a.div(KERNEL.length * 0.35).clamp(0, 1))
        nearOut.assign(vec4(nearAcc.rgb.div(nearAcc.a.max(1e-4)), nearCov))
      })
      return float(0)
    })().context(ctx)
    this._gatherMaterial.outputNode = outputStruct(farOut, nearOut)
    this._gatherMaterial.needsUpdate = true

    // ── Composite: full res. The passthrough branch is the whole point —
    //    where the dilated tile holds nothing, the SOURCE pixel is the
    //    output, bit-for-bit, which is what the aim-ramp mix only faked.
    this._compositeMaterial.colorNode = Fn(() => {
      const src = this.textureNode.sample(uv())
      const out = vec4(src).toVar()
      const tile = this._dilateTex.sample(uv())
      If(asFloat(tile.r).max(asFloat(tile.g)).greaterThanEqual(0.5), () => {
        const far = this._farTex.sample(uv())
        const near = this._nearTex.sample(uv())
        out.rgb.assign(mix(src.rgb, far.rgb, asFloat(far.a)))
        out.rgb.assign(mix(out.rgb, near.rgb, asFloat(near.a).smoothstep(NEAR_COV_LO, NEAR_COV_HI)))
      })
      return out
    })().context(ctx)
    this._compositeMaterial.needsUpdate = true

    return this._textureNode as unknown as Node
  }

  override dispose(): void {
    // The input is OUR RTTNode (`gatherDof` converted it): its full-res
    // target dies with the effect, or every tier switch strands one.
    const rtt = this.textureNode as unknown as { isRTTNode?: boolean; renderTarget?: { dispose(): void } }
    if (rtt.isRTTNode === true) rtt.renderTarget?.dispose()
    this._cocRT.dispose()
    this._tileRT.dispose()
    this._dilateRT.dispose()
    this._halfRT.dispose()
    this._gatherRT.dispose()
    this._compositeRT.dispose()
    this._cocMaterial.dispose()
    this._tileMaterial.dispose()
    this._dilateMaterial.dispose()
    this._prefilterMaterial.dispose()
    this._gatherMaterial.dispose()
    this._compositeMaterial.dispose()
  }
}

/** Build the effect over a (materialised) linear-HDR chain. `node` is
 *  converted to a texture once; the composite samples the SAME target for
 *  its passthrough, so the sharp path costs a copy, never a re-evaluation. */
export function gatherDof(
  node: Node,
  viewZNode: Node,
  focus: UniformNode<'float', number>,
  focalLength: number,
  bokeh: Node,
): GatherDofNode {
  return new GatherDofNode(convertToTexture(node) as TextureNode, viewZNode, focus, focalLength, bokeh)
}

/** Exported for the tests — the kernel is deterministic data, so a retune is
 *  a visible diff, and the ring structure is pinned rather than asserted. */
export const DOF_KERNEL = { rings: RINGS, taps: KERNEL.length, maxCoc: MAX_COC, tilePx: TILE_PX } as const
