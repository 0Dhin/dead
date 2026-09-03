import {
  Buttons,
  DT,
  box,
  clamp,
  cylinder,
  dCos,
  dSin,
  defineEntity,
  fixedJoint,
  qAxisAngle,
  qConj,
  qMul,
  qRotate,
  revolute,
  slot,
  vAdd,
  vSub,
  type JointDef,
  type PartDef,
  type Q4,
  type V3,
} from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import { CHROME, parkAssembly, prop, shell, tubeAlongZ } from '../kit'

/**
 * A HAND-PROPELLED WHEELCHAIR — modelled on the Everest & Jennings "Universal"
 * chrome folding chair, the hospital/rental chair everyone pictures: an X-brace
 * frame in bright chrome tube, a black vinyl sling seat and back, 24" spoked
 * rear wheels with polished HANDRIMS outboard of the tyres, 8" front casters on
 * swivelling forks, swing-hanger footplates, push handles and tipping levers.
 *
 * Catalogue dimensions for an adult standard chair, which every constant below
 * is taken from: 0.965 m long × 0.635 m wide × 0.89 m tall, seat 19.5" (0.495)
 * off the floor, 24" (0.61) rear wheels, 8" (0.20) casters, ~17 kg bare.
 *
 * ── WHY IT IS NOT A `VehicleSpec` ────────────────────────────────────────────
 *
 * The `vehicles/kit.ts` beside this folder assembles a CAR: sprung corners, an
 * Ackermann steering rack on one axle, a throttle. Every one of those is wrong
 * here, and the third is the interesting one.
 *
 * GTA V is the reference the rest of this category is tuned against, and its
 * wheelchair mods are the honest counter-example: GTA has no differential-drive
 * model at all, so a wheelchair there is authored as a tiny car — the CASTERS
 * are made the steering axle and a throttle drives the rear pair. It works, and
 * it feels like a shopping trolley, because a wheelchair does not steer. It is
 * a DIFFERENTIAL (skid-steer) machine: each hand drives one rear wheel, and you
 * turn by pushing one harder than the other or by holding one still. The front
 * casters are not steered by anything — they are free-swivelling, and they
 * follow because their axles TRAIL behind their kingpins.
 *
 * So the geometry here is the real mechanism (free casters with trail, rigid
 * axles, no rack) and the script is a differential drive. What IS taken from
 * GTA's handling vocabulary is what the kit already carries: a roll damper, a
 * low-speed traction shape, a recover, and the discipline of one spec of
 * numbers per vehicle. See docs/decisions/0095.
 *
 * ── THE STROKE ───────────────────────────────────────────────────────────────
 *
 * Propulsion is not a throttle either. Hand-rim propulsion is bi-phasic — a
 * PUSH phase with the hand on the rim (~30 % of the cycle) and a RECOVERY
 * phase with the hand off it — so the chair surges and coasts, surges and
 * coasts, about once a second. That pulse is the whole character of the thing,
 * it is what the rider's arms are visibly doing, and it is what makes the
 * controls fun rather than fiddly: see STROKE_SLOW below for the cadence model
 * and ARM_MIN for the rhythm skill it buys.
 *
 * `selfCollide: false` like every vehicle here (schizo ADR 0013) — the frame
 * tubes, the sling and the wheel dressing all overlap the parts they are welded
 * to, and intra-chair contacts would fight the welds.
 */

// ── The chair, in metres ─────────────────────────────────────────────────────

const WHEEL_R = 0.305 // 24" rear wheel — the self-propelling size
const TYRE_W = 0.036
const WHEEL_X = 0.268 // rear tyre centre-plane |x|
const AXLE_Z = 0.145 // rear axle, BEHIND the seat centre: the moment arm that decides how easily it tips back (see RIDER_MASS)
const RIM_R = 0.272 // handrim ≈ 21.5" — a thumb's width inside the tyre
const RIM_X = 0.318 // handrim plane, OUTBOARD of the tyre. That is the geometry: your hand grips air beside the wheel, not the tread
const DISC_X = 0.292 // spokes + hub plane, between tyre face and handrim

const CAST_R = 0.10 // 8" caster
const CAST_X = 0.215 // caster track, inboard of the rear wheels (real chairs narrow at the front)
const CAST_Z = -0.39 // caster KINGPIN (swivel axis) — under the front frame
/**
 * How far BEHIND its kingpin the caster's own axle sits. This one number is the
 * entire steering system: a trailing wheel generates a restoring moment the
 * instant the chair's direction of travel differs from the fork's, so the
 * casters swing round and follow with nothing driving them. Too little and the
 * chair wanders; too much and the forks flop through 180° every time you stop.
 * Real 8" casters run 40–55 mm.
 */
const CAST_TRAIL = 0.05

const FRAME_X = 0.215 // side-frame tube centre-plane
const SEAT_Y = 0.495 // sling top — 19.5" seat-to-floor
const RAIL_Y = 0.475 // seat side rails (the sling hangs off these)
const BACK_TOP = 0.925 // push-handle height
const BACK_RAKE = 0.13 // rad the back canes lean rearward
const ARM_Y = 0.715 // armrest pad top
const FOOT_Y = 0.115 // footplate top
const FOOT_Z = -0.44
const CHASSIS_Y = 0.395 // hull box centre; its top face IS the sling plane

const TUBE_R = 0.0145 // 1" chrome frame tube, near enough

// ── Palette ──────────────────────────────────────────────────────────────────

const CHROME_C = 0x9aa6b0 // plated frame tube (slot 0). Lighter than this and the cel ramp reads it as painted white, not chrome
const VINYL_C = 0x1b1d22 // black sling upholstery (slot 1)
const HANDRIM_C = 0xd2d9df // polished aluminium — brighter than the frame, so the rim reads as the thing you grab
const TYRE_C = 0x1a1c1f // grey-black solid tyre (these chairs run solids, not pneumatics)
/** The hull box, which is a COLLIDER first and a shape second. In chrome it
 *  read as a white slab bolted between the wheels (seen on the bench); dark, it
 *  reads as the shadow under the sling, which is what is actually there. */
const UNDER_C = 0x14161a

// ── Feel ─────────────────────────────────────────────────────────────────────

/**
 * MASS BUDGET (schizo ADR 0016). A bare chrome folder is ~17 kg, and the parts
 * below are authored at about that — but a seated rider contributes NOTHING to
 * this body: the seat pin ghosts the occupant's capsule (collidesWith 0), so
 * their 80 kg is not in the island at all. A chair modelled at its honest bare
 * weight is therefore a 17 kg shell being shoved around by an invisible person,
 * and it skitters off anything it touches.
 *
 * So the hull carries the occupant as ballast. The cost, stated plainly: an
 * EMPTY chair also weighs this, which is heavier than the real thing. That is
 * the smaller of the two lies — rolling resistance is near zero on casters, so
 * a 95 kg chair still rolls away from a shove; a 17 kg chair carrying a ghost
 * cartwheels off a zombie's knee.
 *
 * At the hull centre rather than at a seated person's real centre of mass
 * (~0.75 m up), and that is deliberate too: a real wheelchair tips backwards at
 * about 12° and that is why anti-tip bars exist. A chair that spends the game
 * on its back is not a vehicle. Ballasted low it sits at ~22°, which drives,
 * and the WHEELIE is a move you ask for (see WHEELIE_POP) rather than one that
 * happens to you.
 */
const RIDER_MASS = 78

/** Brisk self-propelled roll (~9.4 km/h). A fit user on a good chair does
 *  about this on the flat; a marathon racer does double, on a different chair. */
const TOP_SPEED = 2.6
/** Top speed under HEAVE (the long, hard stroke) — the sprint, not the cruise. */
const HEAVE_SPEED = 3.5
/** Backwards is awkward in a real chair: you can only reach so far behind the
 *  axle before the rim runs out of arm. */
const REVERSE_SPEED = 1.1

/**
 * THE STROKE CYCLE, in ticks. Hand-rim cadence rises with pace — about 0.9
 * pushes/s at a stroll, ~1.4/s at speed — so the cycle SHORTENS as the chair
 * speeds up, which also keeps the distance covered per push (1.5–2 m) in the
 * range a real arm sweeps a rim through.
 */
const STROKE_SLOW = 68 // ticks/cycle at a standstill — 1.13 s, 0.88 Hz
const STROKE_FAST = 40 // …at TOP_SPEED — 0.67 s, 1.5 Hz
/** Fraction of the cycle the hand is ON the rim. Measured hand-rim propulsion
 *  is ~30 % push, ~70 % recovery; the surge-and-coast that produces IS the
 *  feel of a wheelchair, so it is modelled rather than smoothed away. */
const PUSH_FRAC = 0.34
/** A HEAVE is a longer stroke — more of the cycle spent driving. */
const HEAVE_PUSH_FRAC = 0.5
/**
 * …and so is a HILL. On the flat the stroke is 34 % push and 66 % coast, and
 * the coast is most of the character. On a climb the coast is the whole
 * problem: traced up a 1:7 slope, a stroke gained 0.9 m/s in 0.38 s and the
 * next 0.7 s of free-wheeling gave nearly all of it back — the chair reached
 * the top of a hill at a centimetre a second, which is what "you can't go up
 * even a slight angle" was.
 *
 * A real user climbing does not coast. The strokes go short, fast and almost
 * continuous, and the hands never leave the rims. So the push fraction rises
 * with the grade toward this, which is that technique and not a cheat: the
 * chair is not stronger uphill, it just stops resting.
 */
const HILL_PUSH_FRAC = 0.72
/**
 * Grade at which that is fully in — the sine of the slope, which for a chair
 * sitting square on a hill is exactly its nose's world height. 0.26 is 15°
 * (about 1:4), past anything a wheelchair should be climbing, so the ramp is
 * spread across the whole range a player will actually meet.
 */
const HILL_REF = 0.26

/**
 * THE RHYTHM SKILL. A stroke's strength is how much RECOVERY the arm was given
 * before it: tapping in time with the chair's own cadence lands full strokes,
 * mashing the key lands weak ones (your hand never got back to the top of the
 * rim), and holding the key just auto-repeats at the natural cadence.
 *
 * So the optimal input is a real wheelchair cadence rather than a button-mash,
 * and a player who finds the rhythm genuinely goes faster than one who does
 * not. This is the one number that makes the controls a skill instead of a
 * throttle; lower it for a harsher skill curve.
 */
const ARM_MIN = 0.35
/**
 * Ticks a hand needs OFF the rim before it can be back on it — the physical
 * floor under the rhythm above, and the thing that stops mashing from winning.
 * Without it a mashed key simply traded strength for frequency at par
 * (measured: 18.2 m vs 15.6 m in 8 s, i.e. mashing was FASTER), because
 * shorter, weaker strokes came round proportionally sooner. A hand takes about
 * a quarter-second to leave the rim, swing forward and come down on it.
 */
const ARM_RESET = 16
/**
 * How much longer than one recovery phase a FULL arm takes, so holding the
 * key lands a shade under a perfectly timed tap. 1 would make the two
 * identical and delete the rhythm; much over it and the auto-repeat starves
 * again, which is the thing this number exists to stop.
 */
const ARM_HEADROOM = 1.12
/** Rim speed a WEAKEST-possible stroke can reach, as a fraction of the full
 *  one's. See the `reach` term in the drive loop. */
const STROKE_REACH = 0.55
/**
 * The HEAVE's extra strength comes mostly from its LONGER push window
 * (HEAVE_PUSH_FRAC), not from more force — which is what a long hard push
 * actually is, and which keeps the peak reaction torque near an ordinary
 * stroke's. At 1.75 the heave tipped the chair straight over once the arm
 * recovery was made cadence-scaled and strokes stopped weakening with speed.
 */
const HEAVE_MULT = 1.2

/** Velocity-motor factor on a driven axle during the push phase. */
const PUSH_TORQUE = 60
/**
 * Extra push authority once the rim is nearly AT the speed it is being asked
 * for, as a multiplier on the base.
 *
 * PUSH_TORQUE is held down by one thing — the drive motor's reaction pitching
 * the chair onto its back wheels — and a velocity motor's torque is
 * `f · (target − ω)`. So the tipping risk lives entirely in the GAP: it is
 * largest against a standing wheel and near zero against one already up to
 * speed. Boosting `f` as the gap closes therefore buys authority exactly where
 * the risk has gone, and it is what stops the chair creeping at its top speed
 * instead of reaching it.
 *
 * Gated on the gap and NOT on pace, which was tried first and is not the same
 * thing: a hard stroke at half speed still has a wide-open gap, and boosting
 * there popped an 18° wheelie out of a straight push (measured).
 */
const SPEED_PUSH = 2.4
/** m/s of rim gap over which that boost fades out. */
const PUSH_GAP_REF = 1.1
/**
 * A resting hand's grip on a rim that is trying to run BACKWARDS — the hill
 * hold. Sized like a light `RIM_DRAG`: enough to stop a rollback between
 * strokes, nowhere near enough to be a drive.
 */
const HILL_HOLD = 260
/** Rim speed (m/s) at or below which that hand closes. Barely above zero on
 *  purpose: every centimetre the rim runs back between strokes is a centimetre
 *  of hill paid for twice. */
const HILL_HOLD_AT = 0.02
/**
 * Hard ceiling on a stroke's motor authority while the chair is on FOUR
 * wheels — the torque above which the drive's own reaction stands it up.
 * Measured: 120 lifts the nose 34°, 250 drives the whole run on the tipping
 * levers. The cap is applied BEFORE the wheelie multiplier on purpose: a
 * wheelie has already spent the constraint this exists to respect.
 *
 * A ceiling rather than careful tuning of the four terms that feed it (arm,
 * heave, gap-closeness, cadence), because they multiply — every one of them
 * was individually reasonable when the heave flipped the chair.
 */
const PUSH_MAX = 105
/** …and during recovery: a freewheel with real rolling resistance, which is
 *  what makes a chair coast to a stop rather than roll forever. NOT zero —
 *  raw Rapier reads a zero factor as UNLIMITED force (the trailer's lesson). */
const FREEWHEEL = 3
/** A hand clamped down on the rim. Strong enough to lock a wheel, which is
 *  what a pivot turn needs. */
const GRAB_TORQUE = 2400
/** A palm RIDING a rim to slow it — the steering and braking authority. Well
 *  above PUSH_TORQUE because friction is not muscle: your hand can hold a rim
 *  back far harder than your shoulder can drive it forward. */
const RIM_DRAG = 500
/** m/s of slack before a rim counts as being asked to slow down, so ordinary
 *  cruising never trips the drag on a rounding error. */
const RIM_DRAG_SLACK = 0.12
/** Bearing friction in a caster swivel. Real casters shimmy; a frictionless
 *  revolute shimmies itself unstable, and this is the bearing that stops it. */
const SWIVEL_FRICTION = 0.35

/**
 * How hard a full turn input splits the two rims. Above 1 the inside wheel is
 * driven BACKWARDS, which is the real pivot: one hand pushes forward, the other
 * pulls back, and the chair spins on the spot inside its own footprint. That
 * turn-on-a-coin is the wheelchair's one clear advantage over every other
 * vehicle in the game and it should be easy to find.
 */
const TURN_SPREAD = 1.6
/** Floor on the inside rim's share while DRIVING: a hair of reverse, so a
 *  full-lock turn under throttle carves rather than stopping dead. */
const TURN_REVERSE_MIN = -0.35
/** Fraction of the bias taken away at TOP_SPEED (GTA's `steerSpeedFade`). */
const TURN_FADE = 0.45

/**
 * WHEELIE. Lean back (crouch) and stroke: a pitch impulse pops the casters up,
 * and while the lean is held a servo balances the chair on its rear wheels.
 * Real technique, used for curbs, kerb-drops and rough ground — and here it is
 * also how you get up anything the casters would otherwise stub into.
 *
 * `POP` is the one-shot torque impulse (N·m·s) a stroke adds while leaning;
 * `TARGET` is the nose-up sine the servo holds (0.34 ≈ 20°, the real balance
 * point); `GAIN`/`DAMP` are the PD on that angle and its rate; `CAP` bounds the
 * per-tick correction so the servo can never launch the chair.
 */
const WHEELIE_POP = 14
const WHEELIE_TARGET = 0.34
const WHEELIE_GAIN = 18
const WHEELIE_DAMP = 5
const WHEELIE_CAP = 20
/**
 * Push-torque multiplier while the chair is UP on its back wheels.
 *
 * PUSH_TORQUE is held down by one constraint and one only: the drive motor's
 * reaction runs into the hull and a strong one tips the chair over backwards
 * every stroke. On a wheelie that constraint is already spent — the chair is
 * over, deliberately, and the servo is holding it there — so the arms can pull
 * as hard as they like.
 *
 * Which is also the point of the move. Measured against a step: pushed at
 * flat, the chair clears 4 cm and stops dead at 8, which is what a kerb does
 * to a wheelchair; leaned back it cleared 8 and still stopped at 12, so the
 * wheelie was buying one caster's worth of nothing. At ×4 the rear wheels
 * drive the step the way a real user's do.
 */
const WHEELIE_PUSH = 4

/**
 * ANTI-TIP IN PITCH — the guard that makes every other push number safe.
 *
 * A stroke's motor reaction runs into the hull, so a hard enough push stands
 * the chair up whether you asked for one or not. Four separate terms feed that
 * torque (the arm, the heave, the gap-closeness, the cadence) and they
 * MULTIPLY: every one of them was individually reasonable on the day holding
 * the heave key from a standstill walked the chair straight over onto its back.
 *
 * So the constraint is enforced where it belongs — on the outcome. Past
 * `AT` (about 10° of nose-up) a couple sheds the nose-up rate, and the `CAP`
 * bounds it so a real launch off a kerb still gets air. It runs only when NO
 * wheelie was asked for: a wheelie is the case where the rider has spent this
 * constraint on purpose, and the servo owns the pitch from there.
 *
 * The damping obeys the same numerical rule the wheelie servo learned the hard
 * way — `DAMP · mass/I · dt` must stay well under 2 or an explicit integrator
 * flips its sign every tick.
 */
const PITCH_GUARD_AT = 0.18
const PITCH_GUARD_GAIN = 40
const PITCH_GUARD_DAMP = 8
const PITCH_GUARD_CAP = 26

/**
 * THE BUNNY HOP — and the input it lives on, which is the interesting half.
 *
 * Space already means "clamp the rims", and a chair that does tricks wants
 * Space to mean jump, so it means both: a TAP hops, a HOLD brakes. The clamp
 * still engages on the very first tick a hold is seen, so a brake is never
 * late; a tap just leaves a few ticks of clamp behind it that nobody can feel.
 * That is the ESCALATING PAIR the input layer already describes for shared
 * inputs (ADR 0021), kept inside the chair because it is this vehicle's
 * meaning for the bit rather than a new binding for every vehicle.
 *
 * `IMPULSE` is sized in N·s against the loaded chair: 250 on ~95 kg is 2.6 m/s
 * up, about 35 cm of air. A hop out of a WHEELIE gets the bonus, because that
 * is the real technique — you are already loaded onto the back wheels and the
 * front has nothing to lift — and because a trick that rewards being set up
 * for it is worth more than one that does not.
 */
const HOP_TAP_TICKS = 13
/**
 * Launch speed, m/s, applied as a whole-assembly Δv. `HOP_FORWARD` spends some
 * of it along the nose, so the VERTICAL share is what sets the height: 3.6 at
 * 70 % up is 2.5 m/s, about 32 cm, and out of a wheelie about 62 cm with half
 * a second of air — enough to turn a 180 in, which is the point.
 */
const HOP_SPEED = 3.6
const HOP_WHEELIE_BONUS = 1.4
/** Fraction of the hop that goes along the nose rather than up, so a hop off a
 *  ramp carries instead of stalling on the lip. */
const HOP_FORWARD = 0.3
const HOP_COOLDOWN = 26

/**
 * AIR CONTROL. Off a ramp there is nothing to push against, so the stick stops
 * being a drive and becomes attitude: left/right spins the chair about its own
 * up-axis, back/forward pitches it. That is the whole trick vocabulary — a
 * 180, a 360, a backflip, and the far more useful one, levelling the thing out
 * before it lands.
 *
 * Torque impulses per tick at full stick, mass-scaled so the budget cannot
 * change them, and capped so a long flight cannot wind up unboundedly.
 */
const AIR_YAW = 17
const AIR_PITCH = 16
const AIR_RATE_CAP = 3
/**
 * AUTO-LEVEL, and it runs exactly where the pitch control does NOT: on a
 * flight taken off under throttle, or a moment when the stick is neutral. So a
 * hop taken while driving lands flat by itself and a trick nobody is steering
 * settles instead of tumbling — while a deliberate, off-throttle,
 * stick-in-hand flight is left entirely alone, because that player has asked
 * for the attitude they are in.
 *
 * Weak on purpose: it is a nudge toward the ground plane over half a second of
 * air, not a stabiliser that flattens every jump into the same shape.
 */
const AIR_LEVEL_GAIN = 9
const AIR_LEVEL_DAMP = 2.5

/** Roll-rate damper (the kit's `antiTip`, hand-rolled). A wheelchair on two
 *  narrow contact patches SHOULD be tippable — this only sheds the slow roll a
 *  camber or a hard turn builds, and its cap lets a real hit put it over. */
const ROLL_DAMP = 3.2
const ROLL_CAP = 5.5

/** Off-stroke crawl at or below which the auto-hold stops the chair, so it can
 *  settle and sleep instead of creeping forever (the kit's CREEP_STOP). */
const CREEP_STOP = 0.25
const HOLD_DAMP = 0.8
const HOLD_MIN_CREEP = 0.02
const REST_DEBOUNCE = 90

/** Recover (X) — rigid-transform the whole chair upright, exactly the kit's
 *  gesture and for the same reason: every part moves by the same delta, so no
 *  joint is ever violated. */
const RECOVER_COOLDOWN = 120
const RECOVER_MAX_SPEED = 2
const RECOVER_UPRIGHT = 0.45
const RECOVER_LIFT = 0.12
/**
 * How far over the chair has to be before E STANDS IT UP instead of seating
 * you, as its up-axis dotted with world up. 0.6 is about 53° — unambiguously
 * on its side or its back, and well clear of anything a chair reads on a
 * slope or a kerb, so E never refuses to seat you on rough ground.
 */
const RIGHT_UP_MIN = 0.6
/** How far below the hull the ground probe looks (m). Past the caster's reach
 *  plus a wheelie's worth of lift, so a chair up on its back wheels still
 *  finds the ground it is standing on and only a real launch reads airborne. */
const GROUND_PROBE = 1.3
/**
 * Metres of clear air under the hull that count as AIRBORNE. The hull rides
 * 0.395 up and a wheelie lifts it a little further, so this sits above both
 * and below anything a real launch reaches — the chair is on the ground, on
 * one wheel, or off it, and only the third takes the air controls.
 */
const AIR_AT = 0.62

/**
 * Render-only flag bits (see EntityDef.lamps / ViewDef.emitters). Each def owns
 * its own flag namespace — no rig ever reads a wheelchair's byte.
 */
export const ChairFlags = {
  /** A hand is on a rim, driving. */
  PUSH: 1 << 0,
  /** A hand is clamped on a rim, braking. */
  GRAB: 1 << 1,
  /** Balanced on the rear wheels. */
  WHEELIE: 1 << 2,
} as const

// ── Build ────────────────────────────────────────────────────────────────────

/** Cylinder prim spun to roll about X (see PartDef.geomRot). */
const wheelGeomRot = qAxisAngle([0, 0, 1], Math.PI / 2)
/** Lateral tube axis (a cylinder's default is Y-up). */
const tubeAlongX = qAxisAngle([0, 0, 1], Math.PI / 2)
/** A frame tube tilted in the YZ plane: +φ leans its top toward +Z (rearward). */
const rakeX = (a: number): Q4 => qAxisAngle([1, 0, 0], a)
/** A frame tube tilted in the XY plane: used by the folding X-brace. */
const leanZ = (a: number): Q4 => qAxisAngle([0, 0, 1], a)

/** Chrome frame tube — cosmetic, welded, never a collider that matters. */
const tube = (
  length: number,
  pos: [number, number, number],
  geomRot?: Q4,
  r = TUBE_R,
  color: PartDef['color'] = slot(0),
): PartDef => prop({ geometry: cylinder(length, r), pos, ...(geomRot ? { geomRot } : {}), color })

/** How many chord segments a handrim is drawn from. Eight reads as a ring at
 *  every distance the chair is legible at; six is visibly a hexagon. */
const RIM_SEGS = 8
/** Diameter-spanning spokes: each prim draws TWO visible spokes, so three
 *  cylinders give the six-spoke read of a hospital wheel for three bodies. */
const SPOKE_BARS = 3

/**
 * Dress one rear wheel: hub, spokes and the segmented handrim, all welded to
 * the spinning wheel so they turn with it — the handrim especially, because
 * watching it turn under a hand is the whole point of the model.
 */
function dressRearWheel(
  parts: Record<string, PartDef>,
  joints: Record<string, JointDef>,
  name: string,
  side: number,
): void {
  const z = AXLE_Z
  const hubX = side * DISC_X
  const hub = `${name}Hub`
  parts[hub] = prop({
    geometry: cylinder(0.055, 0.036),
    geomRot: wheelGeomRot,
    pos: [hubX, WHEEL_R, z],
    color: CHROME,
  })
  joints[`weld_${hub}`] = fixedJoint(name, hub, [hubX - side * WHEEL_X, 0, 0], [0, 0, 0])

  // Spokes: bars across the full diameter, each rotated in the wheel's own
  // plane (the YZ plane — the wheel spins about X). On BOTH faces, which is
  // not decoration: the tyre prim is a solid disc, so a wheel dressed only
  // outboard shows the near wheel spoked and the far one as a bare black
  // circle from every angle (seen on the bench). A real spoked wheel is
  // mostly air and reads the same from either side; this is the cheapest
  // honest version of that.
  for (const face of [-1, 1]) {
    const faceX = side * (face < 0 ? WHEEL_X - 0.026 : DISC_X)
    for (let i = 0; i < SPOKE_BARS; i++) {
      const a = (i * Math.PI) / SPOKE_BARS
      const n = `${name}Spoke${face < 0 ? 'I' : ''}${i}`
      parts[n] = prop({
        geometry: cylinder((WHEEL_R - 0.03) * 2, 0.006),
        geomRot: rakeX(a),
        pos: [faceX, WHEEL_R, z],
        color: CHROME_C,
      })
      joints[`weld_${n}`] = fixedJoint(name, n, [faceX - side * WHEEL_X, 0, 0], [0, 0, 0])
    }
  }
  const innerHub = `${name}HubI`
  parts[innerHub] = prop({
    geometry: cylinder(0.05, 0.034),
    geomRot: wheelGeomRot,
    pos: [side * (WHEEL_X - 0.028), WHEEL_R, z],
    color: CHROME,
  })
  joints[`weld_${innerHub}`] = fixedJoint(name, innerHub, [-side * 0.028, 0, 0], [0, 0, 0])

  // Handrim: RIM_SEGS chords of the circle, each tangent to it. A chord at
  // angle θ sits at radius R·cos(π/n) and its axis is the tangent there —
  // a cylinder (default +Y) rotated about X by θ + π/2.
  const half = Math.PI / RIM_SEGS
  const chord = 2 * RIM_R * dSin(half)
  const inset = RIM_R * dCos(half)
  const rimX = side * RIM_X
  for (let i = 0; i < RIM_SEGS; i++) {
    const th = (i * 2 * Math.PI) / RIM_SEGS
    const n = `${name}Rim${i}`
    const dy = inset * dCos(th)
    const dz = inset * dSin(th)
    parts[n] = prop({
      geometry: cylinder(chord, 0.0095),
      geomRot: rakeX(th + Math.PI / 2),
      pos: [rimX, WHEEL_R + dy, z + dz],
      color: HANDRIM_C,
    })
    joints[`weld_${n}`] = fixedJoint(name, n, [rimX - side * WHEEL_X, dy, dz], [0, 0, 0])
  }
}

/**
 * STAND THE CHAIR BACK UP where it is — a rigid transform of every part to an
 * upright, yaw-preserving pose. Because they ALL move by the same delta no
 * joint is ever violated, which is the exact failure a chassis-only teleport
 * would cause; the kit's `driveScript` rights the truck the same way.
 *
 * Shared by the two things that ask for it, which want it for different
 * reasons: the driver's flip key, and E on a chair lying on its side. A
 * wheelchair on its back is not a thing you climb into — you pick it up
 * first — and that is one function, not two.
 */
function standUp(
  ctx: Parameters<NonNullable<import('@schizo/engine').EntityDef['onTick']>>[0],
  partNames: readonly string[],
  st: { lastRecover: number },
): boolean {
  const chassis = ctx.part('chassis')
  const rot = chassis.rotation()
  const nose = qRotate(rot, [0, 0, -1])
  // Yaw-only heading from the horizontal nose — half-angle construction, no
  // atan2 (determinism rule). A chair standing on its face has no yaw; fall
  // back to world −Z.
  let yawQ: Q4 = [0, 0, 0, 1]
  const hl = Math.sqrt(nose[0] * nose[0] + nose[2] * nose[2])
  if (hl > 1e-4) {
    const cosT = -nose[2] / hl
    const sinSign = Math.sign(-nose[0]) || 1
    yawQ = [0, sinSign * Math.sqrt(Math.max(0, (1 - cosT) / 2)), 0, Math.sqrt(Math.max(0, (1 + cosT) / 2))]
  }
  const cpos = chassis.position()
  // Ground under the hull (script raycasts exclude self); a miss means nothing
  // below for 20 m — bail rather than teleport over a void.
  const hit = ctx.raycast(cpos, [0, -1, 0], 20, { excludeSensors: true })
  if (!hit) return false
  st.lastRecover = ctx.tick
  const target: V3 = [cpos[0], hit.point[1] + CHASSIS_Y + RECOVER_LIFT, cpos[2]]
  const dq = qMul(yawQ, qConj(rot))
  for (const name of partNames) {
    const p = ctx.part(name)
    p.setPosition(vAdd(target, qRotate(dq, vSub(p.position(), cpos))))
    p.setRotation(qMul(dq, p.rotation()))
    p.setVelocity([0, 0, 0])
    p.setAngvel([0, 0, 0])
  }
  return true
}

function buildChair(): { def: ReturnType<typeof defineEntity>; view: ViewDef } {
  const parts: Record<string, PartDef> = {}
  const joints: Record<string, JointDef> = {}

  // ── The hull. Its top face is the sling plane, so the seat sits ON it and
  // the rider's seat pin has something real underneath.
  parts.chassis = {
    geometry: box(0.42, 0.20, 0.44),
    pos: [0, CHASSIS_Y, -0.02],
    surface: 'metal',
    density: 30, // ≈1.1 kg of frame in the box itself
    extraMass: RIDER_MASS,
    friction: 0.4,
    color: UNDER_C,
  }

  // ── Rear wheels: rigid revolutes straight off the hull. No suspension —
  // a folding wheelchair has none, and the sprung-corner machinery in the kit
  // exists to make four wheels share load, which two never have to.
  for (const side of [-1, 1]) {
    const name = side < 0 ? 'wheelL' : 'wheelR'
    parts[name] = {
      // Rounded rim: a sharp cylinder edge chatters on the ground at speed.
      geometry: cylinder(TYRE_W, WHEEL_R, 0.012),
      geomRot: wheelGeomRot,
      pos: [side * WHEEL_X, WHEEL_R, AXLE_Z],
      density: 45,
      // A 24" wheel is really ~3 kg, and this lands near it — but the number
      // that matters is the RATIO across the axle joint, not the catalogue.
      // Authored on volume alone the prim came out at 0.146 kg against an
      // 88 kg hull (600:1), and the solver could not brace that: the velocity
      // motor flung the wheel to its target regardless of grip, the tyre
      // skidded, and a straight push wandered into a spin (measured).
      // `extraMass` is the truck's own trade — "meaty but not heavy: mass
      // keeps the joints stiff" — spent here to buy 23:1.
      extraMass: 3.9,
      friction: 1.5,
      restitution: 0,
      color: TYRE_C,
    }
    joints[side < 0 ? 'axleL' : 'axleR'] = revolute('chassis', name, {
      anchorA: [side * WHEEL_X, WHEEL_R - CHASSIS_Y, AXLE_Z + 0.02],
      anchorB: [0, 0, 0],
      axis: 'x',
    })
  }

  // ── Casters. Two joints each and no motor on the first: the fork swivels
  // FREELY about its kingpin (the script only ever applies bearing friction),
  // and the wheel's axle sits CAST_TRAIL behind that kingpin, which is what
  // makes it follow. The fork carries real mass — a near-massless body between
  // hull and wheel is the textbook joint-chain instability (kit: hubMass).
  for (const side of [-1, 1]) {
    const fork = side < 0 ? 'forkL' : 'forkR'
    const cast = side < 0 ? 'castL' : 'castR'
    parts[fork] = {
      geometry: box(0.05, 0.22, 0.05),
      pos: [side * CAST_X, 0.21, CAST_Z],
      density: 60,
      extraMass: 2, // a near-massless body between hull and wheel is the textbook joint-chain instability (kit: hubMass)
      color: CHROME,
    }
    parts[cast] = {
      geometry: cylinder(0.03, CAST_R, 0.008),
      geomRot: wheelGeomRot,
      pos: [side * CAST_X, CAST_R, CAST_Z + CAST_TRAIL],
      density: 90,
      extraMass: 1.15, // same joint-stiffness trade as the rear wheels, one link further down the chain
      friction: 1.1,
      restitution: 0,
      color: TYRE_C,
    }
    joints[side < 0 ? 'swivelL' : 'swivelR'] = revolute('chassis', fork, {
      anchorA: [side * CAST_X, 0.21 - CHASSIS_Y, CAST_Z + 0.02],
      anchorB: [0, 0, 0],
      axis: 'y',
    })
    joints[side < 0 ? 'castAxleL' : 'castAxleR'] = revolute(fork, cast, {
      anchorA: [0, CAST_R - 0.21, CAST_TRAIL],
      anchorB: [0, 0, 0],
      axis: 'x',
    })
    // Fork cheeks — the two plates that straddle the caster wheel down to its
    // axle. Welded to the FORK, so they swivel with it.
    for (const cheek of [-1, 1]) {
      const n = `${fork}Cheek${cheek < 0 ? 'A' : 'B'}`
      parts[n] = prop({
        geometry: box(0.011, 0.15, 0.05),
        pos: [side * CAST_X + cheek * 0.028, 0.145, CAST_Z + 0.03],
        color: CHROME_C,
      })
      joints[`weld_${n}`] = fixedJoint(fork, n, [cheek * 0.028, -0.065, 0.03], [0, 0, 0])
    }
    const capName = `${cast}Cap`
    parts[capName] = prop({
      geometry: cylinder(0.036, 0.028),
      geomRot: wheelGeomRot,
      pos: [side * CAST_X, CAST_R, CAST_Z + CAST_TRAIL],
      color: CHROME,
    })
    joints[`weld_${capName}`] = fixedJoint(cast, capName, [0, 0, 0], [0, 0, 0])
  }

  // ── The backrest is SOLID: it is the one panel of this chair anything else
  // in the world runs into, and a sling you can walk through reads as missing.
  parts.backRest = shell({
    geometry: box(0.42, 0.40, 0.045),
    pos: [0, 0.715, 0.20],
    geomRot: rakeX(BACK_RAKE),
    density: 20,
    extraMass: 0.6,
    color: slot(1),
  })

  // ── Everything below is welded chrome and vinyl: the frame the eye reads.
  const trim: Record<string, PartDef> = {
    // Sling seat, on the hull's top face.
    seatSling: prop({ geometry: box(0.42, 0.035, 0.42), pos: [0, SEAT_Y - 0.017, -0.02], color: slot(1) }),
    // Seat side rails the sling hangs off.
    railL: tube(0.44, [-FRAME_X, RAIL_Y, -0.02], tubeAlongZ),
    railR: tube(0.44, [FRAME_X, RAIL_Y, -0.02], tubeAlongZ),
    // Back canes, raked, running up into the push handles.
    caneL: tube(0.454, [-FRAME_X, 0.70, 0.2195], rakeX(BACK_RAKE)),
    caneR: tube(0.454, [FRAME_X, 0.70, 0.2195], rakeX(BACK_RAKE)),
    // Push handles — the black grips an attendant uses.
    gripL: tube(0.14, [-FRAME_X, BACK_TOP, 0.30], tubeAlongZ, 0.017, slot(1)),
    gripR: tube(0.14, [FRAME_X, BACK_TOP, 0.30], tubeAlongZ, 0.017, slot(1)),
    // Front frame: one raked tube from the seat rail down to the footrest,
    // which is the profile that reads as a wheelchair from the side.
    postL: tube(0.378, [-FRAME_X, 0.3075, -0.3125], rakeX(0.481)),
    postR: tube(0.378, [FRAME_X, 0.3075, -0.3125], rakeX(0.481)),
    // Cross tubes and the folding X-brace under the seat — the chair's
    // signature, and the reason it is called a folding chair.
    crossFront: tube(0.40, [0, 0.30, -0.30], tubeAlongX, 0.012),
    crossRear: tube(0.40, [0, 0.30, 0.16], tubeAlongX, 0.012),
    braceA: tube(0.50, [0, 0.29, -0.06], leanZ(-1.027), 0.012),
    braceB: tube(0.50, [0, 0.29, 0.02], leanZ(1.027), 0.012),
    // Rear axle plates + stubs: frame plane 0.215 out to the wheel at 0.268.
    axlePlateL: prop({ geometry: box(0.012, 0.17, 0.055), pos: [-FRAME_X, 0.39, AXLE_Z], color: CHROME }),
    axlePlateR: prop({ geometry: box(0.012, 0.17, 0.055), pos: [FRAME_X, 0.39, AXLE_Z], color: CHROME }),
    axleStubL: tube(0.08, [-0.2465, WHEEL_R, AXLE_Z], tubeAlongX, 0.012, CHROME),
    axleStubR: tube(0.08, [0.2465, WHEEL_R, AXLE_Z], tubeAlongX, 0.012, CHROME),
    // Armrests: chrome rail, vinyl pad, and the two posts that carry them.
    armRailL: tube(0.34, [-0.245, ARM_Y - 0.02, -0.05], tubeAlongZ, 0.012),
    armRailR: tube(0.34, [0.245, ARM_Y - 0.02, -0.05], tubeAlongZ, 0.012),
    armPadL: prop({ geometry: box(0.055, 0.024, 0.26), pos: [-0.245, ARM_Y, -0.05], color: slot(1) }),
    armPadR: prop({ geometry: box(0.055, 0.024, 0.26), pos: [0.245, ARM_Y, -0.05], color: slot(1) }),
    armPostL: tube(0.23, [-0.245, 0.595, 0.10], undefined, 0.012),
    armPostR: tube(0.23, [0.245, 0.595, 0.10], undefined, 0.012),
    armFrontL: tube(0.23, [-0.245, 0.595, -0.19], undefined, 0.012),
    armFrontR: tube(0.245, [0.245, 0.595, -0.19], undefined, 0.012),
    // Footrests: a short hanger out of the front post, then the plate.
    // The hanger rakes forward-down out of the bottom of the front post, then
    // a short lateral link carries the plate INBOARD of it — the swing-hanger
    // shape, and the reason a wheelchair's feet sit ahead of its casters.
    hangerL: tube(0.16, [-FRAME_X, 0.155, -0.425], rakeX(0.75), 0.012),
    hangerR: tube(0.16, [FRAME_X, 0.155, -0.425], rakeX(0.75), 0.012),
    footTubeL: tube(0.09, [-0.175, FOOT_Y + 0.015, FOOT_Z - 0.01], tubeAlongX, 0.011),
    footTubeR: tube(0.09, [0.175, FOOT_Y + 0.015, FOOT_Z - 0.01], tubeAlongX, 0.011),
    footPlateL: prop({ geometry: box(0.13, 0.02, 0.17), pos: [-0.135, FOOT_Y, FOOT_Z], color: CHROME }),
    footPlateR: prop({ geometry: box(0.13, 0.02, 0.17), pos: [0.135, FOOT_Y, FOOT_Z], color: CHROME }),
    // Wheel locks — the little levers that jam a pad into the tyre.
    lockL: prop({ geometry: box(0.018, 0.075, 0.09), pos: [-0.238, 0.44, -0.10], color: CHROME }),
    lockR: prop({ geometry: box(0.018, 0.075, 0.09), pos: [0.238, 0.44, -0.10], color: CHROME }),
    lockArmL: tube(0.15, [-0.238, 0.475, -0.16], tubeAlongZ, 0.009, CHROME),
    lockArmR: tube(0.15, [0.238, 0.475, -0.16], tubeAlongZ, 0.009, CHROME),
    // Tipping levers: the pegs behind the rear wheels an attendant stands on
    // to lift the casters over a kerb. They poke out past the tyre.
    tipperL: tube(0.11, [-FRAME_X, 0.095, 0.40], tubeAlongZ, 0.013, CHROME),
    tipperR: tube(0.11, [FRAME_X, 0.095, 0.40], tubeAlongZ, 0.013, CHROME),
  }
  for (const [name, part] of Object.entries(trim)) {
    parts[name] = part
    const p = part.pos ?? [0, 0, 0]
    joints[`weld_${name}`] = fixedJoint('chassis', name, [p[0], p[1] - CHASSIS_Y, p[2] + 0.02], [0, 0, 0])
  }
  joints.weld_backRest = fixedJoint('chassis', 'backRest', [0, 0.715 - CHASSIS_Y, 0.22], [0, 0, 0])

  // Wheel dressing LAST — body ids are insertion-ordered, so the structural
  // parts keep their ids however much cosmetic detail is added after them.
  dressRearWheel(parts, joints, 'wheelL', -1)
  dressRearWheel(parts, joints, 'wheelR', 1)

  const PART_NAMES = Object.keys(parts)

  const def = defineEntity({
    parts,
    joints,
    selfCollide: false,
    colorSlots: [CHROME_C, VINYL_C],
    // E on a tipped chair RIGHTS it (see onInteract), and righting is a script
    // write — so the interactor must hold the entity first or the write forks
    // per replica.
    takeOnInteract: true,
    seats: {
      /**
       * The one seat, and it drives. `mount` pins the capsule CENTRE, which the
       * rig draws the PELVIS at — so this is the hip, and it wants to sit a
       * hand's width into the sling: the sling's top face is 0.495 and the hull
       * centre is 0.395, so 0.165 puts the hip at 0.56, about 6 cm in.
       *
       * It is the GEOMETRY, and it took a bug fix to be able to say that. This
       * used to read 0.066 with a long note explaining that the drawn rider
       * landed 10 cm above whatever it said — which was true, and was
       * `deriveUpright` re-solidifying the seated capsule every tick so the
       * floor ejected it ([ADR 0096](../../../docs/decisions/0096-a-ragdoll-lets-go-of-its-seat.md)).
       * A wheelchair is the first seat low enough for a 1.75 m capsule pinned
       * at the hip to be a third of the way into the ground, which is why the
       * truck never showed it.
       *
       * z 0.05 sits the hips back on the sling against the backrest, where a
       * rider actually sits — forward of that and the arms overshoot the
       * handrims. `riderHalf` 0.875 (the default pawn's standing capsule half)
       * makes it size-adaptive: a short rider sits low, a tall one sits tall,
       * both with their seat on the sling.
       *
       * `exit` plants the leaver BESIDE the chair, clear of the wheel: |x| of
       * a rear tyre face (0.286) plus the pawn's radius (0.32) plus margin.
       */
      rider: {
        part: 'chassis',
        mount: [0, 0.165, 0.05],
        exit: [0.72, 0.5, -0.02],
        riderHalf: 0.875,
        drives: true,
        posture: 'wheelchair',
        /**
         * NO SEATBELT. A shove-class hit at or over this throws the rider out
         * — the doll tumbles, the chair rolls on, and you get up somewhere
         * behind it (`SeatDef.ejectImpulse`).
         *
         * Set between the walker's swipe and the big zombies': a tiny (18)
         * and an ordinary walker (48) rock the chair and leave you in it, a
         * super (70) or a tank (80) puts you on the tarmac, and anything
         * vehicle-class always does. That shelf IS the chair's risk: it is
         * faster than walking and it costs you the ability to take a real hit
         * standing up. A truck declares nothing here and keeps its driver
         * through anything short of death, which is what a closed cab is.
         */
        ejectImpulse: 65,
      },
    },
    // The caster swivels are motor-driven (bearing friction) and would flop
    // free between state-stream snaps on a replica that runs no script — the
    // truck's remote steered-wheel thrash, caster edition. Axles stay OFF the
    // list: wheels must keep rolling on their streamed angvel between packets.
    remoteHoldJoints: ['swivelL', 'swivelR'],
    state: () => ({
      prevButtons: 0,
      /** Last tick's throttle magnitude — the throttle's own rising edge. */
      prevFwd: 0,
      justSeated: false,
      /** Ticks into the current stroke cycle; -1 = no stroke running. */
      strokeT: -1,
      /** Length of the running stroke, in ticks (captured at its start). */
      strokeLen: STROKE_SLOW,
      /** Ticks of the running stroke that are PUSH. */
      strokePush: 0,
      /** Strength of the running stroke, 0..1 — how much recovery the arm got. */
      strokeGain: 0,
      /** Recovery accumulated since the last stroke ended, 0..1. */
      armReady: 1,
      /** Ticks since the hand last left the rim (see ARM_RESET). */
      offRim: ARM_RESET,
      /** Per-side demand captured at the stroke's start, so a stroke commits. */
      sideL: 0,
      sideR: 0,
      restTicks: 0,
      lastRecover: -1000,
      /** The wheelie LATCH: 1 while balanced on the rear wheels (see WHEELIE_POP). */
      wheelieOn: 0,
      /** Ticks Space has been held — a tap hops, a hold brakes (HOP_TAP_TICKS). */
      jumpHeld: 0,
      lastHop: -1000,
      /** Airborne last tick, and whether this flight took off off-throttle —
       *  the gate on air PITCH (see AIR_PITCH). */
      wasAir: 0,
      airTrim: 0,
    }),
    onPossess(ctx, _client, seat) {
      // The E press that seated the rider may still be held on the first
      // possessed tick — sync edges so it cannot instantly unseat.
      if (seat === 'rider') (ctx.state as { justSeated: boolean }).justSeated = true
    },
    onTick(ctx) {
      const st = ctx.state as {
        prevButtons: number
        prevFwd: number
        justSeated: boolean
        strokeT: number
        strokeLen: number
        strokePush: number
        strokeGain: number
        armReady: number
        offRim: number
        sideL: number
        sideR: number
        restTicks: number
        lastRecover: number
        wheelieOn: number
        jumpHeld: number
        lastHop: number
        wasAir: number
        airTrim: number
      }
      const inp = ctx.input()
      if (st.justSeated) {
        st.justSeated = false
        st.prevButtons = inp.buttons
      }
      const chassis = ctx.part('chassis')
      const v = chassis.velocity()
      const speed = Math.sqrt(v[0] * v[0] + v[2] * v[2])
      const rot = chassis.rotation()
      const nose = qRotate(rot, [0, 0, -1])
      const up = qRotate(rot, [0, 1, 0])
      const right = qRotate(rot, [1, 0, 0])
      const driven = ctx.possessor() !== null
      // THE GROUND UNDER THE CHAIR — one ray a tick, and every pitch judgement
      // below is made against it rather than against world up.
      //
      // They all used to read `nose[1]`, the nose's WORLD height, which on a
      // slope is the slope: driving up a 12° hill reads a permanent 21° of
      // nose-up, so the anti-tip guard fired continuously and tried to shove
      // the chair's nose into the hill it was climbing, and a wheelie balanced
      // to the horizon instead of to the ground it was rolling on. A chair on
      // a hill is not tipping over; it is on a hill.
      //
      // No hit means airborne, and world up is the right answer there — off a
      // ramp there is no slope to be square to.
      const probe = ctx.raycast(chassis.position(), [0, -1, 0], GROUND_PROBE, { excludeSensors: true })
      const groundDist = probe ? probe.distance : Infinity
      const airborne = groundDist > AIR_AT
      const gUp: V3 = probe && !airborne ? probe.normal : [0, 1, 0]
      /** Nose-up relative to the GROUND — the sine of the chair's own pitch. */
      const rise = nose[0] * gUp[0] + nose[1] * gUp[1] + nose[2] * gUp[2]

      // ── What the hands are asking for.
      //
      // TWO LAYERS, and they compose. The stick layer (W/S + A/D) is a stroke
      // with a differential bias, which is how anyone will drive it first. The
      // RIM layer is one button per hand — GRAB is the left rim, THROW the
      // right — and it is the reason this vehicle exists: on a pad those are
      // the two triggers, so each trigger is one wheel, and pulling one is a
      // turn, pulling both is a straight push, and pulling them alternately is
      // exactly what your arms would be doing. A rim button OVERRIDES the
      // stick for its own side, so the two never fight.
      const fwd = driven ? -inp.move[2] : 0
      const turn = driven ? inp.move[0] : 0
      const heave = driven && (inp.buttons & Buttons.BOOST) !== 0
      const clamped = driven && (inp.buttons & Buttons.JUMP) !== 0
      // THE WHEELIE IS A LATCH, not a hold. Tap to come up, tap to come down.
      //
      // Held, it was a button you had to keep down through everything else the
      // hands are doing — steering, stroking, grabbing a rim — and the move it
      // gates is the one you want to STAY in: over rough ground, up a kerb,
      // across a gap the casters would stub into. A latch is also what the
      // real technique is: you get the front up and then you are up, and you
      // put it down when you mean to.
      //
      // It drops itself on the two things that end a wheelie whether you meant
      // them or not — letting go of the chair, and going over — so nothing
      // can leave the servo running on a chair nobody is balancing.
      const leanPressed = driven && (inp.buttons & Buttons.CROUCH) !== 0 && (st.prevButtons & Buttons.CROUCH) === 0
      if (leanPressed) st.wheelieOn = st.wheelieOn === 1 ? 0 : 1
      if (!driven || up[1] < 0.3) st.wheelieOn = 0
      const leaning = st.wheelieOn === 1
      // GRAB / AIM / CROUCH are the three bits the DRIVE input context leaves
      // free (`packages/client/src/input/stock.ts`) — `pushLeft`, `pushRight`
      // and `lean`. A car ignores all three.
      const handL = driven && (inp.buttons & Buttons.GRAB) !== 0
      const handR = driven && (inp.buttons & Buttons.AIM) !== 0
      // A rim button on its own pushes forward; with S held it pulls back.
      const handDir = fwd < -0.1 ? -1 : 1
      // Driving: the turn BIASES the two rims (push one harder than the
      // other) and the chair carves. Standing still: the same stick is a
      // PIVOT — one rim forward, one back, which spins the chair inside its
      // own footprint. Both are things a real user does with the same hands,
      // and the split means a keyboard's ±1 steering is forgiving at speed
      // and still gets the turn-on-a-coin when it stops.
      //
      // The bias FADES with pace, which is GTA's `steerSpeedFade` applied to a
      // differential: the rim-speed difference a given stick asks for turns
      // the chair at (Δv / track), and the track is only 0.54 m — so an
      // unfaded full lock at cruise is a 0.9 m radius, which is a spin, not a
      // turn. Faded, a standstill still pivots on a coin.
      const rolling = Math.abs(fwd) > 0.1
      const spread = TURN_SPREAD * (1 - TURN_FADE * clamp(speed / TOP_SPEED, 0, 1))
      const stickL = rolling ? fwd * clamp(1 + turn * spread, TURN_REVERSE_MIN, 1) : turn
      const stickR = rolling ? fwd * clamp(1 - turn * spread, TURN_REVERSE_MIN, 1) : -turn
      const demandL = handL ? handDir : handR ? 0 : stickL
      const demandR = handR ? handDir : handL ? 0 : stickR
      const wantStroke = Math.abs(demandL) > 0.05 || Math.abs(demandR) > 0.05
      // Asked to go BACKWARDS — a slower scale, because you can only reach so
      // far behind the axle. A rim button held with it is still a backward
      // pull, so it takes the same cap.
      const reversing = fwd < -0.1
      // Clamping BOTH rims stops the chair; clamping one while steering is the
      // pivot brake, and the free hand must still be able to stroke.
      const bothClamped = clamped && Math.abs(turn) < 0.3

      // ── The stroke machine. A stroke is a fixed run of ticks that COMMITS:
      // once it starts, its length, its push window, its strength and its two
      // side demands are fixed, so the chair's surge is a real event rather
      // than a per-tick read of the keyboard. That commitment is what the
      // rider's arms are animating (content/pawn/chair-clips.view.ts derives
      // the same beat from the acceleration it produces).
      const cadence = clamp(speed / TOP_SPEED, 0, 1)
      const pushing = st.strokeT >= 0 && st.strokeT < st.strokePush
      if (st.strokeT >= 0) {
        st.strokeT++
        if (st.strokeT >= st.strokeLen) st.strokeT = -1
      }
      // Recovery: the arm comes back to the top of the rim over the tail of a
      // cycle. Between strokes it keeps recovering, so a patient player always
      // has a full arm.
      st.offRim = pushing ? 0 : st.offRim + 1
      // The arm comes back over THIS pace's recovery phase, not over a fixed
      // number of ticks. Fixed, the arm recovered at a standstill's rate while
      // the cycle shortened with speed — so the faster you went the weaker
      // every stroke got (measured: arm 0.86 at a crawl, 0.74 at pace), which
      // is backwards, and it is what "hard to gain speed when wheeling fast"
      // was. `ARM_HEADROOM` leaves a sliver a held key cannot reach, so a
      // well-timed tap is still worth something.
      const cycleNow = STROKE_SLOW + (STROKE_FAST - STROKE_SLOW) * cadence
      if (!pushing) st.armReady = clamp(st.armReady + 1 / (cycleNow * (1 - PUSH_FRAC) * ARM_HEADROOM), 0, 1)
      // Start one: either the cycle ran out and the input is still held (the
      // auto-repeat), or the player re-triggered inside the recovery window
      // (the rhythm — an early tap is a shorter cycle, which is faster, but it
      // spends an arm that has not finished coming back).
      // A TAP re-triggers: either a rim button changed, the throttle was
      // re-pressed, or the cycle simply ran out under a held input (the
      // auto-repeat). Edge-detecting the throttle as well as the rims is what
      // gives the KEYBOARD the same rhythm the pad's two triggers have.
      const tapped =
        wantStroke &&
        ((inp.buttons & (Buttons.GRAB | Buttons.AIM)) !== (st.prevButtons & (Buttons.GRAB | Buttons.AIM)) ||
          (Math.abs(fwd) > 0.5 && st.prevFwd <= 0.5) ||
          st.strokeT < 0)
      if (wantStroke && !pushing && tapped && !bothClamped && st.offRim >= ARM_RESET) {
        const len = Math.round(cycleNow)
        // A tired arm gives a SHORTER as well as a weaker push — it never got
        // back to the top of the rim, so it has less rim to sweep. Both terms
        // together are the skill: a mashed stroke lands about an eighth of a
        // timed one's impulse, so the fastest input is a real wheelchair
        // cadence rather than the fastest fingers.
        const arm = ARM_MIN + (1 - ARM_MIN) * st.armReady
        st.strokeLen = len
        // The stroke gets LONGER as the hill gets steeper (see HILL_PUSH_FRAC)
        // — the same technique change a real user makes, and the difference
        // between a climbable slope and a wall.
        const flat = heave ? HEAVE_PUSH_FRAC : PUSH_FRAC
        const frac = flat + (HILL_PUSH_FRAC - flat) * clamp(nose[1] / HILL_REF, 0, 1)
        st.strokePush = clamp(Math.round(len * frac * arm), 3, len - 3)
        st.strokeGain = arm * (heave ? HEAVE_MULT : 1)
        st.armReady = 0
        st.sideL = demandL
        st.sideR = demandR
        st.strokeT = 0
      }
      const onRim = st.strokeT >= 0 && st.strokeT < st.strokePush

      // ── Drive the axles. A HAND ON A RIM DOES TWO DIFFERENT THINGS, and
      // conflating them is what made the first cut of this steer like a barge:
      //
      //   PUSH — muscle, and only during the stroke's own window. Deliberately
      //     gentle (PUSH_TORQUE), because the motor's reaction torque runs
      //     straight into the hull and a strong one pitches the chair onto its
      //     back wheels every single stroke (measured: at 250 the chair drove
      //     the entire test on its tipping levers).
      //   DRAG — friction, whenever the hand asks a rim to run SLOWER than it
      //     is running. A palm slowing a rim is not muscle and has no such
      //     limit, so it gets real authority (RIM_DRAG). This is how a chair
      //     turns at speed, how it brakes, and how one-handed steering works.
      //
      // With one shared gentle motor the inside rim was told to slow and could
      // not: a half-lock turn at pace measured 10° in three seconds. Split,
      // the same input carves.
      const top = (heave ? HEAVE_SPEED : TOP_SPEED)
      const back = REVERSE_SPEED
      // A stroke that grabbed low on the rim cannot spin it up as far — see
      // STROKE_REACH. Without this term rolling resistance is so low (0.21
      // m/s²) that ANY stroke tops the chair back up at cruise and every input
      // style converged on the same speed; with it the rhythm is legible.
      const reach = STROKE_REACH + (1 - STROKE_REACH) * Math.min(1, st.strokeGain)
      const cruise = (reversing ? back : top) * reach
      // Already up on the back wheels? Computed BEFORE the drive loop, which
      // reads it: the servo below owns the pitch from here on, so the push
      // can stop protecting against its own reaction (see WHEELIE_PUSH).
      const onBackWheels = leaning && driven && up[1] > 0.3 && rise > 0.12
      const cAv = chassis.angvel()
      const holding = bothClamped || (driven && !onRim && speed <= CREEP_STOP && !wantStroke) || (!driven && speed <= CREEP_STOP)
      for (const side of [-1, 1]) {
        const joint = side < 0 ? 'axleL' : 'axleR'
        // A clamped rim: both hands, or — with a turn held — only the INSIDE
        // one, which is the pivot brake a chair spins around.
        if (clamped && (Math.abs(turn) < 0.3 || (turn > 0 ? side > 0 : side < 0))) {
          ctx.motor(joint).velocity(0, GRAB_TORQUE)
          continue
        }
        // This rim's forward surface speed, in m/s. The axle runs along the
        // hull's own +X, so the spin is the wheel's angular velocity relative
        // to the hull resolved on that axis — and NEGATIVE spin about +X rolls
        // the chair toward −Z, its nose (the convention the kit states for the
        // truck), hence the sign.
        const wAv = ctx.part(side < 0 ? 'wheelL' : 'wheelR').angvel()
        const spin = (wAv[0] - cAv[0]) * right[0] + (wAv[1] - cAv[1]) * right[1] + (wAv[2] - cAv[2]) * right[2]
        const rimSpeed = -spin * WHEEL_R
        // The STEERING hand reads this tick's input; the PUSHING hand rides
        // the demand its stroke committed to. That split is the two hands:
        // one is mid-stroke, the other is riding the rim deciding the line.
        const live = side < 0 ? demandL : demandR
        const want = cruise * clamp(live, -1, 1)
        // DRAG is for STEERING and BRAKING, never for capping speed: this rim
        // is the one being held back (its hand is asking for less than the
        // other's), or it is being pulled backwards. Without that gate,
        // letting go of the heave while still pushing made the chair brake
        // itself from 3.3 to 2.6 m/s with the full drag authority — a hard
        // stop for taking a finger off Shift.
        const steering = live < Math.max(demandL, demandR) - 0.05 || live < -0.05
        if (wantStroke && steering && want < rimSpeed - RIM_DRAG_SLACK) {
          ctx.motor(joint).velocity(-want / WHEEL_R, RIM_DRAG)
          continue
        }
        const demand = side < 0 ? st.sideL : st.sideR
        if (onRim && demand !== 0) {
          const target = cruise * clamp(demand, -1, 1)
          // Authority rises as the gap closes (see SPEED_PUSH) — and a wheelie
          // spends the tipping constraint outright, so it takes the lot.
          const close = 1 + SPEED_PUSH * clamp(1 - Math.abs(target - rimSpeed) / PUSH_GAP_REF, 0, 1)
          const arms = Math.min(PUSH_MAX, PUSH_TORQUE * st.strokeGain * close)
          ctx.motor(joint).velocity(-target / WHEEL_R, arms * (onBackWheels ? WHEELIE_PUSH : 1))
          continue
        }
        // THE HILL HOLD, and it must sit BELOW the push or it eats it: a rim
        // starts every stroke at rest, so a hold that ran first clamped the
        // wheel to zero before the push could ever turn it (measured — the
        // chair stopped climbing anything at all).
        //
        // A rim running backwards under a hand asking for forwards is a chair
        // sliding down a hill, and the hand stops it, because on a slope you
        // never let go of the rims between strokes — you rest on them. It is a
        // HOLD and not a drive: it can stop a rollback and can never start a
        // climb, so the stroke still does all the work.
        if (wantStroke && live > 0.05 && rimSpeed < HILL_HOLD_AT) {
          ctx.motor(joint).velocity(0, HILL_HOLD)
          continue
        }
        // Freewheel. Zeroing the target with a small factor IS the rolling
        // resistance; a zero factor would read as UNLIMITED force in Rapier
        // and lock the wheel (the trailer's measured lesson).
        ctx.motor(joint).velocity(0, FREEWHEEL)
      }

      // ── Caster bearing friction. The swivels have no position motor at all
      // — they are free, which is what a caster is — but a frictionless
      // revolute shimmies itself apart, so each gets the drag a real bearing
      // has. A constant motor target never wakes a sleeping body, so a parked
      // chair still sleeps to zero cost.
      ctx.motor('swivelL').velocity(0, SWIVEL_FRICTION)
      ctx.motor('swivelR').velocity(0, SWIVEL_FRICTION)

      // ── The wheelie. One tap of the latch pops the casters up and a PD servo
      // holds the chair balanced on its two rear wheels until the next tap.
      //
      // Trig-free by construction: `rise` IS the sine of the chair's pitch
      // ABOVE THE GROUND (not above the horizon — see the ground probe), and
      // the pitch rate comes straight off the angular velocity.
      let wheelie = 0
      // …and NOT while airborne. The servo balances against the ground, and
      // off a ramp there is no ground: left running it fought the stick for
      // the chair's attitude, which is why a backflip turned 3° and a
      // nose-down turned 39° off the same jump.
      if (leaning && driven && !airborne && up[1] > 0.3) {
        const av = chassis.angvel()
        const pitchRate = av[0] * right[0] + av[1] * right[1] + av[2] * right[2]
        // Torque about the body's +X (`right`) raises the nose: R_x(φ) takes
        // (0,0,−1) to (0, sin φ, −cos φ), so nose[1] IS the sine of the pitch
        // and a positive couple about `right` increases it.
        // The pop rides the LATCH's own edge, so asking for a wheelie gets one
        // — standing still, coasting, mid-stroke, whenever. It used to wait
        // for a stroke's first tick, which meant the move silently did nothing
        // unless you happened to be pushing at that moment.
        if (leanPressed && rise < 0.15) chassis.applyTorqueImpulse([right[0] * WHEELIE_POP, right[1] * WHEELIE_POP, right[2] * WHEELIE_POP])
        const err = WHEELIE_TARGET - rise
        const corr = clamp(err * WHEELIE_GAIN - pitchRate * WHEELIE_DAMP, -WHEELIE_CAP, WHEELIE_CAP) * chassis.mass() * DT
        chassis.applyTorqueImpulse([right[0] * corr, right[1] * corr, right[2] * corr])
        if (rise > 0.12) wheelie = 1
      }

      // ── THE BUNNY HOP (see HOP_TAP_TICKS): Space taps to jump and holds to
      // brake. The clamp above already ran this tick, so a hold is never late;
      // this only fires on the RELEASE of a short press.
      // Read the counter BEFORE clearing it: the hop fires on the RELEASE, and
      // the release is the first tick the button is no longer down.
      const heldFor = st.jumpHeld
      st.jumpHeld = clamped ? st.jumpHeld + 1 : 0
      const hopped =
        driven &&
        !clamped &&
        heldFor > 0 &&
        heldFor <= HOP_TAP_TICKS &&
        !airborne &&
        ctx.tick - st.lastHop > HOP_COOLDOWN
      if (hopped) {
        st.lastHop = ctx.tick
        // A uniform Δv on EVERY part, not an impulse on the hull — the same
        // reasoning the recover's rigid transform uses. Impulsed alone the
        // chassis lifts against its own axles and the wheels, still on the
        // ground, haul it straight back down: measured at 12 cm of hop where
        // the arithmetic said 34. Given to the whole assembly it leaves
        // together, and no joint is violated.
        //
        // Out of a wheelie it is bigger — the real technique, already loaded
        // onto the back wheels with no front end to pick up.
        const dv = HOP_SPEED * (wheelie ? HOP_WHEELIE_BONUS : 1)
        const kick: V3 = [
          nose[0] * dv * HOP_FORWARD,
          dv * (1 - HOP_FORWARD) + nose[1] * dv * HOP_FORWARD,
          nose[2] * dv * HOP_FORWARD,
        ]
        for (const name of PART_NAMES) {
          const part = ctx.part(name)
          const pv = part.velocity()
          part.setVelocity([pv[0] + kick[0], pv[1] + kick[1], pv[2] + kick[2]])
        }
      }

      // ── AIR CONTROL (see AIR_YAW). Off the ground the stick is attitude, not
      // drive: a spin about the chair's own up-axis and a pitch about its
      // right. Capped by rate so a long flight cannot wind up, and it is the
      // levelling-out before a landing that earns this far more than the
      // flips do.
      // PITCH is gated on the throttle being RELEASED at some point in the
      // flight, and that gate is the whole difference between a trick and a
      // trap. The pitch axis IS the
      // throttle axis, and a player holds the throttle — so an ungated version
      // nose-dived every single hop taken while driving, and four hops in a
      // row put the chair on its back and the rider on the tarmac (measured;
      // at zero pitch the same four hops land upright every time). Let off
      // before the lip and the stick is yours; hold it and the chair just
      // jumps. Yaw needs no such gate: nobody holds a turn while driving
      // straight, and if they do, a spin is what they asked for.
      //
      // "At some point in the flight" rather than "at the moment of takeoff",
      // because the moment of takeoff is a tick the player cannot feel: the
      // first version latched there and the control was unreachable unless you
      // happened to be off the throttle on exactly the frame the hull cleared
      // AIR_AT. Once let go, the stick is yours for the rest of the flight.
      if (!airborne) st.airTrim = 0
      else if (Math.abs(fwd) < 0.1) st.airTrim = 1
      st.wasAir = airborne ? 1 : 0
      if (airborne && driven) {
        const av = chassis.angvel()
        const yawRate = av[0] * up[0] + av[1] * up[1] + av[2] * up[2]
        const pitchRate = av[0] * right[0] + av[1] * right[1] + av[2] * right[2]
        const yawT = -turn * AIR_YAW * (Math.abs(yawRate) < AIR_RATE_CAP ? 1 : 0) * chassis.mass() * DT
        const steering = st.airTrim === 1 && Math.abs(fwd) > 0.1
        const pitT = steering
          ? -fwd * AIR_PITCH * (Math.abs(pitchRate) < AIR_RATE_CAP ? 1 : 0) * chassis.mass() * DT
          : // Nobody is flying it: bring the nose toward level so it lands on
            // its wheels (see AIR_LEVEL_GAIN).
            clamp(-nose[1] * AIR_LEVEL_GAIN - pitchRate * AIR_LEVEL_DAMP, -6, 6) * chassis.mass() * DT
        chassis.applyTorqueImpulse([
          up[0] * yawT + right[0] * pitT,
          up[1] * yawT + right[1] * pitT,
          up[2] * yawT + right[2] * pitT,
        ])
      }

      // ── Anti-tip in PITCH (see PITCH_GUARD_AT): the chair may lift its nose
      // under a hard stroke and may not walk over backwards on one. Skipped
      // entirely while a wheelie is latched — that is the rider spending this
      // constraint deliberately, and the servo above owns the pitch instead.
      if (!leaning && driven && !airborne && rise > PITCH_GUARD_AT && up[1] > 0.3) {
        const av = chassis.angvel()
        const pitchRate = av[0] * right[0] + av[1] * right[1] + av[2] * right[2]
        const shed = clamp(
          (rise - PITCH_GUARD_AT) * PITCH_GUARD_GAIN + Math.max(0, pitchRate) * PITCH_GUARD_DAMP,
          0,
          PITCH_GUARD_CAP,
        ) * chassis.mass() * DT
        chassis.applyTorqueImpulse([right[0] * -shed, right[1] * -shed, right[2] * -shed])
      }

      // ── Roll damper. A wheelchair on two narrow patches SHOULD tip; this
      // only sheds the slow roll a camber or a hard pivot builds, and the cap
      // lets an impulsive hit put it over anyway. Pure roll couple (equal and
      // opposite vertical impulses at ±lateral offsets → no lift), mass-scaled.
      if (speed > 0.3) {
        const av = chassis.angvel()
        const rollRate = av[0] * nose[0] + av[1] * nose[1] + av[2] * nose[2]
        const rl = Math.sqrt(right[0] * right[0] + right[2] * right[2])
        const latH: V3 = rl > 1e-4 ? [right[0] / rl, 0, right[2] / rl] : [1, 0, 0]
        const f = clamp(rollRate * ROLL_DAMP, -ROLL_CAP, ROLL_CAP) * chassis.mass() * DT
        const c = chassis.position()
        const arm: V3 = [latH[0] * 0.28, 0, latH[2] * 0.28]
        chassis.applyImpulseAt([0, f, 0], vAdd(c, arm))
        chassis.applyImpulseAt([0, -f, 0], vSub(c, arm))
      }

      // ── Auto-hold. The freewheel only resists; without a real hold, any
      // residual creep (the spawn settle, a nudge, dismounting) rolls forever
      // and the chair never sleeps. Debounced when nobody is aboard so it can
      // never fire during the settle.
      st.restTicks = holding ? st.restTicks + 1 : 0
      if (holding && (driven || st.restTicks > REST_DEBOUNCE) && speed > HOLD_MIN_CREEP) {
        chassis.applyImpulse([-v[0] * HOLD_DAMP * chassis.mass(), 0, -v[2] * HOLD_DAMP * chassis.mass()])
      }

      // ── Recover (X): stand the chair back up where it is.
      const flipPressed = (inp.buttons & Buttons.FLY_TOGGLE) !== 0 && (st.prevButtons & Buttons.FLY_TOGGLE) === 0
      if (
        flipPressed &&
        driven &&
        ctx.tick - st.lastRecover > RECOVER_COOLDOWN &&
        !chassis.jointed() &&
        (speed < RECOVER_MAX_SPEED || up[1] < RECOVER_UPRIGHT)
      ) {
        standUp(ctx, PART_NAMES, st)
      }

      // Render intent (never hashed — see EntityDef.lamps / ViewDef.emitters).
      ctx.setAnim(0, (onRim ? ChairFlags.PUSH : 0) | (clamped ? ChairFlags.GRAB : 0) | (wheelie ? ChairFlags.WHEELIE : 0))

      // E exits (edge-triggered; the seat-taking press is swallowed above).
      const exitPressed = (inp.buttons & Buttons.INTERACT) !== 0 && (st.prevButtons & Buttons.INTERACT) === 0
      if (exitPressed && driven) ctx.unseat()
      st.prevButtons = inp.buttons
      st.prevFwd = Math.abs(fwd)

      // The weld lattice rings below Rapier's sleep threshold forever — hand
      // -park it once settled (see the kit's parkAssembly for the numbers).
      parkAssembly(ctx, PART_NAMES, driven, speed)
    },
    onInteract(ctx) {
      // A CHAIR ON ITS SIDE IS PICKED UP, NOT CLIMBED INTO. E does the obvious
      // thing for the state the chair is in: stand it back up, and it takes a
      // second press to sit down — which is the order the real gesture has.
      //
      // Riding on `takeOnInteract`, which is what makes this sound: rigidly
      // transforming a chair is a script WRITE, and a neutral script's writes
      // fork per replica because `onInteract` runs on exactly one of them.
      // Taking the entity first makes the interactor its single writer and the
      // righting streams like any other driven motion (the ancestor's ADR
      // 0010). The driver's own flip key needs none of that — a possessed
      // script is already the single writer.
      if (ctx.seatOccupant('rider') !== null) return
      const st = ctx.state as { lastRecover: number }
      const up = qRotate(ctx.part('chassis').rotation(), [0, 1, 0])
      if (up[1] < RIGHT_UP_MIN) {
        if (ctx.tick - st.lastRecover > RECOVER_COOLDOWN) standUp(ctx, PART_NAMES, st)
        return
      }
      ctx.requestSeat('rider')
    },
  })

  const view: ViewDef = {
    // Explicit footprint — auto-derive ignores geomRot, so the spun wheels and
    // raked tubes would skew it. Width is the handrim plane (±0.328).
    paletteHints: { size: [0.66, 0.95, 1.0], lift: 0.03 },
    // Render truing (see ViewDef.wheelPose): the axles hang straight off the
    // hull, so it is both ref and base — this discards the couple of degrees
    // of joint flex a hard pivot induces, which the welded handrim would
    // otherwise show as a wobbling ring. Every welded cosmetic rides along.
    wheelPose: (['wheelL', 'wheelR'] as const).map((w) => ({
      wheel: w,
      ref: 'chassis',
      base: 'chassis',
      extras: [
        `${w}Hub`,
        `${w}HubI`,
        ...Array.from({ length: SPOKE_BARS }, (_, i) => `${w}Spoke${i}`),
        ...Array.from({ length: SPOKE_BARS }, (_, i) => `${w}SpokeI${i}`),
        ...Array.from({ length: RIM_SEGS }, (_, i) => `${w}Rim${i}`),
      ],
    })),
  }
  return { def, view }
}

const built = buildChair()
export default built.def
export const view = built.view
