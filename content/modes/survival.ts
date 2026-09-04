import { qIdent, type SpawnSubmitter } from '@schizo/engine'
import type { Shell } from '../world/layout'

/**
 * SURVIVAL — the shipped game: escalating waves paced by the Director
 * (ADR 0036). The default mode, and the only one a match runs.
 *
 * It spawns one bodyless entity and no creatures. Every zombie arrives from
 * the Director's wave queue, which is what keeps the round counter, the clear
 * condition and the census agreeing with each other.
 */
// `groundAt` and `reach` are the mode contract's last two arguments and are
// both unused here: survival places no body itself — the Director asks
// `ctx.groundAt` per spawn, and its bodies arrive in a band around a PLAYER,
// so where the map ends is not a number this mode ever needs.
export function seedSurvival(s: SpawnSubmitter, total: number, shells: readonly Shell[] = []): void {
  // `total` is the population CEILING here, not a quota — L4D's
  // `z_common_limit`. The wave's own quota decides how many spawn, so a big
  // number raises a limit early waves never reach and looks, correctly, like
  // nothing happened. `sandbox` is the mode where the number is the number.
  // `shells` rides the spawn params, which is how a director learns where the
  // buildings are without ever importing the world: params are replicated with
  // the op, so every replica's director refuses the same ground. It used to
  // carry its own hand-typed copy of the warehouse and office boxes, with the
  // comment "duplicated from world.ts on purpose" — true, and only because
  // there was nothing to be handed. See `content/world/layout.ts`.
  s.spawn('director', [0, 0, 0], qIdent(), 0, { target: total, shells })
}
