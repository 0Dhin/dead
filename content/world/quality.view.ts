/**
 * The graphics presets — pure data, no `three`, headlessly testable, the same
 * shape `resolveSky` has (schizo ADR 0017): a table plus a resolver, so the
 * numbers can be argued about in a test instead of on a GPU.
 *
 * TWO RULES LIVE HERE, and both are enforced by `quality.test.ts` rather than
 * by this comment (ADR 0016):
 *
 *  1. **A preset is RENDER-ONLY.** Not one field below may reach a number the
 *     sim reads. Two clients on different presets running different sim
 *     numbers is a desync, and a desync announces itself as a divergent world
 *     minutes later rather than as an error (D5, N4). `?horde=N` is
 *     deliberately not here, and is refused outright in a match for the same
 *     reason — as is the game mode, which is chosen before the world exists
 *     rather than toggled inside it (ADR 0042). The test pins the exact key
 *     set: growing this record is a failing test until someone has thought
 *     about which side of that line the new key falls on.
 *  2. **Down is never dearer.** Every numeric falls (or holds) as you step
 *     down and every feature turns off; a preset that made something more
 *     expensive on the way down would be a preset nobody can use to escape.
 *
 * The costs behind the ordering, measured on real hardware at 200 bodies
 * (sim 6.4 / rig 2.1 / GPU 4.0 ms): the GPU has room and the CPU does not,
 * which is why every lever here is a GPU lever.
 *
 * ⚠ **Re-take that sweep before trusting the ordering.** It was measured with
 * a static field that `ffcd6ea` deleted, and for a while afterwards there was
 * no way to reproduce it at all — `?horde=200` had quietly become a Director
 * ceiling that early waves never reach. The instrument is back as a game mode
 * (ADR 0042); the command is now `?mode=sandbox&horde=200`, with ` for the
 * fps / draws / gpu readout. The numbers above have not been re-taken since.
 */

/** Cheapest first — this order IS the ordering the monotonicity rule is
 *  checked against, and the order the sidebar shows. */
export const QUALITY_NAMES = ['off', 'low', 'medium', 'high'] as const

export type QualityName = (typeof QUALITY_NAMES)[number]

/** How the frame fringes: never / only when something hits you / always.
 *  Ordinal — `off` < `damage` < `always` — because the monotonicity rule has
 *  to be able to compare them. */
export type Aberration = 'off' | 'damage' | 'always'

export interface Quality {
  /** Cap on `devicePixelRatio`. The single biggest lever on a laptop panel
   *  pretending to be a 4K display. */
  pixelRatio: number
  /** Scene-pass resolution scale. Below 1 the pass renders small and the
   *  composite stretches it back — bilinear on its own, FSR1 when
   *  `upscale`. */
  renderScale: number
  /** Spend a little GPU on FSR1's edge reconstruction instead of taking the
   *  bilinear smear. Only meaningful when `renderScale` < 1, and pointless
   *  at the bottom tier — a machine that needs 0.70 does not have the
   *  headroom to reconstruct it. */
  upscale: boolean
  /** MSAA samples on the scene pass. NOT live: samples are a render-target
   *  property, so changing this rebuilds the pass (ADR 0016). */
  msaa: number
  /** Moon shadow-map edge, 0 = the moon stops casting. Every instanced pool
   *  sets `frustumCulled = false`, so a shadow-casting light re-renders the
   *  WHOLE instance set — this is priced per pass, not per pixel (ADR 0011's
   *  postscript). */
  shadowMap: number
  /** Exponential HEIGHT fog instead of the stock linear band — mist that
   *  pools on the ground and thins as you climb. Costs the same as the fog
   *  it replaces: it is a term the fragment shader already pays. */
  mist: boolean
  /** Soft glow on HDR emitters (muzzle flash, tracers, the moon disc). */
  bloom: boolean
  /** ASC-CDL crush + desaturation, after the tone map. */
  grade: boolean
  /** Unsharp-on-luminance, the fourth of Left 4 Dead's filmic effects and
   *  the one that makes a dark picture read as gritty rather than muddy.
   *  Four taps on the scene texture and no render target, so it rides with
   *  the grade rather than earning its own tier. */
  localContrast: boolean
  /** Raymarched light scattering through the mist — the headlight beam
   *  visible in the air, with real shadows cutting shafts out of it. Quarter
   *  resolution over a camera-sized box, so its cost is set by step count
   *  rather than by scene complexity. */
  volumetric: boolean
  /** Ambient dust density — a multiplier on the mote count of the
   *  camera-anchored dust volume (`dust.view.ts`), 0 = no field drawn at all.
   *  One instanced draw call whose cost is the count, so this scales linearly
   *  and exactly. It rides with `volumetric` rather than below it: the two are
   *  the same statement about air, one as light and one as matter, and dust
   *  alone over a scene with no scattering reads as a dirty lens. */
  dust: number
  /** Edge falloff, and the carrier for the damage response. */
  vignette: boolean
  /** Film grain — cheap, and the thing that keeps a near-black gradient from
   *  banding into stripes. */
  grain: boolean
  aberration: Aberration
  /** Screen-space ambient occlusion (GTAO, half res). The most expensive
   *  line here and the one that most makes a body look like it is standing
   *  ON the ground. */
  ao: boolean
  /** Autofocused depth of field, engaged by aiming. The focal plane tracks a
   *  per-frame camera raycast, so the subject is sharp and the world behind
   *  it is not. ~1.2 ms and twelve draw calls — the priciest line here, and
   *  paid every frame because the graph cannot be rebuilt on a keypress
   *  (ADR 0016). */
  dof: boolean
}

/**
 * OFF is a real escape hatch, not a low setting: the scene pass composited
 * straight out, with the stock output transform. Today's picture minus even
 * bloom, at 70% resolution and no shadows. If a machine cannot hold this, the
 * problem is not the post stack.
 */
const OFF: Quality = {
  pixelRatio: 1,
  renderScale: 0.7,
  upscale: false,
  msaa: 0,
  shadowMap: 0,
  mist: false,
  bloom: false,
  grade: false,
  localContrast: false,
  volumetric: false,
  dust: 0,
  vignette: false,
  grain: false,
  aberration: 'off',
  ao: false,
  dof: false,
}

/**
 * LOW keeps the two things that are load-bearing for READING the world at
 * night — the mist and the edge falloff that carries damage — and drops
 * everything that is only tone. Shadows come back at a quarter of the fill:
 * the moon is a 0.5-intensity key, so 1024 over the ±45 m box is ~8.8 cm per
 * texel, coarse enough to see if you look for it and invisible under a light
 * this dim.
 */
const LOW: Quality = {
  ...OFF,
  renderScale: 0.85,
  upscale: true,
  shadowMap: 1024,
  mist: true,
  vignette: true,
}

/**
 * MEDIUM is the default, and the tier the look was tuned in: native
 * resolution, MSAA back on, the full filmic layer (bloom + grade + local
 * contrast + grain), and ambient occlusion. The fringe stays on the damage
 * response only — always-on aberration is a taste a player should have to
 * opt into.
 *
 * AO IS HERE BECAUSE IT WAS MEASURED, and the measurement contradicted the
 * plan. It was assumed to be the expensive line and budgeted into the top
 * tier; at half resolution over this scene it costs **~0.3 ms**, less than
 * the grade-and-grain layer sitting beside it, and it is the single thing
 * that stops a zombie reading as a decal painted on the plaza. Best
 * quality-per-millisecond in the whole stack, so it belongs in the tier most
 * people will actually run.
 *
 * VOLUMETRIC LIGHTING is here for the same reason, and it is the reason to
 * run this tier at all: ~0.9 ms for light that is actually IN the air, so the
 * headlight throws a cone through the mist and a body standing in it cuts a
 * shaft out of the beam. Fog is this game's entire aesthetic; putting its
 * best expression behind the top preset would mean almost nobody saw it.
 */
const MEDIUM: Quality = {
  ...LOW,
  pixelRatio: 1.5,
  renderScale: 1,
  upscale: false,
  msaa: 4,
  shadowMap: 2048,
  bloom: true,
  grade: true,
  localContrast: true,
  grain: true,
  aberration: 'damage',
  ao: true,
  volumetric: true,
  dust: 1,
}

/**
 * HIGH is the full-resolution tier: always-on lens fringing, and the one
 * genuinely expensive effect in the stack — AUTOFOCUSED depth of field.
 *
 * It is priced honestly at ~1.2 ms and twelve draw calls, more than the whole
 * rest of the post chain together, and paid every frame whether or not you
 * are aiming, because the graph cannot be rebuilt on a keypress (ADR 0016).
 *
 * It was briefly removed. The version that existed then focused at a FIXED
 * distance, so pressing aim softened any enemy standing further away than the
 * guess — and widening the window far enough to stop that left it blurring
 * only what fog already hid. Both problems were the fixed plane, not the
 * effect: the focus now tracks a per-frame camera raycast, which lets the
 * sharp window be tight enough to actually read. A depth of field that is
 * never wrong about anything is also never visible.
 */
const HIGH: Quality = {
  ...MEDIUM,
  pixelRatio: 2,
  aberration: 'always',
  dust: 1.5,
  dof: true,
}

export const QUALITY: Record<QualityName, Quality> = {
  off: OFF,
  low: LOW,
  medium: MEDIUM,
  high: HIGH,
}

/** MEDIUM on a machine that has never chosen: native resolution, the full
 *  filmic layer, AO and volumetrics — everything except the one line that
 *  costs real money (depth of field, ~1.2 ms paid every frame) and the
 *  always-on fringe, both of which HIGH exists to add. */
export const QUALITY_DEFAULT: QualityName = 'medium'

/**
 * Does this tier need a post chain at all, or can the scene pass go straight
 * to the screen?
 *
 * Lives HERE, beside the fields it reads, rather than as a conjunction
 * inlined in `applyPost`. That is not tidiness: a flag added to `Quality` and
 * forgotten here does not fail — it makes the tier carrying it silently take
 * the escape hatch and render with no post at all, which looks like the
 * effect "not working" rather than like a bug. Next to the interface, the
 * omission is visible; `quality.test.ts` pins it against the same key lists
 * that already have to be updated for a new field.
 */
export function hasPostChain(q: Quality): boolean {
  return (
    q.bloom ||
    q.grade ||
    q.localContrast ||
    q.volumetric ||
    q.vignette ||
    q.grain ||
    q.aberration !== 'off' ||
    q.ao ||
    q.dof ||
    q.upscale
  )
}

/** Is this a preset name? (Narrows, so a URL string can be trusted after.) */
export function isQualityName(name: string): name is QualityName {
  return (QUALITY_NAMES as readonly string[]).includes(name)
}

/** The preset for a name — anything unrecognized falls back to the default
 *  rather than throwing, because the callers are a URL param and a
 *  localStorage value, and neither is trustworthy. */
export function resolveQuality(name: string | null | undefined): Quality {
  return QUALITY[name != null && isQualityName(name) ? name : QUALITY_DEFAULT]
}
