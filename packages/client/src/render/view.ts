import * as THREE from 'three'
import { RenderPipeline, WebGPURenderer } from 'three/webgpu'
import { pass } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
// Type-only, and type-only back (api.ts imports View/Environment from here)
// — the cycle erases at compile time.
import type { EnvFrame, SettingSpec } from '../api'
import { makeSky, type ResolvedSky, type Sky, type SkyPalette } from './sky'
import type { WarmView } from './warm'
import {
  classify,
  describeDevice,
  parseDeviceOverride,
  pickBackend,
  probeSignals,
  type AdapterInfo,
  type DeviceProfile,
} from '../device'
import { isHandheld } from '../input/touch'

/** @types/three declares `PassNode` only as its module's default export, not
 *  on the `three/webgpu` barrel — this is the same class, named off the
 *  factory that builds it. */
export type ScenePass = ReturnType<typeof pass>

export interface View {
  renderer: WebGPURenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  /** What machine this is (ADR 0116), classified once at the door. On the
   *  `View` because the world's `environment` hook already receives one, so
   *  the presets can pick a default with no new seam. Never re-probed. */
  device: DeviceProfile
  /** Drawing through three's WebGL2 backend (ADR 0128): no compute, no
   *  storage textures, no indirect draws. Every system that dispatches a
   *  compute reads this and takes its WebGL path. */
  webgl: boolean
  /** The resolution governor's factor, 0.5…1 (ADR 0117). The framework writes
   *  it; content's `applyResolution` reads it — the buffer keeps one owner. */
  dynamicScale: number
  /** After the canvas resized (a drag, a rotate, a URL bar collapsing). A
   *  pixel budget is a function of the CSS size, so the buffer's owner has to
   *  be told. Returns an unsubscribe. */
  onResize(cb: () => void): () => void
  /** The frame goes through this, not renderer.render — it carries the post
   * stack (scene pass + soft bloom on HDR emitters). */
  render: () => void
  /** The post pipeline, exposed so a world's environment hook (or the dev
   *  console) can rebuild `post.outputNode` for its own stack. */
  post: RenderPipeline
  /** The pass the stock stack renders through. A world that rebuilds the
   *  post graph usually reuses it (resolution scale and MRT are live on it);
   *  a world that needs different MSAA has to build a fresh `pass()` and
   *  should `dispose()` this one, or its render target leaks. */
  scenePass: ScenePass
  /**
   * Compile everything the scene can draw, through the pass above (ADR 0124).
   *
   * On the `View` because the one caller that is not the site is content's own
   * tier switch: a preset change builds a new `pass()`, and the target's format
   * and sample count are IN the pipeline cache key — so a preset that moves
   * MSAA or the MRT invalidates the pipelines behind it, and the frames after
   * a menu click recompile them one first-draw at a time. Set by the app;
   * optional so a bare `makeView` (a test, the studio) still satisfies the
   * type.
   *
   * `settle` waits a few frames for a freshly seeded world's systems to bind,
   * which is what the SITE needs after seeding and what a tier switch must
   * NOT do: its world is already there, and three frames of waiting is three
   * frames of the new pass compiling itself one first draw at a time.
   */
  warm?: (settle?: boolean) => Promise<void>
}

// Bloom is mist-glow on HDR emitters ONLY (muzzle flash, tracers — anything
// pushed past the threshold): lit albedo tops out ~1.1 in the linear pass,
// so 1.15 keeps every wall crisp. Strength/radius stay shy of neon.
const BLOOM_STRENGTH = 0.35
const BLOOM_RADIUS = 0.3
const BLOOM_THRESHOLD = 1.15

/**
 * The door for a renderer that would not start. It used to be the WebGPU-only
 * gate (schizo ADR 0015); since ADR 0128 a handheld, or a browser with no
 * WebGPU, draws through three's WebGL2 backend instead, so this now shows only
 * when `init()` itself fails.
 */
/**
 * The most device pixels we will render per CSS pixel.
 *
 * 2, because a phone at DPR 3 is drawing 2.25× the fragments of one at 2 for a
 * difference nobody can see at arm's length, and this renderer is not cheap
 * per fragment.
 *
 * **Exported because it is not only a performance number.** It also bounds how
 * many PHYSICAL pixels a UI design pixel can ever occupy, which is what decides
 * how far the interface may shrink before type stops being type
 * (`content/ui/layout/scale.view.ts`). Two copies of this could disagree, and
 * the symptom would be an unreadable HUD on exactly one class of device.
 */
export const PIXEL_RATIO_CAP = 2

function webgpuDoor(mount: HTMLElement, detail: string): Error {
  const door = document.createElement('div')
  door.style.cssText =
    'position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;' +
    'justify-content:center;gap:12px;background:#1c2128;color:#cfe4f5;' +
    'font:16px/1.6 system-ui,sans-serif;text-align:center;padding:24px;z-index:10000'
  door.innerHTML =
    '<div style="font-size:22px">This world needs WebGPU</div>' +
    '<div style="opacity:.75;max-width:34em">Use a current Chrome or Edge, Safari 26+, ' +
    'or Firefox on Windows/macOS. Firefox on Linux is still rolling WebGPU out.</div>' +
    `<div style="opacity:.45;font-size:13px">${detail}</div>`
  mount.appendChild(door)
  return new Error(`schizo: WebGPU required — ${detail}`)
}

/**
 * Renderer + empty scene + camera, canvas mounted into `mount` (default
 * `document.body`). The environment (sky/fog/lights/grid) is NOT baked here —
 * `createSchizoApp` runs `defaultEnvironment` (or the world's `environment`
 * hook) against the returned view, so a world owns the look without the
 * framework enumerating knobs. Sizing tracks the window (full-window mount);
 * element-relative sizing waits for a world that mounts sub-window.
 * Async because the WebGPU backend acquires its adapter/device up front —
 * failing loudly at the door instead of weirdly at first render.
 */
export async function makeView(mount: HTMLElement = document.body): Promise<View> {
  const backend = pickBackend(location.search, isHandheld(), 'gpu' in navigator)
  const webgl = backend === 'webgl'

  // The adapter, asked for twice on purpose: three requests its own inside
  // `init()` and keeps only the device, so `adapter.info` — the strings the
  // classifier reads — is unreachable afterwards. `high-performance` goes to
  // both requests; on a two-GPU laptop the default may hand us the integrated
  // part. The browser may ignore it, so the classifier reads what it got.
  // The WebGL backend reads its strings off the GL context after init instead.
  let adapterInfo = webgl ? null : await readAdapterInfo()

  // trackTimestamp: the backend only engages it when the adapter has
  // 'timestamp-query', so this is free where unsupported and gives the HUD
  // real GPU frame time where it isn't.
  const renderer = new WebGPURenderer({
    antialias: true,
    trackTimestamp: true,
    powerPreference: 'high-performance',
    forceWebGL: webgl,
  })
  console.info(`[schizo] backend: ${backend}`)
  // The boot default only — a world's preset owns this from its `environment`
  // hook onward (`bufferScale`).
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, PIXEL_RATIO_CAP))
  renderer.setSize(window.innerWidth, window.innerHeight)
  // Neutral (Khronos PBR) keeps the pastel palette honest — filmic curves
  // (ACES/AgX) desaturate toward gray, the opposite of the BotW look bible.
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  try {
    await renderer.init()
  } catch (e) {
    throw webgpuDoor(mount, `adapter refused: ${e instanceof Error ? e.message : e}`)
  }
  if (webgl) adapterInfo = readGlInfo(renderer)
  mount.appendChild(renderer.domElement)

  const scene = new THREE.Scene()

  const camera = new THREE.PerspectiveCamera(
    75,
    window.innerWidth / window.innerHeight,
    0.05,
    2000,
  )

  // A pixel budget is a function of the CSS size, so the buffer's owner has
  // to hear about every resize — a rotate, a URL bar collapsing — or it
  // renders at the scale the old shape implied.
  const resizeSubs = new Set<() => void>()
  const onResize = (cb: () => void): (() => void) => {
    resizeSubs.add(cb)
    return () => resizeSubs.delete(cb)
  }
  const handleResize = (): void => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(window.innerWidth, window.innerHeight)
    for (const cb of resizeSubs) cb()
  }
  window.addEventListener('resize', handleResize)
  // A rotate fires `resize` before the new dimensions are always in place;
  // the orientation event is late enough. The handler is idempotent.
  try {
    screen.orientation?.addEventListener('change', handleResize)
  } catch {
    /* no ScreenOrientation (older Safari) — the `resize` above is the cover */
  }
  // A phone's URL bar sliding away moves the visual viewport before
  // `innerHeight` follows.
  window.visualViewport?.addEventListener('resize', handleResize)

  const post = new RenderPipeline(renderer)
  const scenePass = pass(scene, camera) // inherits the renderer's MSAA samples
  post.outputNode = scenePass.add(bloom(scenePass, BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD))
  const render = (): void => {
    post.render()
  }

  // After `init()`: half the signals are the device's (granted features,
  // compat mode, limits). `?device=`/`?gpu=` force it for this tab only.
  const device = classify(probeSignals(renderer as unknown as Parameters<typeof probeSignals>[0], adapterInfo), parseDeviceOverride(location.search))
  console.info(`[schizo] device: ${describeDevice(device)}`)

  return { renderer, scene, camera, render, post, scenePass, device, webgl, dynamicScale: 1, onResize }
}

/** The GPU's own name off the GL context — the classifier's adapter strings
 *  for the WebGL backend. `WEBGL_debug_renderer_info` is masked on some
 *  browsers; then the classifier's handheld fallbacks decide. */
function readGlInfo(renderer: WebGPURenderer): AdapterInfo | null {
  try {
    const gl = (renderer.backend as unknown as { gl?: WebGL2RenderingContext }).gl
    if (!gl) return null
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const vendor = String(gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR) ?? '')
    const desc = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '')
    return { vendor: vendor.toLowerCase(), architecture: '', device: '', description: desc.toLowerCase() }
  } catch {
    return null
  }
}

/** The adapter's own account of itself, or null — a normal answer: some
 *  browsers strip `GPUAdapter.info` and Safari reports nothing. The classifier
 *  has fallbacks for it, so this never throws and never blocks the door. */
async function readAdapterInfo(): Promise<AdapterInfo | null> {
  try {
    // Not in every package's DOM lib (the stage has no WebGPU types) — the
    // door above tests `'gpu' in navigator` for the same reason.
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(o?: { powerPreference?: string }): Promise<unknown> } }).gpu
    if (gpu === undefined) return null
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' })
    const info = (adapter as unknown as { info?: AdapterInfo } | null)?.info
    if (info == null) return null
    return {
      vendor: info.vendor ?? '',
      architecture: info.architecture ?? '',
      device: info.device ?? '',
      description: info.description ?? '',
    }
  } catch {
    return null
  }
}

/** Handle over everything `defaultEnvironment` built — all of it live-
 *  mutable post-hoc (the objects beat a knob per property; time-of-day is
 *  `sky.uniforms` + `setSunDir` + `scene.fog.color` per frame). */
export interface Environment {
  sky: Sky
  hemi: THREE.HemisphereLight
  sun: THREE.DirectionalLight
  grid: THREE.GridHelper
  /** Moves the sun everywhere it lives at once — dome disc/halo AND the
   *  shadow light. The ONE-sun-direction coupling, kept at runtime. */
  setSunDir(dir: THREE.Vector3): void
  /**
   * Once per frame, before the draw — the seam a look that REACTS hangs off
   * (damage, time of day, a grade that follows the fight). Drive uniforms
   * here and nothing else: rebuilding the post graph from this hook
   * recompiles the pipeline on a gameplay event, which is ADR 0011's
   * headlight stall wearing a different hat (ADR 0016).
   */
  update?(f: EnvFrame): void
  /**
   * Named choices this world wants in the HUD's settings sidebar — read once,
   * right after the hook returns. Graphics presets live here because the look
   * is content and the framework should not learn what fog is (ADR 0016).
   */
  settings?: SettingSpec[]
  /**
   * SECOND VIEWS of the scene this world renders, for the warm to compile
   * beside the scene pass (`render/warm.ts`, ADR 0126's addendum). A pipeline
   * is keyed on the target it draws into, so a pass that draws the same scene
   * somewhere else compiles its own set — and the water's planar reflector did
   * that on the frame the water first appeared. Asked each time the warm runs,
   * because a tier change can add or remove one.
   */
  warmViews?(): readonly WarmView[]
}

/** How far out the sun light sits along `sunDir` — inside the shadow
 *  camera's 250 m far plane, matching the pre-palette (60,90,30) position. */
const SUN_DIST = 112

/** The warm sun + cool hemisphere fill of the look bible's warm/cool
 *  split — the cel material only bands the sun's term, so the hemi IS the
 * shade side. Colors/direction come from the resolved palette. */
export function defaultLights(
  scene: THREE.Scene,
  r: ResolvedSky,
): { hemi: THREE.HemisphereLight; sun: THREE.DirectionalLight } {
  const hemi = new THREE.HemisphereLight(r.hemiSky, r.hemiGround, 1.15)
  scene.add(hemi)
  const sun = new THREE.DirectionalLight(r.sunColor, 2.4)
  sun.position.copy(r.sunDir).multiplyScalar(SUN_DIST)
  sun.castShadow = true
  // Shadow texel budget: ±45 m on a 4096 map ≈ 2.2 cm/texel (the old ±70 on
  // 2048 was ~7 cm — coarse texels self-shadow on angled surfaces and read
  // as STRIPES, worse on the cel bands' flat backdrop). normalBias is the
  // primary acne defense (pushes each sample ~a texel along the surface
  // normal; the few cm of peter-panning is invisible at our scale); the
  // depth bias stays small and was re-dialed for the WebGPU backend's
  // shadow sampling, which lands differently than the WebGL number did.
  // A world bigger than the ±45 box wants the camera-following shadow box
  // (or CSMShadowNode).
  sun.shadow.mapSize.set(4096, 4096)
  sun.shadow.camera.left = -45
  sun.shadow.camera.right = 45
  sun.shadow.camera.top = 45
  sun.shadow.camera.bottom = -45
  sun.shadow.camera.far = 250
  sun.shadow.bias = -0.0002
  sun.shadow.normalBias = 0.04
  scene.add(sun)
  return { hemi, sun }
}

export function defaultGrid(scene: THREE.Scene): THREE.GridHelper {
  const grid = new THREE.GridHelper(512, 128, 0x2e3a33, 0x39463d)
  grid.position.y = 0.02
  scene.add(grid)
  return grid
}

/**
 * The stock schizo environment (BotW-flavored): the procedural sky (gradient + sun +
 * clouds, sky.ts), aerial fog that fades toward the horizon color (never
 * gray), the warm-sun/cool-fill lights, and a ground grid. A thin
 * composition of exported parts (schizo ADR 0017): a world's `environment` hook
 * can call this with a `SkyPalette` (Tier 1), recompose the parts (Tier 2),
 * or skip it entirely (Tier 3). Returns the live handle either way.
 */
export function defaultEnvironment(view: View, palette?: SkyPalette): Environment {
  const { scene } = view
  const sky = makeSky(palette)
  const r = sky.resolved
  scene.backgroundNode = sky.node
  scene.fog = new THREE.Fog(r.fogColor, r.fogNear, r.fogFar)
  const { hemi, sun } = defaultLights(scene, r)
  const grid = defaultGrid(scene)
  return {
    sky,
    hemi,
    sun,
    grid,
    setSunDir(dir: THREE.Vector3): void {
      sky.uniforms.sunDir.value.copy(dir).normalize()
      sun.position.copy(sky.uniforms.sunDir.value).multiplyScalar(SUN_DIST)
    },
  }
}
