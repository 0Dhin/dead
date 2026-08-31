/**
 * schizo.config.ts contract — ENVIRONMENT-NEUTRAL (no DOM, no node, no
 * three): both the browser entry and the hub read it, so it must be
 * importable everywhere. Client-only code (camera/HUD overrides) lives in
 * the reserved world files (world/camera.ts, world/hud.ts), never here.
 */
import type { SpawnParams } from '@schizo/engine'

/**
 * Which Authority a game runs on (ADR 0002). The game's content is
 * identical either way — this only decides who owns the world.
 *
 * - `'solo'` (default) — the sim runs in the player's browser. NO netcode is
 *   shipped: the session module is behind a dynamic import, so a solo build
 *   never downloads it. Hosting is static files.
 * - `'match'` — an authoritative hub owns the world; clients send input and
 *   render what comes back.
 *
 * Flipping this must never require a content change. If it does, the seam has
 * leaked and that is the bug.
 */
export type NetMode = 'solo' | 'match'

export interface SchizoConfig {
  /** Registry name of the local-player def, or null for a spectator world
   *  (no pawn spawns; the client free-flies). */
  pawn: string | null
  /** {@link NetMode} — defaults to `'solo'`. Most games are single-player;
   *  the ones that aren't opt in. */
  net?: NetMode
  /** Server-assigned pawn identity (e.g. outfit colors), wired into the hub.
   *  Import an engine-only helper (e.g. `humanoidIdentity` from
   *  `@schizo/body/identity`) so this file stays env-neutral. Omit for the
   *  def's fallback colors. */
  identity?: (clientId: number) => SpawnParams
  /** Defs the hub refuses to despawn. The pawn def is implicitly protected.
   *  (It named the in-game delete tool too, until ADR 0076 removed it — the
   *  hub's guard is the one that was always load-bearing.) */
  protectedDefs?: string[]
  /** World seed (default 7). */
  seed?: number
  server?: {
    /** ws port (default 8787; PORT env overrides at run time). */
    port?: number
    /** Save file path relative to the world root; false = in-memory. */
    persist?: string | false
    autosaveSec?: number
    /** State-relay flush cadence in ticks (default 3 ≈ 50 ms windows).
     *  1 = flush every tick: ~3× hub messages (same bytes), −33 ms average
     *  state latency AND removes the flush-window quantization the jitter
     * buffers must absorb — try it at your fleet size. */
    relayFlushTicks?: number
  }
}

export function defineConfig(config: SchizoConfig): SchizoConfig {
  return config
}
