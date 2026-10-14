/**
 * WHAT MACHINE IS THIS? — the one place that answers it (ADR 0116).
 *
 * A PURE CLASSIFIER over a struct of signals plus a browser PROBE that
 * gathers them, split the way `quality.view.ts` and `frame-cap.ts` are, so
 * every interesting machine (a software adapter, compatibility mode, a
 * browser that strips `adapter.info`) is a struct literal in a test.
 *
 * It picks a DEFAULT, once, for a machine that has never chosen. It is not a
 * feedback loop — what a machine can hold changes with heat and with what is
 * on screen, and that is the resolution governor's job; a classifier one tier
 * wrong is corrected from below in seconds. And it never PERSISTS: detection
 * is the fallback every boot reader passes to `readSettingIndex`, so a
 * player's pick outranks it forever and a better classifier reaches every
 * unset machine with no migration.
 *
 * A TABLE rather than a ladder of `if`s, because real devices will teach us
 * strings nobody guessed — one row, one test case, one line in a commit — and
 * every boot logs the adapter it saw, so a tester's console paste is the
 * whole report.
 */

import { isHandheld } from './input/touch'

/** How far the classifier's rules have come. Bumped when a rule changes, so a
 *  stored diagnostic (or a future migration) can tell an old auto pick from a
 *  new one. Nothing reads it today except the dev panel and the boot log. */
export const DEVICE_CLASSIFIER_VERSION = 1

/**
 * WebGPU's `GPUAdapterInfo`, narrowly. Not in the DOM lib this repo compiles
 * against everywhere, and absent at runtime on some browsers — which is
 * exactly why reading it is wrapped and why every field is optional.
 */
export interface AdapterInfo {
  vendor: string
  architecture: string
  device: string
  description: string
}

/** Everything the classifier is allowed to look at. A field it cannot learn
 *  is `null`, never a guess — `classify` decides what an unknown means, and
 *  it has to be able to see that it is unknown. */
export interface DeviceSignals {
  /** `isHandheld()` — a COARSE primary pointer, which is a phone or a tablet
   *  and not a laptop with a touchscreen. The load-bearing signal. */
  handheld: boolean
  /** `min(screen.width, screen.height)` in CSS px — the short side, because
   *  it does not move when the device is rotated. Phones stop at ~430
   *  (iPhone Pro Max); the narrowest tablet is the iPad mini at 744. */
  shortSideCss: number
  dpr: number
  /** Logical cores. Chromium and Safari both report it; it is capped low on
   *  some browsers for fingerprinting, so it is a weak signal used last. */
  cores: number | null
  /** GB, Chromium only, quantized to 0.25/0.5/1/2/4/8 and CAPPED AT 8 — so 8
   *  means "8 or more" and never proves a machine is big. Only the low end
   *  is informative, which is the only way this is used. */
  memoryGB: number | null
  uaMobile: boolean | null
  /**
   * Does the browser call itself an Apple mobile device?
   *
   * A SIGNAL rather than a `navigator` read inside `classify`, which is the
   * whole point of the split: the classifier is pure, so every branch is a
   * struct literal in a test, and a branch that reached for a global would be
   * the one branch nothing could reach. It exists because Safari reports no
   * adapter info at all and every iPhone that runs WebGPU is an A-series with
   * a real GPU — the UA's own claim is worth more there than a shrug.
   */
  appleMobile: boolean
  adapter: AdapterInfo | null
  /**
   * WebGPU COMPATIBILITY MODE — `!device.features.has('core-features-and-limits')`.
   *
   * The path most Android phones take, and it is not a slower core mode, it
   * is a SMALLER one: fewer storage textures per stage, tighter
   * colour-attachment budgets, no `bgra8unorm` storage. A tier that assumes
   * core limits does not run slowly there, it fails to build a pipeline. So
   * this caps the GPU tier AND gates features outright (`capForDevice`).
   */
  compat: boolean
  features: { timestampQuery: boolean; float32Filterable: boolean; textureCompression: boolean }
  limits: {
    maxTextureDimension2D: number | null
    maxStorageBufferBindingSize: number | null
    maxColorAttachmentBytesPerSample: number | null
  }
  reducedMotion: boolean
}

export type DeviceClass = 'phone' | 'tablet' | 'laptop' | 'desktop'

/**
 * How much GPU there is, on four rungs.
 *
 * 0 — software, or a compat-mode part nobody recognizes. Assume it can barely
 *     draw.
 * 1 — integrated, and mid or older mobile. The commonest laptop.
 * 2 — flagship mobile, Apple silicon, a strong integrated part. Holds the
 *     tuned look at a sensible pixel count.
 * 3 — discrete. The tier the top preset was written for.
 */
export type GpuTier = 0 | 1 | 2 | 3

export interface DeviceProfile {
  class: DeviceClass
  gpu: GpuTier
  signals: DeviceSignals
  /** Why, in order, in words — shown on the dev panel and logged at boot, so
   *  a wrong answer is diagnosable from a screenshot instead of a debugger. */
  reasons: string[]
  version: number
  /** True when `?device=`/`?gpu=` forced it. Session-only; never persisted. */
  forced: boolean
}

// ── THE TABLE ─────────────────────────────────────────────────────────────

/**
 * One row per family we can name. Matched against ONE lowercased haystack of
 * `vendor architecture device description`, because which of the four carries
 * the useful string differs by browser and by driver: Chrome on Windows puts
 * the model in `description` and leaves `architecture` empty; Chrome on
 * Android does the reverse. Matching the join means a row does not have to
 * know which browser found it.
 *
 * ORDER MATTERS — first match wins, so the specific rows (Arc before Intel,
 * Immortalis before Mali) come first. `device.test.ts` has a case per row and
 * a case for the ordering pairs.
 */
export interface GpuRow {
  name: string
  match: RegExp
  tier: GpuTier
  /** Integrated parts are a LAPTOP tell when the device is not handheld —
   *  a machine with a discrete GPU is a desktop for our purposes even when it
   *  folds in half, because it has the power budget of one. */
  integrated?: boolean
}

export const KNOWN_GPUS: readonly GpuRow[] = [
  // Software rasterizers. Named first because SwiftShader also reports a
  // vendor ("google") that would otherwise fall through to the unknown rule
  // and be treated as a real part — and it is roughly a hundred times slower.
  { name: 'software', match: /swiftshader|llvmpipe|softwarerasterizer|basic render|microsoft basic/, tier: 0, integrated: true },
  { name: 'apple', match: /\bapple\b/, tier: 2, integrated: true },
  // Discrete desktop parts. `geforce`/`radeon`/`arc` appear in the
  // description; the bare vendor names appear alone on Android-ish stacks,
  // which is why the integrated rows below have to come after the specific
  // model rows and before the bare vendor fallbacks.
  { name: 'nvidia', match: /nvidia|geforce|quadro|\brtx\b|\bgtx\b/, tier: 3 },
  { name: 'intel-arc', match: /intel.*\barc\b|\barc\b.*intel/, tier: 2, integrated: true },
  // AMD integrated goes before the AMD catch-all: a Radeon 780M is not a 7900 XT.
  { name: 'amd-integrated', match: /radeon.*(graphics|vega|\b[78]\d0m\b)|amd.*integrated/, tier: 2, integrated: true },
  { name: 'amd', match: /\bamd\b|radeon|\brx\b/, tier: 3 },
  { name: 'intel', match: /\bintel\b|\bhd graphics\b|\biris\b|\buhd\b/, tier: 1, integrated: true },
  // Mobile, newest families first.
  { name: 'adreno-8xx', match: /adreno[- ]?8\d\d/, tier: 2, integrated: true },
  { name: 'adreno-7xx', match: /adreno[- ]?7\d\d/, tier: 2, integrated: true },
  { name: 'adreno-6xx', match: /adreno[- ]?6\d\d/, tier: 1, integrated: true },
  { name: 'adreno-old', match: /adreno/, tier: 0, integrated: true },
  { name: 'mali-immortalis', match: /immortalis/, tier: 2, integrated: true },
  { name: 'mali-5th-gen', match: /mali[- ]?g(6\d\d|7\d\d)/, tier: 2, integrated: true },
  { name: 'mali-valhall', match: /valhall|mali[- ]?g(5\d|7[78])/, tier: 1, integrated: true },
  { name: 'mali-old', match: /\bmali\b|bifrost|midgard/, tier: 0, integrated: true },
  { name: 'xclipse', match: /xclipse|samsung/, tier: 2, integrated: true },
  { name: 'powervr', match: /powervr|img\b|imagination/, tier: 1, integrated: true },
  { name: 'qualcomm', match: /qualcomm/, tier: 1, integrated: true },
  { name: 'arm', match: /\barm\b/, tier: 1, integrated: true },
]

/** The join the table matches against. Exported for the test, which asserts
 *  every row is reachable from at least one real-world string. */
export function gpuHaystack(info: AdapterInfo | null): string {
  if (info === null) return ''
  return `${info.vendor} ${info.architecture} ${info.device} ${info.description}`.toLowerCase().trim()
}

export function matchGpu(info: AdapterInfo | null): GpuRow | null {
  const hay = gpuHaystack(info)
  if (hay === '') return null
  return KNOWN_GPUS.find((r) => r.match.test(hay)) ?? null
}

// ── THE CLASSIFIER ────────────────────────────────────────────────────────

/**
 * The short side, in CSS px, above which a handheld is a TABLET.
 *
 * 600, and the gap it sits in is wide: the widest phone anyone ships is 430
 * (iPhone 16 Pro Max, and Android's largest are ~440), and the narrowest
 * tablet is the iPad mini at 744. Anything in between is a foldable opened
 * out, which wants the tablet treatment anyway.
 */
export const TABLET_MIN_SHORT_SIDE = 600

/** At or below this, a machine is memory-poor enough that the top tiers will
 *  not fit whatever the GPU says — the froxel volume alone is ~30 MB of 3D
 *  texture and the drawing buffer at HIGH is another 60. Chromium-only, and
 *  reported as a floor (see {@link DeviceSignals.memoryGB}). */
export const LOW_MEMORY_GB = 4

/**
 * The whole rule set. Pure: same signals, same profile, no globals, never
 * throws — the callers are a browser API surface where every single field is
 * optional in practice, and a classifier that throws takes the boot with it.
 */
export function classify(s: DeviceSignals, forced?: { class?: DeviceClass; gpu?: GpuTier }): DeviceProfile {
  const reasons: string[] = []

  // ── CLASS ──
  let cls: DeviceClass
  const row = matchGpu(s.adapter)
  if (s.handheld) {
    cls = s.shortSideCss > 0 && s.shortSideCss >= TABLET_MIN_SHORT_SIDE ? 'tablet' : 'phone'
    reasons.push(`coarse pointer, short side ${s.shortSideCss || '?'}px → ${cls}`)
  } else if (row !== null && row.integrated === true) {
    // Integrated and not handheld is a laptop, or a desktop with the power
    // budget of one. Same treatment either way, which is what the class is
    // for — it never claims to know the chassis.
    cls = 'laptop'
    reasons.push(`integrated ${row.name} → laptop`)
  } else if (row !== null) {
    cls = 'desktop'
    reasons.push(`discrete ${row.name} → desktop`)
  } else {
    // No adapter string at all (Safari and Firefox may strip it). A precise
    // pointer with plenty of cores is the desktop guess; anything less is
    // treated as a laptop, which is the cheaper mistake — a desktop that
    // boots one tier low is corrected by one click and by the governor, and a
    // laptop that boots one tier high stutters until somebody notices.
    cls = (s.cores ?? 0) >= 8 ? 'desktop' : 'laptop'
    reasons.push(`no adapter info, ${s.cores ?? '?'} cores → ${cls}`)
  }

  // ── GPU TIER ──
  let gpu: GpuTier
  if (row !== null) {
    gpu = row.tier
    reasons.push(`gpu ${row.name} → tier ${gpu}`)
  } else if (s.handheld) {
    // Apple never exposes adapter info on Safari, and every iPhone that runs
    // WebGPU at all is an A-series with a real GPU — so the UA's own claim is
    // worth more here than a shrug.
    gpu = s.appleMobile || s.uaMobile === true ? 2 : 1
    reasons.push(`no adapter info, handheld${s.appleMobile ? ' (apple)' : ''} → tier ${gpu}`)
  } else {
    gpu = (s.cores ?? 0) >= 8 ? 2 : 1
    reasons.push(`no adapter info, ${s.cores ?? '?'} cores → tier ${gpu}`)
  }

  // Compatibility mode caps at 1 whatever the part is: the limits are what
  // bite, not the throughput, and a tier that cannot build its pipelines is
  // not a tier this machine has.
  if (s.compat && gpu > 1) {
    gpu = 1
    reasons.push('webgpu compatibility mode → capped at tier 1')
  }
  // …and a memory-poor machine cannot hold the top tier's buffers whatever
  // the GPU says. Only ever caps DOWN.
  if (s.memoryGB !== null && s.memoryGB <= LOW_MEMORY_GB && gpu > 1) {
    gpu = 1
    reasons.push(`${s.memoryGB} GB memory → capped at tier 1`)
  }
  // A part with no compressed-texture support at all is either software or
  // something we have never seen; either way it is not a tier-3 machine.
  if (!s.features.textureCompression && gpu > 1) {
    gpu = 1
    reasons.push('no compressed texture formats → capped at tier 1')
  }

  let isForced = false
  if (forced?.class !== undefined) {
    cls = forced.class
    reasons.push(`?device=${cls} (forced)`)
    isForced = true
  }
  if (forced?.gpu !== undefined) {
    gpu = forced.gpu
    reasons.push(`?gpu=${gpu} (forced)`)
    isForced = true
  }

  return { class: cls, gpu, signals: s, reasons, version: DEVICE_CLASSIFIER_VERSION, forced: isForced }
}

/** A one-line summary for the boot log and the dev panel. */
export function describeDevice(p: DeviceProfile): string {
  const a = p.signals.adapter
  const who = a !== null ? `${a.vendor || '?'}${a.architecture ? `/${a.architecture}` : ''}${a.description ? ` "${a.description}"` : ''}` : 'no adapter info'
  return `${p.class}/${p.gpu}${p.forced ? ' (forced)' : ''} — ${who}${p.signals.compat ? ' [compat]' : ''}`
}

// ── THE OVERRIDES ─────────────────────────────────────────────────────────

const CLASSES: readonly DeviceClass[] = ['phone', 'tablet', 'laptop', 'desktop']

/**
 * `?device=phone&gpu=1` — force the classification for THIS TAB.
 *
 * Session-only and deliberately not written through, which is the one place
 * this parameter family differs from `?gfx` and `?res`. Those are a player
 * saying what they want; this is a developer testing somebody else's machine
 * from their desk, and a desk that remembered it was a phone would be a
 * confusing morning.
 */
export function parseDeviceOverride(search: string): { class?: DeviceClass; gpu?: GpuTier } | undefined {
  const q = new URLSearchParams(search)
  const out: { class?: DeviceClass; gpu?: GpuTier } = {}
  const d = q.get('device')
  if (d !== null && (CLASSES as readonly string[]).includes(d)) out.class = d as DeviceClass
  const g = q.get('gpu')?.trim()
  // The empty check is not defensive noise: `Number('')` is **0**, which is a
  // VALID tier on this ladder — the software one — so a bare `?gpu` would
  // silently force the escape-hatch preset and look like detection being
  // broken. The same trap `readSettingIndex` documents, in a new place, and
  // `site/main.ts` already guards its `?fps` for exactly this.
  if (g !== undefined && g !== '') {
    const n = Number(g)
    if (Number.isInteger(n) && n >= 0 && n <= 3) out.gpu = n as GpuTier
  }
  return out.class === undefined && out.gpu === undefined ? undefined : out
}

export type Backend = 'webgpu' | 'webgl'

/**
 * Which GPU API this tab draws through (ADR 0128).
 *
 * A HANDHELD draws through three's WebGL2 backend. The same node materials and
 * the same post graph compile to GLSL there, and mobile WebGL drivers are the
 * mature path — a Mali phone that runs a WebGL game smoothly lagged under
 * WebGPU. Desks keep WebGPU. A browser with no `navigator.gpu` takes WebGL
 * rather than the door. `?gl=webgl` / `?gl=webgpu` force it for this tab; a
 * forced WebGPU with no WebGPU in the browser still falls back.
 */
export function pickBackend(search: string, handheld: boolean, hasGpu: boolean): Backend {
  const p = new URLSearchParams(search).get('gl')
  if (p === 'webgl') return 'webgl'
  if (p === 'webgpu') return hasGpu ? 'webgpu' : 'webgl'
  if (!hasGpu) return 'webgl'
  return handheld ? 'webgl' : 'webgpu'
}

// ── THE PROBE ─────────────────────────────────────────────────────────────

/** The renderer surface this reads, narrowed to what it actually touches so
 *  the probe is callable from a test with a stub and so a three upgrade that
 *  moves `backend` is a compile error here rather than a null at boot. */
interface ProbeRenderer {
  backend?: {
    device?: { features?: { has(name: string): boolean }; limits?: Record<string, number> }
    compatibilityMode?: boolean | null
    adapter?: { info?: AdapterInfo; features?: { has(name: string): boolean } }
  }
  hasFeature?(name: string): boolean
}

/** Chromium-only navigator extras. Optional because reading them is exactly
 *  how we find out they are missing. */
interface NavigatorExtras {
  deviceMemory?: number
  userAgentData?: { mobile?: boolean }
}

/**
 * Gather what the browser will tell us. Never throws: every read is guarded,
 * and a missing signal is `null` so `classify` can see that it is missing
 * rather than being handed a zero that means something else.
 *
 * `adapterInfo` is passed in rather than read here because the only place it
 * is legibly available is the `requestAdapter` the renderer's own init did —
 * `makeView` grabs it there and hands it over.
 */
export function probeSignals(renderer: ProbeRenderer, adapterInfo: AdapterInfo | null): DeviceSignals {
  const nav = (typeof navigator === 'undefined' ? {} : navigator) as Navigator & NavigatorExtras
  const dev = renderer.backend?.device
  const has = (name: string): boolean => {
    try {
      return dev?.features?.has(name) ?? renderer.hasFeature?.(name) ?? false
    } catch {
      return false
    }
  }
  const limit = (name: string): number | null => {
    const v = dev?.limits?.[name]
    return typeof v === 'number' ? v : null
  }
  let shortSide = 0
  try {
    shortSide = Math.min(screen.width, screen.height)
  } catch {
    shortSide = 0
  }
  let reduced = false
  try {
    reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    reduced = false
  }
  return {
    handheld: isHandheld(),
    shortSideCss: shortSide,
    dpr: typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
    cores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    memoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    uaMobile: typeof nav.userAgentData?.mobile === 'boolean' ? nav.userAgentData.mobile : null,
    appleMobile: /iphone|ipad|ipod/.test((nav.userAgent ?? '').toLowerCase()),
    adapter: adapterInfo,
    // `compatibilityMode` is the backend's own answer where three exposes it;
    // the feature test is the same question asked directly, and is the
    // fallback if a three version stops publishing the flag.
    compat: renderer.backend?.compatibilityMode ?? !has('core-features-and-limits'),
    features: {
      timestampQuery: has('timestamp-query'),
      float32Filterable: has('float32-filterable'),
      textureCompression: has('texture-compression-bc') || has('texture-compression-astc') || has('texture-compression-etc2'),
    },
    limits: {
      maxTextureDimension2D: limit('maxTextureDimension2D'),
      maxStorageBufferBindingSize: limit('maxStorageBufferBindingSize'),
      maxColorAttachmentBytesPerSample: limit('maxColorAttachmentBytesPerSample'),
    },
    reducedMotion: reduced,
  }
}

/**
 * The profile a headless caller gets — a test, a studio page, anything with
 * no `navigator.gpu`. Deliberately the MIDDLE of the range rather than the
 * bottom: this is what a tool that never asked runs at, and a tool rendering
 * at the escape-hatch preset would be lying about what the game looks like.
 */
export function unknownDevice(): DeviceProfile {
  return classify({
    handheld: false,
    shortSideCss: 1080,
    dpr: 1,
    // Eight, so the RULES ABOVE produce desktop/2 rather than this function
    // asserting it — a forced profile would be marked forced, and a hard-coded
    // one would drift the day the thresholds move. `device.test.ts` pins the
    // answer, so a rule change that moves it is a failing test rather than a
    // studio page quietly rendering at a different tier than the game.
    cores: 8,
    memoryGB: null,
    uaMobile: null,
    appleMobile: false,
    adapter: null,
    compat: false,
    features: { timestampQuery: false, float32Filterable: true, textureCompression: true },
    limits: { maxTextureDimension2D: null, maxStorageBufferBindingSize: null, maxColorAttachmentBytesPerSample: null },
    reducedMotion: false,
  })
}
