/**
 * @schizo/stage — the offline scenario harness.
 *
 * A real `SimWorld` with the real `RigRenderer`, driven by a scripted input
 * timeline and scrubbed by reset-and-replay. Two very different consumers
 * share it, which is the whole reason it is a package:
 *
 *   - the GOLDEN tests, which sample bone transforms at fixed ticks and
 *     compare byte-exact digests;
 *   - the STUDIO, which renders the same frames to a canvas so a human can
 *     look at them.
 *
 * That pairing is the point. A scenario a human watched is a scenario the
 * goldens pin, and vice versa — there is no second, divergent "preview" path
 * that could drift from what ships.
 *
 * It lived in `packages/client/test/` until 2026-08-09, which made the studio
 * a tool that imports another package's test directory. Promoting it also
 * forced the fixture coupling out: `buildStage` now REQUIRES its registry and
 * views instead of defaulting to the engine's test fixtures, so the harness
 * no longer decides what world it is staging. Callers do.
 */
export { buildStage, type Stage, type StageOpts } from './stage'
export { SCENARIOS, type Scenario, type StageProp } from './scenarios'
