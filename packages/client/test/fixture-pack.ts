import { Registry } from '@schizo/engine'
import { STOCK_MOVES } from '../src/render/rig/stock-moves'
import { registerAll } from '../../engine/test/fixtures'
import { views } from '../../engine/test/fixtures/views'
import { deagle } from '../../body/test/fixtures/weapons/deagle'
import { rifle } from '../../body/test/fixtures/weapons/rifle'

/**
 * The FROZEN content pack the goldens stage against.
 *
 * This used to be a lazy default inside `buildStage`, which is how the stage —
 * shared with the studio — ended up importing two other packages' `test/`
 * directories. It belongs here instead: a golden suite is exactly the place
 * that should reach for frozen fixtures, and everything else was already
 * passing its own pack.
 *
 * Frozen is the point. The pawn package stages the LIVE pawn against these
 * same scenarios and `golden-parity` compares the two; if this pack drifted
 * with the shipping pawn, that comparison would be vacuous.
 */
let cached: Registry | null = null
export const fixtureRegistry = (): Registry => {
  if (!cached) {
    cached = new Registry()
    registerAll(cached)
    cached.register('deagle', deagle)
    cached.register('rifle', rifle)
  }
  return cached
}

/**
 * The fixture pawn can do the stock traversal, DECLARED here rather than
 * assumed by the driver (ADR 0005 — the driver's default is no moves).
 *
 * It is declared in this file, and not in the fixture's own view, because the
 * fixture lives under `packages/engine/test/` and its only edge to the client
 * package is deliberately TYPE-ONLY. Moves are values, and dragging a runtime
 * client import (and three, transitively) into an engine test fixture to state
 * something the client layer already knows is the wrong trade. The pack is
 * assembled here, where the client is already in scope.
 */
export const fixturePack = (): { registry: Registry; views: typeof views } => ({
  registry: fixtureRegistry(),
  views: {
    ...views,
    player: { ...views.player, rig: { ...views.player.rig!, moves: STOCK_MOVES } },
  },
})
