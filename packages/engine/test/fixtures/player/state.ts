import { qAxisAngle, type ExternalBodyRef, type SlotDef, type V3 } from '@schizo/engine'

// --- Gear slots: the named spots items attach to (fit TAGS + anchors in the
// body-center yaw frame — they ride the crouch collider's center sink for
// free). The def declares them; the script (Q holster / E wear) matches
// against them; the engine derives every worn item's pose from the result.
// hipR mirrors the deagle's proven holster anchor (outside capsule r 0.32 —
// inside it the pin fights the contact solver). Crouched variants track the
// rig's EXTRA pelvis fold (CROUCH_DROP 0.105) on torso/head-relative spots.
// The bone/boneOffset fields are RENDER sockets: the rig draws worn items on
// the animated skeleton (hat turns with the head, pack leans with the chest)
// while the sim pin keeps the physics body at `anchor` in the capsule frame.
// Socket numbers seeded from the old welded accessories (cap/pack), which sat
// on exactly these bones.
export const PLAYER_SLOTS: Record<string, SlotDef> = {
  // Holster VISUAL rides the hip at BELT height, tucked to the rear quarter —
  // the idle hand hangs at the hip's side/front, so a mid-thigh side mount
  // merges with the hand. Belt-high + rear also reads from the camera's usual
  // behind view. (The physics anchor stays wherever replication wants it —
  // capsule clearance never constrained the socketed render.)
  // Flush against the hip: pelvis half-width 0.17 + the gun's thin half ~0.03
  // → x 0.21 lands the inner face ON the pelvis; z 0.13 keeps it at the back
  // face instead of floating behind it.
  hipR: { accepts: ['pistol', 'tool'], anchor: [0.26, -0.14, 0.32], bone: 'pelvis', boneOffset: [0.21, -0.02, 0.13] },
  hipL: { accepts: ['pistol', 'tool'], anchor: [-0.26, -0.14, 0.32], bone: 'pelvis', boneOffset: [-0.21, -0.02, 0.13] },
  sling: {
    accepts: ['longgun'],
    anchor: [0, 0.22, 0.52],
    anchorCrouched: [0, 0.115, 0.56],
    bone: 'chest',
    // Bare back: the rifle rides TIGHT against it (chest half-depth 0.12 +
    // rifle half-width + skin). With a pack on, it straps VERTICALLY to the
    // pack's LEFT side instead (the right side belongs to the belt holster),
    // profile flat against the side panel — Rx(90°) turns the flat-on-back
    // pose onto the side face, muzzle up.
    boneOffset: [0, 0.1, 0.2],
    whenWorn: { slot: 'back', boneOffset: [-0.2, 0.06, 0.2], boneRot: qAxisAngle([1, 0, 0], Math.PI / 2) },
  },
  // Pack hugs the back: chest half-depth 0.12 + the straps reaching ~0.085
  // toward the wearer — z 0.2 lands the straps ON the shirt, no air gap.
  back: { accepts: ['pack'], anchor: [0, 0.05, 0.38], anchorCrouched: [0, -0.055, 0.42], bone: 'chest', boneOffset: [0, 0.04, 0.2] },
  head: { accepts: ['hat'], anchor: [0, 0.93, -0.03], anchorCrouched: [0, 0.825, -0.08], bone: 'head', boneOffset: [0, 0.28, -0.03] },
}

export interface Held {
  ref: ExternalBodyRef
  dist: number
  local: V3
  mode: 'beam' | 'carry'
  /** Carry anchor in the yaw frame (size-adaptive, from carryAnchorFor). */
  anchor: V3
}

export interface PlayerState {
  held: Held | null
  /** Equipped weapon (E on a wieldable). The pawn drives its onUse each tick;
   *  all pin/aim/fire state lives on the weapon entity, not here. */
  weapon: ExternalBodyRef | null
  /** Stow in flight (Q holster): the slot we asked the hub to gear the weapon
   *  into. The transitional holster pin holds until ctx.gear() confirms, then
   *  the engine's gear pin owns the item and the hands are free. */
  stowing: string | null
  /** Tick the stow flight began — a hub reject is a silent no-reply, so a
   *  deadline (STOW_TIMEOUT_TICKS) reverts to the hand instead of soft-locking
   *  the weapon (no fire, no draw, no toss) forever. */
  stowT: number
  /** Draw suppression until this tick: set on F-toss (the replicated gear map
   *  is stale for ~RTT — a draw would re-equip the flying gun and reel it
   *  back) and on a ragdoll request (a crash must not auto-draw mid-tumble). */
  drawLockUntil: number
  /** Swap-wear second beat: the slot we freed + the item to wear once empty. */
  pendingWear: { slot: string; ref: ExternalBodyRef } | null
  /** Last slot a weapon was stowed into — Q with empty hands draws here first
   *  (two pistols: last in, first out). */
  lastGearSlot: string | null
  /** Tick of the last refused gear action (nothing fits / no slot free) —
   *  the HUD reads this for a transient "no fitting slot" hint. */
  gearDenied: number
  /** Ledge hang: grip point on the lip edge + wall normal (toward us). */
  hang: { point: V3; normal: V3 } | null
  /** Ticks left of the on-wall settle before the climb (mantle) may trigger. */
  hangHold: number
  /** Mantle/vault in flight: scripted curve with weight. 'mantle' climbs
   *  onto the surface; 'vault' arcs over a thin obstacle (hump = crest
   *  height over the straight-line path). exit = velocity handed back. */
  mantle: { from: V3; to: V3; t: number; dur: number; kind: 'mantle' | 'vault'; exit: V3; hump: number } | null
  /** Wall-run: face normal (toward us, horizontal unit), which side of travel
   *  the wall is on (+1 right / -1 left), ticks elapsed, tangent speed held. */
  wallrun: { n: V3; side: 1 | -1; t: number; speed: number } | null
  /** Re-attach lockout after leaving a face: ticks left + that face's normal.
   *  A DIFFERENTLY-facing wall engages immediately (wall-to-wall chains are
   *  the fun path); the same face refuses until this expires. */
  wallrunCd: number
  wallrunCdN: V3 | null
  regrab: number
  prevButtons: number
  justSeated: boolean
  wasRiding: boolean
  flying: boolean
  /** Toggled crouch intent — flips on each CROUCH press, cleared by jump/fly. */
  crouching: boolean
  /** Eased physical crouch 0..1 (drives the capsule fold + sink); gated by headroom on the way up. */
  crouchAmt: number
  coyote: number
  /**
   * Inherited moving-platform velocity: tracks the support body's velocity
   * while grounded on a DYNAMIC body (0 on static ground), then HELD through
   * the airborne arc so a leap off a driven truck sails with its momentum
   * (air-control adds on top). Resets to 0 the moment you touch static ground.
   */
  rideVel: V3
  /** Hard-impact detector (ragdoll trigger). */
  prevVel: V3 | null
  ragdollCooldown: number
  jumpBuffer: number
}

export const state = (): PlayerState & Record<string, unknown> => ({
  held: null,
  weapon: null,
  stowing: null,
  stowT: 0,
  drawLockUntil: 0,
  pendingWear: null,
  lastGearSlot: null,
  gearDenied: -999,
  hang: null,
  hangHold: 0,
  mantle: null,
  wallrun: null,
  wallrunCd: 0,
  wallrunCdN: null,
  regrab: 0,
  prevButtons: 0,
  justSeated: false,
  wasRiding: false,
  flying: false,
  crouching: false,
  crouchAmt: 0,
  coyote: 0,
  rideVel: [0, 0, 0],
  prevVel: null,
  ragdollCooldown: 60, // spawn grace
  jumpBuffer: 0,
})

/** Board a seat: whatever we were holding or wielding is let go, and the
 *  in-flight traversal states are cleared, so exiting the seat later starts
 *  from a clean stand. The crash detector's prevVel is reset by the caller
 *  (seat velocities are not "impacts"). Distinct from the ragdoll null-set,
 *  which also arms drawLockUntil — do not merge them. */
export const resetForSeat = (st: PlayerState): void => {
  st.prevVel = null
  st.held = null
  st.weapon = null
  st.stowing = null
  st.pendingWear = null
  st.hang = null
  st.mantle = null
  st.wallrun = null
}
