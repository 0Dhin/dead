/**
 * COLD LIGHT — dead's UI design tokens. THE single source of truth for the
 * look (ADR 0017).
 *
 * Bone-white marks on angled glass. No hue anywhere in the chrome, and that
 * is not restraint for its own sake: `content/world/post.view.ts` runs a
 * `selectiveSaturation` that drains the world and deliberately SPARES red, so
 * the only saturated thing on screen is the thing trying to kill you. A UI
 * accent would compete with the one signal the renderer works hardest to
 * protect. With the UI achromatic, red keeps meaning exactly one thing.
 *
 * `THREAT` below is the single exception and it proves the rule: it is used
 * only where the UI REPORTS threat (the damage vignette, the hit-direction
 * tick), which is the same job the world gives it. Nothing else in this file
 * carries chroma, and `site/test/ui-tokens.test.ts` fails if that stops being
 * true.
 *
 * A pleasant side effect worth stating, because it is normally expensive:
 * a UI with no hue is colourblind-safe by construction. No state anywhere is
 * distinguished by colour, so there is nothing to fail.
 */

import type { GlassSpec } from '@schizo/ui'

// --- Ink. Three tiers, and they are SOLID TINTS rather than alpha ---------
//
// This is the most transferable lesson from the ancestor's console. Alpha
// works in DOM, where a translucent glyph composites once against a known
// background. Here every mark composites against a tone-mapped frame that is
// whatever the world happens to be, so a 0.30-alpha label lands at one
// contrast over the void, another over the mist, and another over a headlight
// cone — and the tier that suffers most is the LABEL tier, which is every
// instrument name on screen. A solid tint says the same thing about hierarchy
// and says it the same way everywhere.
//
// **Alpha means coverage and nothing else.** If you find yourself reaching for
// a fourth tier, reach for a weight or a size instead.
//
// Both quiet tiers are biased BRIGHT rather than sitting midway between ink
// and ground. With no halo and nothing painted behind the marks there is no
// single tint that reads on a dark backdrop and a bright one, so the tie is
// broken by where the game actually is — which is a night, nearly always. The
// cost lands on the case to check by looking: pale ink inside a headlight cone.

/** Values, live rows, the focused thing. */
export const INK = '#f2f6f8'
/** Labels, units, available-but-not-selected. */
export const INK_DIM = '#a8b6bd'
/** Inactive, disabled, empty-state scaffolding. */
export const INK_FAINT = '#6f7d84'

/** The night, for anything the UI has to paint its own ground with. Blue-black
 *  rather than grey-black, agreeing with the grade's split tone — grey darks
 *  are what make a night scene read as underexposed daylight. */
export const GROUND = '#080c11'
/** One step up: the recessed rail behind grouped data. The ONLY elevation
 *  step there is. A second one would be a panel, and panels are what this
 *  design is not. */
export const RAIL = '#101820'

/** Threat, and threat only — the damage vignette and the hit tick. Never
 *  chrome, never a selection, never an accent. See the header. */
export const THREAT = '#ff4a3a'

// --- Glass. The surface the marks sit on (ADR 0122) ------------------------
//
// For its first months this interface was marks on an INVISIBLE surface — no
// body, no rim — and every attempt to make its curve read harder failed the
// same way, because the only cue the glass had for being curved was the
// distortion of its own type (ADR 0017's addenda). The material is the cue
// that was missing: a body of the night at low coverage that thickens toward
// the rim, and a highlight in the ink colour where the surface turns toward
// the light. Both are the two colours this file already has — the glass adds
// no hue, and `ui-tokens.test.ts` holds it to GROUND and INK exactly.
//
// Coverages are deliberately low. The point of a body is that the panel has
// an EXTENT — a margin becomes a bezel — not that the world goes away behind
// it; the world showing through is what a display strapped to a person does.

/** The menu and the title's list: read standing still, so the fullest body. */
export const GLASS: GlassSpec = {
  tint: 0x080c11,
  body: 0.22,
  edge: 0.26,
  rim: 0xf2f6f8,
  rimStrength: 0.4,
  sweep: 0.55,
}
/** The combat readouts and the corner mark: caught at the edge of vision, so
 *  the same glass at roughly half strength — enough that a label survives a
 *  bright sky behind it, no sweep (they are always there). */
export const GLASS_HUD: GlassSpec = {
  tint: 0x080c11,
  body: 0.12,
  edge: 0.16,
  rim: 0xf2f6f8,
  rimStrength: 0.26,
  sweep: 0,
}

/**
 * The reticle's under-stroke — GROUND at partial coverage, drawn one pixel
 * proud beneath the centre marks (dot, brackets, hitmarker, hit tick) and
 * NOWHERE else.
 *
 * A deliberate exception to "no halo, nothing painted behind the marks" (the
 * ink note above), and it exists because the reticle is the one mark whose
 * worst backdrop is guaranteed: the muzzle flash blooms at screen centre on
 * exactly the frame the reticle is being read. Every other mark may pick its
 * moment; the reticle cannot. (ADR 0071.)
 *
 * 0.6 rather than 1.0 because a solid ground makes the mark read as a sticker
 * sitting on the picture; at partial coverage it reads as the night under it.
 */
export const CONTOUR = 'rgba(8, 12, 17, 0.6)'

/**
 * The in-world target brackets' ink, handed to the kit through
 * `SchizoAppOptions.cursorBrackets` (ADR 0071 — see that seam for why the
 * kit's own default is hued).
 *
 * One ink for every prospective state, because the reticle already carries
 * the state (spread, stroke, and the verb) — the bracket only has to say
 * WHICH object. `holding` steps to full white: an active grip is the one
 * relationship worth a brighter mark. NUMBERS, not CSS strings — three.js
 * materials take hex.
 */
export const BRACKETS = {
  beam: 0xf2f6f8,
  carry: 0xf2f6f8,
  equip: 0xf2f6f8,
  wear: 0xf2f6f8,
  board: 0xf2f6f8,
  interact: 0xf2f6f8,
  holding: 0xffffff,
} as const

// --- Rules. Rank is carried by WEIGHT of line, not by ornament ------------
//
// This replaces the corner ticks an earlier draft had. A tick is decoration
// sitting beside the hierarchy; a rule whose thickness encodes its level IS
// the hierarchy, and a label sitting directly under its rule is the
// technical-drawing device the whole language leans on.

/**
 * The unfilled half of a proportional bar — a slider's track, a scrollbar's
 * channel.
 *
 * ONE value, because they are the same idiom: a bar whose filled fraction
 * means something. A reader who has learned the slider should recognise the
 * scrollbar without being told. It was a hand-typed `rgba(…, 0.10)` inside the
 * slider's paint, one hundredth away from `RULE.row` and belonging to neither.
 */
export const TRACK = 'rgba(242, 246, 248, 0.09)'

export const RULE = {
  /** Section. The heaviest mark on any surface. */
  section: { color: 'rgba(242, 246, 248, 0.55)', width: 2 },
  /** Group inside a section. */
  group: { color: 'rgba(242, 246, 248, 0.22)', width: 1 },
  /** Row inside a group. Barely there on purpose — it separates, it does not
   *  divide. */
  row: { color: 'rgba(242, 246, 248, 0.09)', width: 1 },
} as const

// --- Type ----------------------------------------------------------------
//
// TWO families, and which one a thing uses carries meaning. The grotesque is
// the VOICE (titles, labels, names); mono is for DATA (numerals, identifiers,
// anything that sits in a column and wants to line up). Reserving mono for
// numbers both looks deliberate and does real work — tabular figures stop a
// readout jittering as its value changes.
//
// Neither is a web font, and that is a requirement rather than a shortcut:
// there is nothing to download, nothing to block the first frame on, and
// nothing to fail when the tab is offline.

// Exported because the STUDIO reads them (ADR 0055). Its stylesheet is a
// pinned copy of this file's values, so the dev tools and the game share one
// definition of the look rather than two that drift.
export const FONT_UI =
  '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, "Helvetica Neue", Arial, sans-serif'
export const FONT_MONO =
  'ui-monospace, "SF Mono", "JetBrains Mono", "Cascadia Mono", "Roboto Mono", Menlo, Consolas, monospace'

/**
 * The scale, in panel CSS pixels. Roughly 1.3× between neighbours, which is
 * wide enough that SIZE ALONE reads as a level.
 *
 * It is deliberately larger than a DOM HUD's, and that is the real cost of
 * drawing on geometry rather than in the document. The ancestor shipped a 9px
 * tracked micro-cap and it survived neither the shallow read angle at a
 * panel's outer thirds nor being sampled through a render target — it was the
 * single biggest reason that console read as hard to work with. Starting
 * raised is cheaper than rediscovering it once twenty panels exist.
 *
 * The first draft of this scale ran 11/14/14/16/28; three of those steps sat
 * within two pixels of each other, so size could not carry rank and every
 * level landed on the same one.
 */
export const TYPE = {
  /** Instrument labels: HEALTH, MAG, GRAPHICS. Uppercase, tracked, never a
   *  sentence, and never used above this size — past ~14px tracked caps stop
   *  reading as technical and start reading as stretched. */
  label: 11,
  /** Live values — mono, tabular. */
  value: 13,
  /** Names and identifiers — the voice, at reading size. */
  name: 16,
  /** Tab titles, section heads. */
  title: 22,
  /** The one numeral big enough to read without looking for it: the magazine
   *  count. */
  hero: 40,
  /**
   * The wordmark, and nothing else. It stands alone on an empty frame with
   * the world behind it (ADR 0119), which is the one place the tracked-caps
   * ceiling does not apply: `label`'s "never above ~14px" is about a label
   * reading as technical, and a mark is not asked to read as anything but
   * itself. Light rather than strong, because at this size a heavy face is a
   * poster and the boot screen already set the voice at weight 300.
   */
  display: 84,
} as const

/**
 * Weight is the other half of hierarchy and the cheapest — it separates levels
 * without spending size, which matters on a surface this dense.
 *
 * The jump to 700 (rather than the 600 an earlier draft had) is deliberate:
 * at 11px, through a render target, 500 and 600 are the same glyph.
 */
export const WEIGHT = { light: 300, normal: 400, medium: 500, strong: 700 } as const

/** Tracking, in ems. Wide is for SMALL uppercase only. Canvas has no
 *  letter-spacing property worth relying on, so `@schizo/ui`'s text painter
 *  spaces tracked runs per glyph and this is the scale it uses. */
export const TRACKING = 0.16
/** The wordmark's tracking — the boot screen's `.38em`, which is the same
 *  mark drawn in the document before any script has run. One number, or the
 *  in-scene mark that replaces it on the first frame reads as a different
 *  word. */
export const TRACKING_DISPLAY = 0.38

// --- Space. The PRIMARY hierarchy lever ----------------------------------
//
// Tight inside a group, generous between them. Grouping by proximity is what
// lets every other lever stay quiet, and it is the one that most separates
// this from a dense readout that happens to use nice type.

export const SPACE = {
  /** Between a label and its value. */
  s1: 4,
  /** Between rows in a group. */
  s2: 8,
  /** Between groups. */
  s3: 16,
  /** Between sections. */
  s4: 40,
  /** Frame margins. */
  s5: 64,
} as const

/** Square. A radius would be the first thing that made this look like a web
 *  page rather than an instrument. */
export const RADIUS = 0

// --- Composed helpers ----------------------------------------------------
//
// Every painter asks for a font string, and building it by hand at each call
// site is how a scale drifts. Ask here.

export type TypeRole = keyof typeof TYPE
export type WeightRole = keyof typeof WEIGHT

/** A CSS font shorthand for a role. `mono` picks the data family — use it for
 *  anything that is a number. */
export function font(role: TypeRole, weight: WeightRole = 'normal', mono = false): string {
  return `${WEIGHT[weight]} ${TYPE[role]}px ${mono ? FONT_MONO : FONT_UI}`
}

/**
 * The four states, as an ink + weight pair. Centralised because the whole
 * point of an achromatic UI is that state lives in these two properties, so a
 * call site that picks its own is a call site that invents a fifth state.
 *
 * `focused` is distinct from `selected` on purpose: a pad or keyboard user
 * needs to see BOTH at once — which row the cursor is on, and which value is
 * currently in force. The outline is drawn by the caller; this is the text
 * half of it.
 */
export const STATE = {
  selected: { ink: INK, weight: 'strong' as WeightRole },
  focused: { ink: INK, weight: 'medium' as WeightRole },
  available: { ink: INK_DIM, weight: 'medium' as WeightRole },
  inactive: { ink: INK_FAINT, weight: 'normal' as WeightRole },
} as const

export type StateName = keyof typeof STATE
