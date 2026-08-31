import type { ExternalBodyRef, SimWorld, V3 } from '@schizo/engine'

/**
 * The pawn-script state the framework client READS to derive humanoid FX/HUD.
 *
 * The engine types every entity's script `state` as `Record<string, unknown>`
 * — it can't know what a pawn keeps there. But the client's humanoid layer
 * (shot flash, recoil, held-object camera routing, gear-denied notices) needs
 * a few specific fields, and before this module it dug them out with scattered
 * inline casts (`ent.state.weapon as { entityId: number }`) whose only
 * definition lived in a pawn TEST FIXTURE. A custom pawn had to reproduce
 * those exact key names by guesswork or silently lose the effects.
 *
 * This is the declared contract instead: a pawn opts into each effect by
 * keeping the named field on its replicated state (the stock `@schizo/body`
 * PawnState does — it satisfies this shape structurally, no import needed).
 * Omit a field and only that effect goes quiet; the client never writes any of
 * them. All fields optional: everything degrades cleanly.
 */
export interface PawnStateView {
  /** The pawn's held object (beam-reached or carried). Drives the reach wheel,
   *  the camera attachment-skip, and the cursor hint. */
  held?: { mode?: 'beam' | 'carry'; ref?: ExternalBodyRef | null } | null
  /** The equipped weapon entity (pin/aim/fire state lives on IT, not here).
   *  Routes shot FX, recoil, and the camera attachment-skip to that entity. */
  weapon?: ExternalBodyRef | null
  /** Sim tick a gear action was last refused — the HUD shows a brief notice
   *  while `world.tick - gearDenied` is small. */
  gearDenied?: number
  /**
   * May this pawn use the GRAB BEAM right now? (ADR 0076.)
   *
   * The client asks so the crosshair's `beam`/`carry` bracket and the
   * GRAB/THROW input mask follow the pawn's own rule instead of a second copy
   * of it — a bracket that promises a grab the sim will refuse is the exact
   * failure `AimSystem` exists to prevent.
   *
   * Optional like every field here: a pawn that never sets it simply never
   * gets the beam bracket, and a pawn built with the kit's default
   * `grab: 'always'` sets it true every tick.
   */
  canGrab?: boolean
  /**
   * May this pawn FLY, and how much tank is left (0..1)? A jetpack-style item
   * sets the first; the pawn burns and refills the second. Read for a fuel
   * readout — a granted pawn with no gauge is a resource you cannot see.
   */
  canFly?: boolean
  flyFuel?: number
  /** Airborne under its own power right now — the gauge only earns screen
   *  space while this or a part-full tank is true. */
  flying?: boolean
  /** Last hit landed on this pawn — the VICTIM's own client
   *  kicks its camera off the tick edge. `octant` is the body-local
   *  direction the hit came from (0 = ahead, clockwise); zone 0/1/2 =
   *  head/chest/legs. */
  lastHit?: { tick: number; octant: number; zone: number; amount: number } | null
  /** Health: drives the HUD readout + low-health vignette.
   *  `t.MAX_HEALTH` (the pawn's resolved tuning rides its state) supplies
   *  the ceiling; absent, the HUD assumes 100. */
  health?: number
  t?: { MAX_HEALTH?: number }
}

/** A wielded weapon ENTITY's own state — the client reads it for muzzle flash,
 *  tracer, and the recoil kick. A wieldable opts in by recording each shot. */
export interface WeaponStateView {
  /** Bumped once per shot; a rising edge fires the flash + recoil. */
  shotTick?: number
  shotFrom?: V3
  shotTo?: V3
  /** What the shot struck: 0/undefined miss, 1 surface,
   *  2 flesh — keys the impact burst at shotTo. */
  shotHit?: number
  /** …and WHICH entity (id, -1/undefined none) — the kill-confirm watch:
   *  the hit op is fire-and-forget, so the shooter's HUD learns of the kill
   *  by watching the entity it hit, not by being told. */
  shotRef?: number
  /** The cone the next shot would wear (rad), republished every tick —
   *  drives the honest crosshair bloom. */
  spread?: number
  /** The struck part's surface tag ('' none) — keys the impact kind. */
  shotSurface?: string
  /** Hit normal + whether the struck body was fixed — a bullet hole lies in
   *  its surface, and only a `still` hit may take one. */
  shotNormal?: V3
  shotStill?: boolean
  /** Magazine: rounds left / capacity, and the reload
   *  countdown (>0 while reloading) — the HUD ammo readout. */
  mag?: number
  magSize?: number
  reload?: number
}

/** Read an entity's script state as the pawn view (never null — an entity with
 *  no pawn fields just answers `undefined` to each). */
export const pawnStateOf = (ent: { state: Record<string, unknown> } | null | undefined): PawnStateView =>
  (ent?.state ?? {}) as PawnStateView

/** Read a weapon entity's shot state. */
export const weaponStateOf = (ent: { state: Record<string, unknown> } | null | undefined): WeaponStateView =>
  (ent?.state ?? {}) as WeaponStateView

/** The pawn's currently wielded weapon entity, if any (resolves the ref). */
export const wieldedWeaponOf = (
  world: SimWorld,
  pawn: { state: Record<string, unknown> } | null | undefined,
): ReturnType<SimWorld['entities']['get']> | undefined => {
  const ref = pawnStateOf(pawn).weapon
  return ref ? world.entities.get(ref.entityId) : undefined
}
