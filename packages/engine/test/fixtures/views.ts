import type { Views } from '@schizo/client/def'
import { playerView } from './player/view'
import { truckView } from './vehicles/truck'

/**
 * FROZEN fixture views (M1 sim/view split), keyed by registry name — the
 * render half of the frozen content. The engine mechanism tests never load
 * this module (the sim-manifest analog is ./index.ts); the M2 client golden
 * tests do. Data is byte-for-byte fy's.
 *
 * The `@schizo/client/def` import is TYPE-ONLY and the reason for the
 * engine's `@schizo/client` devDependency — a declared test-fixture edge,
 * not a runtime dep (engine src never imports client).
 */
export const views: Views = {
  player: playerView,
  truck: truckView,
  crate: { paletteHints: { params: { size: 0.7 } } },
  ball: { paletteHints: {} },
  drum: { paletteHints: {} },
  plank: { paletteHints: {} },
  // Explicit windmill footprint — auto-derive ignores the blades' geomRot.
  windmill: { paletteHints: { size: [3.5, 8.2, 3.2], lift: 0 } },
  seesaw: { paletteHints: {} },
}
