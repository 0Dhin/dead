import { INK, INK_DIM, INK_FAINT, THREAT } from '../../../content/ui/tokens.view'

/**
 * The studio's 3D PREVIEW palette — the colours of things drawn in the scene
 * rather than in the chrome (ADR 0055).
 *
 * This file exists because the first pass of ADR 0055 missed an entire domain.
 * `theme.css` was pinned to the tokens and a test forbade colour literals
 * elsewhere — but the test matched `#rrggbb` and `rgba()`, and three.js takes
 * `0xRRGGBB`. So the skeleton and the doll went on carrying the amber accent
 * (`0xe8b563`) the ADR had just declared dead, and the over-limit tint went on
 * being `0xd4553f` — a DIFFERENT red from `THREAT`, which is the exact defect
 * the same commit had removed from the readout caption sitting beside it. Two
 * reds for one meaning, on one screen, in one tool.
 *
 * Unlike `theme.css` these values are IMPORTED, not copied. TypeScript can
 * reach `content/ui/tokens.view.ts` where CSS cannot, so the 3D lane is the
 * one part of the studio whose palette needs no pinning test — it cannot drift
 * because there is nothing to keep in step.
 *
 * **Why the preview is achromatic.** The alternative was to carve scene
 * geometry out of the chroma rule, on the argument that a thing being looked
 * at is not interface. That is defensible, and it is not what the tool wants:
 * the whole job of the over-limit tint is to be the one mark that catches your
 * eye, and it cannot do that from inside a body already wearing two accents.
 * With the figure in ink tiers, the one fault colour is the only chroma in the
 * frame — which is precisely the argument `tokens.view.ts` makes for the game.
 *
 * The three tiers also carry more than the old amber/blue pair did. Rank is
 * what separates them now: the centre line reads as primary because it is the
 * thing you orient by, the limbs sit back a step, and the leaf markers sit
 * back another.
 */

/**
 * THE ROOM the preview stands in — the studio's own colours, not the game's.
 *
 * These are NOT token-derived, and that is the honest answer rather than a gap:
 * `tokens.view.ts` defines the ink a UI is drawn with, and it has no opinion
 * about how warm a key light is or how a backdrop falls off, because the game's
 * world answers those from a mood table instead (ADR 0054). A viewport is a
 * third thing — a room built to show one character clearly — so its values are
 * stated here, with reasons, in the one file the studio keeps scene colour in.
 *
 * They are all achromatic or near it, which is the rule that does carry over:
 * the character's own colour must be the only colour in the frame, or a pose
 * cannot be judged on it.
 */
export const STAGE = {
  /** Dome top — where a photographer's sweep falls away to nothing. */
  zenith: 0x11161b,
  /** Mid-dome, between the bright band and that fall-off. */
  sky: 0x1e262e,
  /**
   * The band the figure is read against, and the fog colour with it.
   *
   * Light enough to silhouette a dark limb, dark enough not to glare beside
   * the near-white doll. Both jobs matter: `weapon-hold.md`'s acceptance test
   * opens on silhouette, and this is what a silhouette is read against.
   */
  horizon: 0x39434d,
  /** The floor directly under the subject, before it gives way to `horizon`. */
  floor: 0x2b333b,
  /** KEY. Barely warm — enough that the lit side reads as lit rather than as
   *  brighter, which is what makes a cube-armed figure read as a body. */
  key: 0xfff4e6,
  /** FILL. Cool and weak: it keeps the shadow side legible without flattening
   *  the form the key just built. */
  fill: 0x9fb4c4,
  /** RIM. The light a stock environment never has, and the one that separates
   *  the body from the backdrop. Coolest of the three so the edge it draws
   *  reads as an edge rather than as more key. */
  rim: 0xdce8f0,
} as const

/**
 * THE BENCH's room — lighter, because a bench and a scene are different jobs.
 *
 * `STAGE` is a night, which is right for the anim and clip tools: they show a
 * character wearing the game's own colours, in something like the world it
 * lives in. The model bench shows an OBJECT, and the objects here are mostly
 * black. The rifle is `BLACK`, `BLACK_DEEP` and `STEEL_DARK` over nineteen
 * prims; on a night backdrop it reads as one unlit slab and every edge that
 * makes it a rifle is gone.
 *
 * So this is a photographer's grey sweep instead — the same reason a studio
 * shoots a black lens on light grey rather than on black. Still achromatic, so
 * the subject's own colour is still the only colour in frame.
 */
export const BENCH = {
  zenith: 0x2b333c,
  sky: 0x3c4650,
  /** The sweep's bright band — light enough to silhouette a black barrel. */
  horizon: 0x77828d,
  /** The table. A shade under the sweep so the subject sits ON something. */
  floor: 0x545e68,
} as const

/** `#rrggbb` → the `0xRRGGBB` three.js materials want. */
const hex = (css: string): number => Number.parseInt(css.slice(1), 16)

export const PREVIEW = {
  /** The centre line — hips, spine, chest, neck, head. The thing a reader
   *  orients by, so it takes the brightest tier. */
  primary: hex(INK),
  /** Limbs. A step back: they are what the centre line is read against. */
  secondary: hex(INK_DIM),
  /** Extremities and leaf markers — a hand, a toe, an eye. Present, not read. */
  tertiary: hex(INK_FAINT),
  /** A joint commanded outside its anatomical cone. THE one chroma in the
   *  scene, and the same `THREAT` the readout caption beside it uses. */
  fault: hex(THREAT),
} as const
