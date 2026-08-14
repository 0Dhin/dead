// --- Body capsule: the sim truth (the rig only draws the character). A
// 50th-percentile adult, 1.75m tip-to-tip. CAPSULE_HALF (center → feet) is the
// reference for every ground / feet / ledge offset below — the planned crouch
// collider shrinks it in ONE place and they all track it.
export const CAPSULE_HEIGHT = 1.75 // total body height (tip to tip)
export const CAPSULE_HALF = CAPSULE_HEIGHT / 2 // 0.875 — center → bottom; feet plant here
export const MANTLE_CLEAR = 0.005 // ledge landings put the center a hair high so the feet clear the lip
// Crouch collider: while crouched the capsule folds to CROUCH_HEIGHT so it fits
// under low overhangs. Feet stay planted (contact + the script's gravity settle
// the shorter body lower), so the body CENTER sinks by (CAPSULE_HEIGHT −
// CROUCH_HEIGHT)/2 ≈ 0.28m — the rig CROUCH_DROP, EYE_HEIGHT_CROUCHED, and the
// deagle crouched anchors are all tuned to that sink (change one, revisit them).
export const CROUCH_HEIGHT = 1.2 // crouched total height — clears the test course's 1.3/1.6 clearances; standing (1.75) blocked
/** Crouched center → bottom — exported so the rig's ground fallback tracks
 *  the sunken center (the standing CAPSULE_HALF is ~0.28m too deep crouched). */
export const CAPSULE_HALF_CROUCHED = CROUCH_HEIGHT / 2
export const CROUCH_BLEND = 0.14 // crouch-amount ease per tick — a smooth sink/rise, not a snap
export const STOW_TIMEOUT_TICKS = 90 // stow flight with no hub confirm by then → back to the hand (a reject is silent)
export const TOSS_DRAW_LOCK_TICKS = 20 // no draw right after F — the gear map is stale for ~RTT and would reel the tossed gun back
export const STAND_HEADROOM = CAPSULE_HEIGHT - CROUCH_HEIGHT / 2 + 0.06 // up-probe from the crouched center to the would-be standing top (+margin); a ceiling inside this holds the fold

// --- Ground movement (WoW-flavored: snappy starts, real air control,
// slower backpedal, coyote-time jump).
export const RUN_SPEED = 7
export const SPRINT_SPEED = 11
export const CROUCH_SPEED = 3
export const BACKPEDAL_SCALE = 0.6
export const GROUND_BLEND = 0.4 // velocity blend per tick on the ground (snappy)
export const AIR_BLEND = 0.2 // mid-air steering — strong, WoW-style
export const GRAVITY = 13 // a bit over 9.81 reads game-right, not floaty
export const JUMP_VELOCITY = 5.6 // apex ≈ 1.2m with Space held
export const FALL_GRAVITY_MULT = 1.35 // heavier on the way down — snappy, not floaty
export const RELEASE_GRAVITY_MULT = 2.1 // release Space early → shorter hop
export const APEX_WINDOW = 1.6 // |vy| below this counts as the apex…
export const APEX_HANG = 0.65 // …where gravity relaxes: a beat of hang-time to aim
export const JUMP_BUFFER_TICKS = 8 // Space just before landing still jumps
export const COYOTE_TICKS = 6
export const GROUND_RAY = 1.05 // grounded probe from center; center → bottom is CAPSULE_HALF
export const GROUNDED_DIST = 0.95

// --- Fly mode (toggle on FLY_TOGGLE, off by default).
export const FLY_SPEED = 8
export const FLY_BOOST_SPEED = 26
export const FLY_BLEND = 0.16
export const FLY_STOP_BLEND = 0.24

// Eye heights, exported: the camera focus and aim correction (client) must
// agree with the grab/interact rays (here) about where the eye is.
export const EYE_HEIGHT = 0.76 // eye level 0.936H — 1.64m on a 1.75m body
export const EYE_HEIGHT_CROUCHED = 0.655 // eye offset from the CROUCHED body center. The center itself sinks ~0.28m with the crouch collider, so this rises by that much vs the old fixed-center value — the eye lands at the same world height (a ~0.38m total drop). Re-tune with CROUCH_HEIGHT.
export const SEAT_EXIT_LIFT = 1.6
export const GRAB_STIFFNESS = 40 // 1/s² spring toward the hold point
export const GRAB_DAMPING = 8 // 1/s velocity damping at the hold point
export const GRAB_MAX_ACCEL = 120
// Mass-aware beam (schizo ADR 0016): the spring's accel fades by min(1, REF/mass), so
// a prop up to REF snaps around at full authority, a 40 kg trailer gate drags
// ponderously-but-surely, and a 400+ kg vehicle barely answers a hand-beam —
// tow it instead. Raising REF re-arms the beam against heavier bodies.
export const BEAM_REF_MASS = 60
export const THROW_SPEED = 14
// Throw launch speed fades by min(1, REF/mass): light items zip at full
// THROW_SPEED, a 20 kg crate leaves as a ~5.6 m/s two-handed heave. Heavier
// worlds shouldn't yeet — this is the realism half of "punchy-realistic".
export const THROW_REF_MASS = 8

// --- Aim rules, exported: the client's cursor probe classifies targets with
// exactly these numbers/predicates, so what the crosshair promises is what
// this script does on the grab/interact tick.
export const GRAB_RANGE = 40
export const INTERACT_RANGE = 6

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
// shoving stays real gameplay: crates (20), drums (15), even a light vehicle.
export const SHOVE_MASS_CAP = 300

export const CARRY_PICK_RANGE = 2.4 // within arm's-reach-ish
// Real-mass budget (schizo ADR 0016): props weigh real kg now (crate 20, drum 15),
// so the carry ceiling is what a person can actually lug two-handed.
export const CARRY_MAX_MASS = 30
export const CARRY_STIFFNESS = 140 // much stiffer than the beam — it's IN your hands
export const CARRY_DAMPING = 20
export const CARRY_MAX_ACCEL = 280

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
export const GRAB_WINDOW_MIN = 1.6 // ledge top above the FEET at catch time…
export const GRAB_WINDOW_MAX = 2.15 // …an overhead reach, not a waist vault
export const CATCH_MAX_FALL = 14 // faster than this reads as a crash — ragdoll wins
export const CATCH_MAX_RISE = 2.5 // still catches approaching a leap's apex
export const HANG_WALL_GAP = 0.37 // body center off the wall (capsule r + skin)
export const HANG_DROP = 1.0 // body center below the lip — close enough that the hands reach the lip (rig CLIMB_HANG tracks this)
export const HANG_HOLD_TICKS = 16 // settle on the wall this long before the climb can trigger (~0.27s)
export const SHIMMY_SPEED = 1.3
export const REGRAB_TICKS = 24 // after a drop, fall clear before re-catching
export const MANTLE_TICKS = 44 // ~0.73s climb-up — deliberate, not a snap
export const MANTLE_IN = 0.45 // how far onto the surface the mantle lands
// Hang-jumps: Space leaps — straight up when there's nothing to mantle
// (re-catch higher), sideways with A/D (the staggered-lip traverse), and
// backward off the wall with S. Tuned so an up-leap tops out with the next
// course lip (+1.2m) drifting through the catch window near its apex.
export const LEAP_UP = 6.3
export const LEAP_SIDE = 3.6
export const LEAP_BACK: [number, number] = [4.5, 3.5] // away-from-wall, up
export const LEAP_REGRAB = 10 // short: chaining catches is the point
// Vault: running into a waist-high obstacle steps up over it — a quick
// mantle, no button. Window sits BELOW the hang catch window (that one
// needs an overhead reach); the 1.2m vault box stays a jump by design.
export const VAULT_MIN = 0.45
export const VAULT_MAX = 1.3
export const VAULT_TICKS = 30 // ~0.5s — slow enough for the vault's beats to read as a move (rig VAULT_DUR tracks this)
export const VAULT_MIN_SPEED = 2.5
export const VAULT_ARC = 0.95 // body-center apex over the obstacle TOP (m) — just clears the capsule, so it hugs the object instead of flying over it (the hand can then reach the top to plant)
export const VAULT_PLANT = 0.22 // fraction of the vault the body dwells LOW at the near side, hand planted, before it swings over
// --- Auto step-up: obstacles below the vault window get climbed while just
// WALKING — no button, no run. Covers curbs / small crates and the gap where a
// hand-plant vault would look silly; the foot-plant IK steps the legs for free.
export const STEP_HEIGHT = 0.42 // tallest obstacle we auto-climb (just under VAULT_MIN)
export const STEP_MIN_SPEED = 1.5 // must be moving into it at least this fast (m/s)
export const STEP_LIFT_SPEED = 2.5 // gentle upward climb onto the step (m/s); eases to 0 near the top — a step, not a hop
// --- Wall slide: mid-air steering INTO a nearby face becomes a sustained
// press the solver must cancel every tick — shaving the wish to the wall
// tangent keeps the steering honest (you brush along/down the face instead
// of pinning yourself) and kills the press/cancel contact wobble at the
// source. The capsule's frictionCombine 'min' is the physics backstop.
export const WALL_SLIDE_PROBE = 0.5 // capsule r 0.32 + skin — engage just before contact
// --- Wall-run (Titanfall-flavored): a fast jump moving ALONG a tall static
// face sticks to it and runs it — a beat of reduced gravity, then it fades
// back in and you droop off. Free look while running: the BODY follows the
// wall tangent, not the camera. Space kicks off (steerable by look), Ctrl
// drops, wall's end / landing / steering away all release naturally.
export const WALLRUN_MIN_SPEED = 5.5 // tangent speed to engage — a sprint jump, not a stroll
export const WALLRUN_ATTACH = 0.75 // side probe reach (capsule r + arm's reach, matches ledge probes)
export const WALLRUN_GAP = 0.42 // body center off the face while running (r + skin)
export const WALLRUN_SNAP = 6 // 1/s gap error → inward lean velocity (a soft spring, never setPosition)
export const WALLRUN_SNAP_MAX = 2 // clamp on that lean (m/s) — a lean, not a yank
export const WALLRUN_ALIGN = 0.55 // |v̂·tangent| to engage: running ALONG the wall; head-on is a slide
export const WALLRUN_MIN_CLEAR = 0.9 // feet clearance to engage — under the 1.2m sprint-jump apex so the catch comes on the way UP, not only at the peak; still no ankle-height "runs"
export const WALLRUN_TICKS = 80 // full-stick duration (~1.3s ≈ 12m at sprint)…
export const WALLRUN_FADE = 25 // …then gravity fades back over this and the run droops off
export const WALLRUN_GRAVITY = 0.3 // gravity multiplier while stuck — a long, shallow arc
export const WALLRUN_LIFT = 1.4 // entry pops vy up to at least this: catching the wall lifts you into the run
export const WALLRUN_TURN_COS = 0.95 // per-tick face-normal drift accepted (~18°): gentle curves follow, corners end the run
export const WALLRUN_KICK_OUT = 4.2 // jump-off: away from the wall…
export const WALLRUN_KICK_UP = 5.0 // …and up — strong, but under JUMP_VELOCITY (no wall-hop super-jump)
export const WALLRUN_KICK_KEEP = 0.85 // tangent speed carried through the kick
export const WALLRUN_KICK_STEER = 0.45 // kick blends toward the camera fwd this much — aim the exit mid-run
export const WALLRUN_RELEASE = 0.7 // input·normal to steer OFF the wall (diagonals along it stay on)
export const WALLRUN_COOLDOWN = 40 // ticks a just-left face refuses re-attach (no same-wall ladders)
export const WALLRUN_SAME_COS = 0.9 // normals this parallel count as "the same wall" for the cooldown

/** Per-tick velocity change that reads as a crash (car hit, hard fall). */
export const RAGDOLL_DV = 12
export const RAGDOLL_COOLDOWN_TICKS = 180
