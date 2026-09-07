/**
 * THE STATIONS — five places to stand, so a performance number can be
 * compared with another one.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────────
 *
 * `content/world/quality.view.ts` carries a ⚠ that has been true for weeks:
 * the tier ladder is ordered by costs measured in a field that was deleted,
 * in a ring the world no longer has. That is what happens to a sweep taken
 * "standing at spawn" — the world moves and the number quietly stops meaning
 * anything, with nothing to say so.
 *
 * A station is a place with a NAME. Two readings at `meadow` are comparable;
 * two readings "in the game" are not, and the difference is entirely whether
 * the second person can stand where the first one stood.
 *
 * ── WHY THESE FIVE ───────────────────────────────────────────────────────
 *
 * Each one is dominated by a different cost, because a single number over an
 * average frame hides exactly the thing a sweep is looking for:
 *
 *  · `spawn`   — the opening frame every player sees, on the platform deck.
 *                The one a regression is most likely to be REPORTED from.
 *  · `meadow`  — open ground at eye height: the grass compute and the
 *                terrain's fragment shader, with almost nothing else in view.
 *  · `pool`    — the water's fragment graph, its reflections and the
 *                framebuffer copy, filling a large part of the screen.
 *  · `wood`    — the scatter: several hundred grown trees and rocks, which is
 *                the draw-call and shadow-pass station.
 *  · `plaza`   — looking down over the built geometry from the warehouse
 *                roof, which is the closest thing to "all of it at once" and
 *                the widest depth range the shadow box ever sees.
 *
 * ── THE HONEST LIMIT ─────────────────────────────────────────────────────
 *
 * A station makes a reading REPRODUCIBLE. It does not make it TRUE: the
 * counts (draws, triangles, buffer sizes) are exact anywhere, including
 * headless under SwiftShader, and the milliseconds are only worth anything on
 * a real adapter in a focused window (docs/performance.md, RULES C3). The
 * headless probe deliberately throws the timings away for that reason.
 */

import type { ProbeStation } from '@schizo/client'

/**
 * Positions are in world metres and match the shipped map
 * (`content/world/layout.ts` and `content/world/terrain.ts`). Yaw is radians
 * about +Y with 0 looking down −Z, which is the convention the camera brain
 * already uses; pitch is negative looking down.
 *
 * Every station was looked at on a real GPU when it was placed (2026-09-06);
 * a station that is not looking at what its name says is a measurement of
 * nothing, and the first `pool` was not.
 *
 * Heights are ground-relative and are resolved against the real terrain at
 * probe time — a hard-coded Y would put a station underground the first time
 * somebody edits the heightfield in the studio, and a station nobody can
 * stand in is worse than no station.
 */
export const PROBE_STATIONS: readonly ProbeStation[] = [
  // The platform deck is a fixed 3.0 m slab at the origin (ADR 0020), so this
  // one is absolute: it is the only station standing on built geometry rather
  // than on the ground, and resolving it to the terrain would drop it through
  // the floor it exists to measure.
  { name: 'spawn', pos: [0, 4.7, 6], yaw: 0, pitch: -0.1, absolute: true },
  { name: 'meadow', pos: [64, 1.7, 58], yaw: 2.2, pitch: -0.05 },
  // The mere's east bank from 8 m up, looking west across it
  // (`content/world/terrain.ts` puts the mere at x −100, z −62, r 32): the
  // whole sheet in frame, which is what the water's graph costs. Absolute —
  // the bank is a reed bed, and the first station stood in it and saw the
  // pond through cattails. Yaw π/2 faces −X.
  { name: 'pool', pos: [-54, 4, -62], yaw: 1.5708, pitch: -0.42, absolute: true },
  // The map's densest stand — eight trees within 30 m of (145, −62), found by
  // running `scatterPlacements` over the shipped recipe — from 28 m east,
  // looking west into it. The scatter is sparse everywhere; this is the wood.
  { name: 'wood', pos: [173, 1.7, -62], yaw: 1.5708, pitch: 0 },
  // Over the warehouse's roofline, looking back across the plaza. High enough
  // to see the whole built cluster and the mist line behind it.
  { name: 'plaza', pos: [0, 12, 10], yaw: 0, pitch: -0.45, absolute: true },
]
