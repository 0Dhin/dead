import type { Op } from '../sim/ops'
import type { Q4, V3 } from '../math'
import { PILOT_SEAT, type SpawnParams } from './def'

/**
 * The seat / gear / unseat / ragdoll flows as PURE op-sequence builders — the
 * ONE source for the multi-op choreography the hub and both offline mirrors
 * (app.ts `?offline`, editor stage.ts) must emit identically. Previously each
 * of the three sites hand-wrote the same sequences; a change to one silently
 * diverged the others ("works online, broken offline"). Now they share these,
 * exactly as they already share `world.validGear`.
 *
 * Callers keep their OWN guards + world reads (validGear, the flow debounce,
 * the Rapier body read for the ragdoll pose); they call a builder and submit /
 * broadcast the returned ops IN ORDER. Determinism domain: pure, IEEE-exact,
 * no Rapier / DOM / clock / random. A pawn's direct-control grip is `PILOT_SEAT`
 * (a convention, no SeatDef); a mount with a real driver seat (the ragdoll)
 * supplies its seat name — the builders bake no content seat names.
 */

/** Board a seat. A driver hands its pawn off (input routes to the vehicle); a
 *  passenger keeps possessing its pawn. Both ghost the pawn at the mount so a
 *  solid pawn can't fight the cabin colliders on replicas. */
export function seatEnterOps(a: {
  pawnId: number
  targetId: number
  seat: string
  client: number
  drives: boolean
}): Op[] {
  const ops: Op[] = []
  if (a.drives) ops.push({ t: 'possess', id: a.pawnId, client: null, seat: '' })
  ops.push({ t: 'ghost', id: a.pawnId, on: true })
  ops.push({ t: 'possess', id: a.targetId, client: a.client, seat: a.seat })
  return ops
}

/** Leave a seat. Un-possess the seat and un-ghost the pawn; a driver gets its
 *  pawn back (PILOT_SEAT); a transient mount (ragdoll) despawns on exit. */
export function unseatOps(a: {
  pawnId: number
  targetId: number
  seatName: string
  client: number
  drives: boolean
  despawnOnExit: boolean
}): Op[] {
  const ops: Op[] = [
    { t: 'possess', id: a.targetId, client: null, seat: a.seatName },
    { t: 'ghost', id: a.pawnId, on: false },
  ]
  if (a.drives) ops.push({ t: 'possess', id: a.pawnId, client: a.client, seat: PILOT_SEAT })
  if (a.despawnOnExit) ops.push({ t: 'despawn', id: a.targetId })
  return ops
}

/** Wear/stow an item (item = null clears the slot). Caller has already run
 *  world.validGear. One op today — centralized so the gear+sensor pairing has
 *  a single home if it grows. */
export function gearOps(a: { wearerId: number; slot: string; item: number | null }): Op[] {
  return [{ t: 'gear', id: a.wearerId, slot: a.slot, item: a.item }]
}

/** Crash-swap the pawn for a ragdoll double: spawn it with the crash velocity,
 *  hand the pawn off, ghost it, possess the ragdoll's driver seat. The caller
 *  allocates ragId, reads the pawn body's pos/rot/vel, and resolves the
 *  ragdoll's driver seat (e.g. `driveSeatOf(ragdollDef)`) — Rapier + the
 *  registry stay at the call site so this builder is pure. */
export function ragdollOps(a: {
  pawnId: number
  ragId: number
  client: number
  pos: V3
  rot: Q4
  vel: V3
  /** Registry name of the crash-double def. REQUIRED — the engine bakes no
   *  content names; policy lives in hub/app config, validated at the door. */
  ragdollDef: string
  /** The crash-double's driver seat name — caller-resolved from its def
   *  (`driveSeatOf`), so the builder bakes no content seat name. */
  driveSeat: string
  /** Spawn params for the ragdoll double — e.g. the crashing pawn's identity
   *  (outfit colors), so the tumbling double matches. Caller-supplied; the
   *  engine bakes no identity policy. */
  params?: SpawnParams
}): Op[] {
  return [
    {
      t: 'spawn',
      id: a.ragId,
      def: a.ragdollDef,
      pos: a.pos,
      rot: a.rot,
      params: { ...a.params },
      owner: a.client,
      vel: a.vel,
    },
    { t: 'possess', id: a.pawnId, client: null, seat: '' },
    { t: 'ghost', id: a.pawnId, on: true },
    { t: 'possess', id: a.ragId, client: a.client, seat: a.driveSeat },
  ]
}
