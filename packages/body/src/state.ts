import { qAxisAngle, type ExternalBodyRef, type SlotDef, type SpawnParams, type V3 } from '@schizo/engine'
import { resolvePawnTuning, type PawnTuning } from './tuning'
import { deriveBodyDims, morphOf, type BodyDims, type BodyMorph } from '@schizo/engine'
import { dollState, type DollState } from './doll'

// --- Gear slots: the named spots items attach to (fit TAGS + anchors in the
// body-center yaw frame — they ride the crouch collider's center sink for
// free). The def declares them; the script (Q holster / E wear) matches
// against them; the engine derives every worn item's pose from the result.
// hipR uses a proven hip-holster anchor (outside capsule r 0.32 — inside it the
// pin fights the contact solver). Crouched variants track the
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

/**
 * The chest-lamp bit on `animFlags`, above the eight `AnimFlags` occupy.
 *
 * LOCAL ONLY, and it cannot be otherwise today: `AnimFlags` fills the wire's
 * byte exactly (8 of 8, `packages/engine/src/entity/def.ts`), so this bit lives
 * in the owning client's own frame and is dropped on the way to a replica.
 * Another player's headlamp is therefore invisible to everyone else until that
 * field widens. One definition so the setter and the view cannot drift.
 */
export const ANIM_LIGHT = 1 << 8

export interface PlayerState {
  /** The pawn's tuning: it rides script state so move/ability modules read it
   *  without signature churn. Identical on every replica, so
   *  determinism is unaffected. */
  t: PawnTuning
  /** The morph this pawn was spawned at — the doll reads it to lay out and pin
   *  its parts at the right size. Kept beside `dims` (which is derived FROM it)
   *  because the layout has to be rebuilt per body, and the morph object is
   *  also the cache key that makes that cheap. */
  morph: BodyMorph
  /** THIS pawn's body dims — the sim capsule, the doll, and world interactions
   *  (seat, cliff-hang) all read these. Derived once at spawn from the
   *  replicated morph (ADR 0007), so it is the canonical body for a pawn
   *  spawned without one; it rides the state so machinery reads it without
   *  importing the model. */
  dims: BodyDims
  held: Held | null
  /** Equipped weapon (E on a wieldable). The pawn drives its onUse each tick;
   *  all pin/aim/fire state lives on the weapon entity, not here. */
  weapon: ExternalBodyRef | null
  /** Stow in flight (Q holster): the slot we asked the hub to gear the weapon
   *  into. The transitional holster pin holds until ctx.gear() confirms, then
   *  the engine's gear pin owns the item and the hands are free. */
  stowing: string | null
  /** When a SWAP stows the old weapon while putting a new one in the hands,
   *  this tracks the old weapon's entity id so the stow confirm check can
   *  match it against ctx.gear() — `st.weapon` is already the new item. */
  stowRef: number | null
  /** Tick the stow flight began — a hub reject is a silent no-reply, so a
   *  deadline (STOW_TIMEOUT_TICKS) reverts to the hand instead of soft-locking
   *  the weapon (no fire, no draw, no toss) forever. */
  stowT: number
  /** Draw suppression until this tick: set on F-toss (the replicated gear map
   *  is stale for ~RTT — a draw would re-equip the flying gun and reel it
   *  back) and on a ragdoll request (a crash must not auto-draw mid-tumble). */
  drawLockUntil: number
  /**
   * A weapon this pawn DROPPED and is standing over — never auto-taken again
   * until you have walked out of range of it.
   *
   * A timer alone cannot do this job. Drop a pistol at your feet to leave it
   * there and any lock you like eventually expires while you are still standing
   * on it, and the gun jumps back into your hands — which is the one thing an
   * automatic pickup must never do, because it silently undoes a deliberate
   * act. Cleared by leaving, or by picking up anything at all.
   */
  autoSkip: number | null
  /** Swap-wear second beat: the slot we freed + the item to wear once empty. */
  pendingWear: { slot: string; ref: ExternalBodyRef } | null
  /** Last slot a weapon was stowed into — Q with empty hands draws here first
   *  (two pistols: last in, first out). */
  lastGearSlot: string | null
  /**
   * Was the pawn AIMING on the previous tick?
   *
   * Read one tick stale on purpose, and it has to be: ground speed is chosen
   * near the top of the tick and `runWield` — which owns the whole rule for
   * what counts as aiming (a weapon in hand, not stowing, not mid-draw) — runs
   * near the bottom. One tick of lag on a movement multiplier is 16 ms and
   * invisible; duplicating that rule at the top would be two copies of it.
   */
  aimingPrev: boolean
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
   *  the wall is on (+1 right / -1 left), ticks elapsed, tangent speed held.
   *  `up` is the same record running straight UP the face (ADR 0109): the
   *  side is meaningless, the speed is the approach speed the climb converted,
   *  and every gate that asks "is this body on a wall" keeps its answer. */
  wallrun: { n: V3; side: 1 | -1; t: number; speed: number; up: boolean } | null
  /** Re-attach lockout after leaving a face: ticks left + that face's normal.
   *  A DIFFERENTLY-facing wall engages immediately (wall-to-wall chains are
   *  the fun path); the same face refuses until this expires. */
  wallrunCd: number
  wallrunCdN: V3 | null
  /** Left a wall without pushing off — a droop off a run, a peel off a climb
   *  (ADR 0109). Airborne on this, the body is FALLING from the first tick,
   *  coyote window or not; cleared on the ground. A kick sets `leapt`
   *  instead, and `leapt` wins. */
  fell: boolean
  regrab: number
  prevButtons: number
  /** Last tick's `InputFrame.slot`, so a slot request can be edge-detected —
   *  `prevButtons`' twin, and needed for the same reason. The wire carries a
   *  LEVEL (a one-frame pulse can be missed when the hub steps between two
   *  client frames), so a held digit arrives every tick and would otherwise
   *  draw, stow, draw, stow at 60 Hz for as long as a finger rested on it. */
  prevSlot: number
  justSeated: boolean
  wasRiding: boolean
  /**
   * Ticks this pawn has spent in a NO-SEATBELT seat that has gone over (see
   * `SeatDef.ejectImpulse`). A beat rather than an instant, so a bounce, a
   * kerb drop or the far side of a wheelie cannot dump a rider who was about
   * to be fine — and cleared the moment the seat comes back up, so only a
   * seat that STAYS over spends it.
   */
  seatOverTicks: number
  flying: boolean
  /**
   * MAY this pawn fly right now? (ADR 0076.)
   *
   * Read by the pawn script and written by NOBODY inside it — whoever composes
   * the pawn owns the answer, which is what lets flight be something an item
   * GRANTS rather than something every body has. Under
   * `PawnEntityOptions.fly: 'always'` (the kit default) the script ignores this
   * field entirely; under `'granted'` it is the whole gate, checked on the
   * toggle AND every tick of the flight, so losing the grant in mid-air drops
   * you rather than leaving you hovering.
   *
   * Sim state, so it replicates and every replica agrees. Set it BEFORE the
   * base tick runs (`content/pawn/entity.ts` is the worked example) — set
   * after, and a pawn without the grant flies for the one tick between.
   */
  /**
   * Did this body PUSH OFF into the air it is in? (ADR 0078.)
   *
   * Set by the jump, cleared on landing. The renderer cannot tell a leap from
   * a fall — both are the same downward velocity — and the two want opposite
   * poses: a leap keeps the stride split along travel, a fall trails its legs.
   * Published as `AnimState.FALL` when this is false and the body is airborne.
   */
  leapt: boolean
  /** Grounded ticks left in the jump wind-up (ADR 0083) — the press commits,
   *  this counts the gather, liftoff fires when it reaches zero. */
  jumpWind: number
  canFly: boolean
  /**
   * MAY this pawn use the grab beam? (ADR 0076.) `canFly`'s twin, same shape
   * and same reason.
   *
   * The beam is the telekinesis that used to hang off the in-game build
   * tools — hover any dynamic body, reel it in, throw it. With the tools gone
   * it is a POWER, not a bare-handed default: `PawnEntityOptions.grab:
   * 'always'` keeps the kit's sandbox behaviour, `'granted'` waits for
   * something to hand it over. Client-readable, so the crosshair's `beam` and
   * `carry` brackets can ask the sim rather than guess.
   */
  canGrab: boolean
  /**
   * Jetpack fuel, 0..1. Burns while flying, refills on the ground; empty cuts
   * the flight. Inert under `fly: 'always'`, where nothing burns it.
   */
  flyFuel: number
  /** Toggled crouch intent — flips on each CROUCH press, cleared by jump/fly. */
  crouching: boolean
  /** Chest flashlight latch — F / pad B. Surfaced as {@link ANIM_LIGHT}. */
  light: boolean
  /** Eased physical crouch 0..1 (drives the capsule fold + sink); gated by headroom on the way up. */
  crouchAmt: number
  coyote: number
  /** m of water over the FEET this tick, 0 dry (ADR 0105) — the walk slows
   *  by it, the jump shortens by it, and past `t.SWIM_DEPTH` the pawn swims. */
  wade: number
  /** Afloat: the swim branch owns the body — see `pawn.ts`. */
  swimming: boolean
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
  /** Health: spawned full (t.MAX_HEALTH), spent by onHit
   *  (damage.ts). Script state, so it streams to the hub at boundaries
   *  (schizo ADR 0012) and survives handoffs like everything else here. */
  health: number
  /** Stagger window: ticks left of the hit's speed damp +
   *  traversal-START gate (a move already in flight is never cancelled). */
  staggerTicks: number
  /** 0..1 — how much of a FRONTAL hit the held item asked to stop this tick
   *  (`WielderCtx.guard`, ADR 0089). Re-asked every tick by the item; a
   *  lowered block clears it by not asking. */
  guard: number
  /** 0..1 — how much a HANGING body is tensing to travel the lip. Eased from
   *  the strafe input; scales the leg tone cap between hanging and shimmying
   *  (`moves/hang.ts`). */
  hangTense: number
  /** 0..1 — how much a hanging body is BRACING its feet on something. Raises
   *  the leg tone so the rig's climber-feet tuck survives the doll blend. */
  hangBrace: number
  /** Ticks a STRENUOUS brace (feet up near the lip) has been held, and the
   *  ticks left of the rest that follows giving it up (`moves/hang.ts`). */
  hangTired: number
  hangRest: number
  /** Last landed hit — the victim's OWN view reads this for the camera kick
   *  (local script state, like st.weapon; never replicated). */
  lastHit: { tick: number; octant: number; zone: number; amount: number } | null
  /** Where this pawn first stood (recorded on first possession) — the HIT-3
   *  respawn point until worlds grow real spawn-point content. */
  spawnPos: V3 | null
  /** The standing doll (schizo ADR 0026 R2): gait phase + per-region tone. */
  doll: DollState
}

/** Build a pawn's initial script state. */
export const state = (
  base: PawnTuning,
  params?: SpawnParams,
): PlayerState & Record<string, unknown> => {
  // The body this pawn was spawned at (ADR 0007). `st.t` is what every
  // movement, ability and move module reads, so resolving the size here is
  // what makes one spawn param reach all of them — and at the identity morph
  // `resolvePawnTuning` hands back `base` itself, so the canonical pawn's
  // constants are not merely equal but the same object.
  const morph = morphOf(params ?? {})
  const dims = deriveBodyDims(morph)
  return {
  t: resolvePawnTuning(base, dims),
  morph,
  dims,
  held: null,
  weapon: null,
  stowing: null,
  stowRef: null,
  stowT: 0,
  drawLockUntil: 0,
  autoSkip: null,
  pendingWear: null,
  lastGearSlot: null,
  aimingPrev: false,
  gearDenied: -999,
  hang: null,
  hangHold: 0,
  mantle: null,
  wallrun: null,
  wallrunCd: 0,
  wallrunCdN: null,
  fell: false,
  regrab: 0,
  prevButtons: 0,
  prevSlot: 0,
  justSeated: false,
  wasRiding: false,
  seatOverTicks: 0,
  flying: false,
  leapt: false,
  jumpWind: 0,
  canFly: false,
  canGrab: false,
  flyFuel: 1,
  crouching: false,
  light: false,
  crouchAmt: 0,
  coyote: 0,
  wade: 0,
  swimming: false,
  rideVel: [0, 0, 0],
  prevVel: null,
  ragdollCooldown: 60, // spawn grace
  jumpBuffer: 0,
  health: base.MAX_HEALTH,
  staggerTicks: 0,
  guard: 0,
  hangTense: 0,
  hangBrace: 0,
  hangTired: 0,
  hangRest: 0,
  lastHit: null,
  spawnPos: null,
  doll: dollState(),
  }
}

/** Board a seat: whatever we were holding or wielding is let go, and the
 *  in-flight traversal states are cleared, so exiting the seat later starts
 *  from a clean stand. The crash detector's prevVel is reset by the caller
 *  (seat velocities are not "impacts"). Distinct from the ragdoll null-set,
 *  which also arms drawLockUntil — do not merge them. */
/**
 * Boarding: let go of everything the seat now owns.
 *
 * `st.weapon` is deliberately NOT cleared here, and that is a fix rather than
 * an omission. A wielded weapon is not worn — the pawn script pins it to the
 * hand every tick — so nulling it simply stopped the pin, and the gun was left
 * as a loose dynamic body in mid-air at hand height. Getting into a truck
 * dropped your rifle in the road, silently, every time.
 *
 * The seat branch now calls `autoStow` first, which is the same "hands busy"
 * path the ledge catch and the vault already use: it goes to the holster or
 * the sling and comes back out when you climb down. Its no-free-slot rule is
 * the important half — the weapon keeps riding the hip pin rather than being
 * dropped, because a belt being full is never a reason to litter a gun.
 */
export const resetForSeat = (st: PlayerState): void => {
  st.prevVel = null
  st.held = null
  st.hang = null
  st.mantle = null
  st.wallrun = null
  st.staggerTicks = 0
}
