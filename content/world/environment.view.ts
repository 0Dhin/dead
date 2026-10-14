import * as THREE from 'three'
import { uniform } from 'three/tsl'
import {
  AVATARS_SETTING_KEY,
  SPEEDLINES_SETTING_KEY,
  SPEEDLINE_DEFAULT_INDEX,
  FPS_CAP_DEFAULT_INDEX,
  FPS_CAP_LABELS,
  FPS_CAP_SETTING_KEY,
  clearSetting,
  defaultEnvironment,
  isHandheld,
  PIXEL_RATIO_CAP,
  readSettingIndex,
  writeSetting,
  type EnvFrame,
  type Environment,
  type WarmView,
  type SettingSpec,
  type View,
} from '@schizo/client'
import {
  AO_VALID,
  FOCUS_RANGE,
  aoTexelsAt,
  applyPost,
  driveUniforms,
  initialDrive,
  makePostUniforms,
  reactTo,
  restFor,
  type PostDrive,
} from './post.view'
import { shotBook } from './camera.view'
import {
  QUALITY_NAMES,
  QUALITY_DEFAULT,
  GRASS_KEY,
  GRASS_LABELS,
  GRASS_PARAM,
  GRASS_TIERS,
  RESOLUTION_KEY,
  RESOLUTION_LABELS,
  RESOLUTION_PARAM,
  RESOLUTION_SCALES,
  autoDefaults,
  bufferScale,
  capForDevice,
  isQualityName,
  resolveQuality,
  type AutoDefaults,
  type Quality,
  type QualityName,
} from './quality.view'
import { makeVolumetrics } from './volumetric.view'
import { makeGodRays } from './godrays.view'
import { makeFroxels } from './froxel.view'
import { MIST_DEEP } from './mist.view'
import { composeSky, makeSkyDials } from './sky.view'
import { makeDust } from './dust.view'
import { makeTerrainView } from './terrain.view'
import { makePressField } from './press.view'
import { makeGrass } from './grass.view'
import { makeBugs, makeCarrion } from './bugs.view'
import { makeWater } from './water.view'
import { makeRippleField } from './ripple.view'
import { makeCull } from './lattice.view'
import { makeSoundscape } from './soundscape.view'
import { directorNum, directorReader, type DirectorLook } from './director.view'
import {
  DEFAULT_MOOD,
  MOODS,
  MOOD_IDS,
  MOOD_KEY,
  MOOD_LABELS,
  MOOD_PARAM,
  SHIPPED_NIGHT,
  TOD_CYCLE_INDEX,
  TOD_KEY,
  TOD_LABELS,
  TOD_PARAM,
  TOD_PHASES,
  FOG_NEAR_FRAC,
  blend,
  blankLook,
  copyLook,
  dirOf,
  fogFarFor,
  isMoodId,
  lookInto,
  phaseAt,
  smooth,
  waveSky,
  type Look,
  type Mood,
  type MoodId,
} from './mood.view'

/**
 * THE LOOK, ASSEMBLED — where the sky, the lights, the air, the frame and the
 * mood all meet, because this is the only file that holds every handle at once.
 *
 * It used to be one hand-written NIGHT: a Tier-1 palette override for the
 * colours, the two light intensities a colour cannot express, a Tier-2 sky
 * recomposition on top (schizo ADR 0017 — stars, a landmark moon) and the post
 * stack over all of it (`post.view.ts`, ADR 0016). That night is not gone; it
 * moved. Every number of it is now the `NIGHT` row of `mood.view.ts`, where it
 * is one of nine stops of one of six moods, and where it is data a test can
 * read rather than literals at a construction site.
 *
 * What is left here is the WIRING, and it is three jobs:
 *
 *  1. BUILD ONCE. The sky and its dials, the post uniforms, the volume, the
 *     dust, the soundscape — all constructed at boot and all outliving every
 *     graph any tier builds over them (ADR 0016). Nothing below ever rebuilds
 *     on a mood change, which is the whole reason a mood may change per frame.
 *  2. DRIVE PER FRAME. `applyLook` is the one place a `Look` becomes uniforms
 *     and light properties. Everything it writes is live; it allocates nothing.
 *  3. OFFER THE CHOICES. Graphics, Bodies, Frame Rate — and now Mood and Time
 *     — as `SettingSpec` rows the framework paints and remembers without ever
 *     learning what any of them mean.
 *
 * ── THE ONE COUPLING WORTH KNOWING ──
 *
 * `resolveSky` glues the fog colour to `horizon`, and the mist in
 * `post.view.ts` now reads `sky.uniforms.horizon` DIRECTLY rather than a copy
 * taken at build time. So a mood that moves the horizon moves the air with it,
 * structurally — which is what makes `DAWN` put the whole plaza inside the
 * sunrise instead of under it, and what would otherwise have been the first
 * thing to break.
 *
 * ── FOG, THE LINEAR BAND ──
 *
 * 25→150 m (from the stock 110→460) — pulled in HARD. Only the OFF preset uses
 * it; every other tier replaces it with the two-term mist. Kept honest anyway,
 * and its colour is driven from the same `horizon` every frame.
 */

/**
 * THE LOOK, ASSEMBLED — see `mood.view.ts` for the fog band this used to hold
 * as two build-time constants. It is derived from the mood's own air now
 * (`fogFarFor`), which is what stops the OFF preset being the one tier whose
 * air ignores the mood.
 */

/** The settings key the graphics preset is remembered under, and the same
 *  key the sidebar writes. One definition, read through the framework's
 *  helper so the storage prefix lives in exactly one place. */
const GFX_KEY = 'gfx'

/** How far the key light sits from the shadow box's centre along the sun
 *  direction — `defaultLights`'s own 112 m, restated because the framework
 *  keeps it private and the follow below has to put the light back at the
 *  same distance it was built at (inside the 250 m shadow far plane). */
const SUN_DISTANCE = 112
const ORIGIN = new THREE.Vector3()
const UP = new THREE.Vector3(0, 1, 0)

/**
 * The Director publishes a 0…1 `intensity` on its replicated script state —
 * Booth's emotional-intensity estimator, rising with how many bodies are
 * pressing and decaying through quiet, already driving the spawn rate. The
 * frame reads the same number, which is what Left 4 Dead means by the
 * Director creating mood through emotional cues and not only through
 * population.
 *
 * This REPLACED an earlier ambient term derived from `nominalPop` — how thick
 * the ground nominally is, a pure function of place. That was a proxy for
 * exactly this signal, invented before anyone noticed the real one was
 * already being computed one folder over and replicated for free. Two slow
 * terms summed into one uniform is a dial nobody can tune; this one is
 * strictly better motivated, and it is dynamic, which the proxy never was.
 *
 * Finding the entity is `director.view.ts`'s job now — three systems in this
 * folder had written the same lookup.
 */

/**
 * AUTOFOCUS. One ray per frame down the camera's own look direction; whatever
 * it hits is what the lens focuses on.
 *
 * This is the piece the first depth-of-field attempt was missing, and its
 * absence was the whole bug: with a fixed focal plane, pressing aim softened
 * any enemy who happened to stand further away than the guessed distance.
 * A raycast is the honest answer — the same probe the aim system already uses
 * for grab targets, just longer, and one cast per frame is nothing next to
 * what the sim does anyway.
 *
 * The range is `FOCUS_RANGE`, and it lives in `post.view.ts` beside the curve
 * that racks toward it — one definition, two readers. A ray that hits nothing
 * reports the FAR end: focusing at infinity would rack the lens all the way
 * out every time you looked at the sky, so a miss focuses at the far edge of
 * what the fog leaves visible instead.
 */

/**
 * Which preset to boot in — four rungs, and the order is the design (ADR 0116):
 * `?gfx=high` (written through, so a sweep's override sticks) → `?gfx=auto`
 * (FORGETS the stored pick) → the player's last pick → what the device is
 * detected to want, passed as the FALLBACK and never written. So a choice
 * outranks any future classifier, and a better classifier reaches every
 * machine that never chose with no migration. `QUALITY_DEFAULT` sits under
 * all of them for a view with no profile (a headless stub, the studio).
 */
function bootQuality(auto: AutoDefaults): QualityName {
  const url = new URLSearchParams(location.search).get('gfx')
  if (url === 'auto') {
    clearSetting(GFX_KEY)
    console.log(`[schizo] graphics: auto → ${auto.gfx} (?gfx=auto forgot the stored pick)`)
    return auto.gfx
  }
  if (url !== null && isQualityName(url)) {
    writeSetting(GFX_KEY, String(QUALITY_NAMES.indexOf(url)))
    console.log(`[schizo] graphics: ${url} (?gfx)`)
    return url
  }
  // Through the framework's parser, and that is load-bearing rather than
  // tidy: `Number(readSetting(k))` reads an ABSENT setting as 0, which is a
  // valid index — so the hand-rolled version booted every fresh profile at
  // `off` while the sidebar agreed with it (see `readSettingIndex`).
  const stored = readSettingIndex(GFX_KEY, QUALITY_NAMES.length, QUALITY_NAMES.indexOf(auto.gfx))
  return QUALITY_NAMES[stored] ?? auto.gfx
}

/**
 * Which resolution to boot at — `?res=75` wins and is written through, the same
 * way `?gfx` does and for the reason given there.
 *
 * The URL form is the LABEL without its percent sign, so the thing you type is
 * the thing the menu shows. An unrecognised value is ignored rather than
 * rounded to the nearest option: silently rendering at a resolution nobody
 * asked for is worse than ignoring a typo.
 */
function bootResolution(auto: AutoDefaults): number {
  const url = new URLSearchParams(location.search).get(RESOLUTION_PARAM)
  if (url === 'auto') {
    clearSetting(RESOLUTION_KEY)
    return auto.resolution
  }
  if (url !== null) {
    const i = RESOLUTION_LABELS.indexOf(`${url.replace('%', '')}%` as (typeof RESOLUTION_LABELS)[number])
    if (i >= 0) {
      writeSetting(RESOLUTION_KEY, String(i))
      console.log(`[schizo] resolution: ${RESOLUTION_LABELS[i]} (?${RESOLUTION_PARAM})`)
      return i
    }
  }
  return readSettingIndex(RESOLUTION_KEY, RESOLUTION_LABELS.length, auto.resolution)
}

/**
 * Which Grass row to boot on — `?grass=sparse` wins and is written through,
 * the same way `?gfx` and `?res` do.
 *
 * The URL form is the label, lower-cased, so what you type is what the menu
 * shows. An unrecognised value is ignored rather than rounded: a field that
 * quietly came up at a density nobody asked for is exactly the thing that
 * makes a look impossible to compare against itself.
 */
function bootGrass(auto: AutoDefaults): number {
  const url = new URLSearchParams(location.search).get(GRASS_PARAM)
  if (url === 'auto') {
    clearSetting(GRASS_KEY)
    return auto.grass
  }
  if (url !== null) {
    const i = GRASS_LABELS.findIndex((l) => l.toLowerCase() === url.toLowerCase())
    if (i >= 0) {
      writeSetting(GRASS_KEY, String(i))
      console.log(`[schizo] grass: ${GRASS_LABELS[i]} (?${GRASS_PARAM})`)
      return i
    }
  }
  return readSettingIndex(GRASS_KEY, GRASS_LABELS.length, auto.grass)
}

/** Which mood to boot in — `?mood=bloodmoon` wins and is written through,
 *  exactly as `?gfx` is and for the reason given there. */
function bootMood(): MoodId {
  const url = new URLSearchParams(location.search).get(MOOD_PARAM)
  if (url !== null && isMoodId(url)) {
    writeSetting(MOOD_KEY, String(MOOD_IDS.indexOf(url)))
    console.log(`[schizo] mood: ${url} (?${MOOD_PARAM})`)
    return url
  }
  const stored = readSettingIndex(MOOD_KEY, MOOD_IDS.length, MOOD_IDS.indexOf(DEFAULT_MOOD))
  return MOOD_IDS[stored] ?? DEFAULT_MOOD
}

/** Which named hour the clock is pinned at, or `TOD_CYCLE_INDEX` for "let it
 *  run". A remembered index only — the raw `?tod=` scrub below is a separate
 *  thing and deliberately does NOT write through to it. */
function bootTod(): number {
  return readSettingIndex(TOD_KEY, TOD_LABELS.length, TOD_CYCLE_INDEX)
}

/**
 * THE SCRUB. `?tod=0.28` pins the clock at a raw phase and outranks both the
 * Time row and the mood's own period.
 *
 * It is the authoring tool this whole system needs, and it is why it is a raw
 * float rather than a named hour: tuning a stop means STANDING IN IT, and the
 * interesting frames are the ones between the stops — the two seconds where
 * `DAWN` is halfway into `MORNING` and the mist is still warm. A row of names
 * cannot reach those. Ten minutes of waiting for one, per attempt, is how a
 * palette goes untuned.
 *
 * Not persisted, unlike `?mood` and `?gfx`, because it is not a preference: a
 * player who once opened a scrub link should not find their sky frozen a week
 * later with no row in the menu that explains it.
 *
 * Returns null when absent or unparseable; any value is wrapped into 0…1, so
 * `?tod=1.25` means quarter past midnight rather than nothing at all.
 */
function todScrub(): number | null {
  const raw = new URLSearchParams(location.search).get(TOD_PARAM)
  if (raw === null) return null
  const v = Number(raw)
  if (!Number.isFinite(v)) return null
  const p = v - Math.floor(v)
  console.log(`[schizo] time of day: pinned at ${p.toFixed(3)} (?${TOD_PARAM})`)
  return p
}

/**
 * How far along its own direction the luminary is placed for the screen-space
 * probe, and how head-on it has to be before the god rays' radial lean fades in
 * at all.
 *
 * The distance is arbitrary — the light is DIRECTIONAL, so only the direction
 * it is projected from matters and any point far enough down it lands in the
 * same place. Measured from the camera rather than from the origin so the
 * answer does not drift as the player walks across the plaza.
 *
 * `SUN_PROBE_FADE` is a cosine: below it the light is far enough off-axis that
 * a radial bias would be pulling toward a point nobody is looking at, and the
 * shafts should just be the shafts.
 */
/**
 * THE SHADOW BIAS, AND WHY IT HAD TO BECOME A DERIVATION.
 *
 * `defaultLights` builds the shadow box and a fixed `normalBias = 0.04`,
 * documented as "~a texel". That was measured against the
 * 4096 map it sits beside — but every tier below the top resizes the map, and a
 * bias in world units does not resize with it. What the four tiers actually got
 * was 0.46 texels at LOW, 0.91 at MEDIUM, 1.82 at HIGH: too little where acne
 * starts, too much where peter-panning does, correct in one place by accident.
 *
 * ── WHY IT STARTED MATTERING NOW ──
 *
 * `normalBias` slides a shadow along the ground by `bias / tan(elevation)`, and
 * before the day/night cycle this world had exactly ONE key elevation: 48.9°,
 * the moon's. That is 3.5 cm — genuinely invisible at this scale, exactly as
 * the note beside it says.
 *
 * The cycle made elevation a variable, and `MIN_ELEVATION` puts its floor at
 * 14° — which dawn, dusk and `goldenhour` all sit on, because a raking light is
 * the entire point of those looks. At 15° the same 0.04 slides the shadow
 * **14.9 cm**. On a zombie that is nothing. On a 40 cm gun held in the air it is
 * a third of the object, with no ground contact anywhere near it to anchor the
 * eye — which is why a HELD or HOLSTERED weapon shows it and one lying on the
 * floor does not.
 *
 * ── ONE TEXEL, CAPPED — and the cap is the careful half ──
 *
 * A texel is what acne cares about, so that is the derivation. But acne and
 * peter-panning pull opposite ways and a coarse map cannot have both: one texel
 * at LOW is 8.8 cm of bias, which would slide a shadow 33 cm at a raking sun —
 * trading a reported bug for a worse unreported one, on the tier least able to
 * show me it happened.
 *
 * So the derivation only ever LOWERS it. 0.04 is the value that has shipped on
 * every tier without acne, which makes it a known-good ceiling rather than a
 * guess; where the map is fine enough that one texel is smaller than that, the
 * finer number is taken and nothing else moves:
 *
 *   LOW 1024  → 0.04   (unchanged — 8.8 cm/texel cannot afford less)
 *   MEDIUM    → 0.04   (unchanged — the tier the look was tuned in)
 *   HIGH 4096 → 0.022  (one texel, and half the slip)
 *
 * What it cannot do is make a low sun stop being a low sun: ~8 cm remains at
 * 15° on HIGH. That is shadow mapping, not a bug — the remaining lever would be
 * raising `MIN_ELEVATION`, and a raking light is the whole point of the looks
 * that sit on it.
 */
const SHADOW_BIAS_MAX = 0.04

const SUN_PROBE_DIST = 1000
const SUN_PROBE_FADE = -0.2

export function environment(view: View): Environment {
  // Scratch, all of it — the frame path allocates nothing
  // (docs/performance.md). `sunPos` is reused by every `setSunDir`, `hemiMix`
  // by the hemisphere derivation below.
  const sunPos = new THREE.Vector3()
  const hemiMix = new THREE.Color()
  /** Scratch for the shade tint's normalisation, and the colour it falls back
   *  to when the fill is black (`blackout` at its darkest stop). */
  const shadeTint = new THREE.Color()
  const WHITE = new THREE.Color(1, 1, 1)
  /**
   * THE AIR'S OWN COLOUR (ADR 0100), and the reason it is a uniform of ours
   * rather than the sky's.
   *
   * The framework couples them — `resolveSky` sets `fogColor = horizon` — and
   * that coupling is right most of the time, which is why the mist has always
   * been handed `env.sky.uniforms.horizon` straight. But it makes a hot
   * horizon over cool haze unauthorable, and that is the most characteristic
   * image in landscape painting. So the fog reads THIS instead, driven from
   * `Look.fogTint`/`fogMix` each frame: at mix 0 it is the horizon exactly and
   * nothing has changed, and a look that wants blue in its valleys under a
   * gold sky can say so.
   */
  const fogColor = uniform(new THREE.Color())
  const fogMixC = new THREE.Color()
  /** The same air in a hollow — `fogColor` pulled toward the dome's shade
   *  and dimmed (`MIST_DEEP`, mist.view.ts): a valley's fog is lit by the
   *  sky overhead, not by the bright band at its rim. Derived here, once,
   *  for both readers of the mist. */
  const fogDeep = uniform(new THREE.Color())
  const deepMix = new THREE.Color()
  /** What the distance haze fades to: the sky's horizon band, exactly, so
   *  the far rim meets the dome — except under water, where it is the
   *  pool's colour. A copy rather than the sky's own uniform for that one
   *  reason. */
  const fogHaze = uniform(new THREE.Color())
  /** Scratch for the god rays' screen-space sun probe — see `aimGodRays`. */
  const sunNdc = new THREE.Vector3()
  const camFwd = new THREE.Vector3()

  /**
   * THE PALETTE IS THE NIGHT ROW, not a second copy of it.
   *
   * `defaultEnvironment` needs a palette to build against, and the honest
   * value is the look the world boots at — which `mood.view.ts` already owns
   * as `SHIPPED_NIGHT`, the row this file's literals became. Passing it here
   * rather than re-typing the same twelve numbers is what stops the boot frame
   * and the night stop from drifting apart, and it means the FIRST frame is
   * already correct rather than being corrected by the first `update`.
   *
   * What the palette still uniquely decides is the linear fog band, which is
   * build-time on the `THREE.Fog` object and therefore not a mood's to move.
   * `sunSize` is passed and then ignored — `sky.view.ts` draws its three discs
   * at their own sizes.
   */
  dirOf(SHIPPED_NIGHT, sunPos)
  const env = defaultEnvironment(view, {
    zenith: SHIPPED_NIGHT.zenith,
    sky: SHIPPED_NIGHT.sky,
    horizon: SHIPPED_NIGHT.horizon,
    ground: SHIPPED_NIGHT.ground,
    sunDir: sunPos.clone(),
    sunColor: SHIPPED_NIGHT.light,
    cloudCover: SHIPPED_NIGHT.cloudCover,
    cloudTint: SHIPPED_NIGHT.cloudTint,
    windSpeed: SHIPPED_NIGHT.windSpeed,
    // The band the shipped night implies, by the same derivation `applyLook`
    // uses every frame — so the very first frame is already right rather than
    // being corrected by the first update.
    fogNear: fogFarFor(SHIPPED_NIGHT) * FOG_NEAR_FRAC,
    fogFar: fogFarFor(SHIPPED_NIGHT),
  })
  env.sun.intensity = SHIPPED_NIGHT.keyI
  env.hemi.intensity = SHIPPED_NIGHT.fillI

  // The sky goes ALIVE: stars, three crossfaded discs, clouds occluding all of
  // it (schizo ADR 0017's Tier 2, `sky.view.ts`). Built from the SAME live
  // uniforms, so `setSunDir` still moves whichever body is up — and the dials
  // are built once here and driven forever, never rebuilt (ADR 0016).
  const skyDials = makeSkyDials()
  view.scene.backgroundNode = composeSky(env.sky, skyDials)

  // Uniforms are built ONCE and outlive every graph the tiers build over
  // them (ADR 0016) — that is what lets a player change preset mid-fight
  // without the vignette forgetting it was halfway through a damage spike.
  const post = makePostUniforms()
  // The volume, its material and its dials are built ONCE and outlive every
  // tier rebuild, the same way the post uniforms do — only the pass node is
  // thrown away and rebuilt (ADR 0016). Built unconditionally even for tiers
  // that do not raymarch it: the mesh is on its own layer, so a tier without
  // volumetrics simply never renders it, and building it lazily would put a
  // pipeline compile on a menu click.
  const volumetrics = makeVolumetrics(view)
  // The KEY light's own shafts. Built once and held for the same reason the
  // volume is — except that this one's pass node genuinely has to be rebuilt
  // per tier, because `GodraysNode` takes the scene depth in its constructor;
  // the handle is what carries the mood's strength across that rebuild
  // (`godrays.view.ts`).
  const godRays = makeGodRays(env.sun)
  const soundscape = makeSoundscape(view)
  // Built once and kept, same as the volume above: the mote buffers are sized
  // for the richest tier at construction, and a preset change only moves the
  // instance COUNT. So switching graphics never reallocates and never
  // recompiles a shader (ADR 0016).
  const dust = makeDust(view)
  // The ground (ADR 0094): built once, bound to the world's heightfield on
  // the first frame it exists.
  const terrain = makeTerrainView(view)
  // The froxel volume (docs/froxel-fog.md) — dials and registry built once,
  // like everything above; the 3D textures and compute passes are the tier's
  // (`applyPost` builds and frees them with the graph). After the ground,
  // whose cloud shade its shafts break under and whose pools its wisps rise
  // off (ADR 0123).
  const froxels = makeFroxels(view, env.sun, terrain.look, terrain.water)
  // …the field the bodies press into, and the grass on it, planted on the
  // terrain's height texture and reading that field.
  const press = makePressField(view)
  // ONE cone for both fields (`lattice.view.ts`): four corner rays and an
  // `acos` a frame, and two fields computing it separately could disagree by
  // a frame and cull each other's edges differently.
  const cull = makeCull()
  // THE WAVE FIELD first (`ripple.view.ts`): the water reads it as a normal
  // and the lily pads ride it, so the grass is handed it too.
  const ripple = makeRippleField(view)
  const grass = makeGrass(view, terrain, press, cull, ripple)
  // …and what moves in it (ADR 0101).
  const bugs = makeBugs(view, terrain, press, cull)
  // THE WATER (ADR 0105): the pools' surfaces, over the same height texture
  // and press field, plus the wave field the bodies push, reflecting the
  // sky's own uniforms and the fog's colour, shadowed by the key.
  const water = makeWater(view, terrain, press, ripple, env.sky.uniforms, fogColor, env.sun)
  // …and the flies that follow the dead about (ADR 0101). Not on the lattice:
  // everything there is anchored to the ground and a body walks.
  const carrion = makeCarrion(view)

  // NO GRID. The stock environment lays a 512 m GridHelper over the ground —
  // a dev convenience, and it reads as exactly that: hairlines stretching to
  // the horizon across a plaza that is supposed to be asphalt, visible from
  // anywhere, through the fog, at night. This world draws its own ground.
  //
  // Removed rather than hidden: `visible = false` would leave it in the
  // scene graph for every traversal and every shadow pass to walk past, and
  // leave its buffers on the GPU. The handle keeps the field (the stock
  // `Environment` shape is the framework's), so nothing downstream changes —
  // it simply names an object that is no longer in the scene.
  //
  // This also retires the AO-tier normal fix that used to live here: grid
  // lines carry no normal attribute, so on the AO tier they wrote garbage
  // into the MRT normal buffer and GTAO turned every line into a trail of
  // dark dashes. That bug leaves with the geometry that had it.
  view.scene.remove(env.grid)
  env.grid.geometry.dispose()
  env.grid.material.dispose()

  let current: QualityName | null = null

  /** What this machine gets having never chosen (ADR 0116) — resolved once
   *  and handed to all three boot readers as their fallback. `view.device` is
   *  absent on the headless stub views in `site/test`, and `autoDefaults(null)`
   *  is the shipped default, so a test sees what it always saw. */
  const auto = autoDefaults(view.device ?? null)

  /** A preset as this machine may actually run it: `capForDevice` drops what
   *  compatibility mode cannot allocate, so a player who picks HIGH on such a
   *  phone gets HIGH's look rather than a lost device. Only ever caps down. */
  const tierFor = (name: QualityName): Quality => capForDevice(resolveQuality(name), view.device ?? null)

  /** The Resolution row's pick, as an index into `RESOLUTION_SCALES`. Held
   *  rather than read from storage per use so the two owners of the drawing
   *  buffer — the preset and this row — are resolved in one place. */
  let resolution = bootResolution(auto)

  /**
   * THE DRAWING BUFFER, from the preset and the Resolution row together.
   *
   * Called from BOTH owners: the preset switch below, and the row's own
   * `onSelect`. That is the whole reason it is a function — either can change
   * without the other, and each has to end up asking the same question.
   *
   * It rebuilds nothing. `setPixelRatio` resizes the buffer and every pass
   * follows on the next render, and the AO fade re-derives itself from
   * `getDrawingBufferSize` every frame — so unlike the preset row this one is
   * free to sweep while watching the frame.
   */
  const applyResolution = (): void => {
    const q = tierFor(current ?? QUALITY_DEFAULT)
    // THE UI NEVER LOSES PIXELS. The drawing buffer is the canvas the panels
    // composite into, so it is held at the device's own ratio (capped as at
    // boot) and NOTHING below moves it: not the Resolution row, not the
    // governor, not a tier's pixel budget. Those three only ever shrink the
    // WORLD — the scene pass, upscaled underneath a full-resolution interface.
    // The cost is that everything after `renderOutput` (FSR1, the one fused
    // grade/vignette/grain node, the UI composite) runs at the full buffer at
    // every row; on a phone at LOW that is the buffer it already had, because
    // the tier's own ratio of 2 binds there.
    const dpr = Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1
    const uiRatio = Math.min(dpr, PIXEL_RATIO_CAP)
    if (view.renderer.getPixelRatio() !== uiRatio) view.renderer.setPixelRatio(uiRatio)
    // Three inputs, one owner: the tier's pixel budget, the player's row and
    // the governor's factor (ADR 0117), resolved here and nowhere else — as a
    // ratio, then expressed as a fraction of the buffer the world draws into.
    // The CSS size is read fresh because a budget in megapixels is a function
    // of the window's shape — `view.onResize` below is what re-asks.
    const world = bufferScale(
      q,
      dpr,
      window.innerWidth,
      window.innerHeight,
      RESOLUTION_SCALES[resolution] ?? 1,
      view.dynamicScale ?? 1,
    )
    worldScale = Math.min(1, world / uiRatio)
    applySceneScale()
  }
  /** The world's share of the buffer (see `applyResolution`). Held because
   *  `applyPost` builds a fresh scene pass on every tier switch, and that pass
   *  is born at the tier's bare `renderScale`. */
  let worldScale = 1
  const applySceneScale = (): void => {
    const q = tierFor(current ?? QUALITY_DEFAULT)
    view.scenePass?.setResolutionScale(q.renderScale * worldScale)
  }
  view.onResize?.(() => applyResolution())
  /** The governor's factor as last applied — polled per frame below, the way
   *  the frame cap and the Bodies row are read. */
  let appliedDynamic = view.dynamicScale ?? 1
  /** The Grass row's pick, held for the same reason `resolution` is. Raising
   *  it may BUILD rings (those gated off by `minGrass` are not built at all),
   *  so unlike resolution it can compile pipelines on that click; lowering it
   *  is instant, and a built ring is kept for the session. */
  let grassRow = bootGrass(auto)
  const applyGrass = (): void => {
    const q = tierFor(current ?? QUALITY_DEFAULT)
    grass.setTier(q, grassRow)
    bugs.setTier(q, grassRow)
    carrion.setTier(q, grassRow)
    // WHO WANTS THE TWO SIMULATED FIELDS — answered here, the one function
    // both the tier switch and the Grass row reach. It used to live in the
    // readers and was wrong both ways: `grass.setTier` owned `press.enabled`,
    // so Grass=Off silently took every wake off the water (which reads the
    // same stamps), and the ripple sim was chained to the press field, so a
    // tier with water and no grass ran two 65,536-thread computes for nothing.
    const grassOn = q.grass * (GRASS_TIERS[Math.min(GRASS_TIERS.length - 1, Math.max(0, grassRow))]?.density ?? 1) > 0
    press.enabled = grassOn || q.water > 0
    ripple.enabled = q.water > 0
  }
  /**
   * WHERE THE PICTURE RESTS, and the one struct with two owners (`PostRest`).
   *
   * Held and MUTATED rather than replaced, which it did not used to be. The
   * tier half (`aberration`, `grain`) still changes only on a menu click, so
   * resolving it per frame would be an allocation for a constant. The mood
   * half (`vignette`, `saturation`) changes EVERY frame, so it cannot be
   * resolved on a switch. One object written by both, and `reactTo` never
   * learns which half a number came from.
   */
  const rest = restFor(tierFor(QUALITY_DEFAULT))
  // Whether the autofocus probe is worth casting. Only `dof` reads the focus
  // uniform, and it lives in ONE tier — casting a world ray every frame on
  // the other three buys a number nothing looks at. Held rather than skipped
  // to zero: the drive carries `focus` between frames, so a tier that stops
  // probing simply parks the lens where it was and picks the subject back up
  // the moment HIGH is selected again.
  let focusing = false
  /** What the current tier allows of grain — the ceiling the mood's
   *  `grainScale` multiplies. See `apply`. */
  let tierGrain = 0
  /** The tier's AO buffer scale. Held because the per-frame fade below is
   *  derived from it and must describe the buffer that actually exists — the
   *  top tier runs AO at full resolution, and a fade still computed against a
   *  half-res buffer would give up at half the distance AO is really good to. */
  let aoScale: number = AO_VALID.resolutionScale
  /** Scratch for the drawing-buffer query below — reused, not allocated per
   *  frame. */
  const bufSize = new THREE.Vector2()

  const apply = (name: QualityName, fromMenu = false): void => {
    if (name === current) return
    // The tier this machine was last seen drawing — what a device loss falls
    // back to (see `onDeviceLost` below).
    if (current !== null) lastGood = current
    current = name
    const q = tierFor(name)

    // The key light's shadow map is the biggest single lever in the table, and
    // `defaultLights` sizes it for a NOON sun: 4096² so a 2.4-intensity key
    // lands crisp edges on the cel bands' flat backdrop. At 0.5 the moon
    // barely draws an edge at all, and the depth pass is one of the two or
    // three most expensive things in the frame — every instanced pool sets
    // `frustumCulled = false`, so each shadow-casting light re-renders the
    // WHOLE instance set (ADR 0011's postscript). 2048² is a quarter of the
    // fill for ~4.4 cm per texel over the same ±45 m box, still well clear
    // of the ~7 cm where coarse texels self-shadow into stripes.
    //
    // The BOX is deliberately never touched: it is centred on the origin, so
    // shrinking it would take the warehouse's long shadow across the approach
    // with it, and the box costs nothing.
    //
    // POSTSCRIPT, once the day/night cycle arrived: the argument above was
    // written when the key was ALWAYS 0.5, and it is now anywhere from 0.14
    // (`blackout`) to 2.2 (`NOON`). That did not just weaken the reasoning, it
    // reversed the conclusion for the TOP tier — HIGH takes the full 4096 back
    // (see the note there), because noon on a flat cel backdrop is exactly the
    // case 4096 was sized for. MEDIUM and below still cut it: a lower tier
    // wants a smaller map whatever the hour. The ±45 m box is also why
    // `MIN_ELEVATION` exists: a light nearer the horizon throws shadows longer
    // than the box can hold.
    //
    // Toggling `castShadow` recompiles materials, same as adding a light
    // (ADR 0011) — which is exactly why it is a tier lever and not a runtime
    // one. A preset change is a menu click; nothing here is on a gameplay
    // path.
    env.sun.castShadow = q.shadowMap > 0
    if (q.shadowMap > 0) {
      env.sun.shadow.mapSize.set(q.shadowMap, q.shadowMap)
      // …AND THE BIAS WITH IT. `defaultLights` sets `normalBias = 0.04` and
      // describes it as "pushes each sample ~a texel along the surface
      // normal" — which was true of the map size it was written beside (4096)
      // and of nothing else. The tier ladder moves the map and the bias is a
      // fixed WORLD distance, so the claim silently stopped holding on three
      // of the four tiers: 0.46 texels at LOW (under-biased, which is acne)
      // and 1.82 at HIGH (over-biased, which is peter-panning).
      //
      // Derived, so "about one texel" is true everywhere. See
      // `SHADOW_BIAS_TEXELS` for why the displacement this causes stopped
      // being invisible.
      // The box is ASKED FOR, not restated: `defaultLights` owns ±45 m, and a
      // second copy of that number here would go quietly wrong the day it moved.
      const box = env.sun.shadow.camera.right - env.sun.shadow.camera.left
      env.sun.shadow.normalBias = Math.min(box / q.shadowMap, SHADOW_BIAS_MAX)
    }

    // The cheapest lever in the table, and the one a laptop panel pretending
    // to be a 4K display needs most. Applied here rather than in `applyPost`
    // so that module never has to touch `window`.
    applyResolution()

    // The TIER half only — the mood owns the other three and writes them every
    // frame in `applyLook`, so copying a fresh `restFor` wholesale here would
    // stamp the shipped defaults over a live mood for exactly one frame.
    //
    // `tierGrain` is held rather than written straight through because grain
    // has TWO owners: this is the ceiling, and the mood scales it.
    const tier = restFor(q)
    rest.aberration = tier.aberration
    tierGrain = tier.grain
    aoScale = q.aoScale
    rest.grain = tierGrain
    focusing = q.dof
    dust.setTier(q)
    water.setTier(q)
    terrain.setTier(q)
    applyGrass()
    post.aberration.value = rest.aberration
    post.grain.value = rest.grain
    // ALL THREE ARE LIVE UNIFORMS, and the first one used not to be.
    // `env.sky.resolved.fogColor` is a build-time snapshot of the horizon;
    // handing it over baked the night's navy into every graph, so a dawn
    // turned the sky orange over fog that stayed blue. Passing the horizon
    // UNIFORM makes `resolveSky`'s fog-equals-horizon coupling structural, and
    // the mist now follows the mood the way the inscattering already followed
    // the sun.
    applyPost(
      view,
      q,
      post,
      {
        fogColor,
        deepColor: fogDeep,
        horizon: fogHaze,
        sunDir: env.sky.uniforms.sunDir,
        sunColor: env.sky.uniforms.sunColor,
      },
      volumetrics,
      godRays,
      froxels,
    )
    // The fresh scene pass is at the tier's bare `renderScale`; put the
    // row's and the governor's share back on it.
    applySceneScale()
    // …and compile the new graph's pipelines HERE, where a menu is open and a
    // held frame is expected, rather than one first draw at a time over the
    // next minute of play. The pass's colour format and sample count are in
    // the pipeline cache key (ADR 0124), so a preset that moves MSAA or the
    // MRT invalidates every pipeline behind it. Fire-and-forget: the frame
    // loop suppresses itself for the compile and nothing here waits. No
    // settle: the world is already here, and waiting would let the frames it
    // waited for compile the new pass one first draw at a time.
    //
    // NOT ON A PHONE, FROM THE MENU. The warm holds the frame while it forces
    // the WHOLE map visible and compiles every pipeline in it, and only gives
    // up after `WARM_STALL_MS` with no progress — on a phone CPU building
    // node materials that is a long frozen screen per tap ("changing graphics
    // freezes the game"). A phone compiles on first draw instead: a few short
    // hitches over the next seconds of play rather than one long hold. The
    // BOOT warm is untouched — it runs behind the loading screen.
    if (!(fromMenu && isHandheld())) void view.warm?.(false)
  }

  // ---- A LOST GPU IS A RELOAD, NOT A FROZEN SCREEN -------------------------
  //
  // three's default `onDeviceLost` logs and sets `_isDeviceLost`, after which
  // the renderer draws nothing ever again — the last frame stays on screen and
  // the game looks hung. On a phone the likeliest trigger is a preset pick the
  // GPU cannot hold (a bigger shadow map, MSAA, AO targets), so the recovery
  // steps back to the tier it was last drawing at and reloads. Once per 30 s
  // (sessionStorage), so a machine that loses its device at boot cannot loop.
  let lastGood: QualityName | null = null
  {
    const r = view.renderer as unknown as { onDeviceLost?: (info: unknown) => void }
    const prev = r.onDeviceLost?.bind(view.renderer)
    r.onDeviceLost = (info: unknown): void => {
      prev?.(info)
      const why = (info as { reason?: string } | null)?.reason
      if (why === 'destroyed') return // we tore it down on purpose
      const RELOAD_KEY = 'schizo.deviceLostReload'
      try {
        const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? '0')
        if (Date.now() - last < 30_000) return
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
      } catch {
        /* no storage: still better to reload once than to sit frozen */
      }
      const back = lastGood ?? (current === 'off' ? null : 'low')
      if (back !== null) writeSetting(GFX_KEY, String(QUALITY_NAMES.indexOf(back)))
      console.warn(`[schizo] GPU device lost${why ? ` (${why})` : ''} — reloading at ${back ?? 'the same'} graphics`)
      location.reload()
    }
  }

  // Applied HERE, not left to the sidebar's mount callback: a world with
  // `hud: null` or a custom HUD that ignores settings would otherwise render
  // the framework's stock stack and quietly look like a different game.
  const boot = bootQuality(auto)
  apply(boot)

  // ---- THE MOOD ----------------------------------------------------------
  //
  // Three pieces of state and one function. `mood` and `todIndex` are what the
  // menu writes; `scrub` is the URL's pin and outranks both; `look` is the
  // scratch every frame is resolved into, allocated exactly once.
  let mood: Mood = MOODS[bootMood()]
  /**
   * The mood the PLAYER asked for, held apart from the one on screen.
   *
   * They are the same object until the Director paints (below), and the split
   * is what lets a wave borrow the sky and give it back. It is also the
   * precedence rule in one line: the Director may only paint over the CYCLE,
   * so pinning any named mood is how a player says "leave my sky alone".
   */
  let chosenMood: Mood = mood
  /** The wave's mood while one is in force, else null. */
  let activeWaveMood: MoodId | null = null
  /** Last seen breather countdown; null until the Director has been seen once,
   *  because a first sight must seed the edge rather than read as one. */
  let lastPause: number | null = null
  let todIndex = bootTod()
  const scrub = todScrub()
  /** What is on screen. */
  const look: Look = blankLook()
  /** Where the current mood says the clock stands — before any fade. */
  const target: Look = blankLook()
  /** Where the picture was when the mood last changed. */
  const from: Look = blankLook()
  /**
   * 0…1 through the arriving mood's fade; 1 = arrived. Starts arrived, because
   * booting is not a transition — there is nothing to come from.
   */
  let fade = 1

  /**
   * A MOOD IS NEVER CUT TO (`MOOD_FADE`). Every field in a `Look` is a physical
   * claim about the world, and a world does not change those between two
   * frames: cut to `bloodmoon` and the player reads a bug; fade to it and they
   * read the sky changing, which is the whole point of putting this on the
   * waves later.
   *
   * The snapshot is taken from `look` — what is ACTUALLY on screen — rather
   * than from the outgoing mood's table. The two are the same thing only when
   * nothing was already in flight; taking it from the table would make a mood
   * changed mid-fade snap back to a frame nobody was looking at.
   */
  const setMood = (next: Mood): void => {
    if (next === mood) return
    copyLook(from, look)
    mood = next
    fade = 0
  }

  /**
   * HOW FAR THE WIND HAS BLOWN, in metres — integrated here because this is the
   * only place that has both `dt` and the live `windSpeed`, and shared by the
   * mist banks, the volumetric churn and the dust so all three agree about
   * which way the weather is going. See `PostUniforms.windPhase` for why it is
   * an integral and not `time × wind`.
   *
   * Never wrapped. It grows at `windSpeed` per second, so a ten-hour session
   * reaches ~25 000 — float32 still resolves a frame's worth of movement three
   * orders of magnitude below that, and the noise fields it feeds are periodic
   * anyway. Dust folds its own copy because its offset is a POSITION in a 26 m
   * box, where the same number would lose centimetres.
   */
  let windPhase = 0

  /**
   * A `Look` becomes the world — the ONE place in the codebase where the mood
   * table meets three.js, and the reason `mood.view.ts` gets to stay pure.
   *
   * Everything written here is a uniform or a plain light property, so nothing
   * in it can rebuild a graph or recompile a pipeline however fast the mood
   * changes (ADR 0016). And nothing in it allocates: colours are written with
   * `setHex` onto objects that already exist, and the one vector goes through
   * the `sunPos` scratch.
   *
   * The order is the order a look is authored in — dome, luminary, discs, air,
   * grade — so a field that stops working is findable by reading the two files
   * side by side.
   */
  const applyLook = (l: Look): void => {
    const u = env.sky.uniforms

    // --- the dome
    u.zenith.value.setHex(l.zenith)
    u.sky.value.setHex(l.sky)
    u.horizon.value.setHex(l.horizon)
    u.ground.value.setHex(l.ground)
    u.cloudCover.value = l.cloudCover
    u.cloudTint.value.setHex(l.cloudTint)
    u.windSpeed.value = l.windSpeed

    // --- the luminary. `setSunDir` is the framework's one-sun-direction
    //     coupling kept at runtime: it moves the dome's discs AND the light
    //     that casts the shadows, so there is no way to move one and forget
    //     the other.
    dirOf(l, sunPos)
    env.setSunDir(sunPos)
    env.sun.color.setHex(l.light)
    env.sun.intensity = l.keyI
    u.sunColor.value.setHex(l.light)

    // --- the fill, on `resolveSky`'s own derivation rather than a fourth
    //     authored colour: sky side = horizon a quarter of the way to zenith,
    //     ground side = the ground tone. Re-deriving it here is what keeps a
    //     mood from having to state a colour that is a function of two it has
    //     already stated.
    env.hemi.intensity = l.fillI
    env.hemi.color.setHex(l.horizon).lerp(hemiMix.setHex(l.zenith), 0.25)
    // …then leaned toward the mood's own shade colour, if it has one. Almost
    // no look does (`fillMix` rests at 0 and the derivation above stands); the
    // two that do are the ones whose dome and key are the SAME hue, where the
    // derived fill gives them a shade side that is just a darker lit side. See
    // `Look.fillTint`.
    if (l.fillMix > 0) env.hemi.color.lerp(hemiMix.setHex(l.fillTint), l.fillMix)
    // The air, on the same pattern one line up: the horizon unless the look
    // says otherwise (`Look.fogTint`). `mistGlow` still burns it toward the
    // luminary on top of this, so a cool base and a gold sunward side are the
    // same statement rather than competing ones.
    fogColor.value.setHex(l.horizon)
    if (l.fogMix > 0) fogColor.value.lerp(fogMixC.setHex(l.fogTint), l.fogMix)
    fogDeep.value
      .copy(fogColor.value)
      .lerp(deepMix.setHex(l.horizon).lerp(hemiMix.setHex(l.zenith), 0.25), MIST_DEEP.mix)
      .multiplyScalar(MIST_DEEP.dim)
    fogHaze.value.setHex(l.horizon)
    env.hemi.groundColor.setHex(l.ground)

    // --- the linear fog band. Only the OFF tier draws it; every other tier
    //     replaced it with the mist, which reads `u.horizon` directly and so
    //     needs no colour written here.
    //
    //     The DISTANCES are driven too, and that is what stops OFF being the
    //     one preset whose air ignores the mood (see `FOG_FAR_K`). Written
    //     unconditionally rather than only when the tier needs them: it is two
    //     property writes, and gating them on the tier would mean a preset
    //     change had to remember to re-derive a band it had let go stale.
    const fog = view.scene.fog
    if (fog !== null) {
      fog.color.setHex(l.horizon)
      if (fog instanceof THREE.Fog) {
        const far = fogFarFor(l)
        fog.far = far
        fog.near = far * FOG_NEAR_FRAC
      }
    }

    // --- which body is in the sky
    skyDials.sunDisc.value = l.sunDisc
    skyDials.moonDisc.value = l.moonDisc
    skyDials.moonHuge.value = l.moonHuge
    skyDials.stars.value = l.stars

    // --- the air, in three layers that have to agree: what it ABSORBS (the
    //     mist), what it SCATTERS (the raymarch) and what is floating in it
    //     (the motes). A mood that moved one and not the others reads as a
    //     filter over the world rather than as weather in it.
    post.mistDensity.value = l.mistDensity
    post.mistHeight.value = l.mistHeight
    post.mistAerial.value = l.mistAerial
    post.mistBanks.value = l.mistBanks
    post.mistGlow.value = l.mistGlow
    post.mistAniso.value = l.fogAnisotropy
    volumetrics.intensity.value = l.shafts
    volumetrics.density.value = l.shaftDensity
    godRays.setLook(l.light, l.godRays)
    // The froxel volume reads the SAME dials the two passes it supersedes
    // read — one mood, whichever machinery the tier runs — plus the one field
    // that is froxel-only (`fogAnisotropy`). The key rides `godRays` exactly
    // as the screen march did, premultiplied by the key's own strength.
    froxels.density.value = l.shaftDensity
    froxels.intensity.value = l.shafts
    froxels.banks.value = l.mistBanks
    froxels.anisotropy.value = l.fogAnisotropy
    froxels.mistDensity.value = l.mistDensity
    froxels.mistHeight.value = l.mistHeight
    froxels.mistAerial.value = l.mistAerial
    froxels.setKey(l.light, l.keyI * l.godRays)
    // …and the froxel volume fogs with the same air, or the two halves of the
    // fog disagree about what colour it is.
    froxels.setColors(fogColor.value, fogDeep.value, fogHaze.value)
    // The pools' wisps are a night thing — cold air over water — so they
    // ride the starfield weight, the one field that tracks the hour, with a
    // daytime floor so a grey dawn keeps a little.
    froxels.poolMist.value = 0.25 + 0.75 * l.stars
    dust.setTint(l.dustDim, l.dustLit)
    dust.setDensity(l.dustDensity)
    dust.setWind(l.windSpeed)
    dust.setFall(l.fall, l.fallSize)
    grass.setWind(l.windSpeed)
    water.setWind(l.windSpeed)
    water.setLight(l.keyI, l.fillI)
    water.setTint(l.waterTint, l.waterMix)
    water.fall.value = l.fall
    // …and how much of what falls is WATER: ash roughs a pool, rain rings it.
    water.wet.value = l.wet
    // The ground and the grass share the look's handles: the sun's direction
    // (`sunPos` holds this frame's), how clouded the sky is, whether it is
    // day (the key above the horizon), and the one wind phase.
    terrain.look.sunDir.value.copy(sunPos)
    terrain.look.cloudCover.value = l.cloudCover
    // Day: the luminary above the horizon, and a moon counts for a third —
    // cloud shadows by moonlight exist, faintly.
    terrain.look.day.value = Math.min(1, Math.max(0, sunPos.y * 4)) * (l.sunDisc > 0.5 ? 1 : 0.35)
    terrain.look.windPhase.value = windPhase
    // How dark it is, for the insects — see `LookUniforms.night`.
    terrain.look.night.value = l.stars
    // The key's own colour, for the grass's sheen and back-scatter (ADR 0098):
    // both are the LIGHT rather than the surface, and both used to be
    // constants that argued with every mood but the default one.
    terrain.look.keyColor.value.setHex(l.light)
    // …and the shade's HUE at unit value — `env.hemi.color` is the fill after
    // the mood's own tint (set a dozen lines above), normalised here because
    // the canopy term wants the colour of the shade and not its brightness.
    shadeTint.copy(env.hemi.color)
    const peak = Math.max(shadeTint.r, shadeTint.g, shadeTint.b)
    terrain.look.shadeTint.value.copy(peak > 1e-3 ? shadeTint.multiplyScalar(1 / peak) : WHITE)
    // …and the one wind all three of them drift on.
    post.windPhase.value = windPhase
    volumetrics.windPhase.value = windPhase
    froxels.windPhase.value = windPhase

    // --- the grade. The split tone is the mood's own, live (it used to be
    //     baked, which made it the one thing a mood could not say).
    post.gradeSlope.value.set(l.gradeSlope[0], l.gradeSlope[1], l.gradeSlope[2])
    post.gradeOffset.value.set(l.gradeOffset[0], l.gradeOffset[1], l.gradeOffset[2])
    post.gradePower.value.set(l.gradePower[0], l.gradePower[1], l.gradePower[2])

    // --- EXPOSURE, the only lever that moves the whole picture rather than the
    //     lit surfaces in it — emissives ride with it, which is why a green
    //     exit sign is a marker at noon and a beacon in `blackout`. A live
    //     renderer reference in three's tone-map node, so this is a uniform
    //     write and not a rebuild.
    view.renderer.toneMappingExposure = l.exposure

    // --- the grade's FLOOR. `reactTo` reads these off `rest` and piles the
    //     wound, the Director and the hit spike on top, so a mood moves where
    //     the picture sits at peace and never how it answers being bitten.
    //
    //     Grain is the exception and is a MULTIPLIER: the tier has the last
    //     word on it (a preset without grain must stay clean however hard you
    //     aim), so a mood may only scale what the tier already allows.
    rest.vignette = l.vignette
    rest.saturation = l.saturation
    rest.localContrast = l.localContrast
    rest.grain = tierGrain * l.grainScale
  }

  const settings: SettingSpec[] = [
    {
      key: GFX_KEY,
      label: 'Graphics',
      options: [...QUALITY_NAMES],
      // The default FOR THIS MACHINE (ADR 0116): `initial` is "the index chosen
      // when nothing is remembered", and a phone with nothing remembered boots
      // LOW — a row reading `medium` over it would show a pick nobody made,
      // and `Restore default settings` would reset a phone to a desktop tier.
      initial: QUALITY_NAMES.indexOf(auto.gfx),
      // No-ops when the pick matches what is already built — the HUD calls
      // this once at mount with the restored value, which is the same one
      // `bootQuality` just applied.
      onSelect: (_i, option) => {
        if (isQualityName(option)) apply(option, true)
      },
    },
    {
      /**
       * RESOLUTION — how many pixels the world is actually drawn at, as a
       * fraction of what the preset would use.
       *
       * It sits directly under Graphics because it is the other half of the
       * same question and the two are read together: the preset says what
       * EFFECTS you get, this says how many pixels they are computed over. A
       * Retina laptop wanting the whole filmic stack at a quarter of the pixels
       * is a completely reasonable ask that no single preset can express, which
       * is exactly why this is not a rung on that ladder — the same argument
       * Bodies and Frame Rate make below.
       *
       * IT IS FREE TO CHANGE, unlike Graphics: no graph is rebuilt, no shader
       * recompiled, nothing reallocated but the drawing buffer itself. So this
       * is the row to sweep while actually looking at the frame, and the first
       * one to reach for on a machine that cannot hold its preset.
       *
       * The default is 100% and has to be — every tier documents its own
       * resolution intent ("MEDIUM … native resolution"), and a default below
       * 100% would make all of those false. See `RESOLUTION_DEFAULT_INDEX` for
       * what to reach for instead on a 2× panel.
       */
      key: RESOLUTION_KEY,
      label: 'Resolution',
      options: [...RESOLUTION_LABELS],
      // Detected, as Graphics is: a strong HiDPI laptop boots at 85% and the
      // row has to say so.
      initial: auto.resolution,
      onSelect: (i) => {
        resolution = i
        applyResolution()
      },
    },
    {
      /**
       * GRASS — how much meadow, and how far out (ADR 0098).
       *
       * The second row that is orthogonal to the preset ladder, and here for
       * the same reason Resolution is: it is a knob you want to move ALONE,
       * against a fixed tier. It multiplies whatever the preset already said,
       * so `off` stays no field at all and the row says how much of what is
       * left you want.
       *
       * FREE TO CHANGE, like Resolution and unlike Graphics: the field is
       * decided by a compute reading two uniforms, so a pick lands on the next
       * frame with nothing rebuilt and no shader recompiled. It is therefore
       * the row to sweep while looking at the meadow — and the one to reach
       * for first on a machine that cannot hold its preset outdoors, because
       * `Sparse` pulls the rings in rather than thinning the near field, which
       * is where a thin field looks worst.
       */
      key: GRASS_KEY,
      label: 'Grass',
      options: [...GRASS_LABELS],
      // Detected: a phone boots Sparse and the row has to say Sparse.
      initial: auto.grass,
      onSelect: (i) => {
        grassRow = i
        applyGrass()
      },
    },
    {
      /**
       * BODIES — the skinned avatars, or the prim rig underneath them.
       *
       * A preset field would have been the tidier home and is the wrong one:
       * the graphics tiers are a monotone ladder ("down is never dearer") and
       * this is a knob you want to move ALONE, against a fixed tier, or the
       * measurement it exists for is confounded by six other changes.
       *
       * It needs no `onSelect` work at all. `AvatarSync` polls the key each
       * frame — the way `render/audio.ts` polls its volumes — so writing it is
       * the whole action, and the switch lands on the next frame in both
       * directions. `writeSetting` is done for us by the menu's control.
       *
       * The cost it exposes: a skinned mesh cannot be instanced, so avatars
       * cost draws the prim pool does not. Sweep it against
       * `?mode=sandbox&horde=N` with the ` sidebar open.
       */
      key: AVATARS_SETTING_KEY,
      label: 'Bodies',
      options: ['Avatars', 'Prims'],
      initial: 1,
      onSelect: () => {},
    },
    {
      /**
       * SPEED LINES — the drawn marks a fast body leaves (ADR 0115).
       *
       * A row rather than a preset field, and for a DIFFERENT reason than
       * Bodies and Frame Rate give: those are orthogonal to the ladder because
       * the ladder is monotone. This one is orthogonal because it is not a
       * performance question at all. The whole system is one draw call of a
       * few hundred triangles — there is nothing here for a slow machine to
       * escape from. What the row exists for is TASTE: a player who does not
       * want anime marks on their screen has to be able to say so, and a
       * player who wants the read without the statement has to be able to say
       * that too, which is why the rungs are a scale and not a switch.
       *
       * Polled, like Bodies: `SpeedLines.frame` reads the key every frame, so
       * writing it (which the menu's control already does) IS the action and a
       * pick lands on the next frame with nothing rebuilt.
       *
       * `Full` is the default. A stylisation shipped at half strength is a
       * stylisation nobody has seen.
       */
      key: SPEEDLINES_SETTING_KEY,
      label: 'Speed lines',
      options: ['Off', 'Subtle', 'Full', 'Loud'],
      initial: SPEEDLINE_DEFAULT_INDEX,
      onSelect: () => {},
    },
    {
      /**
       * FRAME RATE — how often the app is allowed to draw (ADR 0043).
       *
       * The same argument BODIES makes above, and it lands the same way: this
       * is not a rung on the graphics ladder. The presets are
       * monotone ("down is never dearer") and a cap is orthogonal to all of it
       * — a machine that holds HIGH comfortably may still want 60 for heat,
       * fans, battery or a picture that does not swing between 90 and 144, and
       * a machine on OFF may want everything its panel will give it. As a tier
       * field neither could move alone.
       *
       * It needs no `onSelect` work: the app loop polls the key every callback
       * (the way `AvatarSync` polls its own), so writing it — which the menu's
       * control already does — IS the action, and the change lands on the next
       * frame in both directions.
       *
       * The labels and the ladder come from the kit rather than from here, and
       * that is the one place this differs from the presets: a preset is the
       * LOOK, which is dead's identity, while an interval names no colour,
       * panel, tab, readout or key. What content owns is the ROW.
       *
       * It is render-only, so it is legal in a match and needs no hub
       * agreement — unlike `?mode`, and for the same reason `?avatars` is fine.
       */
      key: FPS_CAP_SETTING_KEY,
      label: 'Frame Rate',
      options: [...FPS_CAP_LABELS],
      initial: FPS_CAP_DEFAULT_INDEX,
      onSelect: () => {},
    },    {
      /**
       * MOOD — the whole look, as one named choice.
       *
       * It sits above Graphics deliberately: a preset answers "what will this
       * machine do", and this answers "what is this world", which is the
       * question a player actually came to the menu with. It costs nothing to
       * change — every field it moves is a uniform — so unlike the graphics
       * row it can be swept back and forth with no hitch at all, which is
       * exactly how anyone will want to compare six of them.
       */
      key: MOOD_KEY,
      label: 'Mood',
      options: [...MOOD_LABELS],
      initial: MOOD_IDS.indexOf(DEFAULT_MOOD),
      onSelect: (i) => {
        const id = MOOD_IDS[i]
        if (id === undefined) return
        // An explicit choice always wins, including over a wave that is
        // currently painting: the player reached for the row mid-fight and
        // the sky has to answer them, not the Director.
        chosenMood = MOODS[id]
        activeWaveMood = null
        setMood(chosenMood)
      },
    },
    {
      /**
       * TIME — pin the clock, or let it run.
       *
       * Named hours rather than a slider, because the thing this row exists
       * for is comparing two moods AT THE SAME HOUR, and a slider makes that
       * something you have to get right twice by hand.
       *
       * It is INERT under a still mood (`period: 0`), and stays on screen
       * anyway: a row that appears and disappears with another row's value is
       * harder to understand than a row that is sometimes quiet, and the
       * moment it goes quiet is the moment the player just chose a mood that
       * has no hours.
       */
      key: TOD_KEY,
      label: 'Time',
      options: [...TOD_LABELS],
      initial: TOD_CYCLE_INDEX,
      onSelect: (i) => {
        todIndex = i
      },
    },

    // The camera's two rows LAST, and not first where a player queasy from
    // the motion would look for them: the stats panel names the tier by the
    // FIRST row (content/ui/hud), and it must keep naming the graphics preset
    // (content/world/camera.view.ts, ADR 0114).
    ...shotBook.settings,
  ]

  // --- The reaction. Everything below drives UNIFORMS; nothing here ever
  //     rebuilds the graph, which is the whole rule (ADR 0016).
  let drive: PostDrive = initialDrive()

  /**
   * The Director's script state, or undefined in a world without one (a
   * sandbox, or the first frames of any world). Cache the id, re-scan only
   * when it goes missing — the shape `soundscape.view.ts` and `hudExtra` both
   * keep, and ONE lookup now that two readers want it in the same frame.
   */
  const directorState = directorReader()

  // A world with no Director simply has no tension — the look degrades to
  // its resting values rather than to an error.
  const tensionOf = (st: DirectorLook | undefined): number => directorNum(st?.intensity)

  /**
   * The sky a wave asks for (ADR 0072). The decision is `waveSky`, kept pure
   * in `mood.view.ts` where a test can reach it; this is the half that owns
   * the state and the fade.
   */
  const paintWaveSky = (st: DirectorLook | undefined): void => {
    const pause = directorNum(st?.pauseCd)
    const want = waveSky(lastPause, pause, directorNum(st?.wave), chosenMood.id !== DEFAULT_MOOD)
    lastPause = pause
    if (want === undefined || want === activeWaveMood) return
    activeWaveMood = want
    setMood(want === null ? chosenMood : MOODS[want])
  }

  // Scratch for the per-frame focus probe — reused, never reallocated
  // (docs/performance.md: nothing in a frame path allocates).
  const lookDir = new THREE.Vector3()

  const focusTarget = (f: EnvFrame): number => {
    view.camera.getWorldDirection(lookDir)
    const eye = view.camera.position
    const hit = f.world.raycast(
      [eye.x, eye.y, eye.z],
      [lookDir.x, lookDir.y, lookDir.z],
      FOCUS_RANGE.max,
      // Do not focus on your own body: the camera sits behind the pawn, so
      // without this the lens would lock onto the back of its own head.
      f.playerId ?? undefined,
      undefined,
      { excludeSensors: true },
    )
    const d = hit === null ? FOCUS_RANGE.max : hit.distance
    return d < FOCUS_RANGE.min ? FOCUS_RANGE.min : d
  }

  /**
   * WHERE THE CLOCK STANDS THIS FRAME.
   *
   * Three sources, in strict order of who outranks whom: the `?tod=` scrub
   * (an authoring pin, and the whole reason it exists is to beat everything
   * else), then the Time row if it names an hour, then the mood's own clock
   * driven by `world.tick`.
   *
   * THE TICK IS THE POINT. Not `Date.now`, not a render clock — the tick is
   * the one number every client already agrees on, so every client's sky
   * agrees too, with nothing new on the wire (S4). It also means the sky slows
   * with the world on a hitching machine instead of running ahead of it, and
   * that a replay replays its own weather.
   */
  const phaseNow = (f: EnvFrame): number => {
    if (scrub !== null) return scrub
    if (todIndex !== TOD_CYCLE_INDEX) return TOD_PHASES[todIndex] ?? 0
    return phaseAt(f.world.tick, mood.period)
  }

  /**
   * WHERE THE LUMINARY IS ON SCREEN, for the god rays' radial lean.
   *
   * The march knows where the light is in the WORLD and has no idea where it
   * landed in the frame, which is why it used to light every pixel equally and
   * read as haze rather than as rays. This is the missing half: project the
   * light, hand over the UV, and let the shader put the drama where the eye is
   * already looking (`GODRAY_RADIAL_FLOOR`).
   *
   * `project` is a perspective divide, and behind the camera it does not
   * degrade — it INVERTS, mirroring the light to the opposite corner and
   * dragging the brightest part of the effect there with it. So the facing term
   * is computed independently, from the camera's own forward vector against the
   * light's direction, and it is what gates the whole bias. Faded over the last
   * of the frustum rather than cut, or turning past the sun would pop.
   *
   * Per frame, and it has to be: this is the one part of the look that is a
   * fact about the CAMERA rather than about the world. Nothing here allocates.
   */
  const aimGodRays = (): void => {
    view.camera.getWorldDirection(camFwd)
    // `sunPos` still holds the unit direction `applyLook` just wrote into it.
    const facing = camFwd.dot(sunPos)
    sunNdc.copy(sunPos).multiplyScalar(SUN_PROBE_DIST).add(view.camera.position).project(view.camera)
    godRays.setSun(
      sunNdc.x * 0.5 + 0.5,
      // NDC is y-UP and UV is y-DOWN. Getting this backwards mirrors the lean
      // into the wrong half of the screen, which reads as the effect being
      // broken rather than as a flipped axis.
      1 - (sunNdc.y * 0.5 + 0.5),
      Math.max(0, (facing - SUN_PROBE_FADE) / (1 - SUN_PROBE_FADE)),
    )
  }

  /**
   * THE SHADOW BOX FOLLOWS THE CAMERA (ADR 0094).
   *
   * `defaultLights` centres the ±45 m box on the origin, which was the whole
   * map; on a 512 m terrain it is a lit square in a world of unshadowed hills.
   * So the box's centre rides `SHADOW_LEAD` metres ahead of the camera — more
   * of it in front, where the picture is — and the light moves with it along
   * the mood's own direction, so `setSunDir` stays the one-direction coupling.
   *
   * SNAPPED TO THE SHADOW TEXEL in light space: a box that slides freely
   * re-samples every edge each frame and the shadows crawl as you walk. The
   * focus is taken into the light's view, rounded to whole texels there, and
   * brought back — the standard fix, and the reason the two matrices below are
   * scratch rather than a `lookAt` on the light itself.
   */
  const SHADOW_LEAD = 18
  const focus = new THREE.Vector3()
  const lightView = new THREE.Matrix4()
  const lightWorld = new THREE.Matrix4()
  const followShadow = (): void => {
    const sun = env.sun
    if (!sun.castShadow) return
    const cam = view.camera
    focus.set(0, 0, -1).applyQuaternion(cam.quaternion)
    focus.y = 0
    if (focus.lengthSq() > 1e-6) focus.normalize()
    focus.multiplyScalar(SHADOW_LEAD).add(cam.position)
    // `sunPos` still holds this frame's unit direction toward the luminary.
    lightView.lookAt(sunPos, ORIGIN, UP).invert()
    focus.applyMatrix4(lightView)
    const box = sun.shadow.camera.right - sun.shadow.camera.left
    const texel = box / sun.shadow.mapSize.x
    focus.x = Math.round(focus.x / texel) * texel
    focus.y = Math.round(focus.y / texel) * texel
    lightWorld.copy(lightView).invert()
    focus.applyMatrix4(lightWorld)
    sun.target.position.copy(focus)
    sun.target.updateMatrixWorld()
    sun.position.copy(focus).addScaledVector(sunPos, SUN_DISTANCE)
    // …and the water is handed the map's own transform, so it can fade its
    // shadow tap out at the edge rather than stepping 45 % across it. A lake
    // is the one surface flat and plain enough to draw that boundary
    // (ADR 0127). A frame behind, like the froxel's copy of the same matrix
    // and for the same reason: the renderer writes it during the shadow pass.
    water.setShadowMatrix(sun.shadow.matrix)
  }

  /**
   * UNDER THE SURFACE (ADR 0105). The mood's air is written every frame by
   * `applyLook`; when the camera is inside a pool the AIR is water, and the
   * same handles say so: the mist's ground extinction rises to `UNDER_SIGMA`
   * over a scale height taller than any pool (one density top to bottom), the haze
   * closes in, the fog turns the pool's own colour and the exposure drops.
   * Uniform writes only, over what the look just wrote — nothing rebuilds.
   * `u` is the water view's soft 0…1, so the change lands over a few frames
   * at the waterline rather than flicking.
   */
  const UNDER_TINT = new THREE.Color(0x1b4a5e)
  /** The ground extinction ρ·H under the surface, per metre — ~5 m of sight,
   *  the number the old ceiling-and-density pair worked out to. */
  const UNDER_SIGMA = 0.21
  /** A scale height taller than any pool is deep: the water's fog is one
   *  density top to bottom. */
  const UNDER_SCALE = 200
  const UNDER_AERIAL = 0.09
  const UNDER_EXPOSURE = 0.65
  const drown = (u: number): void => {
    if (u <= 0) return
    // The PRODUCT ρ·H and the scale height are what lerp; ρ is derived.
    // Lerping ρ and H each toward their targets sends their product through
    // a spike of fog at the waterline (0.006 × 100 m mid-way is three times
    // the night's ground extinction).
    const sigma0 = post.mistDensity.value * post.mistHeight.value
    const sigma = sigma0 + (UNDER_SIGMA - sigma0) * u
    const scale = post.mistHeight.value + (UNDER_SCALE - post.mistHeight.value) * u
    post.mistHeight.value = scale
    post.mistDensity.value = sigma / scale
    post.mistAerial.value += (UNDER_AERIAL - post.mistAerial.value) * u
    post.mistGlow.value *= 1 - u
    froxels.mistDensity.value = post.mistDensity.value
    froxels.mistHeight.value = post.mistHeight.value
    froxels.mistAerial.value = post.mistAerial.value
    fogColor.value.lerp(UNDER_TINT, u)
    fogDeep.value.lerp(UNDER_TINT, u)
    // …and the haze too: under water the distance fades to the pool, not
    // to the sky's band.
    fogHaze.value.lerp(UNDER_TINT, u)
    froxels.setColors(fogColor.value, fogDeep.value, fogHaze.value)
    view.renderer.toneMappingExposure *= 1 - (1 - UNDER_EXPOSURE) * u
  }

  const update = (f: EnvFrame): void => {
    // ONE lookup for the frame, shared by both readers. Finding the Director
    // is a Map hit once its id is cached, but a world without one (a sandbox)
    // falls through to a scan of every entity — so asking twice would pay for
    // that twice, every frame, to answer the same question.
    const director = directorState(f)
    // A wave may change WHICH mood before the look is resolved, so the sky
    // starts turning on the frame the breather opens rather than one after.
    paintWaveSky(director)
    // THE MOOD FIRST, and that ordering is load-bearing: `applyLook` writes
    // the `rest` fields that `reactTo` reads at the bottom of this function, so
    // resolving it after would drive this frame's vignette from last frame's
    // mood. One frame of lag nobody would ever see, and exactly the kind of
    // thing that is impossible to find later.
    lookInto(target, mood, phaseNow(f))
    if (fade < 1) {
      // Eased with the SAME curve a stop is (`smooth`), so a mood arriving and
      // an hour turning feel like one kind of change rather than two.
      fade = Math.min(1, fade + f.dt / Math.max(1e-3, mood.fade))
      blend(look, from, target, smooth(fade))
    } else {
      copyLook(look, target)
    }
    // Integrated on the look that is actually on screen, so a fade's wind ramps
    // with everything else it is carrying.
    windPhase += f.dt * look.windSpeed
    applyLook(look)
    // AFTER `applyLook`, which is what writes `sunPos` — so the probe reads the
    // direction this frame's mood just chose rather than last frame's.
    aimGodRays()
    // …and the froxels take the same fact — `sunPos` still holds this frame's
    // unit direction toward the luminary.
    froxels.setSun(sunPos)

    // Keep the volume around the camera, and let newly-built lamp beams into
    // the scattering layer (they are created lazily — ADR 0011).
    volumetrics.update(view, f.dt)
    // The froxel fill: registry + per-frame facts, then the two compute
    // dispatches — before `view.render()`, so the volume the frame samples is
    // this frame's. A no-op on tiers whose graph carries no froxel node.
    froxels.update(view, f.dt)
    dust.update(view, f.dt)
    terrain.update(f.world)
    // The GPU governor's factor (ADR 0117): one compare a frame, a change at
    // most every 1.5 s.
    const dyn = view.dynamicScale ?? 1
    if (dyn !== appliedDynamic) {
      appliedDynamic = dyn
      applyResolution()
    }
    press.update(view, f.world, f.dt)
    // The cone once, then the two fields that cull to it.
    cull.drive(view.camera)
    grass.update(f.dt)
    bugs.update(f.dt)
    carrion.update(view, f.world, f.dt)
    // After the press field: the wakes read what the bodies just stamped,
    // and the wave field steps once a frame on the same bodies.
    ripple.update(view, f.world, terrain.recipe, f.dt)
    water.update(view, f.world, f.dt)
    drown(water.submerged)
    followShadow()
    soundscape.update(f)

    drive = reactTo(
      {
        dt: f.dt,
        wound: f.health === null ? 0 : 1 - f.health.hp / f.health.max,
        hit: f.hitPulse !== null,
        tension: tensionOf(director),
        aiming: f.aiming,
        // A shot that wants the lens on its subject outranks the probe: the
        // death camera focuses on the body, not on whatever the crosshair
        // happened to be over (content/world/camera.view.ts, ADR 0114).
        focusTarget: shotBook.post.focus ?? (focusing ? focusTarget(f) : drive.focus),
      },
      drive,
      rest,
    )
    driveUniforms(post, drive)
    post.letterbox.value = shotBook.post.letterbox

    // HOW FAR AO IS STILL WORTH BELIEVING (ADR 0044), in the only place that
    // can see both terms: the drawing buffer and the camera's own projection.
    //
    // THE BUFFER IS THE CANVAS, NOT THE SCENE PASS, and that is worth stating
    // because the obvious guess is wrong: `renderScale` shrinks the scene pass,
    // but `GTAONode.updateBefore` sizes itself off `renderer.getDrawingBufferSize`
    // and applies `resolutionScale` to THAT. Multiplying by the tier's render
    // scale here would describe a buffer that does not exist — inert today,
    // since AO only runs on tiers whose scale is 1, and a silent mis-fade the
    // day it does not. Asking the renderer the same question GTAO asks is what
    // keeps the two from drifting.
    //
    // Per frame rather than on resize, because "on resize" is three listeners
    // that have to agree — a window drag, a `setPixelRatio` from a preset, and
    // a camera whose fov a future zoom could touch — and this is one divide
    // against a graph that already runs a raycast here.
    //
    // `projectionMatrix.elements[5]` is P₁₁ = 1/tan(fovY/2). Read rather than
    // recomputed from `.fov`, so an orthographic or otherwise unusual camera
    // reports whatever it actually projects with instead of a lie.
    view.renderer.getDrawingBufferSize(bufSize)
    const aoH = bufSize.y * aoScale
    post.aoResolve.value = aoTexelsAt(1, aoH, view.camera.projectionMatrix.elements[5] ?? 1)
  }

  // The world's SECOND VIEWS for the warm (ADR 0126's addendum). Delegated to
  // the water because the reflector is the water's; asked per warm rather than
  // captured, so a tier change that adds or drops the planar graph is seen.
  const warmViews = (): readonly WarmView[] => water.warmViews()

  return Object.assign(env, { settings, update, warmViews })
}
