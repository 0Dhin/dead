import * as THREE from 'three'
import type { EffectState } from './effect-state.view'
import { VolumeNodeMaterial } from 'three/webgpu'
import type { Node, UniformNode } from 'three/webgpu'
import {
  Fn,
  cameraPosition,
  float,
  mx_fractal_noise_float,
  pass,
  screenCoordinate,
  time,
  uniform,
  vec3,
} from 'three/tsl'
import { bayer16 } from 'three/addons/tsl/math/Bayer.js'
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js'
import type { View } from '@schizo/client'

/**
 * VOLUMETRIC LIGHTING — the other half of fog.
 *
 * `post.view.ts`'s mist is ABSORPTION: it describes what light loses on its
 * way to your eye, which is why things fade into the horizon colour. What it
 * cannot describe is the fog LIGHTING UP. In a world whose entire lighting
 * argument is "the headlights are the only warm thing on screen", the beam
 * was lighting surfaces and nothing in between — and that is the single
 * biggest reason the mist read as a filter over the picture rather than as
 * air in the world.
 *
 * This is the inscattering half. `VolumeNodeMaterial` (first-party, r185)
 * raymarches from the camera through a volume and evaluates the REAL
 * lighting model at every step — real lights, real shadow maps. So the
 * truck's headlight throws a visible cone through the mist, and a zombie
 * standing in it cuts a long dark shaft out of the beam, because the same
 * shadow map that darkens the road darkens the air.
 *
 * Notably this is the node `GodraysNode` could not be: that one branches on
 * `isPointLight`/`isDirectionalLight` only and silently does nothing for a
 * `SpotLight`, which is what every local light in this game is.
 *
 * ── Why it is affordable here ──
 *
 * The march cost is (pixels × steps), and BOTH terms are small for us:
 *
 *  · The pass renders at a quarter resolution and is gaussian-blurred back
 *    up. Volumetric light is low-frequency by nature; the blur is a denoiser,
 *    not a compromise.
 *  · The VOLUME IS SMALL, and our own fog is what pays for that. Ground
 *    visibility is ~40 m, so a 70 m box holds everything anyone can see. A
 *    small box with a fixed step count means DENSE steps — quality and cost
 *    move in the same direction, which is not usually how this works.
 *
 * Scene complexity does not enter into it at all: the volumetric pass draws
 * one box, not two hundred zombies.
 */

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

/** The layer the volume mesh and the participating lights live on. The pass
 *  is restricted to it, and the mesh is on it ALONE so the main scene pass
 *  never draws the box. */
export const VOLUMETRIC_LAYER = 10

/**
 * Metres across, centred on the camera — and SMALLER is sharper here, which
 * is the whole trick. The step count is fixed, so shrinking the box divides
 * the same 16 samples over a shorter ray: 70 m instead of 100 buys ~30% finer
 * sampling for exactly the same cost. There is nothing to give up, because
 * the absorption mist has already eaten everything past ~40 m at ground level
 * — the far corners of a bigger box were being marched through fog nobody can
 * see through.
 */
const VOL_SIZE = 70
/** …and how tall. Above this the air is clear, which is true anyway: the
 *  ground mist thins out well below it. */
const VOL_TOP = 24

/**
 * Raymarch steps. With the camera near the middle of a 70 m box the longest
 * ray is ~51 m, so 16 steps is ~3.2 m of spacing — coarse on its own, which
 * is exactly what `offsetNode` and the denoise blur are for: the Bayer dither
 * scatters each pixel's start point through its step, turning what would be
 * hard banding into noise, and the blur then eats the noise.
 */
const VOL_STEPS = 16
/** Quarter resolution — a sixteenth of the pixels. */
const VOL_RESOLUTION = 0.25
/**
 * Denoise blur. This is `gaussianBlur`'s `directionNode` — the PER-TAP step,
 * in texels of the quarter-res target — and not the kernel's reach: the node's
 * third argument is `sigma`, left at its default 4, which gives 11 taps a side,
 * so 1.2 is a kernel that reaches ~12 texels. Worth writing down because the
 * name reads like a radius and a retune off that reading would be an order of
 * magnitude out. Too little leaves the dither visible; too much smears the
 * shaft edges that are the whole point.
 */
const VOL_DENOISE = 1.2

/** How much light the air scatters. This is the master dial. */
const VOL_DENSITY = 0.9

/**
 * NEAR-FIELD CLEARANCE — the air right in front of your face scatters almost
 * nothing, ramping to full by `NEAR_FULL`.
 *
 * This is a readability fix before it is an aesthetic one, and it fixes a
 * problem volumetrics themselves introduced. Once the beam is visible in the
 * air, it is visible in the air BETWEEN YOU AND WHAT YOU ARE LIGHTING —
 * so pointing a flashlight at a zombie hangs a bright veil in front of it and
 * the thing you lit gets harder to see, not easier. Every game with a
 * flashlight and volumetric fog hits this.
 *
 * Clearing the first few metres removes the veil while leaving every shaft
 * and cone that reads at a distance completely intact, because those are
 * metres away from the camera by definition. It is also closer to true: you
 * are not looking through 8 m of fog when the fog starts at your eye.
 */
const VOL_NEAR_CLEAR = 1.5 // m — nothing scatters closer than this
const VOL_NEAR_FULL = 9 // …and full density from here out
/** …and how strongly the result is added over the scene. Kept separate from
 *  density so the SHAPE of the scattering can be tuned apart from how loud
 *  it is. */
const VOL_INTENSITY = 1

/** Banks, again — but these are real. Unlike the absorption term's noise,
 *  which is sampled at the fragment and so varies across surfaces, this is
 *  sampled at every raymarch step: density genuinely varies THROUGH the air,
 *  so a beam brightens and thins along its length. */
const VOL_NOISE_SCALE = 0.035 // ≈ 28 m features — finer than the absorption banks
const VOL_NOISE_AMOUNT = 0.6
const VOL_DRIFT = 0.35
const VOL_CHURN = 0.05

/**
 * EDGE FADE — scattering must reach zero BEFORE the volume's own walls.
 *
 * The box is finite (VOL_SIZE × VOL_TOP) and the march is truncated at its
 * faces. Wherever the density is still lit at a face, that face prints as a
 * straight horizontal seam: the top edge of the far wall projects high in the
 * sky, the bottom edge just under the horizon — two lines across the frame,
 * crisp at fullscreen/native resolution and on mobile, invisible in a small
 * window (the blur eats them). Found as "these lines only show fullscreen".
 *
 * A height smoothstep already zeroes the TOP face honestly; nothing did that
 * for the four SIDE faces, whose density is full right up to ±35 m. So each
 * horizontal distance from the camera gets the same treatment: density ramps
 * out over `EDGE_FADE_M` approaching any wall, so every ray exits through air
 * that has already scattered to nothing. The fade is by CAMERA-relative XZ
 * radius (a square max(), not a circle — the box is square), so it reads the
 * same whichever way you face.
 */
const VOL_EDGE_FADE_M = 12

// ---------------------------------------------------------------------------

export interface Volumetrics {
  /** Live dials, built once and surviving every tier rebuild (ADR 0016). */
  density: UniformNode<'float', number>
  intensity: UniformNode<'float', number>
  /** Metres the wind has blown, accumulated by the caller — the banks slide on
   *  this rather than on `time.mul(wind)`, so a mood that changes the wind
   *  changes the SPEED of the drift and never jumps its position. Same
   *  reasoning, and the same number, as `PostUniforms.windPhase`; the two are
   *  driven from one accumulator so the ground mist and the lit air agree about
   *  which way the weather is going. */
  windPhase: UniformNode<'float', number>
  /**
   * The pass node, rebuilt with the rest of the graph on a tier switch — and
   * OWNED here, which is the point of it being a method rather than a free
   * function. `pass()` allocates a render target; the scene pass has
   * `applyPost` freeing its predecessor, and this one needs the same or every
   * trip through the graphics menu leaks a quarter-res target that nothing
   * can reach any more.
   *
   * `sceneDepth` stops the march at geometry — without it the fog scatters
   * happily behind walls and inside the warehouse from outside it. The result
   * is ADDITIVE inscattering, so the caller adds it to the linear scene colour
   * (before bloom, so a bright shaft blooms).
   */
  buildNode(view: View, sceneDepth: Node<'float'>): Node<'vec4'>
  /** Free the pass without building a successor — for a graph that does not
   *  march (a lower tier, or a froxel tier superseding this pass). The mesh,
   *  material and dials stay; `buildNode` brings the pass back on demand. */
  release(): void
  stash(): EffectState
  /** Per frame: keep the volume on the camera, and let new lights in. */
  update(view: View, dt: number): void
  dispose(): void
}

/** Seconds between sweeps for lights that should scatter. Lamp beams are
 *  created LAZILY, the first frame their entity is drawn (ADR 0011), so there
 *  is no one moment when they all exist — the sweep is cheap and self-healing
 *  instead of a one-shot that would miss every light built after boot. */
const LIGHT_SWEEP_SEC = 0.5

/**
 * Build the volume and its material. Called ONCE — the mesh, the material and
 * the dials outlive every tier switch; only the pass node is rebuilt, by
 * `volumetricNode`.
 */
/** Exported for the tests — the resting air, so a retune over here shows up as
 *  a diff against `mood.view.ts`'s `BASE` rather than as a night that quietly
 *  stopped matching the one we shipped. */
export const VOL_REST = { density: VOL_DENSITY, intensity: VOL_INTENSITY } as const

export function makeVolumetrics(view: View): Volumetrics {
  const density = uniform(VOL_DENSITY)
  const intensity = uniform(VOL_INTENSITY)
  const windPhase = uniform(0)

  const material = new VolumeNodeMaterial()
  material.steps = VOL_STEPS
  // Dither the ray start per pixel: without it, 16 steps over ~51 m is
  // visible as concentric shells around the light.
  material.offsetNode = bayer16(screenCoordinate)
  material.scatteringNode = Fn(({ positionRay }: { positionRay: Node<'vec3'> }) => {
    const p = positionRay as unknown as ReturnType<typeof vec3>
    // Thickest at the ground, gone by VOL_TOP — the same shape the absorption
    // mist has, so the two halves agree about where the air is.
    const height = p.y.smoothstep(VOL_TOP, 0)
    const drift = windPhase.mul(VOL_DRIFT * VOL_NOISE_SCALE)
    const n = mx_fractal_noise_float(
      vec3(p.x.mul(VOL_NOISE_SCALE).add(drift), p.z.mul(VOL_NOISE_SCALE), time.mul(VOL_CHURN)),
      2,
      2,
      0.5,
    )
    const banks = n.mul(VOL_NOISE_AMOUNT).add(1).max(0.1)
    // …and clear the air immediately in front of the camera, so your own
    // beam stops veiling the thing it is lighting (see VOL_NEAR_CLEAR).
    const near = p.distance(cameraPosition).smoothstep(VOL_NEAR_CLEAR, VOL_NEAR_FULL)
    // EDGE FADE (see VOL_EDGE_FADE_M): square XZ distance from the camera to
    // each side wall — half the box minus |dx|/|dz| — ramped out over the last
    // `VOL_EDGE_FADE_M` metres. Without it a side face truncates lit air and
    // prints its edge as a straight seam across the sky/horizon. The box rides
    // the camera in XZ only (see `update`), so camera-relative is world-correct.
    const rel = p.sub(cameraPosition).abs()
    const edge = float(VOL_SIZE / 2)
      .sub(rel.x.min(rel.z))
      .smoothstep(0, VOL_EDGE_FADE_M)
    return height.mul(banks).mul(near).mul(edge).mul(density)
  })

  const mesh = new THREE.Mesh(new THREE.BoxGeometry(VOL_SIZE, VOL_TOP, VOL_SIZE), material)
  // The box sits ON the ground and reaches up, so its centre is half-height.
  mesh.position.y = VOL_TOP / 2
  // Its bounds are meaningless to a camera standing inside it.
  mesh.frustumCulled = false
  // ONLY the volumetric layer: this must never be drawn by the main pass.
  mesh.layers.disableAll()
  mesh.layers.enable(VOLUMETRIC_LAYER)
  view.scene.add(mesh)

  let sweepTimer = 0
  /** The pass built for the CURRENT tier, held only so the next build can
   *  free it — see `Volumetrics.buildNode`. */
  let volPass: ReturnType<typeof pass> | null = null
  let blur: ReturnType<typeof gaussianBlur> | null = null

  return {
    density,
    intensity,
    windPhase,
    buildNode(v: View, sceneDepth: Node<'float'>): Node<'vec4'> {
      // The depth node belongs to the scene pass, which is rebuilt per tier,
      // so the march is re-pointed at the new one here.
      material.depthNode = sceneDepth as unknown as VolumeNodeMaterial['depthNode']

      const layer = new THREE.Layers()
      layer.disableAll()
      layer.enable(VOLUMETRIC_LAYER)

      const previous = volPass
      // `depthBuffer: false` — the volume is the only thing in this pass and
      // it does not occlude itself; occlusion comes from `depthNode` instead.
      volPass = pass(v.scene, v.camera, { depthBuffer: false })
      volPass.setLayers(layer)
      volPass.setResolutionScale(VOL_RESOLUTION)
      previous?.dispose()

      blur?.dispose()
      blur = gaussianBlur(volPass, VOL_DENOISE)
      return blur.mul(intensity) as unknown as Node<'vec4'>
    },
    stash(): EffectState {
      const saved = volPass
      const savedBlur = blur
      const depth = material.depthNode
      volPass = null
      blur = null
      return {
        restore(): void { volPass = saved; blur = savedBlur; material.depthNode = depth },
        dispose(): void { savedBlur?.dispose(); saved?.dispose() },
      }
    },
    release(): void {
      blur?.dispose()
      blur = null
      volPass?.dispose()
      volPass = null
    },
    update(v: View, dt: number): void {
      // Follow the camera in XZ only — the box's job is to surround you, and
      // letting it ride up with the camera would take the ground mist with it.
      mesh.position.x = v.camera.position.x
      mesh.position.z = v.camera.position.z

      sweepTimer -= dt
      if (sweepTimer > 0) return
      sweepTimer = LIGHT_SWEEP_SEC
      // SPOT LIGHTS ONLY — headlights and gun torches, the lights this world
      // actually points at things. `enable` is additive, so they go on
      // lighting the scene exactly as before.
      //
      // The moon is excluded because it CANNOT scatter, not as a judgement
      // call. `VolumetricLightingModel.direct()` opens with
      //
      //     if (lightNode.isAnalyticLightNode !== true ||
      //         lightNode.light.distance === undefined) return
      //
      // and `DirectionalLight` has no `distance` property — only Spot and
      // Point do. A directional light on this layer contributes exactly
      // nothing and costs exactly nothing.
      //
      // This was briefly believed to be a measured win ("free, and it lights
      // the warehouse doorway"). The measurement was real — cost below the
      // noise floor — but the reading was wrong: it measured free because it
      // does nothing, and the doorway glow was the ordinary scene lighting in
      // a differently-framed screenshot. Directional inscattering IS in the
      // game, cheaply, through the absorption term's sunward tint
      // (`MIST_SUN_STRENGTH` in post.view.ts).
      for (const child of v.scene.children) {
        const light = child as THREE.SpotLight
        if (light.isSpotLight === true) light.layers.enable(VOLUMETRIC_LAYER)
      }
    },
    dispose(): void {
      blur?.dispose()
      blur = null
      view.scene.remove(mesh)
      mesh.geometry.dispose()
      material.dispose()
      volPass?.dispose()
      volPass = null
    },
  }
}
