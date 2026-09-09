/**
 * MOODS — the look as DATA, and the day/night cycle as one use of it.
 *
 * `environment.view.ts` used to hold exactly one frame of this file: a single
 * hand-tuned NIGHT, written as literals at the point where the sky was built.
 * That was right while there was one look. It stops being right the moment
 * there are two, because half of the look is not in the palette at all — the
 * light intensities, the mist band, the resting grade, the strength of the
 * shafts and the colour of the dust are five other files' constants, and a
 * second look written the same way would have to reach into all of them.
 *
 * So the look is a STRUCT, and everything that makes one is a field on it:
 *
 *   a `Look`  — every number the world's appearance is made of, at one instant
 *   a `Mood`  — a table of Looks pinned around the clock, plus how long a turn
 *               of that clock takes
 *
 * A mood with nine stops IS a day/night cycle. A mood with one stop is a
 * still — a permanent blood moon, a permanent ash sky. That is deliberately
 * the same mechanism: "the vibe" and "the time of day" are not two systems,
 * they are one table read at a phase, and a mood is free to say that the phase
 * does not matter to it.
 *
 * ── WHY THIS FILE HAS NO `three` IN IT ──
 *
 * Not tidiness — it is what makes the table checkable. Every value here is a
 * plain number or a hex colour, so `site/test/mood.test.ts` can walk every
 * stop of every mood in node and assert the things that are true of a look
 * regardless of what a GPU does with it (the luminary is above the horizon,
 * the intensities are monotone with the sun, the night stop still matches the
 * frame we shipped). The half that needs THREE — writing these numbers onto
 * uniforms and lights — lives in `environment.view.ts`, which is the only
 * place that holds all the handles. Same split as `reactTo`/`driveUniforms`
 * one folder over, for the same reason.
 *
 * ── WHERE THE PHASE COMES FROM ──
 *
 * `world.tick`, and nothing else. Not `Date.now`, not a render clock — the
 * tick is the one number every client already agrees on, so the sky agrees
 * too, for free, with nothing new on the wire (S4). It also means a replay
 * replays its own weather.
 *
 * ── WHAT IS NEXT, AND WHAT THIS IS SHAPED FOR ──
 *
 * The horde's waves pick the mood: the Director already publishes `wave` on
 * replicated script state, `environment.view.ts` already reads that entity for
 * `intensity`, and picking a `MoodId` from a wave number is one function on
 * top of both. Nothing here needs to change for that — which is the point of
 * the mood being a name in a table rather than a branch in the environment.
 */

import { TICK_RATE } from '@schizo/engine'

// ---------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------

/**
 * Seconds of SIM time for one full turn of a cycling mood.
 *
 * Ten minutes, which is a compromise with its thumb on the scale: a real day
 * is unplayable (nobody sees dawn), and a two-minute day reads as a strobing
 * demo rather than as weather. Ten minutes means a survival run passes through
 * every hour a few times, so dusk actually arrives while you are fighting —
 * which is the whole reason to have a cycle rather than a switch.
 *
 * Sim seconds, not wall seconds. On a hitching machine the sky slows with the
 * world instead of running ahead of it, and every client's sky agrees.
 */
export const DAY_SECONDS = 600

/**
 * The phase a fresh world boots at.
 *
 * 0.12 is not arbitrary: it is where `night` sits in the `deadlight` table,
 * which is the look this game shipped with. So frame one of a new world is
 * pixel-for-pixel the frame it has always been, and the cycle carries on from
 * there rather than starting somewhere the game has never looked.
 */
export const DAY_START_PHASE = 0.12

/** Where the clock stands at a given sim tick, 0…1. Pure, and the only place
 *  ticks become time — a mood with `period: 0` never calls it. */
export function phaseAt(tick: number, period = DAY_SECONDS): number {
  if (period <= 0) return DAY_START_PHASE
  const p = (DAY_START_PHASE + tick / TICK_RATE / period) % 1
  return p < 0 ? p + 1 : p
}

// ---------------------------------------------------------------------------
// A look
// ---------------------------------------------------------------------------

/**
 * EVERY NUMBER THE WORLD'S APPEARANCE IS MADE OF, at one instant.
 *
 * Flat and complete on purpose. A partial look layered over a base was the
 * first shape tried and it is a trap: interpolating between two partials that
 * name different fields has no honest answer, and "inherits unless overridden"
 * turns a mood into a diff you cannot read. Every stop says everything, and
 * `blend` is then a lerp with no cases in it.
 *
 * Colours are sRGB hex — the same integers a palette is written in — because
 * that is the space the numbers were PICKED in, and blending two authored
 * colours in the space they were authored in is what keeps a dusk from
 * darkening through the middle. `THREE.Color.setHex` does the conversion to
 * the working space on the way to the GPU.
 */
export interface Look {
  // --- the dome (sky.ts's palette, as live uniforms)
  zenith: number
  sky: number
  /** The horizon band — and, by the framework's own coupling, the fog and the
   *  mist colour. Change this and the air changes with it. */
  horizon: number
  ground: number
  cloudCover: number
  cloudTint: number
  /**
   * THE WORLD'S ONE WIND. 1 is a lazy summer day.
   *
   * It started as the cloud drift multiplier and nothing else, which left three
   * other things that are visibly moved by wind — the mist banks, the
   * volumetric churn and the dust motes — sliding at fixed rates that no mood
   * could touch and that disagreed with the sky above them. They all read it
   * now, so a still mood is still everywhere and a gale moves the whole world.
   *
   * The three content readers integrate it (`windPhase`, accumulated per frame
   * in `environment.view.ts`) rather than multiplying it into `time`, so a mood
   * change alters the SPEED of the drift and never jumps its position. The
   * clouds are the framework's `cloudsNode` and still multiply into `time`;
   * that is visible only if wind changes hard mid-frame, and it is not ours to
   * fix from content.
   */
  windSpeed: number

  // --- the luminary: one light in the sky, whatever it is tonight
  /** Degrees above the horizon. Never taken below `MIN_ELEVATION` — see it. */
  elevation: number
  /** Degrees around, from +Z toward +X. Blended along the SHORT arc, so a
   *  table that sweeps monotonically gives a luminary that never doubles back. */
  azimuth: number
  /** The one light colour: the disc, its halo, and the directional light that
   *  actually casts the shadows. */
  light: number
  /** Directional intensity — the key. */
  keyI: number
  /** Hemisphere intensity — the fill, and the floor of what is visible with no
   *  lights at all. */
  fillI: number
  /**
   * THE SHADE SIDE'S OWN COLOUR — the warm/cool split, when the dome's colour
   * is the wrong answer for it.
   *
   * The hemisphere fill is normally DERIVED from the dome (horizon a quarter of
   * the way to zenith, `resolveSky`'s own rule), and that is right almost
   * always: the sky really is what lights the shade side. It has one failure
   * mode, and both of the moods that hit it hit it hard — a world lit and
   * domed in ONE hue has no shade side at all, only a darker version of its lit
   * side. `bloodmoon` was red light on red ground under a red sky with red
   * shadows, which is most of why it read as harsh rather than as frightening;
   * `neon` was the same in magenta and read as a filter over the lens.
   *
   * The cel material makes this matter more here than it would elsewhere: it
   * bands only the KEY's term, so the hemisphere colour IS the shade side, in
   * full, on every surface in the world.
   *
   * `fillMix` is how far to pull the derived colour toward `fillTint` — 0 keeps
   * the coupling exactly as it was, which is what almost every look wants and
   * what `BASE` carries. It is a pair rather than an absolute override so a
   * mood can lean the shade cool without giving up the dome's own influence on
   * it, and so no look that has no opinion has to state one.
   */
  fillTint: number
  fillMix: number
  /**
   * THE AIR'S OWN COLOUR, when the horizon's is the wrong answer for it.
   *
   * The fog takes the horizon band by default — one colour for the sky's
   * lower edge and for everything the distance dissolves into — and that
   * coupling is right most of the time and is why it exists. It has one
   * failure and it is the most characteristic image in landscape painting:
   * A HOT HORIZON OVER COOL HAZE. Asking for the gold set the haze gold too,
   * so a sunset came out as one temperature from the deck to the sky and
   * `goldenhour` could not have blue in its valleys.
   *
   * Same shape as `fillTint` / `fillMix` above and for the same reason: a
   * tint plus how far to pull toward it, 0 keeping the coupling exactly as it
   * was, so a look with no opinion states nothing. `mistGlow` still lights the
   * air TOWARD the luminary on top of this, which is the other half — the base
   * can be cool and the sunward side still burn.
   */
  fogTint: number
  fogMix: number
  /**
   * THE WATER'S OWN COLOUR, when the palette's is the wrong answer for it.
   *
   * Third of the tint/mix pairs and the last one this file should need. The
   * water's body is a fact about the BIOME (`content/world/palette.view.ts`) lit
   * by the mood's own key and shade, and that derivation is right for every
   * hour of a day — a pond at dawn is a pond. It is wrong exactly where a
   * mood is not a time of day: `neon` wants a lake near black so the magenta
   * reads as light lying on it rather than as water that happens to be pink,
   * and `bloodmoon` wants the red IN the water and not only on it.
   *
   * 0 keeps the palette exactly, which is what almost every look wants and
   * what `BASE` carries. See `fogTint` above for the shape's argument.
   */
  waterTint: number
  waterMix: number

  // --- what is drawn AT that direction, crossfaded so a mood picks its body
  /** The day disc, ~a stylized sun. */
  sunDisc: number
  /** The night disc, larger — a moon you can steer by. */
  moonDisc: number
  /** The oversized disc. A moon this big is not astronomy, it is a threat;
   *  it is what `bloodmoon` is for. */
  moonHuge: number
  /** Starfield brightness, 0 = daylight. */
  stars: number

  // --- the air
  //
  // MIST DENSITY IS NOT INDEPENDENT OF `horizon`, and this cost a first pass:
  // the mist takes its colour from the horizon band, so the same density that
  // reads as "the horde arrives out of nothing" over a dark navy horizon reads
  // as an opaque BRIGHT WALL over a lit one. `DAWN` was authored at the night's
  // density with a hot orange horizon and the whole plaza — zombies, truck,
  // ground — disappeared into a single flat glow.
  //
  // The rule that came out of looking at it: the brighter the horizon, the less
  // of it. Roughly half the night's density at dawn and dusk, a third at noon,
  // and only the genuinely dark-horizoned moods (`blackout`, `bloodmoon`) get
  // to be thick. Deliberately left as authored numbers rather than derived from
  // the horizon's luminance — a formula would take the one lever that makes
  // `blackout` and `ashfall` feel different away from whoever is tuning them.
  //
  // `mistHeight` is the layer's SCALE HEIGHT (ADR 0123): density falls by e
  // every `mistHeight` metres and never reaches zero, and the ground
  // density is the product `mistDensity × mistHeight`. The first curve
  // clipped the layer at this height, which printed a lid; the numbers
  // mean the same at the ground and thin softly above it now.
  mistDensity: number
  mistHeight: number
  mistAerial: number
  /**
   * HOW LUMPY THE FOG IS — the amplitude of the two-octave bank noise that
   * slides through the mist. 0 is a perfectly even wall of it, which is what
   * `ashfall` wants (dead air does not roll); high is weather.
   *
   * The SPEED of that sliding is not here: it is `windSpeed`, which now drives
   * the clouds, these banks, the volumetric churn and the dust together. One
   * wind, four readers — see the note on `windSpeed`.
   */
  mistBanks: number
  /** How hard the fog lights up looking TOWARD the luminary. This is what makes
   *  a low sun turn the whole plaza into a glowing sheet, so it is a dawn/dusk
   *  lever above all — and the one to pull down when a hot horizon starts
   *  eating silhouettes. */
  mistGlow: number
  /** Raymarched inscattering strength — how much the headlights hang in the
   *  air. Absolute, not a multiplier: this IS `Volumetrics.intensity`. */
  shafts: number
  /** …and how THICK the air the shafts march through is (`Volumetrics.density`).
   *  Separate from `shafts` because they read differently: density widens and
   *  softens a beam, intensity brightens it. A thin bright beam is a searchlight;
   *  a thick dim one is weather. */
  shaftDensity: number
  /**
   * GOD RAYS — shafts of the KEY light through the world's own geometry
   * (`godrays.view.ts`), 0 = none.
   *
   * The other half of the scattering, and the half that had no field at all
   * until now: `shafts`/`shaftDensity` are the LOCAL lights (headlights, lamps)
   * and this is the sun and the moon.
   *
   * It reads like `dustDensity` and for the same physical reason: a HIGH light
   * throws its shafts straight down where nothing crosses them, and a LOW one
   * rakes them through every building on the plaza. So this tracks elevation,
   * not mood — `NOON` is nearly off at 0.2 while the low-sun looks
   * (`goldenhour`, dusk, dawn) carry the most, and `ashfall` cuts it to almost
   * nothing because a deck that thick has no direction left to cast from.
   *
   * The tier still decides whether the pass exists (it needs a shadow map to
   * march); this only says how much of it a look wants.
   *
   * THE NUMBERS WENT UP when `GODRAY_SHAPE` arrived, and the two go together:
   * the curve throws away the ambient middle of the effect, so a look that
   * wanted the same amount of VISIBLE light has to ask for more of it. What
   * comes back is not the old haze at a higher number — it is the peaks, which
   * is the whole point of having curved it.
   *
   * THE FROXEL VOLUME DOES NOT READ THIS RAW. It answers linearly where the
   * screen march answers through that curve, so it compresses `keyI · godRays`
   * above the shipped night's product before scattering it (`KEY_DIAL_ANCHOR`
   * in froxel.view.ts — the note there has the washout this closed). Author
   * the dial in the shaped march's terms; the froxel maps it.
   */
  godRays: number
  /**
   * HOW DIRECTIONAL THE AIR'S GLOW IS — the Henyey-Greenstein anisotropy the
   * froxel volume scatters with (docs/froxel-fog.md §4), 0 = the fog glows the
   * same whichever way you face, high = the glow gathers tightly around the
   * luminary and the beams. Tracks the light's DRAMA the way `godRays` tracks
   * its elevation: `goldenhour` leans hard into it, an overcast `NOON` and the
   * dead-air moods barely at all. Only tiers carrying `froxel > 0` read it.
   */
  fogAnisotropy: number
  /** The ambient mote field's two tints, unlit and lit. */
  dustDim: number
  dustLit: number
  /**
   * HOW MUCH IS IN THE AIR — a multiplier on the mote population, on top of
   * whatever the graphics tier already allows. 1 is the night this game
   * shipped with.
   *
   * A mood's most under-rated lever, because the mote field is the only part of
   * the picture that sits centimetres from the lens: it is what the eye reads
   * as "the air is thick" before it reads any amount of fog, and it is the only
   * one of these that gives the air PARALLAX rather than just colour.
   *
   * It is a multiplier and not an absolute so the two owners compose instead of
   * fighting: the tier says what the machine can afford, the mood says what the
   * world is like, and a low tier stays cheap in an ashstorm.
   *
   * THE SPREAD IS THE POINT, and it is wide on purpose — 0.3 at noon against
   * 1.6 at golden hour is more than five to one. The two ends are not "less
   * dust" and "more dust", they are two different facts about air:
   *
   *  · A HIGH sun lights motes from above and behind, where they contribute
   *    almost nothing and read as dirt on the lens. Bright hours want the field
   *    nearly gone — `NOON` is the thinnest in the file.
   *  · A LOW sun rakes THROUGH the field and every mote lights up. Dawn, dusk
   *    and `goldenhour` are where dust stops being texture and becomes the
   *    subject, which is why they carry the most of it in the file.
   *
   * So this tracks the LIGHT ANGLE more than it tracks how dirty the world is,
   * and a new look should be authored by asking where the sun is rather than
   * how grim the mood is meant to feel.
   */
  dustDensity: number
  /**
   * HOW FAST THE AIR COMES DOWN, in m/s — 0 for every look that is not
   * weather (ADR 0100).
   *
   * The one field here that adds a SENSE rather than tuning one. Nothing in
   * this world fell before it: `ashfall` was a grey grade over the same still
   * dust every other mood used, and its own comment claimed the doubled dust
   * was "what is falling" while the mote field drifted sideways at 0.1 m/s
   * with a slight upward bias.
   *
   * It was ONE number, with flake size derived from it in `dust.view.ts`
   * (`FALL_GROW`) — "a look that needs the two to come apart, driving rain is
   * fast and THIN, is the moment to split it, and not before". `downpour` is
   * that moment, and `fallSize` is the split.
   */
  fall: number
  /**
   * …and how much a falling look's motes GROW with that speed, as a fraction
   * of `FALL_GROW`. 1 is the coupling ash was authored under and every look
   * that does not mention it. Rain is the case that needed it: at `fall` 3.2
   * on the ash coupling a raindrop would be drawn 7× a dust mote and the
   * downpour would read as a blizzard.
   */
  fallSize: number
  /**
   * HOW MUCH OF WHAT FALLS IS WATER, 0…1 — and the only reader is the water,
   * which rings under rain and does not under ash.
   *
   * Split off `fall` because they are not the same claim and the code that
   * conflated them was visibly wrong: the pools' rain rings fired on `fall`,
   * so an ASHSTORM stippled every lake with expanding circles (ADR 0127).
   * `ashfall` falls hard and is bone dry; this is the field that says so.
   */
  wet: number

  // --- the grade, at REST. The reaction (damage, the Director) still piles on
  //     top of these; a mood moves the floor, never the response.
  saturation: number
  vignette: number
  /**
   * Unsharp-on-luminance — the "gritty" dial (L4D's fourth filmic effect). A
   * mood's floor for it; the Director still hardens the picture on top.
   */
  localContrast: number
  /**
   * Film grain, as a MULTIPLIER on whatever the tier allows — not an absolute.
   *
   * The distinction is load-bearing and is the one place a mood is deliberately
   * not given the last word: grain is a TIER decision first ("a preset without
   * grain must stay clean however hard you aim"), so a mood scaling it can make
   * a grainy tier grainier and can never give grain to a tier that turned it
   * off. Chromatic aberration is left entirely to the tier for the same reason
   * and is deliberately NOT a mood field — one escape hatch is a considered
   * exception, two is the rule quietly gone.
   */
  grainScale: number
  /**
   * TONE-MAP EXPOSURE, and the only lever here that moves the WHOLE picture.
   *
   * Every other brightness field moves lit surfaces. This one moves emissives
   * with them — the exit signs, the headlights, the muzzle flash, the moon —
   * which is exactly the thing the light intensities cannot do. It is why a
   * green exit sign reads as a faint marker at noon and as a beacon in
   * `blackout` without either mood touching the sign.
   *
   * Applied after the bloom threshold, so it changes how bright a bloom looks
   * and never what blooms.
   */
  exposure: number
  /**
   * THE SPLIT TONE — an ASC-CDL slope/offset/power triple per channel, and the
   * single largest colour lever in the stack.
   *
   * It was three baked `vec3`s in `post.view.ts` and therefore the one part of
   * the look a mood could not reach: every mood, however different its palette,
   * came out through the same cold-shadows/warm-highlights grade the night was
   * built on. That is fine for the night and wrong for `neon`, whose shadows
   * want to fall violet, and for `ashfall`, which wants no split at all.
   *
   * Kept as raw CDL rather than wrapped in a friendlier "shadow tint / highlight
   * tint" pair on purpose: this file IS the colourist's file, the three triples
   * are the standard the whole industry grades in, and any friendlier surface
   * would be a lossy re-derivation of them. `BASE` carries the shipped night's
   * values, so a mood that has no opinion never mentions them.
   *
   *  · offset moves the SHADOWS (where the darks fall — blue-black here)
   *  · slope moves the HIGHLIGHTS (warm here)
   *  · power is the midtone bend
   */
  gradeSlope: readonly [number, number, number]
  gradeOffset: readonly [number, number, number]
  gradePower: readonly [number, number, number]
}


/**
 * THE LINEAR FOG BAND A LOOK IMPLIES, in metres.
 *
 * Only the OFF preset draws a linear band — every other tier replaces it with
 * the two-term mist — and it used to be two build-time constants, 25 → 150 m.
 * That made OFF the one preset whose AIR ignored the mood completely: `NOON`
 * asks to see the car park and `blackout` asks for seventy metres of nothing,
 * and OFF handed both the same 150 m. A preset changes how WELL the world is
 * drawn; it must never change what the world IS, and that was the one place it
 * did.
 *
 * Derived from `mistAerial` — the distance-haze term, which is the one that
 * means the same thing a linear band does — through the curve the mist itself
 * uses. `1 - exp(-(d·aerial)²)` passes ~0.63 at `d = 1/aerial`, so the
 * reciprocal IS the fully-fogged distance in the same units, and the band is a
 * scale of it rather than a second opinion about it.
 *
 * `FOG_FAR_K` is chosen so the SHIPPED NIGHT lands exactly where it always did:
 * 1.125 / 0.0075 = 150 m. Everything else moves off that honestly — noon opens
 * to ~560 m, `blackout` closes to ~86 — and `mood.test.ts` pins the 150.
 *
 * It lives here, next to the field it is derived from, rather than in the
 * applier: it is a fact about a look, it needs no three, and a test can read it.
 */
const FOG_FAR_K = 1.125

/** Where the band starts, as a fraction of where it ends — the old 25 / 150,
 *  kept as the SHAPE rather than as a second number to retune. */
export const FOG_NEAR_FRAC = 25 / 150

export function fogFarFor(look: Look): number {
  return FOG_FAR_K / Math.max(1e-4, look.mistAerial)
}

/**
 * The luminary's UNIT direction, from the two angles a table can blend.
 *
 * Written into a caller-owned `{x,y,z}` — a `THREE.Vector3` satisfies it —
 * which is how this file drives the one thing in the look that is a vector
 * without importing three and without allocating on the frame path.
 *
 * Azimuth is measured from +Z toward +X, so 0 puts the light straight down
 * −Z and the numbers in the tables read as a compass sweeping one way round.
 */
export function dirOf(look: Look, out: { x: number; y: number; z: number }): void {
  const el = (look.elevation * Math.PI) / 180
  const az = (look.azimuth * Math.PI) / 180
  const c = Math.cos(el)
  out.x = c * Math.sin(az)
  out.y = Math.sin(el)
  out.z = c * Math.cos(az)
}

/**
 * How low the key light may go.
 *
 * Not taste — geometry. The moon's shadow camera is a ±45 m box centred on the
 * origin (`defaultLights`), so a light near the horizon throws shadows longer
 * than the box can hold and they clip at the plaza's edge. 14° is the shallowest
 * rake that still fits, and it is also about where a directional light stops
 * lighting the tops of things at all. A dusk stop authored below it is quietly
 * lifted rather than silently clipping.
 */
export const MIN_ELEVATION = 14

/**
 * THE DEFAULTS EVERY LOOK STARTS FROM — the shipped night, field for field.
 *
 * ── WHY THIS EXISTS, HAVING ARGUED AGAINST IT ──
 *
 * The first version of this file said every stop must state every field, and
 * that "inherits unless overridden turns a mood into a diff nobody can read".
 * Half of that argument was about INTERPOLATION and still stands unchanged: a
 * partial look blended against another partial has no honest answer, so
 * `blend` and `lookInto` never see anything but complete Looks, and `look()`
 * below resolves to one at module load.
 *
 * The other half — that a full literal reads better — was true at 24 fields and
 * inverted at 34. What makes `ashfall` *ashfall* is about eight numbers, and
 * burying those among twenty-six that every mood shares does not make the mood
 * easier to read, it hides it. The grade triples are the clearest case: nine
 * numbers, identical in five of six moods, and meaningful in exactly one.
 *
 * So: a look states what it MEANS and inherits what it does not care about, and
 * the thing it inherits from is the night this game shipped with — which makes
 * `BASE` itself readable as a statement, and makes every literal below a
 * legible diff against a real look rather than against zero.
 */
const BASE: Look = {
  zenith: 0x0a1434, sky: 0x152a52, horizon: 0x28456e, ground: 0x0a101c,
  cloudCover: 0.34, cloudTint: 0x3a5484, windSpeed: 0.7,
  elevation: 48.9, azimuth: -125, light: 0xb6d2f2, keyI: 0.5, fillI: 0.22,
  fillTint: 0x000000, fillMix: 0,
  fogTint: 0x000000, fogMix: 0,
  waterTint: 0x000000, waterMix: 0,
  sunDisc: 0, moonDisc: 1, moonHuge: 0, stars: 1,
  mistDensity: 0.011, mistHeight: 3.5, mistAerial: 0.0075,
  mistBanks: 0.55, mistGlow: 0.5,
  shafts: 1, shaftDensity: 0.9, godRays: 0.5, fogAnisotropy: 0.45,
  dustDim: 0x3a4356, dustLit: 0xa8b4c8, dustDensity: 1, fall: 0, fallSize: 1, wet: 0,
  saturation: 0.7, vignette: 0.34, localContrast: 0.35, grainScale: 1, exposure: 1,
  // The night's cold-shadows / warm-highlights split tone, moved here from
  // `post.view.ts` where it was baked into the graph. Offset pulls red and
  // green down hard and blue barely at all, so darks fall toward blue-black
  // rather than grey; slope leaves red alone and trims blue.
  gradeSlope: [1.08, 1.0, 0.94],
  gradeOffset: [-0.048, -0.036, -0.012],
  gradePower: [1.1, 1.08, 1.02],
}

/**
 * Author one look: state the fields you mean, inherit the rest from `BASE`.
 *
 * The spread happens ONCE, at module load, and the result is a complete `Look`
 * — so nothing downstream ever sees a partial and the interpolation stays a
 * lerp with no cases in it. The tuples are copied rather than shared, or every
 * look that did not mention the grade would alias `BASE`'s arrays and a single
 * stray write would retune the whole file.
 */
export function look(p: Partial<Look> = {}): Look {
  return {
    ...BASE,
    ...p,
    // THE SAME FLOOR `blend` APPLIES, and it has to be applied in both places
    // or the two disagree: `blend` lifted a low elevation at runtime while the
    // authored stop kept the number it was written with, so a table could say
    // 5° and the world could show 14° with nothing anywhere admitting it. A
    // mood is judged by reading it, so what it says has to be what it does.
    elevation: Math.max(MIN_ELEVATION, p.elevation ?? BASE.elevation),
    gradeSlope: [...(p.gradeSlope ?? BASE.gradeSlope)],
    gradeOffset: [...(p.gradeOffset ?? BASE.gradeOffset)],
    gradePower: [...(p.gradePower ?? BASE.gradePower)],
  }
}

/** A look for `blend` to write into — the frame path allocates nothing, so the
 *  environment keeps one of these and reuses it forever. It is a copy of
 *  `BASE` rather than zeros because a zeroed look is not a look: if anything
 *  ever renders one before the first `lookInto`, the night is the right thing
 *  to see. */
export function blankLook(): Look {
  return look()
}

// ---------------------------------------------------------------------------
// Blending
// ---------------------------------------------------------------------------

/** Channel-wise in sRGB — see the note on `Look` for why not linear. */
export function mixHex(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 0xff
  const ag = (a >> 8) & 0xff
  const ab = a & 0xff
  const r = Math.round(ar + (((b >> 16) & 0xff) - ar) * t)
  const g = Math.round(ag + (((b >> 8) & 0xff) - ag) * t)
  const bl = Math.round(ab + ((b & 0xff) - ab) * t)
  return (r << 16) | (g << 8) | bl
}

/** Degrees, along the SHORT arc. A table that sweeps 110° → −150° is asking
 *  for +100° of continued travel, not for −260° of rewind. */
export function mixAngle(a: number, b: number, t: number): number {
  const d = ((b - a + 540) % 360) - 180
  return a + d * t
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/**
 * Ease between stops rather than ramping linearly through them.
 *
 * A linear table gives every stop the same treatment: a constant-velocity
 * slide with a corner at each entry. Smoothstep makes a stop a MOMENT the sky
 * arrives at and lingers in, and puts the fastest change in the middle of a
 * segment — which is what makes dawn read as breaking rather than as being
 * dialled up. It costs one multiply per frame.
 *
 * Exported because the CROSS-MOOD fade uses the same curve
 * (`environment.view.ts`): a mood arriving should ease in exactly the way an
 * hour does, and two spellings of "smooth" is how they end up not matching.
 * Clamped at both ends so a fade's `t` can run past 1 without overshooting.
 */
export const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

// ---------------------------------------------------------------------------
// A mood
// ---------------------------------------------------------------------------

/** One authored instant, pinned to a place on the clock. */
export interface Stop {
  /** 0…1. Strictly ascending within a mood; the table wraps from the last
   *  back to the first, so the arc closes without a stop at 1. */
  at: number
  look: Look
}

export interface Mood {
  id: string
  /** What the settings row calls it. */
  label: string
  /** Seconds for a full turn. 0 = a STILL: the clock is ignored and the
   *  first stop is the whole look. */
  period: number
  /**
   * Seconds this mood takes to ARRIVE over whatever was on screen — see
   * `MOOD_FADE` for why a mood is never cut to. Per-mood because how fast a
   * world changes is part of what the change means: `bloodmoon` should land
   * like a held breath, `ashfall` should settle.
   */
  fade: number
  stops: Stop[]
}

/**
 * How long a mood takes to arrive, when it does not say.
 *
 * A CUT IS ALWAYS WRONG HERE, and that is worth stating because it is the
 * cheaper thing to build. Every field in a `Look` is a physical claim about the
 * world — where the light is, how thick the air is, what colour the sky is —
 * and a world does not change those between two frames. Cut to `bloodmoon` and
 * the player reads a bug, or at best a menu; fade to it over four seconds and
 * they read the sky changing, which is the entire point of attaching this to
 * the waves.
 *
 * Four seconds is long enough to be a transition and short enough that a player
 * poking the Mood row is not waiting on it.
 */
export const MOOD_FADE = 4

/**
 * A mood derived from another: same stops, same clock, each look put through a
 * transform.
 *
 * THIS IS THE VERSATILITY ANSWER, and the shape of it is deliberate. The
 * obvious way to get "the day, but ashen" is to author nine more stops, and the
 * cost of that is not the typing — it is that the copy has to be kept in step
 * with the original by hand, forever. A retune of dawn that does not also land
 * on ashfall's dawn is not a bug anything can catch.
 *
 * The patch is a FUNCTION of the look rather than a flat set of overrides, which
 * is what makes it able to say the things worth saying: "drag every colour 70%
 * toward ash", "halve the key, whatever the key was", "cap saturation rather
 * than scale it". A flat patch could only assert constants, and a constant
 * applied across a whole day flattens the day it was derived from.
 *
 * Resolution happens ONCE, at module load — `variant` returns an ordinary
 * `Mood` full of ordinary complete Looks, and nothing downstream can tell it
 * was derived. It composes: a variant of a variant is just a `Mood`.
 */
export function variant(
  base: Mood,
  spec: { id: string; label: string; fade?: number },
  patch: (l: Look, i: number) => Partial<Look>,
): Mood {
  return {
    id: spec.id,
    label: spec.label,
    period: base.period,
    fade: spec.fade ?? base.fade,
    stops: base.stops.map((s, i) => ({ at: s.at, look: look({ ...s.look, ...patch(s.look, i) }) })),
  }
}

/**
 * The look at a phase, written into `out` (the frame path allocates nothing).
 *
 * Returns `out` so a test can read it inline. A still — or any single-stop
 * table — copies its one stop and never touches the clock, which is what lets
 * `bloodmoon` be a mood rather than a special case.
 */
export function lookInto(out: Look, mood: Mood, phase: number): Look {
  const stops = mood.stops
  const first = stops[0]
  if (first === undefined) return out
  // `copyLook` rather than `Object.assign`, and the difference is not style:
  // assign would REBIND `out`'s three grade tuples to the mood table's own
  // arrays, so `out` would stop owning its memory and the next thing to write a
  // grade through it would permanently retune the authored mood. Nothing does
  // that today, which is exactly what makes it worth closing — it is one line
  // of future code away, and the failure would be a mood that drifts across a
  // session with no diff to show for it.
  if (stops.length === 1 || mood.period <= 0) return copyLook(out, first.look)

  const p = phase - Math.floor(phase)
  // The bracketing pair. Walking is right rather than lazy: these tables are
  // under a dozen entries and the walk is branch-predictable, where a binary
  // search would be more code than it saves at this size.
  let i = stops.length - 1
  for (let k = 0; k < stops.length; k++) {
    const s = stops[k]
    if (s !== undefined && s.at <= p) i = k
    else break
  }
  const a = stops[i] ?? first
  const bIdx = (i + 1) % stops.length
  const b = stops[bIdx] ?? first
  // The wrapping segment is the only one whose end is BEHIND its start, so it
  // is the only one that needs the +1. Everything else is a plain subtraction.
  const span = (bIdx === 0 ? b.at + 1 : b.at) - a.at
  const t = span <= 0 ? 0 : smooth((p - a.at) / span)
  return blend(out, a.look, b.look, t)
}

/** Snapshot one look onto another, allocating nothing — how a cross-mood fade
 *  remembers where the picture WAS when the mood changed (and therefore how an
 *  interrupted fade keeps its place instead of snapping back to the old mood). */
export function copyLook(out: Look, src: Look): Look {
  return blend(out, src, src, 0)
}

/** Field-by-field, with the two fields that are not plain scalars given their
 *  own rule (colours in sRGB, the azimuth along the short arc). */
export function blend(out: Look, a: Look, b: Look, t: number): Look {
  out.zenith = mixHex(a.zenith, b.zenith, t)
  out.sky = mixHex(a.sky, b.sky, t)
  out.horizon = mixHex(a.horizon, b.horizon, t)
  out.ground = mixHex(a.ground, b.ground, t)
  out.cloudCover = lerp(a.cloudCover, b.cloudCover, t)
  out.cloudTint = mixHex(a.cloudTint, b.cloudTint, t)
  out.windSpeed = lerp(a.windSpeed, b.windSpeed, t)
  out.elevation = Math.max(MIN_ELEVATION, lerp(a.elevation, b.elevation, t))
  out.azimuth = mixAngle(a.azimuth, b.azimuth, t)
  out.light = mixHex(a.light, b.light, t)
  out.keyI = lerp(a.keyI, b.keyI, t)
  out.fillI = lerp(a.fillI, b.fillI, t)
  out.fillTint = mixHex(a.fillTint, b.fillTint, t)
  out.fillMix = lerp(a.fillMix, b.fillMix, t)
  out.sunDisc = lerp(a.sunDisc, b.sunDisc, t)
  out.moonDisc = lerp(a.moonDisc, b.moonDisc, t)
  out.moonHuge = lerp(a.moonHuge, b.moonHuge, t)
  out.stars = lerp(a.stars, b.stars, t)
  out.fogTint = mixHex(a.fogTint, b.fogTint, t)
  out.fogMix = lerp(a.fogMix, b.fogMix, t)
  out.waterTint = mixHex(a.waterTint, b.waterTint, t)
  out.waterMix = lerp(a.waterMix, b.waterMix, t)
  out.fall = lerp(a.fall, b.fall, t)
  out.fallSize = lerp(a.fallSize, b.fallSize, t)
  out.wet = lerp(a.wet, b.wet, t)
  out.mistDensity = lerp(a.mistDensity, b.mistDensity, t)
  out.mistHeight = lerp(a.mistHeight, b.mistHeight, t)
  out.mistAerial = lerp(a.mistAerial, b.mistAerial, t)
  out.mistBanks = lerp(a.mistBanks, b.mistBanks, t)
  out.mistGlow = lerp(a.mistGlow, b.mistGlow, t)
  out.shafts = lerp(a.shafts, b.shafts, t)
  out.shaftDensity = lerp(a.shaftDensity, b.shaftDensity, t)
  out.godRays = lerp(a.godRays, b.godRays, t)
  out.fogAnisotropy = lerp(a.fogAnisotropy, b.fogAnisotropy, t)
  out.dustDim = mixHex(a.dustDim, b.dustDim, t)
  out.dustLit = mixHex(a.dustLit, b.dustLit, t)
  out.dustDensity = lerp(a.dustDensity, b.dustDensity, t)
  out.saturation = lerp(a.saturation, b.saturation, t)
  out.vignette = lerp(a.vignette, b.vignette, t)
  out.localContrast = lerp(a.localContrast, b.localContrast, t)
  out.grainScale = lerp(a.grainScale, b.grainScale, t)
  out.exposure = lerp(a.exposure, b.exposure, t)
  mixTriple(out.gradeSlope, a.gradeSlope, b.gradeSlope, t)
  mixTriple(out.gradeOffset, a.gradeOffset, b.gradeOffset, t)
  mixTriple(out.gradePower, a.gradePower, b.gradePower, t)
  return out
}

/** In place, because `out`'s tuples are the ones the caller already owns —
 *  assigning a fresh array here would allocate three per frame. Typed
 *  `readonly` on the way in and written through a mutable view on the way out:
 *  the readonly is for authors, not for the blend that owns the destination. */
function mixTriple(
  out: readonly [number, number, number],
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): void {
  const w = out as [number, number, number]
  w[0] = lerp(a[0], b[0], t)
  w[1] = lerp(a[1], b[1], t)
  w[2] = lerp(a[2], b[2], t)
}

// ---------------------------------------------------------------------------
// The looks
// ---------------------------------------------------------------------------

// --- Every stop below is written out in FULL. It is more lines than a spread
//     over a base would be, and it is deliberate: a mood is something you
//     judge by reading it whole, and "night but red" hides the four fields
//     that actually make a blood moon frightening. Data is allowed to be long.
//
//     The grouping in each literal is always the same, top to bottom: the
//     dome, the luminary, what is drawn at it, the air, the grade.

/**
 * THE SHIPPED FRAME. This is the night `environment.view.ts` hand-wrote and the
 * game has looked like since — every number moved here unchanged, including the
 * ones that were living in `post.view.ts` (`MIST_DENSITY`, `GRADE_SATURATION`,
 * `VIG_REST`), `volumetric.view.ts` (`VOL_INTENSITY`) and `dust.view.ts`
 * (`MOTE_DIM`/`MOTE_LIT`) as module constants.
 *
 * Those constants did not move OUT of their files — they are still the resting
 * defaults each module boots with, and still the value a test pins. What changed
 * is who has the last word each frame, and this row is the proof that the answer
 * is the same one: `site/test/mood.test.ts` asserts it field by field against the
 * modules it came from, so a retune over there that forgets this row fails
 * rather than drifting.
 *
 * The luminary: high, behind and to the left, so the plaza gets a raking light
 * and the warehouse throws a long shadow across the approach. 48.9° / −125° is
 * the old `sunDir` of (−50, 70, −35), in the two numbers a table can blend.
 *
 * IT IS `look()` WITH NOTHING SAID, and that is not a shortcut. `BASE` is
 * defined as this night, so writing the numbers again here would be a second
 * copy of them — the exact duplication the rest of this file is arranged to
 * avoid. Read `BASE` to see what this look is; every other literal below reads
 * as a diff against it.
 */
const NIGHT = look()

/** Deepest. The moon at its peak, the plaza at its most legible-but-cold — the
 *  hour the world is furthest from help. */
const MIDNIGHT = look({
  zenith: 0x070f28, sky: 0x101f40, horizon: 0x1e3557, ground: 0x070c16,
  cloudCover: 0.3, cloudTint: 0x33496f, windSpeed: 0.6,
  elevation: 62, azimuth: -150, light: 0xa8c6ea, keyI: 0.42, fillI: 0.18,
  sunDisc: 0, moonDisc: 1, moonHuge: 0, stars: 1,
  mistDensity: 0.013, mistHeight: 3.7, mistAerial: 0.008, shafts: 1.1,
  dustDim: 0x333c4e, dustLit: 0x9fabc0,
  saturation: 0.66, vignette: 0.38, exposure: 0.98,
  dustDensity: 0.9, godRays: 0.35,
})

/** THE DEAD HOUR — moon low and going, dawn not yet a rumour. The darkest,
 *  coldest, thickest stop in the table, and the one the horde is tuned to
 *  arrive in. Everything here is one notch past `MIDNIGHT` on purpose. */
const LATE_NIGHT = look({
  zenith: 0x060c1e, sky: 0x0e1a35, horizon: 0x1b2c48, ground: 0x060a12,
  cloudCover: 0.4, cloudTint: 0x2c3f60, windSpeed: 0.6,
  elevation: 22, azimuth: -100, light: 0x93b4dc, keyI: 0.34, fillI: 0.16,
  sunDisc: 0, moonDisc: 0.85, moonHuge: 0, stars: 1,
  mistDensity: 0.014, mistHeight: 3.9, mistAerial: 0.0085, shafts: 1.2,
  dustDim: 0x2e3648, dustLit: 0x93a0b6,
  saturation: 0.6, vignette: 0.4, exposure: 0.95, grainScale: 1.15,
  mistBanks: 0.65, dustDensity: 0.95, godRays: 0.95, fogAnisotropy: 0.5,
})

/**
 * FIRST LIGHT, and the best-looking stop in the file.
 *
 * The composition is the classic one and every field is serving it: a dome
 * still fully NIGHT overhead (`zenith` barely moved off `LATE_NIGHT`) with a
 * warm band on the deck. Because the framework glues the mist colour to
 * `horizon`, that band is not just sky — the ground fog picks it up, which is
 * what puts the plaza inside the sunrise instead of under it.
 *
 * DAWN IS THE COLD END OF THE DAY, and that is the correction of a first pass
 * that made it the hot one. Side by side with `DUSK` the two were the same
 * picture: both an orange soup with the horde silhouetted in it, and a day
 * whose two ends are indistinguishable has a cycle nobody can feel turning.
 * So the light here is PALE (0xffd0a8, not 0xffb37a), the horizon is dusty
 * rather than incandescent, saturation sits at 0.72 — among the lowest in the
 * table — and the mist is thin enough that the plaza stays cold and legible
 * with the warmth confined to the band. Light ARRIVING, thin and without heat
 * in it yet. `DUSK` keeps the fire.
 */
const DAWN = look({
  zenith: 0x1d3358, sky: 0x5b7099, horizon: 0xa8785f, ground: 0x161c26,
  cloudCover: 0.5, cloudTint: 0xe8b494, windSpeed: 0.9,
  elevation: 15, azimuth: -75, light: 0xffd0a8, keyI: 1, fillI: 0.5,
  sunDisc: 0.6, moonDisc: 0.2, moonHuge: 0, stars: 0.25,
  mistDensity: 0.006, mistHeight: 3.4, mistAerial: 0.003, shafts: 1.1,
  // The air's tint sits BELOW the horizon's luminance (mood.test.ts pins
  // it): at 0x8b9db6 the valley mist was brighter than the band it took its
  // colour from and read as a lit plate under the sunrise, not as shade.
  fillTint: 0x4a6a9e, fillMix: 0.38, fogTint: 0x738296, fogMix: 0.42,
  dustDim: 0x4a4436, dustLit: 0xd9c3a4,
  saturation: 0.72, vignette: 0.3, localContrast: 0.3,
  // The glow is HALF the night's, and it is the field that fixed dawn: a hot
  // horizon plus the night's inscattering turned the whole plaza into one flat
  // sheet of orange with the horde invisible inside it.
  mistGlow: 0.3, mistBanks: 0.5, shaftDensity: 1, dustDensity: 1.3, godRays: 0.24, fogAnisotropy: 0.38,
})

/** The warmth burning off into a clear morning. */
const MORNING = look({
  zenith: 0x2c5596, sky: 0x5f8fcc, horizon: 0xbccbd8, ground: 0x22282e,
  cloudCover: 0.4, cloudTint: 0xeef3f8, windSpeed: 1,
  elevation: 34, azimuth: -45, light: 0xffe3c0, keyI: 1.9, fillI: 0.85,
  sunDisc: 1, moonDisc: 0, moonHuge: 0, stars: 0,
  mistDensity: 0.006, mistHeight: 3, mistAerial: 0.003, shafts: 0.7,
  fillTint: 0x6a8cc0, fillMix: 0.22, fogTint: 0xa8b8ca, fogMix: 0.2,
  dustDim: 0x5a5f66, dustLit: 0xd8dee6,
  saturation: 0.98, vignette: 0.26, localContrast: 0.3,
  mistGlow: 0.35, mistBanks: 0.45, shaftDensity: 0.7, dustDensity: 0.5, godRays: 0.22, fogAnisotropy: 0.4,
})

/**
 * NOON. It was authored as a flat overcast — "deliberately not a nice day",
 * on the argument that a plaza of zombies under a picnic sky is funny — and
 * the landscape (ADR 0094) changed the argument: a meadow under a grey lid
 * reads as dead ground, and the dread now lives in the mist the field sits
 * in and the wood the horde walks out of, not in the sky. So the top of the
 * day is a BROKEN sky: real blue overhead, half cover, a warm key, and the
 * saturation the greens need to be greens. The mist numbers are untouched
 * — they are the horde's cloak, pinned by `mood.test.ts`.
 */
const NOON = look({
  // The horizon is GREY, not white — it is the fog's colour, and at 0xc6d2da
  // the far field was a sheet of glare the horde dissolved into instead of a
  // fog it advanced out of (seen live, 2026-09-01). Bleak means the distance
  // is a wall of weather, not a wall of light. The mist is a notch thicker
  // for the same reason: at 0.004 the day had no fog at all, and the horde
  // walking out of nothing is this game's one non-negotiable image.
  //
  // Both mist numbers sit close above pinned floors (mood.test.ts): dawn
  // stays mistier than noon, and noon's fog range stays ≥3× the night's.
  // Thickening past either is the test asking whether noon is still the
  // open end of the day — answer it there, don't nudge past it.
  zenith: 0x3b6bb0, sky: 0x6f9bd2, horizon: 0xb4c3cf, ground: 0x2b3138,
  cloudCover: 0.5, cloudTint: 0xeef2f5, windSpeed: 1.1,
  elevation: 66, azimuth: 0, light: 0xfff2dc, keyI: 2.2, fillI: 0.98,
  sunDisc: 0.55, moonDisc: 0, moonHuge: 0, stars: 0,
  mistDensity: 0.0055, mistHeight: 2.6, mistAerial: 0.0024, shafts: 0.35,
  fillTint: 0x7fa6d8, fillMix: 0.18,
  dustDim: 0x666c74, dustLit: 0xe4e9ee,
  saturation: 0.98, vignette: 0.24, localContrast: 0.28, grainScale: 0.7, exposure: 0.95,
  // Flat and directionless on purpose: even banks, almost no inscattering, and
  // a split tone pulled most of the way OUT. The night's cold-shadow grade is
  // what makes a dark frame chromatic; under an overcast noon the same grade
  // reads as a blue cast on a grey day.
  mistBanks: 0.3, mistGlow: 0.15, shaftDensity: 0.5, dustDensity: 0.3, godRays: 0.2, fogAnisotropy: 0.25,
  gradeSlope: [1.02, 1, 0.99], gradeOffset: [-0.02, -0.02, -0.018], gradePower: [1.05, 1.05, 1.04],
})

/** The light going gold at the edges — the first sign the day is going to
 *  end. */
const AFTERNOON = look({
  zenith: 0x3a64a8, sky: 0x7a9dd0, horizon: 0xd9c6ac, ground: 0x2b2b2c,
  cloudCover: 0.5, cloudTint: 0xf2dcc0, windSpeed: 0.95,
  elevation: 38, azimuth: 45, light: 0xffd8a4, keyI: 2, fillI: 0.9,
  sunDisc: 0.85, moonDisc: 0, moonHuge: 0, stars: 0,
  mistDensity: 0.005, mistHeight: 2.8, mistAerial: 0.0028, shafts: 0.6,
  fillTint: 0x5f80b4, fillMix: 0.3, fogTint: 0xa6b4c2, fogMix: 0.26,
  dustDim: 0x63604f, dustLit: 0xdfd3b6,
  saturation: 0.96, vignette: 0.27, localContrast: 0.3, grainScale: 0.85, exposure: 0.97,
  mistBanks: 0.4, mistGlow: 0.3, shaftDensity: 0.6, dustDensity: 0.45, godRays: 0.22, fogAnisotropy: 0.4,
  gradeSlope: [1.05, 1, 0.96], gradeOffset: [-0.032, -0.028, -0.015], gradePower: [1.07, 1.06, 1.03],
})

/**
 * DUSK. The most saturated stop in the table (1.0), and the only one allowed
 * to be — a red horizon under a violet dome is the one moment of the day where
 * pushing the colour is the honest read rather than a filter.
 *
 * It is also the HOT end of the day, deliberately pushed away from `DAWN`
 * after the two were compared side by side and found to be one picture. Where
 * dawn went pale and cold, this went redder (0xe8683c) and more violet
 * overhead, and it keeps twice dawn's saturation of the air. Heat LEAVING,
 * which is a different feeling from heat arriving and has to look like one.
 *
 * It is also where the sky changes bodies: `sunDisc` still 1, `moonDisc`
 * lifting off 0. The two discs share a direction, so the handover is a
 * crossfade at one spot rather than a jump — and it happens while the light is
 * shallow and the mist is thickening, which is where nobody is looking at the
 * sky anyway.
 */
const DUSK = look({
  zenith: 0x2a1f4a, sky: 0x5f4380, horizon: 0xe8683c, ground: 0x1a1418,
  cloudCover: 0.45, cloudTint: 0xf09a6a, windSpeed: 0.85,
  elevation: 15, azimuth: 75, light: 0xff9558, keyI: 1.25, fillI: 0.55,
  sunDisc: 1, moonDisc: 0.15, moonHuge: 0, stars: 0.15,
  mistDensity: 0.008, mistHeight: 3.8, mistAerial: 0.0045, shafts: 1.2,
  fillTint: 0x3f3a6e, fillMix: 0.5, fogTint: 0x6a5f88, fogMix: 0.5,
  dustDim: 0x4e3f42, dustLit: 0xe0a888,
  saturation: 1, vignette: 0.3,
  mistBanks: 0.6, mistGlow: 0.34, shaftDensity: 1, dustDensity: 1.2, godRays: 0.22, fogAnisotropy: 0.4,
  // Warm highlights pushed hard and GREEN crushed below blue in the shadows, so
  // the darks fall magenta-violet under a red sky instead of the night's blue.
  gradeSlope: [1.12, 1, 0.95], gradeOffset: [-0.04, -0.045, -0.015], gradePower: [1.1, 1.09, 1.02],
})

/** THE BLUE HOUR. The sun gone, the moon up, and a violet band dying where the
 *  sun was. Stars back to most of the way. The last stop before the table
 *  wraps to `MIDNIGHT`. */
const NIGHTFALL = look({
  zenith: 0x0f1b3c, sky: 0x24345e, horizon: 0x4a4a7a, ground: 0x0d1119,
  cloudCover: 0.38, cloudTint: 0x554f76, windSpeed: 0.75,
  elevation: 26, azimuth: 110, light: 0xc0bce0, keyI: 0.7, fillI: 0.3,
  sunDisc: 0.2, moonDisc: 0.8, moonHuge: 0, stars: 0.7,
  mistDensity: 0.011, mistHeight: 3.8, mistAerial: 0.0065, shafts: 1.3,
  fillTint: 0x39406e, fillMix: 0.28, fogTint: 0x454c6e, fogMix: 0.3,
  dustDim: 0x3d3a4c, dustLit: 0xa9a4c0,
  saturation: 0.78, vignette: 0.34, exposure: 0.98,
  mistGlow: 0.4, dustDensity: 1, godRays: 0.3,
  gradeSlope: [1.06, 1, 0.97], gradeOffset: [-0.045, -0.042, -0.012], gradePower: [1.1, 1.08, 1.02],
})

// --- The stills. One stop each, `period: 0`, and the clock never consulted.
//     A mood does not owe the world a sunrise; some vibes are a place the
//     world is stuck in, and that is the horror half of this file.

/**
 * BLOOD MOON. The one stop that uses `moonHuge`.
 *
 * A moon at 6° across is roughly twenty times the real thing, which is not a
 * mistake anyone makes — it reads as WRONG, and reading as wrong is the job.
 * Everything else follows it: the light is genuinely red rather than a red
 * tint over blue, so red-lit faces stay red-lit; saturation goes ABOVE 1
 * (1.15) which nothing else in the table does; and `vignette` at 0.44 is the
 * highest resting frame in the file, so the world is already half-closed
 * before the Director adds a thing.
 *
 * `keyI` is up at 0.85 against `NIGHT`'s 0.5, and that is the counter-intuitive
 * part: a blood moon is BRIGHTER than an ordinary night. It has to be, or the
 * colour has nothing to land on and the whole mood reads as a dark red filter.
 */
const BLOOD_MOON = look({
  zenith: 0x180609, sky: 0x330d13, horizon: 0x6e2018, ground: 0x130507,
  cloudCover: 0.55, cloudTint: 0x7c2c22, windSpeed: 1.3,
  elevation: 44, azimuth: -118, light: 0xe8604e, keyI: 0.85, fillI: 0.46,
  // THE COOL THAT MAKES IT BEARABLE. A red key over a red dome derives a red
  // fill, so every surface was red on its lit side AND red on its shade side —
  // one hue, no tonal opposition anywhere, which is what "harsh" actually was.
  // A blue-violet shade at 45% gives the red something to be red AGAINST, and
  // the mood reads as frightening instead of as loud.
  fillTint: 0x3a4a72, fillMix: 0.45,
  // …and the water, which the red key alone could not reach far enough: a
  // pool's body is a dark olive that takes a red LIGHT and stays olive. Under
  // a moon this size the water should look like it is full of it.
  waterTint: 0x2f0f0d, waterMix: 0.5,
  sunDisc: 0, moonDisc: 0, moonHuge: 1, stars: 0.35,
  mistDensity: 0.0105, mistHeight: 4.5, mistAerial: 0.0075, shafts: 1.7,
  fogTint: 0x2e1a1c, fogMix: 0.42,
  dustDim: 0x46262b, dustLit: 0xc98878,
  saturation: 0.95, vignette: 0.38, localContrast: 0.34, grainScale: 1.05, exposure: 1,
  // The glow was the blown-out part: 0.7 turned the ground into a single sheet
  // of clipped red with the horde invisible inside it. Nearly halved.
  mistBanks: 0.7, mistGlow: 0.32, shaftDensity: 1.1, dustDensity: 1.1, godRays: 0.24, fogAnisotropy: 0.38,
  // Still the one grade in the file that INVERTS the night's — red held up in
  // the shadows while green and blue fall — but no longer a chasm. At
  // -0.02/-0.06/-0.06 the darks lost their green and blue almost entirely and
  // the picture went monochrome, which flattens a frame rather than
  // intensifying it. Eased, so the darks lean red and still hold tone.
  gradeSlope: [1.12, 0.95, 0.94], gradeOffset: [-0.03, -0.05, -0.048], gradePower: [1.05, 1.08, 1.08],
})

/**
 * ASHFALL — and the one mood in the file that is not written as a look at all.
 *
 * It is `deadlight` PUT THROUGH A FILTER: same nine stops, same clock, every
 * colour dragged most of the way to the colour of a cigarette filter, the light
 * cut, the air made a material. So an ashfall world still has a dawn and a
 * midnight — an ash-choked sunrise is a better image than any still of one, and
 * a mood that takes a whole day away to make its point is a mood that can only
 * be used once.
 *
 * ── WHY THIS IS THE PROOF `variant` NEEDED ──
 *
 * Authored as a still it was nine lines. Authored as nine stops by hand it
 * would have been a second table to keep in step with the first forever: retune
 * dawn and ashfall's dawn silently stops being dawn. As a FUNCTION it is
 * neither — it says what ash DOES to a look, and it says it once.
 *
 * The transform, and each part is doing a job:
 *
 *  · every dome colour dragged toward `ASH`, the DOME hardest (0.72) and the
 *    horizon least (0.5), because ash settles: the sky above you goes first and
 *    the band on the deck is the last thing to lose its colour.
 *  · the key cut to 55% and the cloud deck pushed to 0.9, which together take
 *    the SHADOWS away. That is the actual horror of it — a mood that removes
 *    direction is more disorienting than one that removes light, because you
 *    lose the read on where anything is standing.
 *  · saturation forced DOWN toward 0.45 rather than scaled, so noon and
 *    midnight arrive at the same deadness instead of the day staying twice as
 *    colourful as the night.
 *  · the split tone flattened almost out. Ash has no warm/cool story to tell.
 *  · and the dust nearly doubled, because that is what is falling.
 */
const ASH = 0x6b6254
/**
 * …and the two ash values a DOME needs, because an overcast sky is not flat.
 *
 * The first cut dragged zenith, sky and horizon all toward the one `ASH`, and
 * the result measured 0.99× from top to bottom at midnight: three bands of
 * one value. `sky.view.ts`'s own header says what that looks like — "a
 * featureless gradient overhead reads as a ceiling, not a sky" — and this had
 * reproduced exactly the failure that file was written to fix.
 *
 * A real overcast INVERTS the clear sky's gradient: the deck is lit from
 * above and glows brightest where you see the most of it, at the horizon, and
 * darkest straight overhead where you are looking through the least. So the
 * zenith goes to a dark ash and the horizon to a pale one, and the spread
 * comes back to about 2.1×.
 */
const ASH_HIGH = 0x3e3a34
const ASH_LOW = 0x8e877a
const ashen = (l: Look): Partial<Look> => ({
  // The dome, brightest at the deck — see `ASH_HIGH` / `ASH_LOW`.
  zenith: mixHex(l.zenith, ASH_HIGH, 0.8),
  sky: mixHex(l.sky, ASH, 0.72),
  horizon: mixHex(l.horizon, ASH_LOW, 0.62),
  ground: mixHex(l.ground, ASH, 0.45),
  cloudTint: mixHex(l.cloudTint, ASH, 0.7),
  cloudCover: Math.max(l.cloudCover, 0.9),
  windSpeed: l.windSpeed * 0.6,
  light: mixHex(l.light, 0xd8c9a8, 0.7),
  // Cut, but not to nothing. At 0.55 the key landed within 9% of the fill and
  // the world had no direction left AT ALL — which reads as a broken renderer
  // rather than as dread. The fill still comes UP, because that is the true
  // part: a deck that thick scatters light into every shadow.
  keyI: l.keyI * 0.68,
  fillI: l.fillI * 1.15,
  // The disc barely registers through a deck that thick, whichever body it is.
  sunDisc: l.sunDisc * 0.3,
  moonDisc: l.moonDisc * 0.3,
  stars: l.stars * 0.15,
  /**
   * WEATHER DOES NOT CARE WHAT TIME IT IS, and this is the correction.
   *
   * Every other field here is a TRANSFORM on the hour, which is what makes a
   * variant worth having — retune dawn and ashfall's dawn follows. The air is
   * the one thing that must not work that way: an ashstorm is as thick at
   * noon as at midnight, and scaling the hour's own mist meant it was not.
   *
   * Measured before this: `ashen` never touched `mistDensity` at all and
   * multiplied `mistAerial` by 1.3, so at noon it inherited the day's 0.0055
   * and 0.0024 and you could see 361 m through an ashstorm — against 150 m on
   * a clear night. The clearest weather in the game was the one named after
   * falling ash.
   *
   * These are absolutes, near the shipped night's, so an ashfall reads the
   * same whenever you meet it. `mood.test.ts` pins the sight line.
   */
  mistDensity: 0.014,
  mistHeight: 4.6,
  mistAerial: 0.0085,
  // Dead air does not roll, and it does not glow toward anything — and it
  // is the ash's own colour, not the hour's tint under it: an inherited
  // morning tint was brighter than the ashen band (mood.test.ts).
  mistBanks: 0.2,
  mistGlow: 0.12,
  fogMix: 0,
  // A deck at 0.9 cover has no direction left to cast a shaft FROM. Killing
  // this is the same statement as cutting the key: ash takes the sun's
  // geometry away, not just its colour.
  godRays: l.godRays * 0.12,
  fogAnisotropy: 0.2,
  dustDim: mixHex(l.dustDim, ASH, 0.6),
  dustLit: mixHex(l.dustLit, 0xc8bda4, 0.75),
  dustDensity: l.dustDensity * 1.7,
  // …and it FALLS, which is the whole name of the mood and the one thing it
  // never did. Slow: ash is light and drifts down rather than dropping. And
  // it is DRY (`Look.wet`, inherited 0) — ash landing on a pool does not ring
  // it, it films it, which is what the tint below is.
  fall: 0.85,
  waterTint: 0x4a453c, waterMix: 0.5,
  saturation: Math.min(l.saturation, 0.45),
  gradeSlope: [1.02, 1, 0.99],
  gradeOffset: [-0.03, -0.03, -0.026],
  gradePower: [1.04, 1.04, 1.04],
})

/**
 * NEON. The one mood in the file that is not trying to frighten anybody.
 *
 * Magenta horizon, violet dome, and — the whole trick — dust tinted CYAN
 * against it. The mote field is the only part of the look that sits centimetres
 * from the camera, so making it the complementary colour is what turns a
 * purple picture into a picture with depth in it. Saturation at 1.35 is far
 * past anything else here and is the only place it belongs.
 */
const NEON = look({
  // MUCH darker overhead and underfoot than the first version, and that is the
  // whole correction. Neon is not a colour, it is saturated light AGAINST
  // dark — a tube only reads as neon because of the night around it. The first
  // pass painted the dome, the air and the ground the same magenta as the
  // light, and the result was not a neon world, it was a magenta one: a single
  // hue at a single value, which is a filter over the lens rather than a place.
  zenith: 0x07031a, sky: 0x1c0838, horizon: 0xd93a80, ground: 0x050311,
  cloudCover: 0.4, cloudTint: 0x6a2a9a, windSpeed: 1,
  elevation: 16, azimuth: 78, light: 0xff5fb0, keyI: 1.15, fillI: 0.5,
  // …and the other half: a CYAN shade side. Magenta and cyan are the pairing
  // the whole look rests on, and until now the only cyan in the mood was the
  // mote tint — a few hundred specks trying to carry a colour scheme on their
  // own. With the fill cool, every surface in the world is magenta where the
  // light lands and cyan where it does not, which is the thing that was
  // missing.
  fillTint: 0x2fd8ff, fillMix: 0.75,
  // Deep violet air, so the magenta reads as LIGHT rather than as a filter
  // over the lens — which is the failure this mood's own header names. Neon
  // had the thinnest fog in the file at 375 m; saturated light with nothing
  // to hang in is a palette rather than a place.
  fogTint: 0x2a1050, fogMix: 0.55,
  // The lake goes to near black, and that is the same argument as the dome
  // and the ground above: neon is saturated light AGAINST dark. A pool that
  // keeps its own colour is a pool that has turned pink; one that gives it up
  // is a black mirror with magenta lying on it, which is the image.
  waterTint: 0x0a0518, waterMix: 0.55,
  sunDisc: 0.9, moonDisc: 0.2, moonHuge: 0, stars: 0.6,
  // Thinner air, and much less glow. The plaza should be dark with pools of
  // colour in it; at 0.0055/0.6 it was a magenta fog that filled the frame and
  // swallowed the horde, so the two things neon needs — silhouettes and
  // contrast — were both gone.
  // AIR TO GLOW THROUGH. At 0.0032 / 0.003 this was the thinnest look in the
  // file — you could see 375 m — and a mood whose whole idea is saturated
  // light against darkness had nothing for that light to hang in. Doubling
  // the density and closing the aerial term to ~210 m is what turns the
  // magenta from a colour into a source.
  mistDensity: 0.0075, mistHeight: 4.5, mistAerial: 0.0054, shafts: 1.8,
  dustDim: 0x2a1050, dustLit: 0x66e6ff,
  // 1.35 clipped, and everything that clips lands on the same flat colour —
  // which is why a mood built ENTIRELY on colour looked like it had only one.
  saturation: 1.08, vignette: 0.3, localContrast: 0.4, grainScale: 0.8, exposure: 1,
  mistBanks: 0.45, mistGlow: 0.3, shaftDensity: 1.15, dustDensity: 0.8, godRays: 1, fogAnisotropy: 0.35,
  // Blue and green BOTH kept up in the shadows now, so the darks fall toward
  // cyan-teal instead of violet — the shade side of the grade agreeing with the
  // shade side of the light, rather than the two disagreeing about which
  // direction "cool" is.
  gradeSlope: [1.12, 0.98, 1.14], gradeOffset: [-0.04, -0.03, -0.012], gradePower: [1.06, 1.04, 1.0],
})

/**
 * BLACKOUT. The floor of what this engine can show and still be playable.
 *
 * `fillI` at 0.13 against the night's 0.22 is the whole mood: the
 * hemisphere fill is the floor of what is visible with NO lights, so cutting it
 * is what makes the truck's headlights stop being decoration and start being
 * the only way to see the road. `shafts` at 2.2 is the highest in the file for
 * the same reason — in air this thick a beam is an object.
 *
 * THE FIRST PASS WENT TOO FAR and it took looking at it to know: at 0.07 fill
 * over an almost-black horizon the frame was black. Not dark — BLACK, with no
 * horde, no warehouse and no horizon in it, and with the truck parked and its
 * lights off there was nothing to recover the picture with. A mood the player
 * can pick has to survive being picked with the engine off. So the floor came
 * up, and the horizon came up with it — a mood this dark needs a band, however
 * faint, or there is nothing for a silhouette to stage against and the darkness
 * stops being a place. It is still by a distance the darkest thing in the file.
 *
 * The vignette rests at 0.52, which is close enough to `VIG_MAX` (0.72) that a
 * bad wound and a pressing horde genuinely run out of frame. That is the
 * intended feeling and the reason this mood is a choice rather than the
 * default.
 */
const BLACKOUT = look({
  zenith: 0x04060f, sky: 0x080d1a, horizon: 0x141f30, ground: 0x030406,
  cloudCover: 0.85, cloudTint: 0x121a26, windSpeed: 0.5,
  elevation: 55, azimuth: -140, light: 0x7d93b2, keyI: 0.24, fillI: 0.13,
  sunDisc: 0, moonDisc: 0.3, moonHuge: 0, stars: 0.5,
  mistDensity: 0.022, mistHeight: 7, mistAerial: 0.013, shafts: 2.2,
  dustDim: 0x1a1f2a, dustLit: 0x5c6b80,
  saturation: 0.5, vignette: 0.52, localContrast: 0.45, grainScale: 1.5,
  // EXPOSURE IS THE MOOD'S REAL LEVER HERE. Lifting it rather than the lights
  // brings the EMISSIVES up with everything else — the exit signs, the truck's
  // headlights, a muzzle flash — so the only things you can see in a blackout
  // are the things that make their own light. No amount of `fillI` does that.
  exposure: 1.15,
  mistBanks: 0.7, mistGlow: 0.35, shaftDensity: 1.25, dustDensity: 0.7, godRays: 0.15, fogAnisotropy: 0.25,
  gradeOffset: [-0.055, -0.045, -0.015],
})

/**
 * GOLDEN HOUR. The reward mood — low warm sun, long shadows, dust lit like
 * pollen. Kept in the file precisely because everything else is a threat: a
 * horde game needs one look that means you are winning, or the dark ones stop
 * being a change of state.
 *
 * The sun sits at `MIN_ELEVATION` + 1, which is as low as the shadow box
 * allows; the long rake across the plaza is most of what this mood is.
 */
const GOLDEN_HOUR = look({
  zenith: 0x2f5a92, sky: 0x86a6cc, horizon: 0xf2b878, ground: 0x33291e,
  cloudCover: 0.35, cloudTint: 0xffd4a0, windSpeed: 0.8,
  elevation: 15, azimuth: 70, light: 0xffc077, keyI: 1.7, fillI: 0.8,
  sunDisc: 1, moonDisc: 0, moonHuge: 0, stars: 0,
  mistDensity: 0.0055, mistHeight: 3.6, mistAerial: 0.0032, shafts: 1.2,
  // Warm key, COLD shade. This is the image golden hour is famous for and
  // the mood was not getting it: the derived fill comes off a gold horizon,
  // so the light was warm and the shadows were warm and the picture was one
  // temperature. The haze goes cool with it and `mistGlow` still burns it
  // gold on the sunward side, which is the half that should be warm.
  fillTint: 0x4d74a8, fillMix: 0.45, fogTint: 0x9fb0c4, fogMix: 0.46,
  dustDim: 0x6a5a42, dustLit: 0xffe0b0,
  saturation: 1.05, vignette: 0.26, localContrast: 0.3, grainScale: 0.8,
  // The dust is the mood: low warm light through a heavy mote field is what
  // "golden hour" actually IS, and it is the one look where the field in front
  // of the lens matters more than anything in the sky.
  // …and the sunward glow comes DOWN with it. At 0.5 the fog was half
  // replaced by the key's own gold everywhere you looked toward the sun, so
  // the cool haze above never survived to be seen: the whole mid-ground was
  // one wall of it, which is the failure `mistGlow`'s own comment names —
  // "the one to pull down when a hot horizon starts eating silhouettes."
  mistGlow: 0.34, shaftDensity: 1, dustDensity: 1.6, godRays: 0.22, fogAnisotropy: 0.4,
  gradeSlope: [1.14, 1.02, 0.9], gradeOffset: [-0.03, -0.028, -0.012], gradePower: [1.06, 1.05, 1.02],
})

/**
 * DOWNPOUR — the first weather in this file that is made of water, and the
 * only look that rings a pool (`Look.wet`).
 *
 * It exists for two reasons and the second is the better one. The first: the
 * pools' rain rings were built in ADR 0105, fired on `Look.fall`, and the
 * only mood that has ever fallen is ASH — so the one thing in the game that
 * draws rain was drawing it in an ashstorm and nowhere else (ADR 0127). The
 * second: a horde game whose whole premise is a world you are stuck outside
 * in had six looks and no rain in any of them.
 *
 * What a downpour IS, as a look, and none of it is the sky: a rain sky is
 * boring — flat, low, one value — and the mood is carried entirely by the
 * AIR and the GROUND. So the cover is total, the key is cut to a rumour of
 * where the sun is, the fill comes UP (a thick deck scatters into every
 * shadow, the same true thing `ashen` says), saturation drops but not to
 * ash's deadness — wet grass is GREENER than dry grass, and that is the one
 * cheerful fact about rain — and the mote field falls hard and thin.
 *
 * `fallSize` is the field this mood forced into existence: on ash's coupling
 * a 3.2 m/s fall would draw every drop at seven times a dust mote and the
 * result reads as a blizzard. Rain is fast and small.
 */
const DOWNPOUR = look({
  // Flat and low, and DARKEST at the horizon rather than overhead: the deck
  // is the whole sky, and what you see at the edge of it is rain, not cloud.
  zenith: 0x4c5560, sky: 0x5a636d, horizon: 0x6b7178, ground: 0x1c2024,
  cloudCover: 0.95, cloudTint: 0x767d85, windSpeed: 1.6,
  elevation: 38, azimuth: -20, light: 0xc8d2dc, keyI: 0.8, fillI: 1.1,
  fillTint: 0x6a7c8e, fillMix: 0.3,
  // The disc stays OVER 0.5 even though a downpour has no disc to see: the
  // world reads `sunDisc > 0.5` as "it is day" (`terrain.look.day`), and at
  // 0.15 the meadow was lit as though it were night in the rain. A deck at
  // 0.95 cover swallows the disc itself.
  sunDisc: 0.55, moonDisc: 0, moonHuge: 0, stars: 0,
  // Thick, even and unlit: rain does not roll in banks and has nothing to
  // glow toward. Sight closes to ~130 m, between the night's 150 and
  // `blackout`'s 86.
  mistDensity: 0.0135, mistHeight: 5, mistAerial: 0.0086,
  mistBanks: 0.25, mistGlow: 0.1, shafts: 1.1, shaftDensity: 1.2,
  godRays: 0.06, fogAnisotropy: 0.2,
  // The air is water: hard, thin, and the only look in the file that rings
  // a pool.
  dustDim: 0x51606b, dustLit: 0x9fb4c2, dustDensity: 1.8,
  fall: 3.2, fallSize: 0.12, wet: 1,
  // Stirred, colder and greyer than a still pool — and the rings do the rest.
  waterTint: 0x2e3a3a, waterMix: 0.35,
  saturation: 0.72, vignette: 0.36, localContrast: 0.34, grainScale: 1.1, exposure: 0.99,
  // Almost no split: an overcast has no warm side to tell a story with, and
  // the night's cold-shadow grade over a grey day is just a blue cast.
  gradeSlope: [1.0, 1.0, 1.02], gradeOffset: [-0.03, -0.028, -0.022], gradePower: [1.05, 1.05, 1.03],
})

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

/**
 * Every mood there is, and the order the settings row offers them — so the
 * default sits first, the way `MODE_IDS` does one folder over.
 *
 * A new vibe is a `Look` literal and a line here. That is the whole recipe,
 * and it is the reason none of this is a branch anywhere else in the codebase.
 *
 * THE `id` IS THE NAME; THE `label` IS WHAT FITS. They differ, and the reason
 * is the control rather than taste: a `choice` row is painted as a SEGMENTED
 * STRIP (`content/ui/menu/shell.view.ts`) which divides its width evenly by
 * option count, so six options get ~7 characters each and anything longer is
 * clipped mid-word. The first pass shipped "Deadlight", "Golden Hour",
 * "Blood Moon" and "Blackout" and the menu read "Dea… Gold… Bloo… Blac…" — a
 * row of options nobody can identify, which is worse than a shorter word.
 *
 * The ids stay long and descriptive: they are the `?mood=` API and what the
 * ADR and the tests name.
 *
 * ── A NEW MOOD GOES ON THE END, whatever the reading order wants ──
 *
 * The settings row stores the player's choice as an INDEX into this array
 * (`readSettingIndex(MOOD_KEY, …)`), not as an id — so inserting one in the
 * middle silently re-points every saved setting in the world by one. `downpour`
 * belongs beside `ashfall` by subject and sits last by that rule; caught when
 * adding it turned a stored `bloodmoon` into a rainstorm.
 */
export const MOOD_IDS = ['deadlight', 'goldenhour', 'bloodmoon', 'ashfall', 'neon', 'blackout', 'downpour'] as const

export type MoodId = (typeof MOOD_IDS)[number]

/**
 * What a fresh tab looks like: the cycle, starting at the night the game
 * shipped with (`DAY_START_PHASE`). Chosen over pinning `NIGHT` because a
 * cycle that nobody ever sees turn is a system, not a feature — and because
 * the first stop it turns into is dawn, which is the one that sells it.
 */
export const DEFAULT_MOOD: MoodId = 'deadlight'

/**
 * THE DAY. Nine stops, weighted toward the dark half — five of them are night
 * or its edges, because that is where this game is played and a stop is where
 * the blend SLOWS DOWN.
 *
 * Named separately from the registry below because `ashfall` derives from it,
 * and an object literal cannot reference itself while it is being built.
 */
const DEADLIGHT: Mood = {
  id: 'deadlight',
  label: 'Cycle',
  period: DAY_SECONDS,
  fade: MOOD_FADE,
  stops: [
    { at: 0, look: MIDNIGHT },
    { at: 0.12, look: NIGHT },
    { at: 0.22, look: LATE_NIGHT },
    { at: 0.28, look: DAWN },
    { at: 0.35, look: MORNING },
    { at: 0.5, look: NOON },
    { at: 0.66, look: AFTERNOON },
    { at: 0.75, look: DUSK },
    { at: 0.82, look: NIGHTFALL },
  ],
}

const still = (id: MoodId, label: string, l: Look, fade = MOOD_FADE): Mood => ({
  id,
  label,
  period: 0,
  fade,
  stops: [{ at: 0, look: l }],
})

export const MOODS: Record<MoodId, Mood> = {
  deadlight: DEADLIGHT,
  goldenhour: still('goldenhour', 'Golden', GOLDEN_HOUR, 6),
  // Fast, and the only mood that is: a blood moon should land like something
  // happening TO you. Everything else in the file eases.
  bloodmoon: still('bloodmoon', 'Blood', BLOOD_MOON, 2),
  // The day, ashen — see `ashen` above. Slow, because weather settles.
  ashfall: variant(DEADLIGHT, { id: 'ashfall', label: 'Ashfall', fade: 9 }, ashen),
  neon: still('neon', 'Neon', NEON, 3),
  blackout: still('blackout', 'Pitch', BLACKOUT, 5),
  // Weather arrives before it lands: a downpour you can see coming. LAST by
  // the rule above, not by subject — it belongs beside `ashfall`.
  downpour: still('downpour', 'Rain', DOWNPOUR, 7),
}

/** The labels the settings row draws, in `MOOD_IDS` order. */
export const MOOD_LABELS: readonly string[] = MOOD_IDS.map((id) => MOODS[id].label)

export const isMoodId = (v: string): v is MoodId => (MOOD_IDS as readonly string[]).includes(v)

/** Exported for the test that pins this row against the modules it came from
 *  — see the note on `NIGHT`. */
export const SHIPPED_NIGHT: Look = NIGHT

// ---------------------------------------------------------------------------
// The time-of-day row
// ---------------------------------------------------------------------------

/**
 * Pinning the clock, as a named choice rather than a slider.
 *
 * A slider would be the obvious control and it is the wrong one: the value of
 * this row is comparing two moods AT THE SAME HOUR, and a slider makes that a
 * thing you have to get right twice by hand. Named stops make it exact.
 *
 * `Live` is index 0 and means "let the clock run"; everything after it is a
 * phase the clock is held at. A STILL mood ignores all of it, which is why the
 * row does not disappear when one is picked — a row that comes and goes is
 * worse than a row that is sometimes inert.
 *
 * It is `Live` rather than `Cycle` only to keep it out of the Mood row's way:
 * the cycling mood's own label is `Cycle`, and two rows both saying it would
 * read as one setting spelled twice.
 */
export const TOD_LABELS = ['Live', 'Dawn', 'Noon', 'Dusk', 'Night'] as const

/**
 * Parallel to `TOD_LABELS` past index 0, whose entry is unused — `Live` is the
 * absence of a pin, not a phase. Kept the same length so the two are indexed by
 * one number and cannot slip apart, and NEGATIVE at index 0 so a caller that
 * forgets the special case fails visibly instead of quietly pinning midnight.
 *
 * FIVE, not the eight this started as. The extra three were `Midnight`,
 * `Late Night`, `Morning` and `Nightfall` — real stops in the table, and the
 * wrong thing to spend a segmented strip's width on: at eight options every
 * label clipped, and the fine-grained hours are exactly what `?tod=` covers
 * better anyway, since it can also land BETWEEN them. The row keeps the four a
 * player would actually ask for.
 *
 * `Night` is `DAY_START_PHASE` rather than a fresh number: it is the shipped
 * night, the frame the game boots at, and one definition beats two that agree
 * until they do not.
 */
export const TOD_PHASES = [-1, 0.28, 0.5, 0.75, DAY_START_PHASE] as const

export const TOD_CYCLE_INDEX = 0

// ---------------------------------------------------------------------------
// Where the choice is remembered, and how it is overridden
// ---------------------------------------------------------------------------

/** Settings keys. Bare names; the framework's `writeSetting` adds the
 *  `schizo.setting.` namespace, exactly as the graphics preset's key works. */
export const MOOD_KEY = 'mood'
export const TOD_KEY = 'mood.tod'

/**
 * URL overrides, in the spirit of `?gfx` and `?horde`: `?mood=bloodmoon` and
 * `?tod=0.28` (a raw phase, so a sweep can land anywhere rather than only on a
 * named stop). Both WIN over the remembered setting and are written through to
 * it, for the reason `bootQuality` gives — an override the sidebar immediately
 * contradicts is no override at all.
 *
 * `?tod` is the authoring tool this whole file needs: tuning a stop means
 * standing in it, and standing in it means not waiting ten minutes for it to
 * come round.
 */
export const MOOD_PARAM = 'mood'
export const TOD_PARAM = 'tod'

// ---------------------------------------------------------------------------
// What the waves ask for (ADR 0072)
// ---------------------------------------------------------------------------

/** Where `content/creatures/waves.ts` actually changes the fight: wave 5 is
 *  the first tank and the first tiny, wave 10 the first super. The sky turns
 *  on those, so it is telling the truth about the wave behind it. */
export const WAVE_MILESTONE = 5
export const WAVE_BLOOD_FROM = 10

/**
 * Which mood a wave asks for, or `null` for "the world the player chose".
 *
 * The escalation reads as a sentence, and each mood's own `fade` is doing
 * half the work: the air goes bad when the heavy bodies arrive (`ashfall`
 * takes 9 s to settle — a creep that is still arriving after the wave starts,
 * deliberately), and the sky turns when the supers do (`bloodmoon`, 2 s, and
 * that one is meant to land ON you).
 *
 * Returning `null` on the four waves between is the load-bearing half: a
 * trough is what makes a peak legible.
 *
 * Total over the number line so a caller never has to pre-check — a missing
 * Director reads as wave 0.
 */
export function waveMood(wave: number): MoodId | null {
  if (!Number.isFinite(wave) || wave < WAVE_MILESTONE) return null
  if (Math.floor(wave) % WAVE_MILESTONE !== 0) return null
  return wave >= WAVE_BLOOD_FROM ? 'bloodmoon' : 'ashfall'
}

/**
 * THE DECISION, as a pure function, because it is the part most likely to
 * regress and the part a scene cannot test.
 *
 * `prev` is the last `pauseCd` seen, or null for "never looked". The paint
 * happens on the breather's RISING edge: the Director bumps `wave` at the
 * clear and then holds the pause, so through it `wave` already names the wave
 * that is COMING — the telegraph window, sitting ready-made in the sim.
 *
 * FIRST SIGHT ONLY SEEDS, and that is not defensiveness. A match hands a
 * client the Director's state frozen at whatever was true when they joined
 * (ADR 0036); arrive mid-breather and a cold `prev` of 0 would read as an
 * edge and paint a frozen wave's sky permanently.
 *
 * That covers the JOIN. It does not cover a mid-session `importState` resync,
 * which can swap a frozen `pauseCd` from 0 to mid-breather in one step and
 * look exactly like an edge; the sky would then stick, because the frozen
 * state never falls back to 0 to revert it. Multiplayer is parked
 * (ADR 0053), and the real fix is the hub-driven script-state lane ADR 0036
 * names as follow-up — a render-side heuristic cannot tell a resync from a
 * breather without one.
 *
 * `pinned` is answered here rather than by the caller so the function is
 * total: the settings row nulls the active wave mood as well, so in practice
 * this branch is belt to that braces.
 *
 * Returns `undefined` for "leave the sky alone", which is every frame but the
 * handful that are edges.
 */
export function waveSky(
  prev: number | null,
  pause: number,
  wave: number,
  pinned: boolean,
): MoodId | null | undefined {
  if (prev === null) return undefined
  if (!(pause > 0 && prev === 0)) return undefined
  // A pinned mood is the player saying what their world looks like; a wave is
  // not entitled to argue, so the answer is "give it back", not "leave it".
  return pinned ? null : waveMood(wave)
}
