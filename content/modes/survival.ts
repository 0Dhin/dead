import { qIdent, type SpawnSubmitter } from '@schizo/engine'

/**
 * SURVIVAL — the shipped game: endless escalating waves, paced by the Director
 * (ADR 0036). The default mode, and the only one a match runs.
 *
 * It spawns ONE bodyless entity and no creatures at all. Every zombie in the
 * world arrives from the Director's wave queue, which is what lets the round
 * counter, the clear condition and the census agree with each other — see
 * `content/creatures/director/entity.ts`.
 */
export function seedSurvival(s: SpawnSubmitter, total: number): void {
  // `total` is the POPULATION CEILING here, not a quota — L4D's
  // `z_common_limit`. The wave's own quota (`content/creatures/waves.ts`)
  // decides how many spawn; this only stops the total alive climbing past the
  // tick budget on a wave bigger than it. So `?horde=300` raises a ceiling
  // that wave 1's twelve bodies never reach, which is exactly what it looks
  // like from the outside: nothing happens. `sandbox` is the mode where the
  // number is the number.
  s.spawn('director', [0, 0, 0], qIdent(), 0, { target: total })
}
