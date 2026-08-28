import {
  Buttons,
  DT,
  box,
  clamp,
  cylinder,
  dCos,
  fixedJoint,
  prismatic,
  qAxisAngle,
  qConj,
  qMul,
  qRotate,
  revolute,
  slot,
  vAdd,
  vDot,
  vScale,
  vSub,
  type JointDef,
  type PartDef,
  type Q4,
  type SeatDef,
  type V3,
} from '@schizo/engine'

/**
 * vehicles/kit.ts — this world's wheeled-vehicle machinery, shared by the
 * truck + trailer folders beside it: the spec shape, the parts/joints
 * assembler, the drive script, swing detents, and the cosmetic builders
 * (with a stock palette as defaults — a vehicle recolors via its spec). An
 * actual vehicle (the truck folder) is just a `VehicleSpec` of layout +
 * feel numbers fed through `assemble` + `driveScript`; it imports
 * everything structural from here and owns nothing but its own data.
 *
 * WORLD CONTENT, not a package (schizo ADR 0020 reverts 0019): each world keeps
 * its own kit, because worlds want very different vehicles and a shared
 * package's seams were never proven by a genuinely different one. The
 * copy-portable unit is the whole `vehicles/` category — truck, trailer,
 * and this kit travel together (schizo ADR 0018: a category kit beside the
 * folders, never imported from inside one).
 *
 * SIM DOMAIN: this runs inside the tick on every replica — `schizo
 * check` scans it as world sim code like every entity.ts (IEEE-exact
 * math, dSin/dCos, ctx.rng, no wall clock).
 *
 * There is NO vehicle netcode anywhere — possession gives the driver
 * authority, the driver's sim runs `driveScript`, and the generic state
 * stream carries the bodies. Add a vehicle = add a folder beside this kit
 * that imports it.
 */

/** Cylinder prim spun to roll around X (see PartDef.geomRot). */
const wheelGeomRot = qAxisAngle([0, 0, 1], Math.PI / 2)

// Anti-roll robustness. The bar reads the L↔R suspension-travel difference; two
// guards keep it from ever misbehaving:
//   DEADZONE — below this the roll is negligible; skipping the impulse lets a
//     settled vehicle sleep (an impulse wakes the body every tick otherwise).
//   CLAMP — a drooping or airborne wheel makes the raw difference huge; without
//     this cap the bar fires a launch-sized impulse and flips the vehicle. Past
//     the cap the (physical) bar is simply saturated.
const ANTI_ROLL_DEADZONE = 0.006 // m
const ANTI_ROLL_CLAMP = 0.05 // m

// Swing-panel latch: a CLOSED panel on a MOVING vehicle gets its detent hold
// multiplied — real doors latch shut; the base detent is deliberately gentle
// so the grab beam can pull a PARKED door open, and cornering inertia at
// speed overwhelms it. Above the crawl nobody is beam-opening a door anyway,
// so the latch costs nothing. The mult carries the ROAD-holding duty alone
// since the mass budget (schizo ADR 0016) forced base holds DOWN (the implicit
// motor runs effectively stiffer at scale, so beam-openable = a small base
// hold): at ×8 a handbrake-flick flung the doors open and the swinging mass
// FLIPPED the truck — ×24 pins them through the wildest drift the tests
// throw. OPEN panels keep the base hold at any speed — a ramp dropped on
// the road dragging is physical; crashes still shed panels entirely via the
// breakable detach (which bypasses motors).
//
// TWO lessons from cargo (the tailgate-drops-while-hauling bug): the latch
// speed was 2 m/s, and a LAUNCH is exactly the window below it — cargo
// slides back and cracks the gate at base hold before the latch exists; so
// the latch now engages at a crawl (loading a PARKED vehicle is still
// base-hold, beam-openable). And the detent classified closed-vs-open by
// the MIDPOINT, so any single shove past mid flipped the target to OPEN
// and the detent then helpfully held the gate down; while moving, the
// flip-to-open threshold sits at SWING_FAR_FRAC of travel instead — cargo
// can rattle the gate but the detent keeps pulling it back shut. Both
// asymmetric on purpose: an already-OPEN panel on a moving vehicle keeps
// today's behavior (dragging ramp = physical).
const SWING_LATCH_SPEED = 0.5 // m/s
const SWING_LATCH_MULT = 24
const SWING_FAR_FRAC = 0.9

// Auto-hold (parking brake) engages off-throttle at or below this crawl. The
// coast motor only FREEWHEELS — too weak to stop a rolling wheel — so without a
// real hold any residual velocity (spawn settle, a nudge, dismounting) coasts
// forever with no rolling resistance and the vehicle never sleeps: the "idle
// drift". Above this speed, lifting off still coasts for a natural roll-out.
const CREEP_STOP = 0.4 // m/s
// Fraction of the hull's horizontal momentum the auto-hold removes each tick.
// 1 = dead stop in one tick; a touch under keeps the stop from feeling like a
// wall if you nudge a parked vehicle. Only ever applied while `holding`.
const HOLD_DAMP = 0.85
/** m/s of horizontal creep the auto-hold IGNORES. The hold used to fire its
 *  impulse every idle tick — and an impulse is a wake, so a parked unmanned
 *  truck could never sleep and cost ~1 ms/tick of solver forever (measured,
 *  empty field). Under this floor the truck is at rest and the hold stays
 *  its hand; past it (the standing spring creep, a nudge) one impulse
 *  re-zeros it and it settles again. 2 cm/s is far below anything visible. */
const HOLD_MIN_CREEP = 0.02
/** Hand-park thresholds — see {@link parkAssembly}. The speed floor must sit
 *  ABOVE the assembly's own ring (the trailer's weld lattice was measured
 *  ringing at up to 0.065 m/s forever), or the ring itself would read as
 *  motion and the park would never engage. */
const PARK_SPEED = 0.1 // m/s of chassis motion that counts as real
const PARK_DEBOUNCE = 90 // ticks under the floor before the first park
const PARK_REASSERT = 120 // ticks between re-sleeps while parked — catches a sub-floor nudge that set the lattice ringing again
// A NEUTRAL vehicle must idle this many ticks before the auto-hold engages, so
// it never fires during the SPAWN SETTLE — a vehicle dropping onto its springs
// is momentarily "idle" too, and damping the hull then shifts the settled pose
// (the camber guard settles a vehicle neutral, THEN drives it hard, and the
// chaotic result amplifies any settle nudge). Longer than that settle window; a
// driver aboard gets the hold immediately (no settle to protect). ~2 s.
const REST_DEBOUNCE = 120 // ticks

// Recover (F while driving): rigid-transform the whole assembly back upright.
// Because EVERY part moves by the same delta, no joint is ever violated — the
// exact failure mode a chassis-only teleport would cause. Script-side placement
// is the sanctioned lane for this (BodyCap.setPosition: "only sound from a
// possessed script"); the driver's replica owns the island, so it streams out
// like any other driven motion — no ops, no netcode.
const RECOVER_COOLDOWN = 180 // ticks — a teleport is jarring; no spamming it
const RECOVER_MAX_SPEED = 3 // m/s — no mid-drive resets while things are fine…
const RECOVER_UPRIGHT = 0.35 // …but below this up·worldY you're flipped/on-side, so allow it even while sliding
const RECOVER_LIFT = 0.2 // m above the settled stance — drop gently onto the springs

/**
 * Slot-reserving tyre placeholder: body ids are insertion-ordered, so the
 * wheel part must be created HERE (mid-corner-loop, before its carrier), but
 * its values never survive — `dressWheel` replaces the whole part at the end
 * of `assemble`. The real tyre truth lives in dressWheel.
 */
const wheelPlaceholder = (r: number, w: number): PartDef => ({
  geometry: cylinder(w, r),
  geomRot: wheelGeomRot,
})

export interface VehicleSpec {
  /**
   * Real-mass budget multiplier (schizo ADR 0016). Part densities/extraMass in a spec
   * are authored in the original light "feel units"; massScale lifts EVERY part
   * mass AND every force-like constant (drive/brake/steer motors, suspension
   * stiffness+damping, anti-roll, downforce, swing holds — defaults and
   * overrides alike) by the same factor, which preserves the vehicle's solo
   * dynamics EXACTLY (m·a = F scales on both sides; frequencies, damping
   * ratios, sag and slip are scale-invariant) while giving it its real-world
   * mass against OTHER entities — an 80 kg pawn can no longer shove a 2.2 t
   * truck. Velocity/length/angle knobs (topSpeed, rates, fades, travel,
   * preload, breakable.dv) are untouched — they're scale-invariant already.
   * The mass-budget test pins each vehicle's real total. Default 1.
   */
  massScale?: number
  chassis: {
    size: [number, number, number]
    y: number
    density: number
    /**
     * Extra ballast mass (kg) added at the hull's center — the cheap
     * `vecCentreOfMassOffset`/`fMass` knob. The hull is low, so piling mass
     * here (rather than up in the sensor body) keeps the COM low: a heavier,
     * planted, harder-to-tip truck without changing the collider size.
     */
    extraMass?: number
    /** Solid color or a palette slot (resolved via colorSlots). */
    color?: PartDef['color']
  }
  wheels: Array<{ name: string; pos: [number, number, number]; r: number; w: number; steer?: boolean; drive?: boolean }>
  /**
   * Tyre overrides for every corner. Default is the stock sticky arcade
   * rubber (friction 2.1, density 6); a heavy vehicle wants less grip so it
   * slides a bit instead of tripping over its own traction.
   */
  tyre?: { friction?: number; density?: number }
  /** Max steering angle (rad). Keep the steered wheel clear of the chassis! */
  steerAngle: number
  /** Steering hubs need real mass — a near-massless body between chassis and
   *  wheel is the textbook joint-chain instability. */
  hubMass: number
  /**
   * Spring-loaded vertical travel per corner. Four rigid wheels on flat
   * ground are statically indeterminate — grip flickers between wheels and
   * every disturbance goes straight into the chassis. Springs make grip
   * continuous and weight transfer progressive; this is most of "vehicle feel".
   * travel: [droop, compression] along the prismatic (m); the spring is the
   * prismatic's position motor (stiffness N/m, damping N·s/m).
   *
   * `damping` is either one value or a { compress, rebound } split (the
   * separate `fSuspensionCompDamp`/`fSuspensionReboundDamp` of a real shock).
   * Damping rebound HARDER than compression is what stops a soft truck from
   * pogo-ing and wallowing after a bump while still soaking up the hit going in.
   *
   * `preload` (m) raises the static ride so the vehicle SETTLES at its
   * authored stance instead of authored-minus-sag: the spring's rest target
   * shifts by the expected static compression (≈ sprung m·g / 4k — measure
   * the settled chassis y, preload the shortfall). Without it the body sits
   * low relative to the arches/bed the model was drawn around, and the travel
   * limits are off-center. Default 0 (the stock feel was tuned WITH the sag).
   */
  suspension: {
    travel: [number, number]
    stiffness: number
    damping: number | { compress: number; rebound: number }
    preload?: number
  }
  /**
   * Anti-roll (sway) bar stiffness per axle (N·m per m of L↔R suspension-travel
   * difference). Applies a roll-restoring couple to the hull proportional to how
   * unevenly an axle's two corners are compressed — the `fAntiRollBarForce` of
   * GTA. This is the biggest "stays flat in a corner" lever; omit for none.
   */
  antiRoll?: { front: number; rear: number }
  /** Exactly one seat marked drives: true — it routes input; the rest ride. */
  seats: Record<string, SeatDef>
  topSpeed: number
  cargo?: Record<string, PartDef>
  /**
   * Swinging SOLID panels (tailgate, future doors/hood): a cargo-like part on
   * a limited revolute instead of a weld. `anchor` is the hinge point in the
   * vehicle's def frame, `limits` the swing range from the authored pose.
   * The latch is a two-pose DETENT: a position motor (`hold` stiffness)
   * targets whichever end of travel the panel is nearest — closed stays
   * closed, open rests on the limit, and dragging it past halfway (the grab
   * beam overpowers the motor) lets it finish the move itself. Pure body
   * state: replicated, deterministic, zero netcode. Raw friction was tried
   * first and creeps — a panel with its COM above the hinge is an inverted
   * pendulum, damping alone never holds it.
   */
  swing?: Record<string, SwingDef>
  /**
   * Crash damage: these welded/swinging parts break OFF when the chassis takes
   * a hard hit (bumpers, doors, mirrors — never the roof/bed you stand on or
   * the wheels). `dv` is the per-tick chassis velocity change (m/s) that
   * counts as a crash — set it WELL above hard-braking deceleration (~2 m/s
   * per tick) so only real impacts (a wall stop is ~10+ in one tick) shed
   * panels. Only a DRIVEN vehicle sheds (the holder requests the hub-validated
   * detach op; schizo ADR 0014). Each part breaks once.
   */
  breakable?: { parts: string[]; dv: number }
  /**
   * Visual for the live suspension bodies (carrier + steering hub).
   * `block` = small cubes (truck default). `tube` = cylindrical spindle
   * arms that read as frame members (open-wheel builds).
   */
  cornerStyle?: 'block' | 'tube'
  /**
   * Optional arcade handling overrides. Defaults match the original vehicle feel;
   * arcade builds crank these for snappy, easy fun without forking the drive script.
   */
  handling?: {
    /**
     * How fast front wheels chase the stick (rad/s). Default 4.
     *
     * CHECKED against analog steering when the pad moved onto the stick's X
     * (ADR 0021) and deliberately left alone: this is a rate LIMITER, and at
     * the truck's numbers it barely binds. `steerAngle` 0.5 over `steerRate`
     * 6.0 is full lock in 83 ms, where a human flick from centre to full is
     * 100–150 ms — so the player's own thumb is the slower of the two and the
     * limiter only catches movements faster than a hand makes. It is still
     * doing its original job for the KEYBOARD, where the input is a step
     * function and unlimited chase reads as a twitch.
     */
    steerRate?: number
    /** Fraction of lock removed at topSpeed (0–1). Default 0.6. */
    steerSpeedFade?: number
    /** Shift boost multiplier. Default 1.6. */
    boost?: number
    /** Axle velocity-motor force while throttling. Default 5e3. */
    driveForce?: number
    /** Axle velocity-motor force while coasting. Default 500. */
    coastForce?: number
    /** Axle velocity-motor force while braking. Default 6e3. */
    brakeForce?: number
    /**
     * Drivetrain torque split, front↔rear (`fDriveBiasFront`): 0 = RWD,
     * 0.5 = even AWD, 1 = FWD. Scales each driven wheel's force by its axle's
     * share (×2, so 0.5 leaves force unchanged). Default 0.5. A tail-happy car
     * is just this dialed toward 0 — no new drive script.
     */
    driveBias?: number
    /**
     * Brake force split, front↔rear (`fBrakeBiasFront`): 0.5 = even,
     * >0.5 = front-biased (real cars ~0.6). Default 0.5.
     */
    brakeBiasFront?: number
    /**
     * Handbrake (Space while driving — the JUMP bit is otherwise unused in a
     * vehicle) locks the REAR axle with this velocity-0 motor force. Rapier
     * friction is isotropic, so locked rears genuinely step out: this is the
     * whole drift mechanic. Default 8e3.
     */
    handbrakeForce?: number
    /**
     * Steer speed-fade WHILE the handbrake is held (replaces steerSpeedFade).
     * Lower = more lock available at speed, so you can flick the truck into
     * the slide. Default 0.15.
     */
    handbrakeSteerFade?: number
    /** Steering position-motor gains. Defaults 2e5 / 2e4. */
    steerStiffness?: number
    steerDamping?: number
    /**
     * Static front toe-in (rad, default 0) — each steered wheel's motor
     * target is angled toward the centerline by this much, exactly like the
     * real-car alignment spec. The pair self-centers: any yaw flex the
     * corner joints pick up under load (which grows with the real-mass
     * budget — solver regularization is absolute) meets a restoring couple
     * instead of compounding into a straight-line wander. Costs a hair of
     * rolling scrub, invisible at these magnitudes.
     */
    toeIn?: number
    /** Reverse top-speed scale (0–1). Default 1. Small arcade vehicles want ~0.5. */
    reverseScale?: number
    /**
     * Return-to-center steering rate (rad/s). Digital keyboard steering needs
     * the wheel to unwind FASTER than it winds (a pad stick snaps back by
     * itself) or every corner exit ends in a counter-slalom. Default =
     * steerRate (symmetric — the original feel).
     */
    steerReturnRate?: number
    /**
     * GTA-style countersteer assist: blends steering toward the direction of
     * travel in proportion to lateral slip, so a stepped-out tail is
     * catchable without fast hands. `gain` = added steer (rad) per unit of
     * lateral slip (vLat/speed); `max` caps the correction (rad) so the
     * assist never saturates the lock on its own. Halved while the handbrake
     * is held — flicks must still initiate. Omit for none (the original feel).
     */
    counterSteer?: { gain: number; max: number }
    /**
     * Arcade drift assist (controllable-arcade feel). While the handbrake is
     * held and the vehicle is moving, a yaw servo drives the hull's yaw rate
     * toward `yaw`·(steer input)·(speed fraction): holding the stick into a
     * handbrake slide rotates the truck predictably, and centring it damps the
     * spin straight — so a big swing is catchable (counterSteer, bypassed under
     * the handbrake, catches the rest on release). Applied as a pure impulse
     * couple about hull-up (like the anti-roll bar, but in yaw), so it adds
     * only rotation, not translation, and it is mass-scaled → budget-invariant.
     * `yaw` = target yaw rate (rad/s); `gain` = servo strength; `max` = cap on
     * the per-tick correction. Omit for none (the original physics-only feel).
     */
    driftAssist?: { yaw: number; gain: number; max: number }
    /**
     * Launch wheelspin (the fLowSpeedTractionLossMult of GTA): below
     * `hookSpeed` (m/s) on throttle, the wheel target overspins by up to
     * ×(1+spin) while drive force is cut to `grunt` of full — the wheels
     * visibly spin up, the truck squirms out slower, then "hooks" and surges
     * as speed crosses hookSpeed. Omit for none (light-vehicle launches stay crisp).
     */
    launchSpin?: { hookSpeed: number; spin: number; grunt: number }
  }
  /**
   * Aerodynamic downforce, N per (m/s)² of ground speed, pressed along the
   * hull's −up (GTA plants fast cars exactly this way). Sizes like: +25% of
   * vehicle weight at top speed ≈ 0.25·m·g / topSpeed². Keeps the fast end
   * stable without cranking anti-roll stiff at ALL speeds. Omit for none.
   */
  downforce?: number
  /**
   * Arcade roll stability (anti-tip) — a roll-rate DAMPER on the hull. The
   * anti-roll bars are an undamped roll SPRING (restoring, proportional):
   * stiffening them alone just oscillates. This is the missing damper, so
   * together they form a stable damped roll system that stays flat through
   * hard cornering and drifting instead of tipping over. A pure damper is
   * DISSIPATIVE — it never pumps the suspension, so a settling or weaving truck
   * is untouched — yet it strongly resists the fast roll of a dynamic rollover.
   * `cap` bounds the per-tick couple so an IMPULSIVE hit (curb, ramp, crash)
   * rolls faster than the damper can shed and the truck STILL flips (recover
   * with F) — it raises the rollover threshold, it does not remove tipping.
   * Applied as a pure roll couple (vertical impulses that cancel linearly → no
   * lift), mass-scaled → budget-invariant. Omit for none.
   */
  antiTip?: { damping: number; cap: number }
  /**
   * Tyre GRIP model (opt-in) — makes tyres feel like tyres instead of a flat
   * friction coefficient. Each tick the drive script probes the ground under
   * each wheel and sets that wheel's collider friction to
   * `perSurface[surface] · gripCurve(slip)`: grip is FULL up to `peakSlip` of
   * contact-patch slip, then breaks away toward `slideFrac` of peak — a
   * progressive let-go (a hard drift / burnout washes out) instead of the flat
   * coefficient's hard wall. Load sensitivity is AUTOMATIC: Rapier's friction
   * force is μ·N and N is the real contact load (weight transfer included).
   * `perSurface` keys the peak μ to the ground (sticky tarmac, loose dirt/sand);
   * `default` covers untagged ground. Isotropic — one curve shapes lateral +
   * longitudinal (the friction circle). μ EASES toward its target each tick
   * (tyre relaxation) so a hard slide can't chatter/bounce; and UNDER HANDBRAKE
   * the slip-curve is dropped (steady per-surface grip) so the tuned drift stays
   * smooth (still loose on dirt). Omit for the flat friction. schizo ADR 0022.
   */
  grip?: {
    /** Contact-patch slip (m/s) grip holds full to, before breaking away. */
    peakSlip: number
    /** Slide grip as a fraction of peak, once fully broken away. */
    slideFrac: number
    /** Peak μ per `PartDef.surface`; `default` covers untagged ground. */
    perSurface: Record<string, number> & { default: number }
  }
}

/**
 * A swinging SOLID panel (the truck's tailgate + doors, the trailer's rear
 * ramp/gate): a part on a limited revolute instead of a weld, held at either
 * end of travel by a two-pose detent (see the doc on VehicleSpec.swing +
 * buildSwings/tickSwings). Extracted so BOTH the driven-vehicle assembler and
 * the PASSIVE trailer (which has no `assemble`/`driveScript` of its own) can
 * build the parts and run the detent from one implementation.
 */
export type SwingDef = {
  part: PartDef
  anchor: [number, number, number]
  axis: 'x' | 'y' | 'z'
  limits: [number, number]
  hold?: number
  /**
   * Where along the travel the detent flips closed→open, as a fraction
   * (default 0.5 — the symmetric two-pose detent). A LOW value makes the
   * panel "fall open once cracked" — right for a heavy ramp the grab beam
   * must win against while the pull's reaction is dragging the whole
   * vehicle: the beam only has to carry it past the flip, then the detent
   * finishes the swing itself.
   */
  midFrac?: number
  /**
   * Detent strength on the OPEN side (feel units, default = `hold`). A ramp
   * that RESTS ON THE GROUND when open doesn't need a spring holding it
   * there — gravity does — and every N·m of open-hold is N·m the beam must
   * fight to LIFT it closed again. Set low for heavy fold-down panels so
   * closing is a lift against gravity, not against a spring.
   */
  holdOpen?: number
  /** Cosmetic prims welded to the PANEL (handles/sills swing WITH their panel,
   *  not stay behind on the chassis). Def-frame positions. */
  trim?: Record<string, PartDef>
}

/** Lateral tube axis (cylinder default is Y-up). Shared by frame tubes + corners. */
const tubeAlongX = qAxisAngle([0, 0, 1], Math.PI / 2)
/** Longitudinal tube axis (rolls a cylinder to point along Z). */
export const tubeAlongZ = qAxisAngle([1, 0, 0], Math.PI / 2)

/** Render-only wheel-truing entry (ViewDef.wheelPose shape) — typed locally
 *  so this frozen sim-domain kit doesn't depend on @schizo/client. The
 *  vehicle builders route it to their VIEW export, never into the sim def. */
export type WheelPoseEntry = { wheel: string; ref: string; base: string; extras?: string[] }

/** Assemble parts+joints for a wheeled vehicle spec — data in, data out.
 *  Also emits `wheelPose` (render-only, see ViewDef.wheelPose): the drawn
 *  wheels are trued against the hull, discarding the few degrees of joint
 *  flex a hard corner induces (gyro precession) — the sim keeps its flex. */
export function assemble(spec: VehicleSpec): {
  parts: Record<string, PartDef>
  joints: Record<string, JointDef>
  wheelPose: WheelPoseEntry[]
  remoteHoldJoints: string[]
} {
  const [cw, ch, cd] = spec.chassis.size
  const parts: Record<string, PartDef> = {
    chassis: {
      geometry: box(cw, ch, cd),
      pos: [0, spec.chassis.y, 0],
      // A vehicle hull is sheet steel to a bullet (schizo ADR 0021's tag,
      // read render-side for sparks) — every vehicle, no opt-in.
      surface: 'metal',
      density: spec.chassis.density,
      ...(spec.chassis.extraMass !== undefined ? { extraMass: spec.chassis.extraMass } : {}),
      friction: 0.4,
      color: spec.chassis.color ?? slot(0),
    },
    ...(spec.cargo ?? {}),
  }
  const joints: Record<string, JointDef> = {}
  const wheelPose: WheelPoseEntry[] = []
  // Cargo parts are welded to the chassis — otherwise they just rest on it
  // and get knocked off in the first collision.
  for (const [name, part] of Object.entries(spec.cargo ?? {})) {
    const p = part.pos ?? [0, 0, 0]
    joints[`weld_${name}`] = fixedJoint('chassis', name, [p[0], p[1] - spec.chassis.y, p[2]], [0, 0, 0])
  }
  const tubeCorners = spec.cornerStyle === 'tube'
  for (const w of spec.wheels) {
    parts[w.name] = { ...wheelPlaceholder(w.r, w.w), pos: w.pos }
    // Each corner: chassis →(sprung prismatic Y)→ carrier →…→ wheel. The
    // carrier sits inboard (x*0.6) so it never overlaps the wheel — carrier
    // and wheel aren't always jointed to each other, so that contact is live.
    const carrier = `${w.name}Sus`
    const cPos: [number, number, number] = [w.pos[0] * 0.6, w.pos[1], w.pos[2]]
    // Tube style: lateral arm from frame toward the wheel. Length bridges
    // most of the gap without overlapping the tire (contacts stay disabled
    // on the joint, but visual collision still looks bad).
    const armLen = Math.max(0.16, Math.abs(w.pos[0]) * 0.38)
    parts[carrier] = tubeCorners
      ? {
          geometry: cylinder(armLen, 0.034),
          geomRot: tubeAlongX,
          pos: cPos,
          density: 3,
          extraMass: spec.hubMass,
          color: 0x2a2e32,
        }
      : {
          geometry: box(0.2, 0.2, 0.2),
          pos: cPos,
          density: 3,
          extraMass: spec.hubMass,
          color: 0x44484c,
        }
    joints[`sus_${w.name}`] = prismatic('chassis', carrier, {
      anchorA: [w.pos[0] * 0.6, w.pos[1] - spec.chassis.y, w.pos[2]],
      anchorB: [0, 0, 0],
      axis: 'y',
      limits: spec.suspension.travel,
    })
    if (w.steer) {
      const hub = `${w.name}Hub`
      // ZERO SCRUB RADIUS: the hub sits AT the wheel center, so the steer axis
      // passes through the contact patch and the wheel spins concentrically on
      // it. The hub used to sit inboard (x·0.82) with the wheel 0.156 m
      // outboard of the kingpin — that lever let ground friction torque the
      // steer motor constantly under cornering load, which is what fed the
      // ~20 Hz front-wheel shimmy AND demanded the ultra-stiff motor in the
      // first place. Real steering geometry designs this to ~zero for the
      // same reason. (The spindle tube now hides inside the tyre — cosmetic
      // loss only; the carrier arm still shows.)
      const hPos: [number, number, number] = [w.pos[0], w.pos[1], w.pos[2]]
      const spindleLen = Math.max(0.12, Math.abs(w.pos[0]) * 0.22)
      parts[hub] = tubeCorners
        ? {
            geometry: cylinder(spindleLen, 0.04),
            geomRot: tubeAlongX,
            pos: hPos,
            density: 3,
            extraMass: spec.hubMass,
            color: 0xa8b0b8,
          }
        : {
            geometry: box(0.24, 0.24, 0.24),
            pos: hPos,
            density: 3,
            extraMass: spec.hubMass,
            color: 0x44484c,
          }
      // carrier (0.6x) → hub at the wheel center (x): kingpin through the tyre.
      joints[`steer_${w.name}`] = revolute(carrier, hub, {
        anchorA: [w.pos[0] * 0.4, 0, 0],
        anchorB: [0, 0, 0],
        axis: 'y',
        limits: [-(spec.steerAngle + 0.1), spec.steerAngle + 0.1],
      })
      // Concentric axle — no offset, no scrub lever (see hub note above).
      joints[`axle_${w.name}`] = revolute(hub, w.name, {
        anchorA: [0, 0, 0],
        anchorB: [0, 0, 0],
        axis: 'x',
      })
    } else {
      joints[`axle_${w.name}`] = revolute(carrier, w.name, {
        anchorA: [w.pos[0] * 0.4, 0, 0],
        anchorB: [0, 0, 0],
        axis: 'x',
      })
    }
  }
  // Swinging panels: solid, hinged to the chassis at the authored anchor.
  for (const [name, s] of Object.entries(spec.swing ?? {})) assembleSwing(parts, joints, name, s, spec.chassis.y)
  // Dress every corner LAST (rim/boss body ids follow all structural parts —
  // insertion order is the id contract): the placeholder tyre becomes the
  // real rounded one. Inside assemble so a vehicle can't forget the step and
  // ship bare cylinders.
  for (const w of spec.wheels) dressWheel(parts, joints, w, spec.tyre)
  // Lift the whole assembly to its real-mass budget (see VehicleSpec.massScale).
  // After dressWheel/swings so EVERY part — tyres, hubs, panels, trim — scales
  // uniformly and intra-vehicle mass ratios (joint solver comfort) are exact.
  scaleMasses(parts, spec.massScale ?? 1)
  // Render truing entries: steer wheels true against their hub (carries the
  // steering yaw), rears against their carrier (rigid to the hull in yaw).
  for (const w of spec.wheels) {
    wheelPose.push({
      wheel: w.name,
      ref: w.steer ? `${w.name}Hub` : `${w.name}Sus`,
      base: 'chassis',
      extras: [`${w.name}Rim`, `${w.name}Boss`],
    })
  }
  // Motor-driven articulations freeze on replicas that don't run the drive
  // script (EntityDef.remoteHoldJoints): the steered hubs and swing panels
  // otherwise flop free between state-stream snaps — a remote truck's front
  // wheel visibly thrashed ±19° in turns (measured). Axles stay OFF the
  // list: wheels must keep rolling on their streamed angvel between packets.
  const remoteHoldJoints = [
    ...spec.wheels.filter((w) => w.steer).map((w) => `steer_${w.name}`),
    ...Object.keys(spec.swing ?? {}).map((name) => `swing_${name}`),
  ]
  return { parts, joints, wheelPose, remoteHoldJoints }
}

/**
 * Multiply every part's mass sources (density + extraMass) by the mass-budget
 * factor (see VehicleSpec.massScale). REPLACES each entry with a scaled COPY —
 * never mutates the incoming PartDefs, because a spec's cargo objects are
 * shared references and assemble runs twice (driveScript re-derives partNames);
 * in-place mutation would compound to ms². Entry order is preserved (body-id
 * insertion order is the id contract). Engine default density is 1 when unset.
 * Exported for hand-assembled rolling stock (the trailer).
 */
export function scaleMasses(parts: Record<string, PartDef>, s: number): void {
  if (s === 1) return
  for (const [name, p] of Object.entries(parts)) {
    parts[name] = {
      ...p,
      density: (p.density ?? 1) * s,
      ...(p.extraMass !== undefined ? { extraMass: p.extraMass * s } : {}),
    }
  }
}

/**
 * Build one swing panel — the SOLID part, its hinge revolute to the chassis at
 * the authored anchor, and any trim welded to the PANEL (so handles/sills swing
 * with it) — into the given parts/joints maps. `chassisY` offsets the def-frame
 * anchor into the chassis body frame. Shared by `assemble` (driven vehicles)
 * and the passive trailer, which hand-builds its parts and calls this directly.
 */
export function assembleSwing(
  parts: Record<string, PartDef>,
  joints: Record<string, JointDef>,
  name: string,
  s: SwingDef,
  chassisY: number,
): void {
  const p = s.part.pos ?? [0, 0, 0]
  parts[name] = s.part
  joints[`swing_${name}`] = revolute('chassis', name, {
    anchorA: [s.anchor[0], s.anchor[1] - chassisY, s.anchor[2]],
    anchorB: [s.anchor[0] - p[0], s.anchor[1] - p[1], s.anchor[2] - p[2]],
    axis: s.axis,
    limits: s.limits,
  })
  // Trim rides the PANEL, not the chassis.
  for (const [tn, tp] of Object.entries(s.trim ?? {})) {
    const t = tp.pos ?? [0, 0, 0]
    parts[tn] = tp
    joints[`weld_${tn}`] = fixedJoint(name, tn, [t[0] - p[0], t[1] - p[1], t[2] - p[2]], [0, 0, 0])
  }
}

/**
 * Vehicle-local AnimFlags bits (render-only lamp intent — see EntityDef.lamps).
 * Each def's script owns its own flag namespace, so these can't collide with
 * the pawn's CROUCH/WIELD/… bits: no rig ever reads a truck's flags byte.
 */
export const VehicleFlags = {
  BRAKE: 1 << 0,
  REVERSE: 1 << 1,
  /** Headlights + running lights, toggled by the driver (F). A LATCH, not a
   *  level: it survives stepping out, so a parked truck can keep its lights
   *  on you. Render-only, like the rest of this lane. */
  LIGHTS: 1 << 2,
  /** The horn, while it is being held. A LEVEL, unlike the two latches above:
   *  a horn is a thing you lean on, and the view wants to know for exactly as
   *  long as the driver is doing it. Render-only — it makes a noise and moves
   *  nothing, so it has no business in the physics or on the hash. */
  HORN: 1 << 3,
} as const

// Basis vector ⊥ each hinge axis: how far the panel has rotated away from the
// hull's copy of it measures the swing MAGNITUDE regardless of sign, so
// mirrored left/right doors (negative vs positive limits) share one code path.
const SWING_BASIS: Record<'x' | 'y' | 'z', [number, number, number]> = {
  x: [0, 1, 0],
  y: [0, 0, 1],
  z: [0, 1, 0],
}

/** A swing panel's precomputed detent numbers (see buildSwings). */
export type SwingRuntime = { name: string; closed: number; open: number; hold: number; holdOpen: number; basis: V3; cosMid: number; cosFar: number }

/**
 * Precompute the swing detent for each panel: `closed` is whichever limit sits
 * nearer the authored pose (0), `open` the other end, and `cosMid` the cosine
 * of the half-open angle — dCos HERE at build time so the per-tick math (tickSwings)
 * stays trig-free (determinism rule). Shared by the drive script and the trailer.
 * `holdScale` lifts the hold torque to the entity's real-mass budget (the
 * caller's massScale — holds are force-like, authored in feel units).
 */
export function buildSwings(swingDefs: Record<string, SwingDef> | undefined, holdScale = 1): SwingRuntime[] {
  return Object.entries(swingDefs ?? {}).map(([name, s]) => {
    const closed = Math.abs(s.limits[0]) <= Math.abs(s.limits[1]) ? s.limits[0] : s.limits[1]
    const open = closed === s.limits[0] ? s.limits[1] : s.limits[0]
    const hold = (s.hold ?? 1200) * holdScale
    return {
      name,
      closed,
      open,
      hold,
      holdOpen: s.holdOpen !== undefined ? s.holdOpen * holdScale : hold,
      basis: SWING_BASIS[s.axis],
      cosMid: dCos((Math.abs(closed) + Math.abs(open)) * (s.midFrac ?? 0.5)),
      // Flip-to-open threshold while MOVING (see the latch block up top).
      cosFar: dCos((Math.abs(closed) + Math.abs(open)) * SWING_FAR_FRAC),
    }
  })
}

/**
 * Run the swing detent one tick: for each panel, target whichever end of travel
 * it is nearest (opening magnitude = cos of the angle between the panel's basis
 * vector and the hull's copy of it, vs the precomputed midpoint cosine — no trig
 * here). Damping runs NEAR-CRITICAL (0.7× stiffness): a soft-damped detent lets
 * driving accelerations rock a closed panel visibly (flap), while the grab beam
 * — a sustained pull, not a fast one — still drags it past the midpoint. A CLOSED
 * panel on a MOVING vehicle latches (see SWING_LATCH_* up top). `chassisRot` is
 * the hull rotation; `speed` its ground speed (0 for a parked/passive body).
 */
export function tickSwings(
  ctx: Parameters<NonNullable<import('@schizo/engine').EntityDef['onTick']>>[0],
  swings: SwingRuntime[],
  chassisRot: Q4,
  speed: number,
): void {
  for (const sw of swings) {
    const gB = qRotate(ctx.part(sw.name).rotation(), sw.basis)
    const hB = qRotate(chassisRot, sw.basis)
    // Moving: a shove can rattle a closed panel PAST mid without the detent
    // switching sides — only near-full travel re-classifies (cargo lesson).
    const moving = speed > SWING_LATCH_SPEED
    const closing = vDot(gB, hB) > (moving ? sw.cosFar : sw.cosMid)
    const target = closing ? sw.closed : sw.open
    const latch = closing && moving ? SWING_LATCH_MULT : 1
    const hold = (closing ? sw.hold : sw.holdOpen) * latch
    ctx.motor(`swing_${sw.name}`).targetAngle(target, hold, hold * 0.7)
  }
}

/** How far past a wheel's bottom the grip down-probe still finds ground (m). */
const GRIP_PROBE_MARGIN = 0.35
/** Per-tick low-pass on wheel friction (tyre grip relaxation) — μ eases toward
 *  its target instead of snapping, so a hard slide can't chatter/bounce. */
const GRIP_EASE = 0.15

/**
 * Tyre slip curve (see VehicleSpec.grip): a friction MULTIPLIER, 1 (full grip)
 * up to `peak` m/s of contact-patch slip, then a smooth break-away toward
 * `slideFrac`. `μ_effective = perSurface · gripCurve(slip)`. IEEE-exact
 * (determinism domain — divide/compare only); a pure fn so it's
 * headless-testable, like hullSlip/wheelLongSlip on the render side.
 */
export function gripCurve(slip: number, peak: number, slideFrac: number): number {
  if (slip <= peak) return 1
  return slideFrac + (1 - slideFrac) * (peak / slip)
}

export function driveScript(spec: VehicleSpec) {
  const zs = spec.wheels.map((w) => w.pos[2])
  const wheelbase = Math.max(...zs) - Math.min(...zs)
  // Recover moves the FULL assembly (incl. dressed rims/bosses and swing trim),
  // so it needs every part name; assemble() is pure data-in-data-out, so
  // re-running it here just re-derives the list. trimOwner maps trim → its
  // swing panel so a broken-off door's trim stays with the debris.
  const partNames = Object.keys(assemble(spec).parts)
  const trimOwner = new Map<string, string>()
  for (const [name, s] of Object.entries(spec.swing ?? {}))
    for (const tn of Object.keys(s.trim ?? {})) trimOwner.set(tn, name)
  // Defaults preserve the original vehicle feel; VehicleSpec.handling
  // only overrides what a vehicle opts into.
  const h = {
    steerRate: 4,
    steerSpeedFade: 0.6,
    boost: 1.6,
    driveForce: 5e3,
    coastForce: 500,
    brakeForce: 6e3,
    driveBias: 0.5,
    brakeBiasFront: 0.5,
    handbrakeForce: 8e3,
    handbrakeSteerFade: 0.15,
    steerStiffness: 2e5,
    steerDamping: 2e4,
    toeIn: 0,
    reverseScale: 1,
    ...spec.handling,
  }
  // Real-mass budget (see VehicleSpec.massScale): every FORCE-like constant —
  // defaults and overrides alike — lifts by the same factor as the part masses,
  // so the vehicle's dynamics are unchanged by construction. Rates, fades,
  // biases, speeds stay put (scale-invariant).
  const ms = spec.massScale ?? 1
  h.driveForce *= ms
  h.coastForce *= ms
  h.brakeForce *= ms
  h.handbrakeForce *= ms
  h.steerStiffness *= ms
  h.steerDamping *= ms
  const suspK = spec.suspension.stiffness * ms
  const downforce = (spec.downforce ?? 0) * ms
  // Preload shifts the spring's rest target so static sag lands ON the
  // authored stance (see VehicleSpec.suspension). Constant per vehicle, so
  // re-issuing it every tick still never wakes a sleeping body.
  const springTarget = -(spec.suspension.preload ?? 0)
  // A scalar damps compression and rebound equally (the original behavior);
  // a split lets rebound run firmer than compression (see VehicleSpec).
  // ×ms: shock forces scale with the mass budget like every other force.
  const damp =
    typeof spec.suspension.damping === 'number'
      ? { compress: spec.suspension.damping * ms, rebound: spec.suspension.damping * ms }
      : { compress: spec.suspension.damping.compress * ms, rebound: spec.suspension.damping.rebound * ms }
  // Which side of the wheelbase a corner sits on — front wheels drive/brake/
  // sway with the front bias, rear with the rear.
  const midZ = (Math.max(...zs) + Math.min(...zs)) / 2
  const isFront = (w: VehicleSpec['wheels'][number]): boolean => w.pos[2] < midZ
  // Anti-roll bars, one per axle: the two carrier bodies whose compression
  // difference the bar reads (precomputed; the loop only does the tick math).
  const axleBar = (front: boolean): { l?: string; r?: string; k: number } => {
    const on = spec.wheels.filter((w) => isFront(w) === front)
    const l = on.find((w) => w.pos[0] < 0)
    const r = on.find((w) => w.pos[0] > 0)
    // ×ms: the bar's restoring couple scales with the mass budget.
    return { l: l && `${l.name}Sus`, r: r && `${r.name}Sus`, k: ((front ? spec.antiRoll?.front : spec.antiRoll?.rear) ?? 0) * ms }
  }
  const bars = [axleBar(true), axleBar(false)].filter((b) => b.k > 0 && b.l && b.r)
  // Swing panels (tailgate + doors), precomputed once (see buildSwings).
  // Holds are authored in feel units like every spec force — ms lifts them.
  const swings = buildSwings(spec.swing, ms)
  return {
    state: () => ({ prevButtons: 0, justSeated: false, steerCur: 0, prevVel: null as V3 | null, broken: {} as Record<string, boolean>, restTicks: 0, lastRecover: -1000, lights: false, wheelMu: {} as Record<string, number> }),
    onPossess(
      ctx: Parameters<NonNullable<import('@schizo/engine').EntityDef['onPossess']>>[0],
      _client: number,
      seat: string,
    ): void {
      // The E press that seated the driver may still be held on the first
      // possessed tick — sync edges so it can't instantly unseat. Passengers
      // boarding must not touch this (it would swallow the driver's E edge).
      if (spec.seats[seat]?.drives) (ctx.state as { justSeated: boolean }).justSeated = true
    },
    onTick(ctx: Parameters<NonNullable<import('@schizo/engine').EntityDef['onTick']>>[0]): void {
      const inp = ctx.input()
      const st = ctx.state as {
        prevButtons: number
        justSeated: boolean
        steerCur: number
        prevVel: V3 | null
        broken: Record<string, boolean>
        restTicks: number
        lastRecover: number
        lights: boolean
        wheelMu: Record<string, number>
      }
      if (st.justSeated) {
        st.justSeated = false
        st.prevButtons = inp.buttons
      }
      const throttle = -inp.move[2] // W forward
      const steer = -inp.move[0]
      const boost = inp.buttons & Buttons.BOOST ? h.boost : 1
      // Space = handbrake: the driver's pawn is handed off while seated, so
      // the JUMP bit is the vehicle's to use.
      const handbrake = (inp.buttons & Buttons.JUMP) !== 0

      // Speed-sensitive, rate-limited steering. Bang-bang full lock at top
      // speed made the vehicle dart once the joints got rigid enough to obey it:
      // ease toward the target and fade the lock out with speed. The handbrake
      // relaxes the fade — full-lock flicks are how you START the slide.
      const chassis = ctx.part('chassis')
      const v = chassis.velocity()

      // Crash damage: a hard chassis Δv in ONE tick is an impact (a wall stop
      // is ~10+ m/s in a tick; hard braking is only ~2), so it sheds the
      // breakable panels. Runs only on the possessor's replica (the script
      // runs on the holder alone when driven), so exactly one client requests
      // each detach — the hub validates it. Each panel breaks once. schizo ADR 0014.
      if (spec.breakable && ctx.possessor() !== null && st.prevVel) {
        const dvx = v[0] - st.prevVel[0]
        const dvy = v[1] - st.prevVel[1]
        const dvz = v[2] - st.prevVel[2]
        if (Math.sqrt(dvx * dvx + dvy * dvy + dvz * dvz) > spec.breakable.dv) {
          for (const part of spec.breakable.parts) {
            if (st.broken[part]) continue
            st.broken[part] = true
            ctx.requestDetach(spec.swing?.[part] ? `swing_${part}` : `weld_${part}`)
          }
        }
      }
      st.prevVel = v

      const speed = Math.sqrt(v[0] * v[0] + v[2] * v[2])
      const rot = chassis.rotation()
      const nose = qRotate(rot, [0, 0, -1])
      const up = qRotate(rot, [0, 1, 0]) // hull up, for damping + anti-roll math
      const right = qRotate(rot, [1, 0, 0])

      const fade = clamp(speed / spec.topSpeed, 0, 1) * (handbrake ? h.handbrakeSteerFade : h.steerSpeedFade)
      let target = clamp(steer, -1, 1) * spec.steerAngle * (1 - fade)
      // Countersteer assist (see VehicleSpec.counterSteer): lateral slip is
      // the velocity's sideways fraction; positive slip (sliding rightward of
      // the nose) wants right steer, which is NEGATIVE in this convention —
      // hence -gain. FULLY bypassed while the handbrake is held — Space is a
      // deliberate "let it slide"; releasing it hands the slide to the assist
      // to catch. Gated above walking pace so parking-lot shuffles (and idle
      // goldens) are untouched.
      const cs = h.counterSteer
      if (cs && !handbrake && speed > 1) {
        const vLat = v[0] * right[0] + v[2] * right[2]
        target += clamp(-cs.gain * (vLat / speed), -cs.max, cs.max)
        target = clamp(target, -spec.steerAngle, spec.steerAngle)
      }
      // Unwinding (target closer to center than current) uses the faster
      // return rate — digital steering has no self-centering stick.
      const unwinding = Math.abs(target) < Math.abs(st.steerCur)
      const rate = unwinding ? h.steerReturnRate ?? h.steerRate : h.steerRate
      st.steerCur = clamp(target, st.steerCur - rate * DT, st.steerCur + rate * DT)

      const fwdSpeed = v[0] * nose[0] + v[2] * nose[2]
      // Drive-motor FOOT BRAKE: throttle opposing motion past a deadzone (light
      // opposing throttle mustn't hard-brake — slamming counter-spin just
      // breaks traction). The handbrake is SEPARATE (it locks the rear axle
      // below and keeps the fronts driving for the drift) — NOT folded in here.
      const braking = throttle * fwdSpeed < -0.5
      // Reverse only once actually stopped/rolling backward — the old < 0.8 lit
      // the white reverse lens while still creeping FORWARD (measured BRAKE and
      // REVERSE both on at 0.43 m/s forward).
      const reversing = throttle < 0 && fwdSpeed < 0.1
      const rev = reversing ? h.reverseScale : 1
      // Brake-LAMP intent (render-only, streamed via setAnim): any opposing
      // throttle right down to the stop OR the handbrake — a game-feel choice
      // (real parking brakes don't light, but a Space-drift with dark tails
      // reads as broken). Decoupled from the foot brake, and mutually exclusive
      // with reverse (!reversing + the tight -0.05 deadzone = a clean lens
      // hand-off at ~0.1 m/s with no dark gap), so the lamps read like a car.
      const brakeLamp = !reversing && (handbrake || throttle * fwdSpeed < -0.05)

      // Downforce (see VehicleSpec.downforce): v² press along -hull-up. Shed
      // ENTIRELY while the handbrake is held — Space means "let it slide", and
      // any useful amount of plant crushes the drift (measured: even a third
      // of the tuned value cut peak slip from 0.30 to 0.22 rad). Same design
      // split as the countersteer bypass: assists own the grip, the handbrake
      // owns the looseness. The speed gate keeps a parked vehicle's tiny
      // residuals from waking it (and idle goldens byte-stable).
      if (downforce > 0 && !handbrake && speed > 0.5) {
        chassis.applyImpulse(vScale(up, -downforce * speed * speed * DT))
      }

      // Tyre grip (see VehicleSpec.grip): shape each wheel's friction by the
      // ground it's on and how hard the contact patch is slipping — full grip up
      // to peakSlip, then a progressive break-away. Load sensitivity is free
      // (Rapier friction = μ·N). Probed + set on the authority each tick; an
      // airborne wheel keeps its last μ. Two smoothings keep a HARD DRIFT from
      // getting jerky: (a) under handbrake the slip-CURVE is dropped — the drift
      // uses steady per-surface grip (its tuned feel, still loose on dirt) so μ
      // doesn't swing with the wild slip of a slide; (b) μ always EASES toward
      // its target (GRIP_EASE — tyre relaxation), never snapping tick-to-tick.
      if (spec.grip && (ctx.possessor() !== null || speed > 0.5)) {
        for (const w of spec.wheels) {
          const wheel = ctx.part(w.name)
          const hit = ctx.raycast(wheel.position(), [0, -1, 0], w.r + GRIP_PROBE_MARGIN, { excludeSensors: true })
          if (!hit) continue
          const muPeak =
            (hit.surface !== undefined ? spec.grip.perSurface[hit.surface] : undefined) ?? spec.grip.perSurface.default
          let target = muPeak
          if (!handbrake) {
            const sv = wheel.velocityAt(hit.point) // contact-patch velocity = the slip
            const slip = Math.sqrt(sv[0] * sv[0] + sv[2] * sv[2])
            target = muPeak * gripCurve(slip, spec.grip.peakSlip, spec.grip.slideFrac)
          }
          const cur = st.wheelMu[w.name] ?? target
          const next = cur + (target - cur) * GRIP_EASE
          st.wheelMu[w.name] = next
          wheel.setFriction(next)
        }
      }

      // Arcade drift assist (see VehicleSpec.handling.driftAssist): a yaw servo
      // while handbrake-drifting. Drives the hull's yaw rate toward the steer
      // command so the tail comes around predictably, and centring the stick
      // damps the spin — "control the crazy swings." Applied as a PURE-YAW
      // couple about WORLD-up: horizontal lateral impulses (y zeroed) fore/aft
      // of the COM, so the linear parts cancel and it adds ONLY yaw — never a
      // roll, even when the hull is tilted (a hull-frame couple fed a flip). It
      // also FADES OUT as the hull tips past upright (uprightFade) so it can
      // never help a rollover in progress. Handbrake-only (normal driving
      // untouched), mass-scaled (budget-invariant). Sign: +steer yaws +Y; the
      // servo pushes yawRate toward that — a wrong sign REDUCES drift slip, so
      // the handbrake-drift test is the oracle. Confirm feel live.
      const da = h.driftAssist
      if (da && handbrake && speed > 1 && up[1] > 0.5) {
        const desired = clamp(steer, -1, 1) * da.yaw * clamp(speed / spec.topSpeed, 0, 1)
        const uprightFade = clamp((up[1] - 0.5) / 0.35, 0, 1) // 1 upright → 0 past ~60° lean
        const kick =
          clamp((chassis.angvel()[1] - desired) * da.gain, -da.max, da.max) * chassis.mass() * DT * uprightFade
        // Horizontal lateral + arm (⊥ world up) → the couple is pure world-yaw.
        const rl = Math.sqrt(right[0] * right[0] + right[2] * right[2])
        const latH: V3 = rl > 1e-4 ? [right[0] / rl, 0, right[2] / rl] : [1, 0, 0]
        const armF: V3 = [nose[0] * 1.5, 0, nose[2] * 1.5]
        const cpos = chassis.position()
        chassis.applyImpulseAt(vScale(latH, kick), vAdd(cpos, armF))
        chassis.applyImpulseAt(vScale(latH, -kick), vSub(cpos, armF))
      }

      // Parking / auto-hold. A neutral or off-throttle-crawling vehicle should
      // sit still, but it doesn't: the coast motor can't stop a freewheeling
      // wheel, the hull carries a tiny standing creep force (mass sits slightly
      // fore of the wheelbase, so the suspension's hull-frame springs push a
      // hair forward), and a preloaded suspension re-wakes the bodies every
      // tick so it never sleeps to zero. Net: it drifts off on any leftover
      // velocity. So when idle, damp the hull's HORIZONTAL momentum straight to
      // zero (vertical/settle untouched) — the jointed wheels follow, nothing
      // rolls, and the source of the creep doesn't matter. A driver above the
      // crawl is exempt, so lifting off at speed still freewheels/coasts.
      const idle = throttle === 0 && speed < CREEP_STOP
      st.restTicks = idle ? st.restTicks + 1 : 0
      // Driver aboard → hold at once (a seated idle shouldn't creep); neutral →
      // only after the settle debounce (see REST_DEBOUNCE).
      const holding = idle && (ctx.possessor() !== null || st.restTicks > REST_DEBOUNCE)
      // Only when there is genuinely creep to kill: the impulse is a WAKE,
      // and a parked truck's road to zero cost runs through sleeping.
      if (holding && v[0] * v[0] + v[2] * v[2] > HOLD_MIN_CREEP * HOLD_MIN_CREEP) {
        const m = chassis.mass()
        chassis.applyImpulse([-v[0] * m * HOLD_DAMP, 0, -v[2] * m * HOLD_DAMP])
      }

      // Headlights (F — the LIGHT bit, the one lights verb everywhere: the
      // gun flashlight claimed it too, so the key reads the same on foot and
      // behind the wheel). Edge-triggered LATCH: off by default, and it
      // stays where the driver left it when they step out.
      if ((inp.buttons & Buttons.LIGHT) !== 0 && (st.prevButtons & Buttons.LIGHT) === 0) {
        st.lights = !st.lights
      }

      // Recover (X — the FLY_TOGGLE bit; a seated driver has no fly mode, and
      // F went to the headlights, which is where drivers expect it):
      // flip a rolled/wedged vehicle back onto its wheels.
      // Rigid transform of every attached part to an upright, yaw-preserving
      // pose at the current spot, velocities zeroed. See RECOVER_* up top for
      // each gate's why.
      const flipPressed = (inp.buttons & Buttons.FLY_TOGGLE) !== 0 && (st.prevButtons & Buttons.FLY_TOGGLE) === 0
      if (
        flipPressed &&
        ctx.possessor() !== null &&
        ctx.tick - st.lastRecover > RECOVER_COOLDOWN &&
        // Hitched/welded to another entity: rigid-moving only OURSELVES would
        // yank that joint — the launch bug this feature must never reintroduce.
        // (The app tells the driver "unhitch first" when X is pressed hitched.)
        !chassis.jointed() &&
        (speed < RECOVER_MAX_SPEED || up[1] < RECOVER_UPRIGHT)
      ) {
        // Yaw-only heading from the horizontal nose — half-angle sqrt
        // construction, no atan2 (determinism rule). A nose pointing straight
        // up/down (truck stood on its face) has no yaw; fall back to world -Z.
        let yawQ: Q4 = [0, 0, 0, 1]
        const hl = Math.sqrt(nose[0] * nose[0] + nose[2] * nose[2])
        if (hl > 1e-4) {
          const cosT = -nose[2] / hl // dot([0,0,-1], nose_h)
          const sinSign = Math.sign(-nose[0]) || 1 // sign of cross([0,0,-1], nose_h)·Y
          const cy = Math.sqrt(Math.max(0, (1 + cosT) / 2))
          const sy = sinSign * Math.sqrt(Math.max(0, (1 - cosT) / 2))
          yawQ = [0, sy, 0, cy]
        }
        const cpos = chassis.position()
        // Ground under the hull (script raycasts exclude self); a miss means
        // nothing below for 20 m — bail rather than teleport over a void.
        const hit = ctx.raycast(cpos, [0, -1, 0], 20, { excludeSensors: true })
        if (hit) {
          st.lastRecover = ctx.tick
          const targetPos: V3 = [cpos[0], hit.point[1] + spec.chassis.y + RECOVER_LIFT, cpos[2]]
          const dq = qMul(yawQ, qConj(rot))
          for (const name of partNames) {
            // Broken-off panels (and their trim) are debris now — leave them.
            if (st.broken[name]) continue
            const owner = trimOwner.get(name)
            if (owner !== undefined && st.broken[owner]) continue
            const p = ctx.part(name)
            p.setPosition(vAdd(targetPos, qRotate(dq, vSub(p.position(), cpos))))
            p.setRotation(qMul(dq, p.rotation()))
            p.setVelocity([0, 0, 0])
            p.setAngvel([0, 0, 0])
          }
        }
      }

      // Lamp intent (render-only, never hashed — see EntityDef.lamps): brake,
      // reverse and the headlight LATCH are all INPUT facts no remote replica
      // could derive, so each rides a bit. (Headlights used to key off
      // possession — "driving" and "lights on" are not the same statement,
      // and the driver now says which.)
      // The horn rides the same lane. It reuses the THROW bit, which is what
      // the engine carrying `Buttons` OPAQUELY is for: a bit means whatever
      // the possessed thing says it means, so a verb that exists only while
      // driving costs no new engine surface. (`throwItem` and `horn` are
      // separate ACTIONS in separate contexts — the player never sees a
      // shared name, only a shared wire.)
      const horn = (inp.buttons & Buttons.THROW) !== 0
      ctx.setAnim(
        0,
        (brakeLamp ? VehicleFlags.BRAKE : 0) |
          (reversing ? VehicleFlags.REVERSE : 0) |
          (st.lights ? VehicleFlags.LIGHTS : 0) |
          (horn ? VehicleFlags.HORN : 0),
      )

      // Swing-panel detent: hold each tailgate/door at whichever end of travel
      // it is nearest, latching a closed panel while moving (see tickSwings).
      tickSwings(ctx, swings, rot, speed)

      // Launch wheelspin factor (see VehicleSpec.launchSpin): 1 at a standing
      // start, fading to 0 as speed reaches hookSpeed. Forward launches only.
      const ls = h.launchSpin
      const launch = ls && throttle > 0 ? clamp(1 - speed / ls.hookSpeed, 0, 1) : 0

      for (const w of spec.wheels) {
        // The suspension spring IS the prismatic's position motor. A constant
        // target never wakes bodies, so parked cars still sleep to zero cost.
        // The carrier's vertical speed relative to the hull picks the damping:
        // a corner closing (rising toward the hull) is compressing, else rebound.
        const carrierVel = ctx.part(`${w.name}Sus`).velocity()
        const compressing = vDot(vSub(carrierVel, v), up) > 0
        ctx.motor(`sus_${w.name}`).targetAngle(springTarget, suspK, compressing ? damp.compress : damp.rebound)
        if (w.steer) {
          // Toe-in: each side's target leans toward the centerline (see
          // VehicleSpec.handling.toeIn) — a left wheel (x<0) toes right and
          // vice versa, so the pair self-centers against joint-flex wander.
          const toe = h.toeIn * Math.sign(w.pos[0])
          ctx.motor(`steer_${w.name}`).targetAngle(st.steerCur + toe, h.steerStiffness, h.steerDamping)
        }
        // Handbrake owns the REAR axle outright: wheels locked, no drive, no
        // footbrake — isotropic friction on a locked wheel is what lets the
        // tail step out. Fronts keep driving (rally-style pull through the
        // slide) and resume normally on release.
        if (handbrake && !isFront(w)) {
          ctx.motor(`axle_${w.name}`).velocity(0, h.handbrakeForce)
          continue
        }
        if (w.drive) {
          // Axle's share of drive/brake force (×2 so an even 0.5 bias = unchanged).
          const front = isFront(w)
          const brakeShare = (front ? h.brakeBiasFront : 1 - h.brakeBiasFront) * 2
          if (braking) {
            ctx.motor(`axle_${w.name}`).velocity(0, h.brakeForce * brakeShare)
            continue
          }
          // Negative spin about +X rolls toward -Z, the vehicle's nose.
          const base = (-clamp(throttle, -1, 1) * spec.topSpeed * boost * rev) / w.r
          // Open differential, small-angle Ackermann (no Math.tan — engine
          // determinism rule): inside wheel slower, outside faster. Equal
          // velocity motors on one axle fight every turn as plow understeer.
          const wtarget = base * (1 + (w.pos[0] * st.steerCur) / wheelbase)
          const driveShare = (front ? h.driveBias : 1 - h.driveBias) * 2
          // Launch: overspin the target, cut the shove — spin-up, then hook.
          const spinUp = ls && launch > 0 ? 1 + ls.spin * launch : 1
          const grunt = ls && launch > 0 ? 1 - (1 - ls.grunt) * launch : 1
          ctx.motor(`axle_${w.name}`).velocity(wtarget * spinUp, throttle !== 0 ? h.driveForce * driveShare * grunt : h.coastForce)
        }
      }

      // Anti-roll bars: for each axle, a roll-restoring couple on the hull
      // proportional to how unevenly its two corners are compressed. Read each
      // carrier's height in the hull frame; the difference is the axle's roll.
      // Lifting the compressed (lower) side and pressing the other down is a
      // pure couple — it rolls the hull back to level (negative feedback), so
      // it damps roll without adding lift or a preferred direction. Deadzoned
      // (so a settled truck sleeps) and clamped (so a drooping/airborne wheel
      // can't fire a launch-sized impulse — the flip-off-a-bump failure mode).
      for (const bar of bars) {
        const cl = ctx.part(bar.l!)
        const cr = ctx.part(bar.r!)
        const rawRoll = chassis.pointToLocal(cl.position())[1] - chassis.pointToLocal(cr.position())[1]
        if (rawRoll < ANTI_ROLL_DEADZONE && rawRoll > -ANTI_ROLL_DEADZONE) continue
        const roll = clamp(rawRoll, -ANTI_ROLL_CLAMP, ANTI_ROLL_CLAMP)
        const imp = vScale(up, bar.k * roll * DT)
        chassis.applyImpulseAt(imp, cl.position())
        chassis.applyImpulseAt(vScale(imp, -1), cr.position())
      }

      // Arcade anti-tip (see VehicleSpec.antiTip): a roll-rate DAMPER on the
      // hull. The anti-roll bars above are an undamped roll SPRING (restoring,
      // proportional) — stiffening them alone just oscillates; this damper is
      // the missing half, so together they form a stable damped roll system
      // that stays flat through hard cornering/drift instead of tipping. A pure
      // damper is DISSIPATIVE — it never pumps the suspension, so a settling or
      // weaving truck is untouched — yet it strongly resists the fast roll of a
      // dynamic rollover. `cap` bounds the per-tick couple so an impulsive hit
      // (curb/ramp/crash) rolls faster than the damper sheds and it STILL flips
      // — raising the threshold, not removing tipping. Pure roll couple:
      // vertical impulses ±f at ±horizontal-right offsets cancel linearly (no
      // lift), torque about the forward axis only. Speed-gated so a parked
      // truck sleeps; mass-scaled → budget-invariant. Sign: +f UP on the
      // hull-right side opposes a rightward roll rate; a wrong sign would
      // AMPLIFY roll (flip faster), so the anti-roll + drift tests are oracle.
      if (spec.antiTip && speed > 0.5) {
        const av = chassis.angvel()
        const rollRate = av[0] * nose[0] + av[1] * nose[1] + av[2] * nose[2] // ω about forward
        const rl = Math.sqrt(right[0] * right[0] + right[2] * right[2])
        const latH: V3 = rl > 1e-4 ? [right[0] / rl, 0, right[2] / rl] : [1, 0, 0]
        const f = clamp(rollRate * spec.antiTip.damping, -spec.antiTip.cap, spec.antiTip.cap) * chassis.mass() * DT
        const cpos = chassis.position()
        const arm = vScale(latH, 0.8)
        chassis.applyImpulseAt([0, f, 0], vAdd(cpos, arm))
        chassis.applyImpulseAt([0, -f, 0], vSub(cpos, arm))
      }

      // E exits (edge-triggered; small settle delay avoids instant re-entry).
      const pressed = (inp.buttons & Buttons.INTERACT) !== 0 && (st.prevButtons & Buttons.INTERACT) === 0
      if (pressed && ctx.possessor() !== null) ctx.unseat()
      st.prevButtons = inp.buttons
    },
    onInteract(ctx: Parameters<NonNullable<import('@schizo/engine').EntityDef['onInteract']>>[0]): void {
      // Take the driving seat if it's free, else the first free passenger
      // seat. Runs on the interacting client's replica; the server
      // re-validates, so a race just means pressing E again.
      const names = Object.keys(spec.seats).sort(
        (a, b) => Number(spec.seats[b].drives === true) - Number(spec.seats[a].drives === true),
      )
      for (const name of names) {
        if (spec.seats[name].drives && ctx.possessor() !== null) continue
        if (ctx.seatOccupant(name) === null) {
          ctx.requestSeat(name)
          return
        }
      }
    },
  }
}

// —— Cosmetic kit —————————————————————————————————————————————————————————
// The SOLID/SENSOR split (history: learned the hard way, then solved twice):
//   SOLID colliders = chassis + tires + suspension carriers/hubs (+ cargo bed).
//   Everything else is a SENSOR (renders, welds, never generates contact).
// Solid siblings that overlap used to fight the suspension joints every tick
// and the vehicle "went crazy" — vehicles now set selfCollide: false (ADR
// 0013), so intra-vehicle contacts can't exist at all. The split remains as
// a perf choice (fewer live colliders) and can be revisited per part: a solid
// cab/hood would collide with OTHER entities without any self-fight risk.

export const FRAME = 0x2a2e32
export const FRAME_SOFT = 0x3d434a
export const SEAT_C = 0x121416
export const ENGINE_C = 0x5c636c
export const CHROME = 0xa8b0b8
export const RUBBER = 0x111314
export const RIM = 0xc2c8ce

/** Visual-only tube (sensor). Low mass so welds stay stiff vs the chassis. */
export const tube = (
  axis: 'x' | 'y' | 'z',
  length: number,
  r: number,
  pos: [number, number, number],
  color = FRAME,
): PartDef => ({
  geometry: cylinder(length, r),
  pos,
  ...(axis === 'x' ? { geomRot: tubeAlongX } : axis === 'z' ? { geomRot: tubeAlongZ } : {}),
  density: 0.15,
  sensor: true,
  color,
})

/** Visual-only prim welded to the chassis. Always a sensor. */
export const prop = (partial: PartDef): PartDef => ({
  ...partial,
  density: partial.density ?? 0.15,
  sensor: true,
})

/**
 * SOLID cosmetic panel welded to the chassis — real to the world: players
 * stand on the hood, crates bounce off glass, rollovers land on the roof
 * instead of clipping to the hull. Only safe on a `selfCollide: false`
 * vehicle (schizo ADR 0013) — on anything else it would fight the wheels/hull the
 * way overlapping solids always did. Spend it on the few BIG shell faces;
 * thin trim stays `prop` (contact cost with no payoff).
 *
 * ANY panel someone can STAND ON needs real `extraMass`: a 60 kg pawn on a
 * 0.04 kg panel is a ~1500:1 ratio across the weld — the solver can't brace
 * it and the pawn grinds straight through (measured). Aim within ~10:1 of
 * what rests on it, and re-tune suspension preload for the added weight.
 */
export const shell = (partial: PartDef): PartDef => ({
  ...partial,
  density: partial.density ?? 0.15,
})

/**
 * The real wheel: solid tire + two outboard sensor cosmetics (rim, hub).
 * Stacked along X with clear gaps — no coplanar faces, no solid overlap.
 * Called by `assemble` for every corner (see VehicleSpec.tyre for overrides);
 * replaces the placeholder part wholesale, so tyre truth lives only here.
 * Exported so a passive rolling entity (the trailer) can dress rigid wheels
 * without the full drive-script suspension chain.
 */
export function dressWheel(
  parts: Record<string, PartDef>,
  joints: Record<string, JointDef>,
  w: { name: string; pos: [number, number, number]; r: number; w: number },
  opts?: { friction?: number; density?: number },
): void {
  const [x, y, z] = w.pos
  const side = Math.sign(x) || 1
  const r = w.r
  const width = w.w
  const halfW = width * 0.5

  parts[w.name] = {
    // Rounded rim: a sharp cylinder edge chatters on the ground at speed.
    geometry: cylinder(width, r, 0.03),
    geomRot: wheelGeomRot,
    pos: [x, y, z],
    // Meaty but not heavy: mass keeps the joints stiff, while unsprung mass
    // (and gyro resistance to turn-in) wants wheels light.
    density: opts?.density ?? 6,
    // Sticky rubber — arcade handling wants to stick, not wash out.
    friction: opts?.friction ?? 2.1,
    restitution: 0,
    color: RUBBER,
  }

  const rimX = side * (halfW + 0.02)
  const rim = `${w.name}Rim`
  parts[rim] = {
    geometry: cylinder(0.02, r * 0.58),
    geomRot: wheelGeomRot,
    pos: [x + rimX, y, z],
    density: 0.1,
    sensor: true,
    color: RIM,
  }
  joints[`weld_${rim}`] = fixedJoint(w.name, rim, [rimX, 0, 0], [0, 0, 0])

  const hubX = side * (halfW + 0.045)
  const boss = `${w.name}Boss`
  parts[boss] = {
    geometry: cylinder(0.034, r * 0.2),
    geomRot: wheelGeomRot,
    pos: [x + hubX, y, z],
    density: 0.1,
    sensor: true,
    color: CHROME,
  }
  joints[`weld_${boss}`] = fixedJoint(w.name, boss, [hubX, 0, 0], [0, 0, 0])
}


/**
 * Hand-park a jointed assembly that cannot reach sleep on its own. Rapier
 * sleeps an island when every body stays under the velocity threshold long
 * enough — and a big weld lattice never does: the solver keeps it ringing at
 * centimetres per second forever (the unhitched trailer, measured: all 34
 * parts awake at 1–6.5 cm/s, 0.33 ms of step, indefinitely). So after a
 * debounce below `PARK_SPEED`, zero and SLEEP every part by hand — the
 * kill-floor's own gesture — and re-assert on a slow clock in case a
 * sub-threshold nudge set it ringing again. Any real disturbance (a contact,
 * a hitch pull, a shot's impulse) wakes bodies through Rapier as ever, the
 * chassis speed crosses the floor, and the park stands down until the next
 * settle. `active` pins it awake regardless (a towed trailer must not park).
 *
 * Deterministic: reads replicated body state + its own hashed counters, so
 * every replica of a neutral entity parks on the same tick.
 */
export function parkAssembly(
  ctx: Parameters<NonNullable<import('@schizo/engine').EntityDef['onTick']>>[0],
  partNames: readonly string[],
  active: boolean,
  speed: number,
): void {
  const st = ctx.state as { parkTicks: number; parked: number }
  if (active || speed > PARK_SPEED) {
    st.parkTicks = 0
    st.parked = 0
    return
  }
  st.parkTicks = (st.parkTicks ?? 0) + 1
  if (st.parkTicks < PARK_DEBOUNCE) return
  if (st.parked === 1 && (st.parkTicks - PARK_DEBOUNCE) % PARK_REASSERT !== 0) return
  for (const name of partNames) {
    const p = ctx.part(name)
    p.setVelocity([0, 0, 0])
    p.setAngvel([0, 0, 0])
    p.sleep()
  }
  st.parked = 1
}
