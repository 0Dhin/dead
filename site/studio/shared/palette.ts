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
