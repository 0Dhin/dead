/**
 * PawnTuning — fy's player feel constants as ONE parameter object. Every field
 * was an `export const` in fy's content/entities/player/tuning.ts; the values
 * and their feel-tuning comments are preserved verbatim in
 * DEFAULT_PAWN_TUNING below. Tuning rides the def (pawnEntity(t)) and the
 * script state (st.t), so a world can retune the pawn without forking the
 * machinery.
 *
 * These numbers are the CANONICAL body's — the 1.75 m adult. A sized body runs
 * them through `resolvePawnTuning` (ADR 0007), which is the identity function
 * at the identity morph, so for the default pawn they still mean exactly what
 * they say.
 */

import { BASE_MASS, type BodyDims } from '@schizo/engine'

export interface PawnTuning {
  CAPSULE_HEIGHT: number
  CAPSULE_HALF: number
  MANTLE_CLEAR: number
  CROUCH_HEIGHT: number
  CAPSULE_HALF_CROUCHED: number
  CROUCH_BLEND: number
  STOW_TIMEOUT_TICKS: number
  TOSS_DRAW_LOCK_TICKS: number
  STAND_HEADROOM: number
  RUN_SPEED: number
  SPRINT_SPEED: number
  CROUCH_SPEED: number
  /**
   * Ground speed while AIMING, as a fraction of whatever the stance would
   * otherwise give (1 = no penalty).
   *
   * It was 1, which is to say it did not exist, and that is the loudest thing
   * wrong with a shouldered rifle in motion: the pawn walked its full 4.9 m/s
   * with the weapon up, and at that pace the gait's own 1.5 m stride reads as a
   * scissor — legs splayed nearly straight, a stance nobody could shoot from,
   * under an upper body the mount is holding perfectly still. No amount of
   * animation fixes a body moving faster than the pose it is in.
   *
   * A shooter slowing while aimed is also the oldest balance rule in the genre:
   * precision costs mobility, and the sprint is right there for whoever wants
   * the other trade.
   */
  AIM_SPEED_MULT: number
  BACKPEDAL_SCALE: number
  GROUND_BLEND: number
  AIR_BLEND: number
  GRAVITY: number
  JUMP_VELOCITY: number
  FALL_GRAVITY_MULT: number
  RELEASE_GRAVITY_MULT: number
  APEX_WINDOW: number
  APEX_HANG: number
  JUMP_BUFFER_TICKS: number
  COYOTE_TICKS: number
  GROUND_RAY: number
  GROUNDED_DIST: number
  // --- the water (ADR 0105)
  /** m of water over the feet at which the bottom is given up for a swim. */
  SWIM_DEPTH: number
  /** m the body's CENTRE rides below the surface while afloat. */
  SWIM_SINK: number
  SWIM_SPEED: number
  SWIM_SPRINT_SPEED: number
  /** Per-tick blend toward the swim wish — water is thick. */
  SWIM_BLEND: number
  /** The surface spring: m/s of rise per metre below the resting depth… */
  SWIM_LIFT: number
  /** …capped here, so a plunge surfaces over a beat rather than popping… */
  SWIM_RISE_MAX: number
  /** …and blended in per tick, so the bob dies out instead of ringing. */
  SWIM_SETTLE: number
  /** m/s straight up on JUMP while afloat — a hop onto a low bank. */
  SWIM_HOP: number
  /** Share of ground speed lost by the time the water is swim-deep. */
  WADE_SLOW: number
  /** Share of the jump lost by the time the water is swim-deep. */
  WADE_JUMP_CUT: number
  FLY_SPEED: number
  FLY_BOOST_SPEED: number
  FLY_BLEND: number
  FLY_STOP_BLEND: number
  /** Tank drained per tick of ordinary flight (ADR 0076). Only pawns built
   *  with `fly: 'granted'` burn anything. */
  FLY_BURN: number
  /** …and per tick under boost, which is ~3x the speed for ~3x the cost. */
  FLY_BURN_BOOST: number
  /** Tank refilled per tick with your feet on the ground. */
  FLY_REFUEL: number
  /** m/s² of lift a GRANTED flight makes (ADR 0078). Fights GRAVITY rather
   *  than replacing it, so thrust is a force and flight is an arc. */
  THRUST_UP: number
  /** …and under boost. */
  THRUST_UP_BOOST: number
  /** m/s² of look-relative steering while thrusting. Well under the ground's,
   *  so momentum is the thing you are managing. */
  THRUST_STEER: number
  /** Horizontal speed (m/s) thrust will not push you past — the drag knee. */
  THRUST_MAX_H: number
  /** Rising speed (m/s) thrust will not push you past. */
  THRUST_MAX_UP: number
  /** Per-tick horizontal velocity decay while airborne under thrust (1 = none). */
  THRUST_DRAG: number
  /** One-off m/s added on the frame thrust engages — the kick off the ground. */
  THRUST_KICK: number
  /** Grounded ticks a jump WINDS UP before liftoff (ADR 0083) — the push-off
   *  gather. Costs exactly this much input latency on every jump, which is the
   *  price of the legs visibly pumping you OFF the ground rather than folding
   *  in mid-air. 0 restores the instant jump. */
  JUMP_WIND_TICKS: number
  EYE_HEIGHT: number
  EYE_HEIGHT_CROUCHED: number
  SEAT_EXIT_LIFT: number
  GRAB_STIFFNESS: number
  GRAB_DAMPING: number
  GRAB_MAX_ACCEL: number
  BEAM_REF_MASS: number
  THROW_SPEED: number
  THROW_REF_MASS: number
  GRAB_RANGE: number
  INTERACT_RANGE: number
  PICKUP_ASSIST_RANGE: number
  PICKUP_ASSIST_DOT: number
  AUTO_PICKUP_RANGE: number
  AUTO_SKIP_CLEAR: number
  SHOVE_MASS_CAP: number
  CARRY_PICK_RANGE: number
  CARRY_MAX_MASS: number
  CARRY_STIFFNESS: number
  CARRY_DAMPING: number
  CARRY_MAX_ACCEL: number
  GRAB_WINDOW_MIN: number
  GRAB_WINDOW_MAX: number
  CATCH_MAX_FALL: number
  CATCH_MAX_RISE: number
  HANG_WALL_GAP: number
  HANG_DROP: number
  HANG_HOLD_TICKS: number
  SHIMMY_SPEED: number
  REGRAB_TICKS: number
  MANTLE_TICKS: number
  MANTLE_IN: number
  LEAP_UP: number
  LEAP_SIDE: number
  LEAP_BACK: [number, number]
  LEAP_REGRAB: number
  VAULT_MIN: number
  VAULT_MAX: number
  VAULT_TICKS: number
  VAULT_MIN_SPEED: number
  VAULT_ARC: number
  VAULT_PLANT: number
  STEP_HEIGHT: number
  STEP_MIN_SPEED: number
  STEP_LIFT_SPEED: number
  WALL_SLIDE_PROBE: number
  WALLRUN_MIN_SPEED: number
  WALLRUN_ATTACH: number
  WALLRUN_GAP: number
  WALLRUN_SNAP: number
  WALLRUN_SNAP_MAX: number
  WALLRUN_ALIGN: number
  WALLRUN_MIN_CLEAR: number
  WALLRUN_TICKS: number
  WALLRUN_FADE: number
  WALLRUN_GRAVITY: number
  WALLRUN_LIFT: number
  WALLRUN_TURN_COS: number
  WALLRUN_KICK_OUT: number
  WALLRUN_KICK_UP: number
  WALLRUN_KICK_KEEP: number
  WALLRUN_KICK_STEER: number
  WALLRUN_RELEASE: number
  WALLRUN_COOLDOWN: number
  WALLRUN_SAME_COS: number
  WALLCLIMB_MIN_SPEED: number
  WALLCLIMB_ALIGN: number
  WALLCLIMB_CONVERT: number
  WALLCLIMB_MAX_VY: number
  WALLCLIMB_GRAVITY: number
  WALLCLIMB_TALL: number
  WALLCLIMB_STALL: number
  WALLCLIMB_MAX_TICKS: number
  WALLCLIMB_MIN_TICKS: number
  WALLCLIMB_TO_RUN: number
  WALLCLIMB_RUN_KEEP: number
  WALLCLIMB_DRIFT: number
  WALLCLIMB_PEEL_OUT: number
  WALLCLIMB_KICK_OUT: number
  WALLCLIMB_KICK_UP: number
  RAGDOLL_DV: number
  RAGDOLL_COOLDOWN_TICKS: number
  /** Crowd separation (pawn-vs-pawn, replaces capsule solver contact — see
   *  PAWN_FILTER in muscle.ts): distance between capsule centres below
   *  which the script force engages. */
  CROWD_RADIUS: number
  /** Peak separation speed (m/s) at full overlap, quadratic falloff to 0 at
   *  CROWD_RADIUS. Sized against SPRINT_SPEED so head-on sprinters STALL
   *  chest-to-chest instead of clipping through, while a walking brush
   *  (~0.6 m apart → falloff ≈ 0.1) is barely a nudge. */
  CROWD_PUSH: number
  /** Physical stagger (schizo ADR 0026 R3) — the middle shelf of the escalation
   *  IMPACTED → STAGGER → RAGDOLL. A HORIZONTAL per-tick velocity jump in
   *  [STAGGER_DV, RAGDOLL_DV) staggers; horizontal-only so landings never
   *  do (falls have their own absorb, and a crash-grade fall still swaps). */
  STAGGER_DV: number
  /** Sequenced-hit impulse (N·s) that staggers on top of its flinch. Sits
   *  above both stock guns (deagle 10, rifle ~25): bullets flinch, only
   *  melee/charge-class shoves stagger. */
  STAGGER_IMPULSE: number
  /** The physical stagger window (ticks): doll tone caps, the upper body's
   *  world collision, and the carrier slow all ride it, easing out across
   *  the window. */
  STAGGER_BODY_TICKS: number
  /** The standing doll's REGISTER dials (schizo ADR 0026 R4) — how a world tunes
   *  grounded vs comedic without touching the kit. All four are exactly
   *  neutral at their defaults where tone = 1, so the goldens never move.
   *  KICK scales hit impulses forwarded to doll parts (reaction size);
   *  RECOVER_TICKS is how long a full tone dip takes to firm back up;
   *  MUSCLE_SCALE multiplies every drive-pose muscle gain (weaker = drunker
   *  tracking, floppier hits); WOBBLE 0..1 is how much of the damper a
   *  slack region loses (0 = always critically damped/stiff, 1 = fully
   *  tone-proportional/bounciest). */
  DOLL_KICK: number
  DOLL_RECOVER_TICKS: number
  DOLL_MUSCLE_SCALE: number
  DOLL_WOBBLE: number
  /** Health pool (combat ledger). Deliberately size-INDEPENDENT: a
   *  bigger target has more shove mass, not more health —
   *  worlds that want hp∝size scale it in their own tuning table. */
  MAX_HEALTH: number
  STAGGER_TICKS: number
  STAGGER_REF_DAMAGE: number
  STAGGER_SPEED_MULT: number
  RESPAWN_TICKS: number
  HEADSHOT_MULT: number
  /** A headshot KILLS outright (the classic contract — precision is the
   *  premium verb, and a survived headshot reads as a hit not registering).
   *  Off — the framework default, so the reaction suites keep head-hit
   *  physics observable — `HEADSHOT_MULT` scales damage instead. The shipped
   *  pawn turns it on (content/pawn/tuning.ts). */
  HEADSHOT_LETHAL: boolean
  LEGSHOT_MULT: number
}

// Base body dimensions, hoisted so the derived defaults below (CAPSULE_HALF,
// CAPSULE_HALF_CROUCHED, STAND_HEADROOM) compute from them exactly as the fy
// source did.
const CAPSULE_HEIGHT = 1.75
const CROUCH_HEIGHT = 1.2

export const DEFAULT_PAWN_TUNING: PawnTuning = {
  // --- Body capsule: the sim truth (the rig only draws the character). A
  // 50th-percentile adult, 1.75m tip-to-tip. CAPSULE_HALF (center → feet) is the
  // reference for every ground / feet / ledge offset below — the planned crouch
  // collider shrinks it in ONE place and they all track it.
  CAPSULE_HEIGHT, // total body height (tip to tip)
  CAPSULE_HALF: CAPSULE_HEIGHT / 2, // 0.875 — center → bottom; feet plant here
  MANTLE_CLEAR: 0.005, // ledge landings put the center a hair high so the feet clear the lip
  // Crouch collider: while crouched the capsule folds to CROUCH_HEIGHT so it fits
  // under low overhangs. Feet stay planted (contact + the script's gravity settle
  // the shorter body lower), so the body CENTER sinks by (CAPSULE_HEIGHT −
  // CROUCH_HEIGHT)/2 ≈ 0.28m — the rig CROUCH_DROP, EYE_HEIGHT_CROUCHED, and the
  // gear's crouched anchors are all tuned to that sink (change one, revisit them).
  CROUCH_HEIGHT, // crouched total height — clears typical 1.3/1.6 m low corridors; standing (1.75) blocked
  /** Crouched center → bottom — exported so the rig's ground fallback tracks
   *  the sunken center (the standing CAPSULE_HALF is ~0.28m too deep crouched). */
  CAPSULE_HALF_CROUCHED: CROUCH_HEIGHT / 2,
  CROUCH_BLEND: 0.14, // crouch-amount ease per tick — a smooth sink/rise, not a snap
  STOW_TIMEOUT_TICKS: 90, // stow flight with no hub confirm by then → back to the hand (a reject is silent)
  TOSS_DRAW_LOCK_TICKS: 20, // no draw right after F — the gear map is stale for ~RTT and would reel the tossed gun back
  STAND_HEADROOM: CAPSULE_HEIGHT - CROUCH_HEIGHT / 2 + 0.06, // up-probe from the crouched center to the would-be standing top (+margin); a ceiling inside this holds the fold

  // --- Ground movement (WoW-flavored: snappy starts, real air control,
  // slower backpedal, coyote-time jump).
  RUN_SPEED: 7,
  SPRINT_SPEED: 11,
  CROUCH_SPEED: 3,
  // Aimed: a deliberate walk (3.85 m/s standing, 1.65 crouched) against a
  // 4.9 m/s hip-carry and an 11 m/s sprint. Sized so the gait clears the
  // procedural walk band rather than the run — which is what stops the stride
  // from splaying under a weapon the mount is holding level.
  AIM_SPEED_MULT: 0.55,
  BACKPEDAL_SCALE: 0.6,
  GROUND_BLEND: 0.4, // velocity blend per tick on the ground (snappy)
  AIR_BLEND: 0.2, // mid-air steering — strong, WoW-style
  GRAVITY: 13, // a bit over 9.81 reads game-right, not floaty
  JUMP_VELOCITY: 5.6, // apex ≈ 1.2m with Space held
  FALL_GRAVITY_MULT: 1.35, // heavier on the way down — snappy, not floaty
  // The water. Swim depth is chest-high on the canonical body and a hair
  // under the raster's own wade gate (1.2), so a pawn still touching bottom
  // is on ground the horde may follow it onto; past it the horde routes
  // around and the pawn swims. The sink puts the head clear of the surface
  // treading and just clear of it prone (the rig lifts the drawn root the
  // rest of the way). Swim pace is under a walk and the sprint under a run
  // — water is the slow way round, which is what makes a moat a moat.
  SWIM_DEPTH: 1.15,
  // 0.62 rather than 0.35, from watching it (ADR 0121): the capsule's centre
  // is 0.875 from its top, so a 0.35 sink stood HALF A METRE of body out of
  // the water — a swimmer skating on it rather than in it — and the rig's
  // prone lift put the drawn body 16 cm clear of the surface on top of that.
  // At 0.62 the head is out treading (the top rides 0.26 over) and a prone
  // body's midline sits ~0.1 under, so the back breaks the surface and the
  // crawl's shoulders roll through it, which is what the clips were authored
  // against. `SWIM_DEPTH` is unchanged: what depth you give the bottom up at
  // is a separate question from how deep you then float.
  SWIM_SINK: 0.62,
  SWIM_SPEED: 2.6,
  SWIM_SPRINT_SPEED: 4,
  SWIM_BLEND: 0.07,
  SWIM_LIFT: 6,
  SWIM_RISE_MAX: 2.5,
  SWIM_SETTLE: 0.3,
  // Deeper afloat means more to climb out of, so the hop that gets a hand on
  // a low bank grew with the sink.
  SWIM_HOP: 4,
  WADE_SLOW: 0.55,
  WADE_JUMP_CUT: 0.5,
  RELEASE_GRAVITY_MULT: 2.1, // release Space early → shorter hop
  APEX_WINDOW: 1.6, // |vy| below this counts as the apex…
  APEX_HANG: 0.65, // …where gravity relaxes: a beat of hang-time to aim
  JUMP_BUFFER_TICKS: 8, // Space just before landing still jumps
  COYOTE_TICKS: 6,
  GROUND_RAY: 1.05, // grounded probe from center; center → bottom is CAPSULE_HALF
  GROUNDED_DIST: 0.95,

  // --- Fly mode (toggle on FLY_TOGGLE, off by default).
  FLY_SPEED: 8,
  FLY_BOOST_SPEED: 26,
  FLY_BLEND: 0.16,
  FLY_STOP_BLEND: 0.24,
  // 1/720 per tick = a 12 s flight from full at 60 Hz. Long enough to cross
  // the plaza (~90 m at FLY_SPEED 8) and get onto a roof with a margin; short
  // enough that it is a traversal tool and never a way to sit out a wave in
  // the air. Boost eats it in 4 s, matching the ~3x speed it buys.
  FLY_BURN: 1 / 720,
  FLY_BURN_BOOST: 1 / 240,
  // 1/300 = 5 s on the ground for a full tank, so a short hop costs a short
  // wait and a full burn costs a real one.
  FLY_REFUEL: 1 / 300,
  // --- THRUST (ADR 0078). A jetpack is a FORCE, not a velocity: GRAVITY is 13,
  // so 22 nets ~9 m/s² of climb — strong enough to leave in a hurry, weak
  // enough that you feel the weight it is lifting and that letting go is a
  // real arc rather than a switch.
  THRUST_UP: 22,
  THRUST_UP_BOOST: 34,
  // Steering is a THIRD of the climb, and that is the whole feel: you fly by
  // leaning into a direction and waiting, which is what makes momentum
  // something to manage instead of something to cancel.
  THRUST_STEER: 7.5,
  // Terminal speeds. 14 m/s horizontal is half again a sprint; 11 up gets you
  // onto the car park's top deck (6.4 m) in about a second.
  THRUST_MAX_H: 14,
  THRUST_MAX_UP: 11,
  // 0.985/tick ≈ 60 % of speed shed over a second of coasting — enough to
  // settle a drift without making the air feel like syrup.
  THRUST_DRAG: 0.985,
  // The kick. A jetpack that ramps from zero reads as a lift; 2.2 m/s of
  // instant lift is the punch that says an engine just lit.
  THRUST_KICK: 2.2,
  // 4 ticks = 67 ms: enough for the gather to read as a beat (the rig's ease
  // reaches roughly half the anticipation pose in it), short enough that a
  // jump still answers the finger. Platformers spend 3–5 frames here.
  JUMP_WIND_TICKS: 4,

  // Eye heights, exported: the camera focus and aim correction (client) must
  // agree with the grab/interact rays (here) about where the eye is.
  EYE_HEIGHT: 0.76, // eye level 0.936H — 1.64m on a 1.75m body
  EYE_HEIGHT_CROUCHED: 0.655, // eye offset from the CROUCHED body center. The center itself sinks ~0.28m with the crouch collider, so this rises by that much vs the old fixed-center value — the eye lands at the same world height (a ~0.38m total drop). Re-tune with CROUCH_HEIGHT.
  SEAT_EXIT_LIFT: 1.6,
  GRAB_STIFFNESS: 40, // 1/s² spring toward the hold point
  GRAB_DAMPING: 8, // 1/s velocity damping at the hold point
  GRAB_MAX_ACCEL: 120,
  // Mass-aware beam (schizo ADR 0016): the spring's accel fades by min(1, REF/mass), so
  // a prop up to REF snaps around at full authority, a 40 kg trailer gate drags
  // ponderously-but-surely, and a 400+ kg vehicle barely answers a hand-beam —
  // tow it instead. Raising REF re-arms the beam against heavier bodies.
  BEAM_REF_MASS: 60,
  THROW_SPEED: 14,
  // Throw launch speed fades by min(1, REF/mass): light items zip at full
  // THROW_SPEED, a 20 kg crate leaves as a ~5.6 m/s two-handed heave. Heavier
  // worlds shouldn't yeet — this is the realism half of "punchy-realistic".
  THROW_REF_MASS: 8,

  // --- Aim rules, exported: the client's cursor probe classifies targets with
  // exactly these numbers/predicates, so what the crosshair promises is what
  // this script does on the grab/interact tick.
  GRAB_RANGE: 40,
  INTERACT_RANGE: 6,

  // --- Picking things up, and how much help you get doing it.
  //
  // The interact RAY is exact: it hits what you are looking at, which is right
  // for a truck door and unreasonable for a pistol lying on the floor. Measured
  // — the aim window on a dropped deagle is 6.9° tall by 1.1° WIDE at two
  // metres, and 2.9° by 0.0° at four. A gun lying flat is six centimetres of
  // silhouette, so the ray is asking the player to hit a sliver.
  //
  // So the ray keeps first refusal — look AT something and that is the thing —
  // and when it finds nothing interactable, the nearest loose pickup roughly in
  // front of you answers instead. The cone is wide (≈70°) because by then the
  // player has already said what they meant by pressing the key; what is left
  // is only ruling out the thing behind them.
  PICKUP_ASSIST_RANGE: 1.8,
  PICKUP_ASSIST_DOT: 0.35,
  // …and with EMPTY hands a weapon needs no key at all: walk over it. Shorter
  // than the assist on purpose — assist is "I asked", this is "I did not".
  // ZERO disables it, for a world that wants every pickup to be a decision.
  AUTO_PICKUP_RANGE: 1.4,
  // …and how far past that radius you must get before a weapon you put down is
  // eligible again — a multiple, not a second radius, so the two cannot drift
  // into each other. At 1× the memory clears on the same line that re-takes,
  // and a backpedal re-acquires the gun one step later.
  AUTO_SKIP_CLEAR: 2,
  // (No timer guards a dropped weapon: `PlayerState.autoSkip` remembers the
  // one you put down until you have walked out of range of it, which is both
  // stricter than a timer while you stand there and looser once you leave.)

  // --- Carry: a NEAR grab of a loose, light prop attaches it to a chest
  // anchor and you carry it (the rig's arm IK reaches for it render-side).
  // Far/heavy grabs stay the beam — that's the build tool. The anchor comes
  // from carryAnchorFor (shared with the renderer): pushed out by the prop's
  // bound radius so it clears the pawn capsule instead of fighting contacts.
  // The heaviest body the pawn can PUSH by walking into it (schizo ADR 0016). The walk
  // pipeline re-pumps velocity every tick, which makes a blocked pawn an
  // effectively unbounded force source (~14 kN sustained — forklift-class): even
  // at a real 27:1 mass disadvantage it creeps a parked truck. Above this mass
  // the walk wish is projected off the contact face (the wall-slide treatment) —
  // you lean on a truck and slide along it, you don't budge it. Below it,
  // shoving stays real gameplay: crates (20), drums (15), even a ~115 kg vehicle.
  SHOVE_MASS_CAP: 300,

  CARRY_PICK_RANGE: 2.4, // within arm's-reach-ish
  // Real-mass budget (schizo ADR 0016): props weigh real kg now (crate 20, drum 15),
  // so the carry ceiling is what a person can actually lug two-handed.
  CARRY_MAX_MASS: 30,
  CARRY_STIFFNESS: 140, // much stiffer than the beam — it's IN your hands
  CARRY_DAMPING: 20,
  CARRY_MAX_ACCEL: 280,

  // --- Wield: E equips a weapon (a `wieldable` entity); the pawn owns which
  // weapon (st.weapon) and the WIELD/AIM anim flags, then delegates behavior to
  // the item each tick via ctx.useWielded — the item pins its own body, aims,
  // draws, and fires (see weapons/). During movement states that own the body
  // (hang/mantle) the pawn pins it to the hip itself via pinHip, reading the
  // rest-carry anchor off the item's wieldable spec.

  // --- Ledge grab / hang / mantle: while airborne and falling toward a wall
  // we face, a forward probe finds the face and a down probe finds its TOP —
  // if that lip sits in the overhead catch window, the pawn AUTO-GRABS
  // (Uncharted-generous). Hanging pins the capsule kinematically under the
  // lip facing the wall; A/D shimmies while the ledge continues, S/Ctrl
  // drops (regrab cooldown), Space/W mantles when there's standing room.
  // The rig derives the hands-on-lip detail from the pinned body — the two
  // AnimFlags bits are the entire wire cost.
  GRAB_WINDOW_MIN: 1.6, // ledge top above the FEET at catch time…
  GRAB_WINDOW_MAX: 2.15, // …an overhead reach, not a waist vault
  CATCH_MAX_FALL: 14, // faster than this reads as a crash — ragdoll wins
  CATCH_MAX_RISE: 2.5, // still catches approaching a leap's apex
  HANG_WALL_GAP: 0.37, // body center off the wall (capsule r + skin)
  HANG_DROP: 1.0, // body center below the lip — close enough that the hands reach the lip (rig CLIMB_HANG tracks this)
  HANG_HOLD_TICKS: 16, // settle on the wall this long before the climb can trigger (~0.27s)
  SHIMMY_SPEED: 1.3,
  REGRAB_TICKS: 24, // after a drop, fall clear before re-catching
  MANTLE_TICKS: 60, // ~1.0s climb-up: a pull, a crest and a step-up read as three things at this length and as one lurch at 44 (ADR 0112)
  MANTLE_IN: 0.4, // how far onto the surface the mantle lands — a little past the feet the climb hooks near the edge (ADR 0112), so the body stands over them rather than out in front
  // Hang-jumps: Space leaps — straight up when there's nothing to mantle
  // (re-catch higher), sideways with A/D (the staggered-lip traverse), and
  // backward off the wall with S. Tuned so an up-leap tops out with the next
  // ledge lip (+1.2m) drifting through the catch window near its apex.
  LEAP_UP: 6.3,
  LEAP_SIDE: 3.6,
  LEAP_BACK: [4.5, 3.5], // away-from-wall, up
  LEAP_REGRAB: 10, // short: chaining catches is the point
  // Vault: running into a waist-high obstacle steps up over it — a quick
  // mantle, no button. Window sits BELOW the hang catch window (that one
  // needs an overhead reach); the 1.2m vault box stays a jump by design.
  VAULT_MIN: 0.45,
  VAULT_MAX: 1.3,
  VAULT_TICKS: 30, // ~0.5s — slow enough for the vault's beats to read as a move (rig VAULT_DUR tracks this)
  VAULT_MIN_SPEED: 2.5,
  VAULT_ARC: 0.95, // body-center apex over the obstacle TOP (m) — just clears the capsule, so it hugs the object instead of flying over it (the hand can then reach the top to plant)
  VAULT_PLANT: 0.22, // fraction of the vault the body dwells LOW at the near side, hand planted, before it swings over
  // --- Auto step-up: obstacles below the vault window get climbed while just
  // WALKING — no button, no run. Covers curbs / small crates and the gap where a
  // hand-plant vault would look silly; the foot-plant IK steps the legs for free.
  STEP_HEIGHT: 0.42, // tallest obstacle we auto-climb (just under VAULT_MIN)
  STEP_MIN_SPEED: 1.5, // must be moving into it at least this fast (m/s)
  STEP_LIFT_SPEED: 2.5, // gentle upward climb onto the step (m/s); eases to 0 near the top — a step, not a hop
  // --- Wall slide: mid-air steering INTO a nearby face becomes a sustained
  // press the solver must cancel every tick — shaving the wish to the wall
  // tangent keeps the steering honest (you brush along/down the face instead
  // of pinning yourself) and kills the press/cancel contact wobble at the
  // source. The capsule's frictionCombine 'min' is the physics backstop.
  WALL_SLIDE_PROBE: 0.5, // capsule r 0.32 + skin — engage just before contact
  // --- Wall-run (Titanfall-flavored): a fast jump moving ALONG a tall static
  // face sticks to it and runs it — a beat of reduced gravity, then it fades
  // back in and you droop off. Free look while running: the BODY follows the
  // wall tangent, not the camera. Space kicks off (steerable by look), Ctrl
  // drops, wall's end / landing / steering away all release naturally.
  WALLRUN_MIN_SPEED: 5.5, // tangent speed to engage — a sprint jump, not a stroll
  WALLRUN_ATTACH: 0.75, // side probe reach (capsule r + arm's reach, matches ledge probes)
  WALLRUN_GAP: 0.42, // body center off the face while running (r + skin)
  WALLRUN_SNAP: 6, // 1/s gap error → inward lean velocity (a soft spring, never setPosition)
  WALLRUN_SNAP_MAX: 2, // clamp on that lean (m/s) — a lean, not a yank
  WALLRUN_ALIGN: 0.55, // |v̂·tangent| to engage: running ALONG the wall; head-on is a slide
  WALLRUN_MIN_CLEAR: 0.9, // feet clearance to engage — under the 1.2m sprint-jump apex so the catch comes on the way UP, not only at the peak; still no ankle-height "runs"
  WALLRUN_TICKS: 80, // full-stick duration (~1.3s ≈ 12m at sprint)…
  WALLRUN_FADE: 25, // …then gravity fades back over this and the run droops off
  WALLRUN_GRAVITY: 0.3, // gravity multiplier while stuck — a long, shallow arc
  WALLRUN_LIFT: 1.4, // entry pops vy up to at least this: catching the wall lifts you into the run
  WALLRUN_TURN_COS: 0.95, // per-tick face-normal drift accepted (~18°): gentle curves follow, corners end the run
  WALLRUN_KICK_OUT: 4.2, // jump-off: away from the wall…
  WALLRUN_KICK_UP: 5.0, // …and up — strong, but under JUMP_VELOCITY (no wall-hop super-jump)
  WALLRUN_KICK_KEEP: 0.85, // tangent speed carried through the kick
  WALLRUN_KICK_STEER: 0.45, // kick blends toward the camera fwd this much — aim the exit mid-run
  WALLRUN_RELEASE: 0.7, // input·normal to steer OFF the wall (diagonals along it stay on)
  WALLRUN_COOLDOWN: 40, // ticks a just-left face refuses re-attach (no same-wall ladders)
  WALLRUN_SAME_COS: 0.9, // normals this parallel count as "the same wall" for the cooldown
  // --- Wall-climb (ADR 0109): the same jump into a tall face HEAD-ON runs
  // straight up it — the approach speed becomes climb speed, gravity brings it
  // down over a few strides, and it ends in a ledge catch, a kick backwards,
  // a peel, or (steered along the face) the sideways run.
  WALLCLIMB_MIN_SPEED: 5.5, // approach speed to engage — the run's bar, a sprint jump
  WALLCLIMB_ALIGN: 0.8, // v̂·(−n) to engage: within ~37° of head-on; flatter than that is the sideways run's (its own bar is 0.55 ALONG, so the two never both claim a tick)
  WALLCLIMB_CONVERT: 0.8, // fraction of the approach speed that becomes climb: a sprint's 11 → 8.8 up
  WALLCLIMB_MAX_VY: 8.5, // …capped, so a boosted run does not launch you onto a roof
  WALLCLIMB_GRAVITY: 0.9, // gravity multiplier on the climb: 8.5 m/s under 11.7 m/s² lasts 0.73 s ≈ 3.1 m of wall — three strides
  WALLCLIMB_TALL: 1.9, // the face must still be there this far above centre; a shorter wall is a mantle or a vault, and those own it
  WALLCLIMB_STALL: 0.6, // climb speed under which the run has nothing left and PEELS
  WALLCLIMB_MAX_TICKS: 70, // a hard ceiling on the climb, whatever the speed
  WALLCLIMB_MIN_TICKS: 5, // strides before a steer can turn it into a sideways run — the catch has to read first
  WALLCLIMB_TO_RUN: 0.55, // |input·tangent| that peels the climb into the sideways run
  WALLCLIMB_RUN_KEEP: 0.85, // fraction of the approach speed the sideways run inherits
  WALLCLIMB_DRIFT: 1.2, // m/s of sideways shuffle by input while climbing — enough to line up a ledge, not enough to be a run
  WALLCLIMB_PEEL_OUT: 1.0, // m/s away from the face at the peel, so the fall does not scrape it
  WALLCLIMB_KICK_OUT: 5.0, // jump-off: backwards off the face…
  WALLCLIMB_KICK_UP: 4.5, // …and up — under JUMP_VELOCITY, no wall-hop super-jump

  /** Per-tick velocity change that reads as a crash (car hit, hard fall). */
  RAGDOLL_DV: 12,
  RAGDOLL_COOLDOWN_TICKS: 180,
  CROWD_RADIUS: 0.9, // capsule Ø 0.6 + a hand's width — force starts before the meshes visibly touch
  CROWD_PUSH: 8, // ≥ SPRINT_SPEED so two sprinters stall at ~half overlap, never pass through
  /** The stagger shelf (R3): a horizontal jolt this big stumbles the body —
   *  a shove or a vehicle nudge. Walls YOU sprint into are carved out
   *  (static-face probe in pawn.ts): they keep the brace/absorb, and
   *  parkour run-ups survive. Well under the crash shelf. FEEL-TUNE. */
  STAGGER_DV: 4.5,
  STAGGER_IMPULSE: 40,
  STAGGER_BODY_TICKS: 75, // 1.25 s of stumble, easing out across the window
  /** The doll's register (R4): tuned GROUNDED (schizo ADR 0026) — reactions sized
   *  by the ×4 kick (the muscles' damping eats most of a raw N·s), ~0.45 s
   *  recovery, full-strength muscles, and a hit that swings through with a
   *  beat of overshoot. A comedic world halves MUSCLE_SCALE and pushes
   *  WOBBLE toward 1.
   *
   *  RECOVER_TICKS is the reaction's duration for BOTH the physics and the
   *  drawing: tone is replicated and the render blend weight is 1 − tone
   *  (ADR 0006), so this dial is the only clock. It used to claim it matched
   *  a render-side flinch envelope; it did not (0.45 s against 0.38 s), and
   *  nothing made it — a world that changed this got a body whose reaction
   *  lasted longer than its reaction was drawn. */
  DOLL_KICK: 4,
  DOLL_RECOVER_TICKS: 27,
  DOLL_MUSCLE_SCALE: 1,
  DOLL_WOBBLE: 0.65,

  /** 100-point vocabulary: weapons state their damage against this. */
  MAX_HEALTH: 100,
  /** Stagger: a hit damps ground speed, breaks the sprint,
   *  and blocks STARTING vault/wallrun/ledge-catch — never cancels a move
   *  in flight. Short on purpose: parkour flow survives getting shot. The
   *  window is STAGGER_TICKS at STAGGER_REF_DAMAGE points, scaled by the
   *  hit and clamped ×0.6..×2 (damage.ts). */
  STAGGER_TICKS: 15, // 0.25 s at a reference-damage hit
  STAGGER_REF_DAMAGE: 30,
  STAGGER_SPEED_MULT: 0.55,
  /** Death: ticks the corpse ragdoll lies before the respawn
   *  (the swap rides the crash-ragdoll flow; the pawn's re-possess restores
   *  health at the recorded spawn point). ~4 s — long enough to read the
   *  kill, short enough to stay a sandbox. */
  RESPAWN_TICKS: 240,
  /** Zone multipliers: TARGET policy, not the weapon's — the
   *  victim's onHit already computes the zone for the flinch, and the body
   *  being described owns what a head means. Weapons state flat damage. */
  HEADSHOT_MULT: 1.8,
  HEADSHOT_LETHAL: false,
  LEGSHOT_MULT: 0.85,
}

// ---------------------------------------------------------------------------
// Size-scaled tuning (ADR 0007) — the pawn's numbers for a body that is not
// the canonical adult.
// ---------------------------------------------------------------------------

/** How literally a bigger body should move like a bigger body. */
export interface LocomotionFeel {
  /**
   * 0 = ARCADE (every size runs at the same speed — a giant is just a big
   * player), 1 = NATURAL (speeds follow Froude's √height, so a giant strides
   * slower relative to nothing and faster relative to itself, the way a real
   * large animal does). Defaults to 1.
   *
   * This is a dial rather than a law because the honest physics is not always
   * the wanted game: in a competitive mode a tall character being genuinely
   * faster is a balance problem, not a feature.
   */
  naturalness?: number
}

/**
 * A SIZE-SCALED copy of `base` for a body of dims `dims`.
 *
 * The scaling law, by dimension rather than by taste:
 *   · LENGTHS  × the relevant body factor — reach ← arm, step ← leg, hang ←
 *     arm, probe-off-the-shell ← radius. Which factor matters: scaling a
 *     ledge-grab by height instead of arm reach gives a long-armed body hands
 *     that stop short of the lip it can visibly touch.
 *   · SPEEDS   × `spd`, the arcade↔natural interpolation of √height (above).
 *   · STRENGTH × height² — force goes with muscle cross-section.
 *   · IMPULSE  × mass × speed, which is what an impulse IS. A shove that
 *     staggers an adult should not stagger a body twice its mass.
 *
 * DURATIONS pass through unchanged, and that is a deliberate departure from
 * strict Froude (which wants time ∝ √height). Two reasons: the scripted vault
 * duration is pinned to the rig's `VAULT_DUR` by `pawn-coupling.test.ts`, and
 * a render constant cannot be per-entity without threading the morph into the
 * pose tables; and a body whose animations run at a different rate reads as lag
 * rather than as size. The visible cost is that a very large body's steps land
 * a little too quickly for its stride — the standard game compromise, named
 * here so nobody rediscovers it as a bug.
 *
 * GRAVITY, blend rates, angles, cosines, fractions and multipliers also pass
 * through: they are the world's or dimensionless.
 *
 * Determinism-safe: sqrt and arithmetic only. Every factor is EXACTLY 1 at the
 * identity morph, and the identity case returns `base` itself — so a default
 * pawn's tuning is not merely equal but the SAME object, and its golden poses
 * cannot move.
 */
export function resolvePawnTuning(
  base: PawnTuning,
  dims: BodyDims,
  feel: LocomotionFeel = {},
): PawnTuning {
  const H = dims.heightFactor
  const arm = dims.armFactor
  const leg = dims.legFactor
  const eye = dims.eyeFactor
  const crouch = dims.crouchFactor
  const rad = dims.radiusFactor
  const massF = dims.mass / BASE_MASS
  // Identity: same object, no allocation, no arithmetic to get subtly wrong.
  if (H === 1 && arm === 1 && leg === 1 && eye === 1 && crouch === 1 && rad === 1 && massF === 1) return base
  const nat = feel.naturalness ?? 1
  const spd = 1 + (Math.sqrt(H) - 1) * nat // velocity factor (√H natural ↔ 1 arcade)
  const str = H * H // strength ∝ cross-section ~ size²
  const imp = massF * spd // impulse = mass × velocity
  const v2 = (t: [number, number]): [number, number] => [t[0] * spd, t[1] * spd]
  return {
    ...base,
    // --- lengths: heights, reaches, clearances ---
    CAPSULE_HEIGHT: base.CAPSULE_HEIGHT * H,
    CAPSULE_HALF: base.CAPSULE_HALF * H,
    CROUCH_HEIGHT: base.CROUCH_HEIGHT * crouch,
    CAPSULE_HALF_CROUCHED: base.CAPSULE_HALF_CROUCHED * crouch,
    STAND_HEADROOM: base.STAND_HEADROOM * H,
    MANTLE_CLEAR: base.MANTLE_CLEAR * H,
    EYE_HEIGHT: base.EYE_HEIGHT * eye,
    EYE_HEIGHT_CROUCHED: base.EYE_HEIGHT_CROUCHED * crouch,
    SEAT_EXIT_LIFT: base.SEAT_EXIT_LIFT * H,
    GROUND_RAY: base.GROUND_RAY * H,
    GROUNDED_DIST: base.GROUNDED_DIST * H,
    SWIM_DEPTH: base.SWIM_DEPTH * H, // chest-deep is a height
    SWIM_SINK: base.SWIM_SINK * H,
    GRAB_RANGE: base.GRAB_RANGE * arm,
    INTERACT_RANGE: base.INTERACT_RANGE * arm,
    // Both pickup radii are REACHES — a bigger body stoops over a wider patch
    // of floor, the same way its interact range and its ledge grab scale
    // (ADR 0007). The dot and the tick count are angles and time: neither has
    // a size.
    PICKUP_ASSIST_RANGE: base.PICKUP_ASSIST_RANGE * arm,
    AUTO_PICKUP_RANGE: base.AUTO_PICKUP_RANGE * arm,
    CARRY_PICK_RANGE: base.CARRY_PICK_RANGE * arm,
    HANG_WALL_GAP: base.HANG_WALL_GAP * H,
    HANG_DROP: base.HANG_DROP * arm, // KEY: the hands reach the REAL lip at any size
    GRAB_WINDOW_MIN: base.GRAB_WINDOW_MIN * H, // ledge top above the FEET…
    GRAB_WINDOW_MAX: base.GRAB_WINDOW_MAX * H, // …so both are whole-body heights
    MANTLE_IN: base.MANTLE_IN * H,
    STEP_HEIGHT: base.STEP_HEIGHT * leg,
    // Probes measured off the capsule SHELL ride the radius, not the height —
    // a fat body's wall probe has further to go, a tall thin one's does not.
    WALL_SLIDE_PROBE: base.WALL_SLIDE_PROBE * rad,
    WALLRUN_GAP: base.WALLRUN_GAP * rad,
    WALLRUN_ATTACH: base.WALLRUN_ATTACH * rad,
    WALLRUN_MIN_CLEAR: base.WALLRUN_MIN_CLEAR * leg, // foot clearance — a leg length
    VAULT_MIN: base.VAULT_MIN * H,
    VAULT_MAX: base.VAULT_MAX * H,
    VAULT_ARC: base.VAULT_ARC * H,
    VAULT_PLANT: base.VAULT_PLANT * arm, // the plant hand reaches the top
    // --- speeds & velocities ---
    RUN_SPEED: base.RUN_SPEED * spd,
    SPRINT_SPEED: base.SPRINT_SPEED * spd,
    CROUCH_SPEED: base.CROUCH_SPEED * spd,
    FLY_SPEED: base.FLY_SPEED * spd,
    FLY_BOOST_SPEED: base.FLY_BOOST_SPEED * spd,
    SWIM_SPEED: base.SWIM_SPEED * spd,
    SWIM_SPRINT_SPEED: base.SWIM_SPRINT_SPEED * spd,
    SWIM_HOP: base.SWIM_HOP * spd,
    SHIMMY_SPEED: base.SHIMMY_SPEED * spd,
    STEP_LIFT_SPEED: base.STEP_LIFT_SPEED * spd,
    JUMP_VELOCITY: base.JUMP_VELOCITY * spd, // jump HEIGHT (v²/2g) then scales ∝ height
    LEAP_UP: base.LEAP_UP * spd,
    LEAP_SIDE: base.LEAP_SIDE * spd,
    LEAP_BACK: v2(base.LEAP_BACK),
    THROW_SPEED: base.THROW_SPEED * spd,
    WALLRUN_KICK_OUT: base.WALLRUN_KICK_OUT * spd,
    WALLRUN_KICK_UP: base.WALLRUN_KICK_UP * spd,
    WALLRUN_LIFT: base.WALLRUN_LIFT * spd,
    WALLRUN_SNAP_MAX: base.WALLRUN_SNAP_MAX * spd, // the m/s clamp on the lean
    CATCH_MAX_FALL: base.CATCH_MAX_FALL * spd,
    CATCH_MAX_RISE: base.CATCH_MAX_RISE * spd,
    // --- speed thresholds (track the scaled speeds) ---
    STEP_MIN_SPEED: base.STEP_MIN_SPEED * spd,
    VAULT_MIN_SPEED: base.VAULT_MIN_SPEED * spd,
    WALLRUN_MIN_SPEED: base.WALLRUN_MIN_SPEED * spd,
    // --- the knockdown shelves: Δv is a velocity, impulse is mass × velocity ---
    RAGDOLL_DV: base.RAGDOLL_DV * spd,
    STAGGER_DV: base.STAGGER_DV * spd,
    // Crowd separation: a wider body claims proportionally more ground, and
    // its push tracks its speeds so sprinters of any size still stall.
    CROWD_RADIUS: base.CROWD_RADIUS * H,
    CROWD_PUSH: base.CROWD_PUSH * spd,
    STAGGER_IMPULSE: base.STAGGER_IMPULSE * imp,
    // --- the doll's muscles ---
    // Gains are ACCELERATION-based (rad/s² per rad of error), and the
    // acceleration a muscle needs to hold a limb against gravity FALLS with
    // size: the torque required goes as m·g·L ∝ s⁴, the limb's inertia as
    // m·L² ∝ s⁵, so α = τ/I ∝ 1/s. (Froude agrees — times scale by √s, so
    // 1/s² scales by 1/s.) Leave the gains alone and a big body's muscles are
    // proportionally far too strong: it snaps to its drive pose like a puppet
    // and no tone dip reads as a hit. This is the correction that makes a
    // giant's ragdoll behave like a giant rather than a scaled-up marionette.
    DOLL_MUSCLE_SCALE: base.DOLL_MUSCLE_SCALE / H,
    // --- strength (a bigger body carries/shoves more) ---
    CARRY_MAX_MASS: base.CARRY_MAX_MASS * str,
    SHOVE_MASS_CAP: base.SHOVE_MASS_CAP * str,
    BEAM_REF_MASS: base.BEAM_REF_MASS * str,
    THROW_REF_MASS: base.THROW_REF_MASS * str,
  }
}
