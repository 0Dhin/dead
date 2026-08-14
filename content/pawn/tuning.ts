import { DEFAULT_PAWN_TUNING, type PawnTuning } from '@schizo/body'

/**
 * Movement feel — YOURS. This world runs the stock tuning unchanged (the
 * relocated feel tests pin the stock numbers); a real world edits values
 * here directly: `{ ...DEFAULT_PAWN_TUNING, RUN_SPEED: 9 }` or a full
 * copied table (create-schizo ships the whole commented table to own).
 */
export const PAWN_TUNING: PawnTuning = {
  ...DEFAULT_PAWN_TUNING,
  // THIS game's combat contract: precision is the premium verb — a headshot
  // kills outright, whatever the round (site/test/hit.test.ts pins it).
  HEADSHOT_LETHAL: true,
}
