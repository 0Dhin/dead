import { qIdent, type SpawnSubmitter } from '@schizo/engine'

/**
 * SURVIVAL — the shipped game: escalating waves paced by the Director
 * (ADR 0036). The default mode, and the only one a match runs.
 *
 * It spawns one bodyless entity and no creatures. Every zombie arrives from
 * the Director's wave queue, which is what keeps the round counter, the clear
 * condition and the census agreeing with each other.
 */
export function seedSurvival(s: SpawnSubmitter, total: number): void {
  // `total` is the population CEILING here, not a quota — L4D's
  // `z_common_limit`. The wave's own quota decides how many spawn, so a big
  // number raises a limit early waves never reach and looks, correctly, like
  // nothing happened. `sandbox` is the mode where the number is the number.
  s.spawn('director', [0, 0, 0], qIdent(), 0, { target: total })
}
