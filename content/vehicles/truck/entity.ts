import { box, cylinder, dCos, dSin, defineEntity, qAxisAngle, slot } from '@schizo/engine'
import type { ViewDef } from '@schizo/client/def'
import {
  assemble,
  driveScript,
  prop,
  shell,
  tubeAlongZ,
  CHROME,
  FRAME,
  FRAME_SOFT,
  SEAT_C,
  VehicleFlags,
  type VehicleSpec,
} from '../kit'

/**
 * Full-size pickup, modelled on a Ford F-150 SuperCrew — the reference this
 * whole vehicle family is proportioned against (three boxes: long hood, tall
 * 4-door cab, short bed; ~5.8 m long, ~2.0 m wide on a 3.6 m wheelbase, 32"
 * tyres). It shares the kit's assemble + drive script; only the layout + feel
 * numbers live here.
 *
 * SOLID/SENSOR split (kit.ts, a perf choice since schizo ADR 0013 — the truck's own
 * parts can't fight each other): SOLID = chassis + tyres + carriers/hubs, the
 * cargo bed (a real container for crates), and the big SHELL faces (hood,
 * roof, glass, doors, grille, bumpers — stand on the hood, bounce crates off
 * the windscreen, roll over onto the roof). Thin trim, the ladder frame, the
 * arches, and the interior stay sensors: high contact count, no payoff.
 * Facade shells overlap each other deliberately (blocky modeling needs it) —
 * self-contacts are filtered; only the bed CONTAINER keeps butted layout.
 *
 * "Closed cab, driver visible": prims are opaque, so the cab is a real closed
 * silhouette (doors to the beltline + framed A/B/C pillars + roof + tinted
 * windscreen/rear glass) with the SIDE-window openings left as gaps — the
 * driver (and the cab interior: dash, wheel, buckets, bench) shows through
 * the windows without a see-through material.
 */
const BODY_C = 0x2f5f9e // Ford "Antimatter"-ish blue (slot 1); slot 0 = dark frame
// The five factory paint jobs that used to live here rode `paletteHints.
// variants`, and the ONLY thing that could select one was the place tool's T
// key — so they died with it (ADR 0076). The MECHANISM is untouched: a spawn
// param `colors` still overrides `colorSlots` on any def
// (`world.ts` resolveColor), so a picker in the studio, or a mode that paints
// its trucks, needs the data back and not the plumbing. `git show` this file
// before ADR 0076 for the five values.
const GLASS_C = 0x121820 // tinted windscreen / rear window
// Lens OFF colors sit well below their LIT colors (EntityDef.lamps swaps the
// instance color) — an off lens as bright as the beam reads as always-on.
const LIGHT_C = 0x8f8b7c // headlight lens, dim — lit swaps to 0xffefaa
const TAIL_C = 0x701418 // taillight red, dim — brake swaps to 0xff2016
const REV_C = 0x8e9499 // reverse lens, dim — lit swaps to white

/** Rear tow-hitch point in the chassis body frame (chassis y = 0.74): behind
 *  the bumper, low — the CENTER of the visible tow ball (hitchArm/towBall in
 *  cargo below), so a mated trailer coupler seats exactly over the chrome.
 *  Declared on the def as `hitch`, so the app's tow action finds it by
 *  capability — never by def name (schizo ADR 0010). */
const HITCH_ANCHOR: [number, number, number] = [0, 0.4 - 0.74, 2.7]

/**
 * Cab HEADROOM lift (m) — how much taller the glasshouse is than the shape
 * fy drew. The cab was dimensioned around the PRIM skeleton, whose head is a
 * small box: a seated prim rider's crown cleared the 1.87 roof underside by
 * ~12 cm, measured. But this world's pawn is drawn as a VRM avatar
 * (content/pawn/), and a stylized VRM is mostly HEAD — measured off
 * body.vrm's bind pose, auto-fitted to the 1.75 m body (avatar.ts scales by
 * total height): its crown sits **1.036 m above its hips** where the prim's
 * sits ~0.79. The retarget puts the avatar's hips exactly on the prim pelvis
 * (1.010 seated), so the drawn head finished ~18 cm THROUGH the roof — the
 * "our model sticks out the top" report, and it was never a physics bug.
 *
 * Fixed at the ROOFLINE rather than by sinking the seat, because the seat
 * pose is tuned against the cushion and the wheel (hip on the cushion, hands
 * on the rim): dropping the rider 26 cm would bury the hips in the seat base
 * and leave the arms reaching up at the wheel. Every member's BASE stays put
 * and only its top rises, so the cowl, beltline and rake are untouched — the
 * truck just stands taller (cab top 1.97 → 2.23, lifted-pickup territory,
 * which is where a stylized SuperCrew wants to be anyway).
 *
 * ONE knob: trim it and the whole glasshouse follows. `seat-fit.test.ts`
 * pins the clearance against the avatar allowance so a future re-tune can't
 * quietly re-bury the driver's head.
 */
const CAB_LIFT = 0.26
/** The windscreen + A-pillar rake. They lift ALONG their own tilted axis, so
 *  a CAB_LIFT of vertical rise costs `CAB_LIFT / cos(rake)` of length, and
 *  carries the top `CAB_LIFT · tan(rake)` further back. dCos/dSin because
 *  entity.ts is the determinism domain (D1) — Math.cos is banned here. */
const CAB_RAKE = 0.31

/**
 * THE SHOULDER LINE — the one horizontal an F-150 is read by. On the real
 * truck the top of the hood, the beltline (bottom of the side glass) and the
 * bed rail all run within a hand's width of each other, so the body reads as
 * one slab with a greenhouse sitting on it.
 *
 * This model had them at 1.20 / 1.37 / 1.67, which was survivable while the
 * roof was at 1.97 — and became the thing that looked wrong the moment
 * CAB_LIFT raised the roof to 2.23: a 0.77 m band of side glass (an F-150's
 * is ~0.45) over a front end sagging 0.47 m below the bed rail. The cab
 * looked like a greenhouse bolted to a low car.
 *
 * So the shoulder is now ONE number, taken from the bed rail (which was
 * already right), and the beltline, hood, grille, fenders, lights and mirrors
 * are derived off it. Everything below the rocker — chassis, frame, axles,
 * suspension, wheels — is untouched: that is the tuned physics, and none of
 * this is allowed to move it.
 */
const SHOULDER = 1.67 // beltline top = bed rail top: the continuous line
const ROCKER = 0.75 // door bottom / rocker line (unchanged — the tuned floor)
const HOOD_TOP = 1.55 // hood + fender crown, a hand under the shoulder
const BUMPER_TOP = 0.95 // front bumper top; the grille starts here
/** Roof underside and its front edge — where the glass has to land. */
const ROOF_UNDER = 1.92 + CAB_LIFT - 0.05
const ROOF_FRONT_Z = -0.55 - 0.96
/**
 * The windscreen and A-pillars are DERIVED from the two points they must
 * touch — the cowl (hood crown) and the roof's front edge — at the fixed
 * rake, so length, height and z can never disagree with each other again.
 * (dCos/dSin because entity.ts is the determinism domain; atan2 is banned,
 * hence a fixed rake with a derived length rather than the reverse.)
 */
const WS_LEN = (ROOF_UNDER - HOOD_TOP) / dCos(CAB_RAKE)
const WS_CY = (HOOD_TOP + ROOF_UNDER) / 2
const WS_CZ = ROOF_FRONT_Z - (WS_LEN / 2) * dSin(CAB_RAKE)
/**
 * Door skins fill rocker → shoulder. DEPTH is 0.915 rather than 0.90 so the
 * shutline between the front and rear doors is 2 cm instead of 5 — at 5 the
 * pair read as two separate panels with a slot between them rather than a
 * crew cab's door line. (They hinge at their leading edges and swing OUT, so
 * a tight shutline never fouls: the trailing edge sweeps away from its
 * neighbour, not into it.) Their outer face is the SKIN plane, like the
 * fender and rocker — that step was the other half of "they don't align".
 *
 * There is no sill cap along the door top any more. It was a dark strip
 * (FRAME_SOFT) running the full length of both doors, which is precisely the
 * "black bar going across the doors": at prim scale a 6 cm band in a
 * contrasting colour is a bar, whatever it is named. The door skin already
 * ends at the shoulder, so the line is drawn by the panel edge itself.
 */
const DOOR_H = SHOULDER - ROCKER
const DOOR_Y = (ROCKER + SHOULDER) / 2
const DOOR_D = 0.915
const HANDLE_Y = SHOULDER - 0.19 // handles sit just under where the belt runs

// Wheel/axle geometry the body is dimensioned around (see the arches + bed).
const WHEEL_R = 0.44 // 32" tyre → 0.88 m dia; radius sets ride height + clearance
const TRACK = 0.865 // half-track: wheels at ±0.865 (1.73 m track)
const AXLE_F = -1.8 // front axle z
const AXLE_R = 1.8 // rear axle z (3.6 m wheelbase)
// One travel definition feeds both the suspension and the arch clearance.
const TRAVEL: [number, number] = [-0.07, 0.12]
/**
 * THE WHEEL ARCH. The bottom used to clear the tyre through FULL compression
 * plus 2 cm, which is unimpeachable as physics and looked wrong: the tyre
 * tops out at 0.875 AT REST, so the lip sat 14.5 cm above the rubber and the
 * truck read as if its wheels were falling out of it.
 *
 * Two changes. The lip now clears the first 9 cm of the 12 cm of travel (not
 * all of it), which halves the resting gap to ~9 cm; on the last quarter of
 * compression the tyre kisses the flare, and that is FINE because arches are
 * sensors — nothing collides, it is a drawn overlap on the frames where the
 * suspension is fully stacked. And the blade is thicker (0.14 → 0.22), so the
 * opening is framed by a real flare instead of a thin blade.
 *
 * Still derived, so a tyre or travel retune moves it automatically; only the
 * amount of travel we choose to CLEAR is a taste number now.
 */
const ARCH_CLEAR = TRAVEL[1] - 0.03
const ARCH_H = 0.22
const ARCH_Y = WHEEL_R * 2 + ARCH_CLEAR + ARCH_H / 2
/**
 * THE SKIN PLANE. Every flank panel's OUTER face lands here, so the side of
 * the truck is one surface instead of a staircase: the doors were at 0.89
 * while the fender sat at 0.86, which is a 3 cm step right at the shutline —
 * the "doors don't align" read. (The bed sides stay a touch proud at 0.90,
 * which is true of the real truck too.)
 */
const SKIN = 0.89

const truckSpec: VehicleSpec = {
  // MASS BUDGET: ~2,160 kg real (a stock F-150 SuperCrew is 2.1–2.4 t).
  // Parts + forces below stay in the original feel-tuned units; massScale
  // lifts the whole machine ×27 (schizo ADR 0016) — dynamics identical by
  // construction, but an 80 kg pawn is now 1/27th of it and can't shove it.
  // Real per-part sanity: hull ~690 kg, each 32" wheel ~34 kg (real: ~35).
  // The mass-budget test pins the total.
  massScale: 27,
  // Low, dense hull — the mass lives here so the COM stays low under the tall
  // body; the visible 2 m width comes from the sensor body panels. The hull
  // does NOT clear the tyres (inner faces at ±0.695, full-lock arcs sweep to
  // ±0.48) — no truck-shaped box can — which is exactly why the def sets
  // selfCollide: false (schizo ADR 0013). extraMass is a little ballast for a
  // heavier, planted feel (kept small in feel units — too much would sag the
  // springs past their travel).
  chassis: { size: [1.7, 0.48, 5.0], y: 0.74, density: 4.8, extraMass: 6, color: slot(0) },
  // 4WD, front steer — a heavy pickup needs all four to launch without bogging.
  // Wheel y = WHEEL_R: tyres REST ON THE GROUND at the authored pose, so the
  // authored geometry is the settled geometry (with preload soaking the sag).
  wheels: [
    { name: 'wFL', pos: [-TRACK, WHEEL_R, AXLE_F], r: WHEEL_R, w: 0.34, steer: true, drive: true },
    { name: 'wFR', pos: [TRACK, WHEEL_R, AXLE_F], r: WHEEL_R, w: 0.34, steer: true, drive: true },
    { name: 'wRL', pos: [-TRACK, WHEEL_R, AXLE_R], r: WHEEL_R, w: 0.34, drive: true },
    { name: 'wRR', pos: [TRACK, WHEEL_R, AXLE_R], r: WHEEL_R, w: 0.34, drive: true },
  ],
  // Grippy tyres — a heavy truck needs the front to bite to turn; less than
  // this and it washes out, more just grabs without tightening the line. KEPT
  // high through the arcade pass: the truck was "tripping over its own grip",
  // but the antiTip roll spring (below) now stops the rollover — so we keep the
  // grip for sharp turn-in instead of trading it away to stop tipping.
  tyre: { friction: 2.4 },
  steerAngle: 0.5,
  hubMass: 3.2,
  // Lateral tube arms read as a live axle/control arms under the frame —
  // the default grey cubes read as debris.
  cornerStyle: 'tube',
  // Long, soft-ish travel with rebound damped HARDER than compression: soaks
  // up the hit going in, but won't pogo or wallow coming back out — the core of
  // the "planted" feel. Stiffness sized (pre-massScale, like every force here)
  // so a pawn standing on the roof squats the springs WITHOUT bottoming the
  // travel — post-budget an 80 kg pawn on a 2.2 t truck barely registers,
  // which is the realistic read (the standable shells still carry extraMass
  // so the pawn can't grind through their welds).
  // preload = measured static sag, so the truck SETTLES at the stance the
  // body was drawn around — re-measure it whenever mass or stiffness moves.
  // Re-measured for the mass budget (the documented procedure): at real
  // loads + 16 solver iterations the old 0.036 parked it 2.7 cm HIGH
  // (settled 0.767) — the sag the preload was soaking shrank.
  suspension: { travel: TRAVEL, stiffness: 2200, damping: { compress: 110, rebound: 170 }, preload: 0.009 },
  // Sway bars keep it flat in a corner (front a touch stiffer than rear so it
  // pushes/understeers safely rather than snapping the tail). Gentle by design
  // — the kit clamps each bar so a bump can't launch it, and STIFFENING this
  // proportional bar just oscillates (it's undamped); the arcade "stays flat"
  // job belongs to the damped antiTip roll spring below. Feel-tuned knob.
  antiRoll: { front: 900, rear: 650 },
  seats: {
    // Capsule CENTER, dropped so riders sit IN the cab (hip ~0.98, head ~1.63
    // clears the ~1.97 roof). A SuperCrew seats four: front buckets + rear
    // bench behind the B-pillars; all 'chair' posture. Mount z puts the hip
    // snug against the seat BACK (cushion center −0.1) — forward of that the
    // rider floats ahead of the seat and the hands overshoot the wheel.
    // riderHalf 0.875 (default-pawn capsule half) → size-adaptive: a short
    // rider sits low and a tall one sits tall, hips on the cushion either way.
    // `exit` plants the leaver BESIDE their door (|x| 1.55 ≈ body half ~1.0
    // + pawn radius 0.32 + margin) — un-ghosting at the mount left the pawn
    // buried inside the closed cab, stuck in the shell.
    driver: { part: 'chassis', mount: [-0.42, 0.24, -0.92], exit: [-1.55, 0.35, -0.92], riderHalf: 0.875, drives: true, posture: 'chair' },
    passenger: { part: 'chassis', mount: [0.42, 0.24, -0.92], exit: [1.55, 0.35, -0.92], riderHalf: 0.875 },
    rearL: { part: 'chassis', mount: [-0.42, 0.24, 0.08], exit: [-1.55, 0.35, 0.08], riderHalf: 0.875 },
    rearR: { part: 'chassis', mount: [0.42, 0.24, 0.08], exit: [1.55, 0.35, 0.08], riderHalf: 0.875 },
    // Bed benches: ride in the back, butts on the floor against the front
    // wall, legs out toward the tailgate. Mounted ON bedFloor (the seat pin
    // is part-relative, so they ride the sprung bed). Declared LAST so
    // E-interact fills the cab before the bed. Exits hop over the bed side.
    bedL: { part: 'bedFloor', mount: [-0.42, 0.15, -0.75], exit: [-1.5, 0.3, -0.75], riderHalf: 0.875, posture: 'ledge' },
    bedR: { part: 'bedFloor', mount: [0.42, 0.15, -0.75], exit: [1.5, 0.3, -0.75], riderHalf: 0.875, posture: 'ledge' },
  },
  // Governed ~50 km/h, ~76 on boost (the wheel velocity-motor targets
  // topSpeed·boost/r, so topSpeed·boost IS the top speed). This is the VERIFIED
  // ceiling the current handling holds: above ~76 the vehicles suite trips real
  // stability guards — wheel camber bends, a hard drift rolls it, the boost-weave
  // pogos — because cornering + roll forces scale with speed² and the whole
  // envelope (antiTip / suspension / wheel-joint stiffness / downforce) is tuned
  // tight around this speed. A genuinely fast truck (100–120, GTA-pickup class;
  // a real F-150 does ~170, though GTA scales down for map size and so would we)
  // wants a COORDINATED retune of all of those, done at the wheel.
  // boost stays the "get moving" gear.
  topSpeed: 14,
  // Aero planting, N per (m/s)². RE-SIZED for the higher top (0.25·m·g/topSpeed²
  // convention, ~0.94 at topSpeed 14): keeps the boost-weave flat without the
  // 1.2-at-this-speed over-load that bent wheel camber. Force ∝ v², so it sheds
  // toward a standstill; the rest of the anti-roll job is the antiTip damper.
  downforce: 0.94,
  // Arcade roll stability (see VehicleSpec.antiTip): a roll-rate DAMPER that,
  // with the anti-roll bars (the roll spring), keeps hard corners/drifts from
  // tipping the truck — while `cap` still lets a curb/ramp/crash flip it. This
  // is the real "tips too easily" fix: it raises the rollover threshold so the
  // aggressive arcade handling below (sharp flick, drift assist) can't roll it
  // in a normal slide, without trading away grip or turn-in. Feel knobs.
  // RETUNED 18 → 30 with the taller body (2026-08-12). A 26 cm taller cab
  // raises the roll axis, and the handbrake drift started TIPPING: level
  // bottomed at 0.686 against the suite's 0.8 "slides, never tips" guard.
  // This is the knob whose stated job is exactly that, so it takes the hit
  // rather than the geometry. Measured sweep (drift level · weave |vy|):
  // 18 → 0.686✗/0.411 · 22 → 0.800✗/0.431 · 26 → 0.988/0.592✗ ·
  // **30 → 0.977/0.457** · 36 → 0.972/0.536✗. Only 30 clears every guard —
  // and note it is not monotonic, because these trajectories are chaotic
  // (the suite's own comment: "ANY truck change re-rolls the deterministic
  // trajectory by ±0.03"). Treat these as a chosen operating point, and
  // RE-SWEEP rather than nudge if the body geometry moves again.
  antiTip: { damping: 30, cap: 6 },
  // Tyre GRIP model (see VehicleSpec.grip / schizo ADR 0022) — surface-dependent grip
  // with a slip-curve break-away. tarmac keeps the tuned 2.4 (= tyre.friction)
  // up to peakSlip, so on-tarmac feel — what the vehicles suite drives — is
  // UNCHANGED; dirt/sand run loose so driving off the road washes out. peakSlip
  // is set high so ordinary cornering stays at full grip and only a genuine
  // slide breaks away — owner feel-tunes these (and the surface μ) at the wheel.
  grip: {
    peakSlip: 7,
    slideFrac: 0.7,
    perSurface: { tarmac: 2.4, concrete: 2.3, dirt: 1.15, sand: 0.8, default: 1.6 },
  },
  handling: {
    // Snappier turn-in for the arcade feel (5.0→6.0).
    steerRate: 6.0,
    // Unwind ~2× faster than turn-in: keyboard steering has no self-centering
    // stick, and a heavy truck that holds its lock through the corner exit
    // fishtails into a counter-slalom.
    steerReturnRate: 9.0,
    // Catchable slides (the GTA assist) — STRENGTHENED in the arcade pass
    // (gain 0.35→0.55, max 0.18→0.28) so a big stepped-out tail is easy to
    // hold, not a spin. This is half of "control the crazy swings"; the
    // driftAssist yaw servo below is the other half.
    counterSteer: { gain: 0.55, max: 0.28 },
    // Standing-start wheelspin: overspin up to +80%, shove cut to 55%, hooked
    // up by 4 m/s — the torquey "spin, squirm, surge" launch arc of a pickup.
    launchSpin: { hookSpeed: 4, spin: 0.8, grunt: 0.55 },
    // Lock/traction alignment (the GTA fSteeringLock rule, schizo ADR 0015): at top
    // speed the front tyres saturate near ~14° of slip — commanding much past
    // that adds NO turn (measured: identical path radius) but feeds the steer
    // motor's limit cycle with stick-slip scrub energy. 0.4 caps the fast
    // command at ~17°, starving the oscillator, which is what keeps the
    // shimmy-free regime ROBUST (at 0.2 a near-massless part addition could
    // flip a run back into the ~20 Hz wobble). 0.45 overshoots — 42 m radius,
    // real plowing. Low speed keeps full lock (parking lots turn tight).
    steerSpeedFade: 0.4,
    boost: 1.5,
    driveForce: 1.0e4,
    coastForce: 650,
    brakeForce: 9e3,
    driveBias: 0.5, // even AWD — planted, no drama
    brakeBiasFront: 0.58, // front-biased braking, like a real truck
    // A HEAVY vehicle's cornering scrub torques the steered wheel back toward
    // centre about its kingpin — a soft steer motor loses that fight and the
    // truck understeers into the weeds regardless of grip (schizo ADR 0015). RETUNED
    // FOR THE MASS BUDGET, and NOT by ×27: Rapier's implicit position motor
    // carries an absolute compliance term, so at real-truck loads a merely
    // proportional stiffness collapses (measured: 1.4e6×ms held 3.5° of a 17°
    // command → 37 m plow; there's a CLIFF between 1.1e7 and 2e7). This value
    // holds ~17° → ~20 m full-lock radius. Measure the achieved hub angle vs
    // command whenever this moves — it's the understeer diagnostic.
    steerStiffness: 2e7,
    // Damping kills the ~20 Hz scrub-shimmy limit cycle — but in the IMPLICIT
    // motor it also sits in the position-correction denominator, so too much
    // EATS the stiffness above: at 1e6 the hub collapsed back to 6.8° (37 m
    // plow) with no shimmy improvement. Swept at 2e7 stiffness: 7e4→17.9°
    // hub/0.0055 p2p wobble, 2e5→16.9°/0.0048, 4e5→15.5°/0.0046 — this value
    // is the knee. The regression test pins wobble AND radius; retune both
    // together, never one blind.
    steerDamping: 2e5,
    reverseScale: 0.6,
    // Nearly full lock while the handbrake is held: the well-damped steer
    // motor (below) holds less transient angle than the old oscillating one,
    // so the flick needs more commanded lock to break the tail loose. LOWERED
    // in the arcade pass (0.25→0.18) for a sharper, harder handbrake flick —
    // safe now because the antiTip roll spring stops the sharper rotation from
    // tipping it (a lower fade flipped the truck WITHOUT antiTip).
    handbrakeSteerFade: 0.18,
    // Arcade drift assist (see VehicleSpec.handling.driftAssist): while the
    // handbrake is held, a yaw servo rotates the truck toward the steer input
    // and damps the spin so a big slide stays catchable — "control the crazy
    // swings." Gentle starting values; the pure-yaw couple + upright fade in
    // the kit (plus the antiTip roll spring) keep it from feeding a roll. Feel
    // knobs, tuned live at the wheel.
    driftAssist: { yaw: 1.4, gain: 3, max: 1.5 },
  },
  // Crash damage: bumpers, doors, mirrors, and the tailgate snap off in a hard
  // hit — NOT the roof/bed you stand on, the structural frame, or the wheels.
  // dv 6 m/s-per-tick clears hard braking (~2) but any real wall crash trips it.
  breakable: {
    parts: ['bumperF', 'bumperR', 'mirrorL', 'mirrorR', 'doorFL', 'doorFR', 'doorRL', 'doorRR', 'bedTail'],
    dv: 6,
  },
  cargo: {
    // —— SENSOR ladder frame: two rails + crossmembers under the body, inboard
    // of the tyres. Reads as the chassis the body sits on.
    railL: prop({ geometry: box(0.14, 0.16, 4.7), pos: [-0.6, 0.42, 0], color: FRAME }),
    railR: prop({ geometry: box(0.14, 0.16, 4.7), pos: [0.6, 0.42, 0], color: FRAME }),
    crossF: prop({ geometry: box(1.3, 0.1, 0.14), pos: [0, 0.4, AXLE_F], color: FRAME }),
    crossM: prop({ geometry: box(1.3, 0.1, 0.14), pos: [0, 0.4, 0], color: FRAME }),
    crossR: prop({ geometry: box(1.3, 0.1, 0.14), pos: [0, 0.4, AXLE_R], color: FRAME }),

    // —— SOLID cargo bed (the trunk): floor + 4 walls, welded, holds crates.
    // Floor bottom ≈ 1.07 clears the rear-tyre tops (0.88) through the 0.12
    // compression; walls SIT ON the floor's top face (1.17) and BUTT its edges
    // (±0.81, z 0.55/2.45) — solid siblings must never interpenetrate, even
    // filtered ones: the layout should mean what it says (schizo ADR 0013).
    bedFloor: { geometry: box(1.62, 0.1, 1.9), pos: [0, 1.12, 1.5], surface: 'metal', density: 1.1, extraMass: 8, color: slot(1) },
    bedSideL: { geometry: box(0.09, 0.5, 1.9), pos: [-0.855, 1.42, 1.5], surface: 'metal', density: 1.1, extraMass: 1, color: slot(1) },
    bedSideR: { geometry: box(0.09, 0.5, 1.9), pos: [0.855, 1.42, 1.5], surface: 'metal', density: 1.1, extraMass: 1, color: slot(1) },
    bedFront: { geometry: box(1.62, 0.52, 0.09), pos: [0, 1.43, 0.505], surface: 'metal', density: 1.1, extraMass: 1, color: slot(1) },
    // (bedTail is a SWING panel now — see truckSpec.swing below.)

    // —— SHELL closed cab (SuperCrew: 4 doors, roof, tinted front/rear glass;
    // side-window openings left open so the driver shows through) ——
    // Windscreen rakes back-and-up: its TOP meets the roof's front edge
    // (y≈1.87 + CAB_LIFT, z≈-1.50), its base sits on the cowl above the hood.
    // +X rotation tips the top toward the cabin (a -X tip leans it forward,
    // wrong). Every roofline member below carries CAB_LIFT the same way:
    // the BASE stays where it was tuned and only the top rises, so the rake,
    // the cowl line and the beltline are all untouched.
    windscreen: shell({ geometry: box(1.46, WS_LEN, 0.06), pos: [0, WS_CY, WS_CZ], rot: qAxisAngle([1, 0, 0], CAB_RAKE), extraMass: 2, color: GLASS_C }),
    // Roof panel HALVED in mass with the lift (extraMass 8 → 4), and the
    // reason is stability, not looks. `shell` mass is extraMass × the ×27
    // budget scale, so this panel weighed **217 kg** — more than the engine —
    // and hoisting that up CAB_LIFT put the boost-weave test through both its
    // guards (rise 0.063 vs 0.05, |vy| 1.00 vs 0.5). It is NOT a centre-of-
    // mass effect: the CoM is identical to three decimals across the whole
    // sweep. It is the ~20 Hz oscillator this file already warns about (see
    // steerSpeedFade) — a taller stack of welds feeding it, and the response
    // is NON-MONOTONIC (measured rise: 8 → 0.063, 6 → 0.117, 4 → 0.006,
    // 3 → 0.007), which is the signature of a resonance rather than a trend.
    // So this is deliberately not a value fitted to one probe: 4 both leaves
    // the resonance well behind AND drops the CoM to 0.852, BELOW the
    // original 0.889 — the right direction for a taller cab, and a 109 kg
    // roof panel is closer to honest than 217 was. Whole vehicle suite green.
    cabRoof: shell({ geometry: box(1.5, 0.1, 1.92), pos: [0, 1.92 + CAB_LIFT, -0.55], extraMass: 4, color: slot(1) }),
    // Rear glass spans the same band as the side glass — shoulder to roof.
    cabRear: shell({ geometry: box(1.46, ROOF_UNDER - SHOULDER, 0.05), pos: [0, (SHOULDER + ROOF_UNDER) / 2, 0.44], color: GLASS_C }),
    // A-pillars run up the windscreen sides, cowl corner → roof front corner
    // (same rake as the glass). B/C frame the door + rear window openings.
    pillarAL: prop({ geometry: box(0.09, WS_LEN, 0.09), pos: [-0.71, WS_CY, WS_CZ], rot: qAxisAngle([1, 0, 0], CAB_RAKE), color: slot(1) }),
    pillarAR: prop({ geometry: box(0.09, WS_LEN, 0.09), pos: [0.71, WS_CY, WS_CZ], rot: qAxisAngle([1, 0, 0], CAB_RAKE), color: slot(1) }),
    pillarBL: prop({ geometry: box(0.09, 0.85 + CAB_LIFT, 0.09), pos: [-0.73, 1.5 + CAB_LIFT / 2, -0.55], color: slot(1) }),
    pillarBR: prop({ geometry: box(0.09, 0.85 + CAB_LIFT, 0.09), pos: [0.73, 1.5 + CAB_LIFT / 2, -0.55], color: slot(1) }),
    pillarCL: prop({ geometry: box(0.1, 0.8 + CAB_LIFT, 0.1), pos: [-0.73, 1.52 + CAB_LIFT / 2, 0.42], color: slot(1) }),
    pillarCR: prop({ geometry: box(0.1, 0.8 + CAB_LIFT, 0.1), pos: [0.73, 1.52 + CAB_LIFT / 2, 0.42], color: slot(1) }),
    // (The four doors — and their beltline sill caps — are SWING panels now;
    // see truckSpec.swing below. The sill rides each DOOR, so it swings away
    // with it: no fixed bar left across the door opening to climb over.)

    // —— SENSOR cab interior, visible through the window gaps: dash under the
    // cowl, raked steering column + wheel at the driver seat, two front
    // buckets, rear bench. Seat cushion tops ≈0.95 carry the hip at 0.98.
    // Dash rises with the cowl, but only to where it still clears the wheel
    // rim (top 1.32) — the seat and wheel stay exactly where the chair pose
    // was tuned to put the hands, so nothing about driving changes.
    dash: prop({ geometry: box(1.44, 0.18, 0.34), pos: [0, 1.42, -1.52], color: FRAME }),
    // Wheel rim centered where the chair pose actually puts the hands
    // (hip at the mount −0.92, arms reach ~0.42 forward at chest height).
    steerCol: prop({ geometry: cylinder(0.3, 0.022), pos: [-0.42, 1.1, -1.44], geomRot: qAxisAngle([1, 0, 0], 1.12), color: FRAME_SOFT }),
    steerWheel: prop({ geometry: cylinder(0.045, 0.16), pos: [-0.42, 1.16, -1.34], geomRot: tubeAlongZ, rot: qAxisAngle([1, 0, 0], -0.45), color: 0x1a1c1e }),
    steerSpoke: prop({ geometry: box(0.26, 0.03, 0.03), pos: [-0.42, 1.16, -1.34], rot: qAxisAngle([1, 0, 0], -0.45), color: FRAME_SOFT }),
    seatBaseL: prop({ geometry: box(0.5, 0.08, 0.52), pos: [-0.42, 0.91, -1.02], color: SEAT_C }),
    seatBaseR: prop({ geometry: box(0.5, 0.08, 0.52), pos: [0.42, 0.91, -1.02], color: SEAT_C }),
    seatBackL: prop({ geometry: box(0.5, 0.6, 0.08), pos: [-0.42, 1.22, -0.74], rot: qAxisAngle([1, 0, 0], 0.15), color: SEAT_C }),
    seatBackR: prop({ geometry: box(0.5, 0.6, 0.08), pos: [0.42, 1.22, -0.74], rot: qAxisAngle([1, 0, 0], 0.15), color: SEAT_C }),
    benchBase: prop({ geometry: box(1.3, 0.08, 0.52), pos: [0, 0.91, -0.02], color: SEAT_C }),
    benchBack: prop({ geometry: box(1.3, 0.58, 0.08), pos: [0, 1.21, 0.26], rot: qAxisAngle([1, 0, 0], 0.15), color: SEAT_C }),

    // —— SHELL hood + the F-150 FACE, all hung off the shoulder line ——
    // The face is the truck's signature: a tall upright grille filling the
    // whole gap from bumper to hood crown, capped top and bottom in chrome,
    // flanked by wide C-clamp headlight blocks that sit UP at the hood line
    // (a low headlight is what made this read as a car), a skid plate closing
    // the shadow under the bumper, and fog pockets in the valance.
    // extraMass 5 → 4 with the raise. Same story as the roof panel: `shell`
    // mass is extraMass × the ×27 budget, so the hood was 135 kg and lifting
    // it 0.35 m fed the ~20 Hz oscillator — the boost-weave |vy| came back
    // 0.493 against its 0.5 guard, which is not a margin. Measured sweep
    // (rise / |vy|): 5+1.5 → 0.009/0.493 · 4+1.5 → 0.009/0.429 ·
    // **4+1.0 → 0.007/0.333** · 3.5+1.2 → 0.009/0.509 (fails — non-monotonic
    // again, so this is a chosen POINT with margin, not a fitted curve).
    // 108 kg is also nearer honest for a hood: a real F-150's is aluminium.
    hood: shell({ geometry: box(1.66, 0.16, 1.3), pos: [0, HOOD_TOP - 0.08, -2.1], extraMass: 4, color: slot(1) }),
    // Grille: bumper top → just under the hood crown, and WIDE (1.3) — an
    // F-150's grille is the width of the lights, not a letterbox between them.
    grille: shell({ geometry: box(1.3, HOOD_TOP - 0.04 - BUMPER_TOP, 0.1), pos: [0, (BUMPER_TOP + HOOD_TOP - 0.04) / 2, -2.72], color: FRAME }),
    grilleTop: prop({ geometry: box(1.34, 0.07, 0.13), pos: [0, HOOD_TOP - 0.07, -2.725], color: CHROME }),
    grilleBot: prop({ geometry: box(1.34, 0.06, 0.13), pos: [0, BUMPER_TOP + 0.03, -2.725], color: CHROME }),
    grilleBar1: prop({ geometry: box(1.2, 0.06, 0.12), pos: [0, HOOD_TOP - 0.26, -2.73], color: CHROME }),
    grilleBar2: prop({ geometry: box(1.2, 0.06, 0.12), pos: [0, HOOD_TOP - 0.45, -2.73], color: CHROME }),
    // C-clamp headlights: wide, shallow, tucked under the hood crown.
    // Flush with the hood's edge (±0.83) and abutting the grille (±0.65) —
    // a lamp hanging proud of the fender line reads as a bolt-on.
    headL: prop({ geometry: box(0.26, 0.26, 0.1), pos: [-0.7, HOOD_TOP - 0.19, -2.73], color: LIGHT_C }),
    headR: prop({ geometry: box(0.26, 0.26, 0.1), pos: [0.7, HOOD_TOP - 0.19, -2.73], color: LIGHT_C }),
    // Front quarter panels: the whole flank from the arch crown up to the
    // hood, and now the FULL length of the hood (z −2.75…−1.45) instead of
    // just the nose. Raising the hood to the shoulder opened a see-through
    // hole between the chassis top (0.98) and the hood underside, in the
    // stretch between the front arch and the door — you could look straight
    // through the truck's shoulder. This is the panel whose whole job is
    // that gap, so it grows with the hood rather than a new part being added.
    fenderL: prop({ geometry: box(0.06, HOOD_TOP - 1.02, 1.3), pos: [-(SKIN - 0.03), (1.02 + HOOD_TOP) / 2, -2.1], color: slot(1) }),
    fenderR: prop({ geometry: box(0.06, HOOD_TOP - 1.02, 1.3), pos: [SKIN - 0.03, (1.02 + HOOD_TOP) / 2, -2.1], color: slot(1) }),
    bumperF: shell({ geometry: box(1.74, 0.26, 0.2), pos: [0, BUMPER_TOP - 0.13, -2.78], extraMass: 1.5, color: CHROME }),
    // Skid plate runs the FULL bumper width (1.5 → 1.72): at 1.5 the bumper's
    // last 11 cm each side hung over open air, which from the front corner
    // read as the bumper floating off the truck.
    skidF: prop({ geometry: box(1.72, 0.16, 0.12), pos: [0, BUMPER_TOP - 0.34, -2.76], color: FRAME }),
    // Fascia corners: the face BESIDE the grille and BELOW the headlights
    // (x 0.65…0.83, y 0.95…1.25) was open — a hole straight through the nose
    // between the grille edge and the fender line. Body colour, flush with
    // the grille plane, so the face reads as one pressing.
    fasciaL: prop({ geometry: box(0.2, 0.3, 0.1), pos: [-0.74, BUMPER_TOP + 0.15, -2.72], color: slot(1) }),
    fasciaR: prop({ geometry: box(0.2, 0.3, 0.1), pos: [0.74, BUMPER_TOP + 0.15, -2.72], color: slot(1) }),
    // Lower front fender: from the bumper's back face to the front arch, the
    // stretch that was open from the rocker up to the fender's bottom edge —
    // the see-through corner ahead of the front wheel. Stops clear of the
    // tyre (z −2.36 vs the tyre's −2.30) so a compressed wheel never pokes
    // through it.
    valanceFL: prop({ geometry: box(0.06, 0.36, 0.34), pos: [-(SKIN - 0.03), 0.86, -2.53], color: slot(1) }),
    valanceFR: prop({ geometry: box(0.06, 0.36, 0.34), pos: [SKIN - 0.03, 0.86, -2.53], color: slot(1) }),
    fogL: prop({ geometry: box(0.14, 0.1, 0.06), pos: [-0.58, BUMPER_TOP - 0.33, -2.83], color: LIGHT_C }),
    fogR: prop({ geometry: box(0.14, 0.1, 0.06), pos: [0.58, BUMPER_TOP - 0.33, -2.83], color: LIGHT_C }),

    // —— SHELL rear bumper + SENSOR tall taillight bars flanking the tailgate,
    // white reverse lenses riding their faces, valance closing the below-bed
    // rear face down to the bumper ——
    // Rear bumper LEVEL with the front (it sat 0.16 lower, which in profile
    // read as the truck sagging at the back), and the valance closes the
    // remaining face from bumper top to the bed floor.
    // extraMass 1.5 → 1 (40 → 27 kg, about what a real steel step bumper
    // weighs) — the other half of the margin above.
    bumperR: shell({ geometry: box(1.74, 0.26, 0.2), pos: [0, BUMPER_TOP - 0.13, 2.58], extraMass: 1, color: CHROME }),
    // Deepened 0.06 → 0.26 so it reaches the bumper's back face: the strip
    // between the bed floor and the bumper top was open from z 2.44 back,
    // and you could see under the tailgate into the truck from a 3/4 angle.
    rearValance: prop({ geometry: box(1.62, 1.17 - BUMPER_TOP, 0.26), pos: [0, (BUMPER_TOP + 1.17) / 2, 2.5], color: slot(1) }),
    // Taillights run UP to the rail, like the real vertical bars — they used
    // to stop 4 cm short, which reads as a gap now the rail is capped.
    // They stop 2 cm ABOVE the bed floor rather than meeting it, and that is
    // deliberate: closing that last 2 cm at the same time as the bed-skirt
    // gap put the handbrake drift through its guard (level 0.660 vs 0.8) —
    // EITHER fill alone is fine (0.990 / 0.967), both together are not. This
    // truck's stability is chaotic at the sub-kilo scale (see antiTip), so
    // the 12 cm skirt gap got closed and this 2 cm one was left alone.
    tailL: prop({ geometry: box(0.15, SHOULDER - 1.19, 0.09), pos: [-0.79, (1.19 + SHOULDER) / 2, 2.52], color: TAIL_C }),
    tailR: prop({ geometry: box(0.15, SHOULDER - 1.19, 0.09), pos: [0.79, (1.19 + SHOULDER) / 2, 2.52], color: TAIL_C }),
    revL: prop({ geometry: box(0.12, 0.12, 0.03), pos: [-0.79, 1.27, 2.575], color: REV_C }),
    revR: prop({ geometry: box(0.12, 0.12, 0.03), pos: [0.79, 1.27, 2.575], color: REV_C }),

    // —— SENSOR bed skirts: the bed sides' sheet metal continued DOWN to the
    // hull (the front quarter panels' job, rearward) — without these there is
    // a see-through band between the bed sides' bottom edge (1.17) and the
    // black hull top (0.98) along the bed flanks, fore and aft of the rear
    // arch. Faces flush with the bed sides' outer plane; edges overlap their
    // neighbours a touch (blocky modelling: overlap beats hairline gaps).
    skirtFL: prop({ geometry: box(0.06, 0.27, 0.76), pos: [-(SKIN - 0.03), 1.04, 0.94], color: slot(1) }),
    skirtFR: prop({ geometry: box(0.06, 0.27, 0.76), pos: [SKIN - 0.03, 1.04, 0.94], color: slot(1) }),
    // The CAB-TO-BED notch: the rear door ends at z 0.40 and the bed's front
    // wall starts at 0.46 but only from y 1.17 up, so below the bed floor
    // there was a 14 cm slot straight through the truck between cab and bed.
    // (A real crew cab does have a body gap there — it is not a window.)
    gapFillL: prop({ geometry: box(0.06, 0.24, 0.18), pos: [-(SKIN - 0.03), 1.08, 0.48], color: slot(1) }),
    gapFillR: prop({ geometry: box(0.06, 0.24, 0.18), pos: [SKIN - 0.03, 1.08, 0.48], color: slot(1) }),
    skirtAL: prop({ geometry: box(0.06, 0.27, 0.16), pos: [-(SKIN - 0.03), 1.04, 2.37], color: slot(1) }),
    skirtAR: prop({ geometry: box(0.06, 0.27, 0.16), pos: [SKIN - 0.03, 1.04, 2.37], color: slot(1) }),

    // —— SENSOR flared wheel arches: top blade at the derived clearance height
    // (ARCH_Y — never clips a fully compressed tyre) + fore/aft flare drops
    // framing each wheel opening down toward the rocker line.
    archFL: prop({ geometry: box(0.56, ARCH_H, 1.0), pos: [-0.9, ARCH_Y, AXLE_F], color: slot(1) }),
    archFR: prop({ geometry: box(0.56, ARCH_H, 1.0), pos: [0.9, ARCH_Y, AXLE_F], color: slot(1) }),
    archRL: prop({ geometry: box(0.56, ARCH_H, 1.0), pos: [-0.9, ARCH_Y, AXLE_R], color: slot(1) }),
    archRR: prop({ geometry: box(0.56, ARCH_H, 1.0), pos: [0.9, ARCH_Y, AXLE_R], color: slot(1) }),
    // (No separate well liner: dropping the arch onto the first 9 cm of
    // travel put its bottom at 0.97, BELOW the chassis top at 0.98, so the
    // strip that used to show daylight above each tyre is closed by the arch
    // itself and the dark chassis backs the well behind it.)
    flareFLf: prop({ geometry: box(0.56, 0.26, 0.16), pos: [-0.9, 0.89, AXLE_F - 0.55], color: slot(1) }),
    flareFRf: prop({ geometry: box(0.56, 0.26, 0.16), pos: [0.9, 0.89, AXLE_F - 0.55], color: slot(1) }),
    flareFLr: prop({ geometry: box(0.56, 0.26, 0.16), pos: [-0.9, 0.89, AXLE_F + 0.55], color: slot(1) }),
    flareFRr: prop({ geometry: box(0.56, 0.26, 0.16), pos: [0.9, 0.89, AXLE_F + 0.55], color: slot(1) }),
    flareRLf: prop({ geometry: box(0.56, 0.26, 0.16), pos: [-0.9, 0.89, AXLE_R - 0.55], color: slot(1) }),
    flareRRf: prop({ geometry: box(0.56, 0.26, 0.16), pos: [0.9, 0.89, AXLE_R - 0.55], color: slot(1) }),
    flareRLr: prop({ geometry: box(0.56, 0.26, 0.16), pos: [-0.9, 0.89, AXLE_R + 0.55], color: slot(1) }),
    flareRRr: prop({ geometry: box(0.56, 0.26, 0.16), pos: [0.9, 0.89, AXLE_R + 0.55], color: slot(1) }),

    // —— SENSOR tow hitch: receiver arm reaching out under the rear bumper to
    // a chrome ball whose center IS the joint anchor (HITCH_ANCHOR, def-frame
    // [0, 0.40, 2.70]) — so a mated trailer coupler visibly seats on it. On
    // the frame, not the (breakable) bumper: losing the bumper keeps the tow.
    hitchArm: prop({ geometry: box(0.09, 0.06, 0.42), pos: [0, 0.33, 2.52], color: FRAME }),
    towBall: prop({ geometry: cylinder(0.07, 0.045), pos: [0, 0.395, 2.7], color: CHROME }),

    // —— SENSOR trim: running boards, big tow mirrors, exhaust ——
    // Boards widened and pushed out to the body plane: on a truck this tall
    // they are a step you visibly climb, not a rub strip.
    boardL: prop({ geometry: box(0.16, 0.07, 2.1), pos: [-0.89, 0.62, -0.5], color: FRAME }),
    boardR: prop({ geometry: box(0.16, 0.07, 2.1), pos: [0.89, 0.62, -0.5], color: FRAME }),
    // Tow mirrors on arms, at the shoulder where a real one bolts to the
    // door frame — the old ones floated mid-door and read as vestigial.
    // (Height taken from SHOULDER directly now that the sill cap is gone.)
    mirrorArmL: prop({ geometry: box(0.1, 0.045, 0.05), pos: [-(SKIN + 0.04), SHOULDER - 0.055, -1.3], color: FRAME }),
    mirrorArmR: prop({ geometry: box(0.1, 0.045, 0.05), pos: [SKIN + 0.04, SHOULDER - 0.055, -1.3], color: FRAME }),
    mirrorL: prop({ geometry: box(0.06, 0.22, 0.13), pos: [-(SKIN + 0.11), SHOULDER + 0.005, -1.3], color: FRAME }),
    mirrorR: prop({ geometry: box(0.06, 0.22, 0.13), pos: [SKIN + 0.11, SHOULDER + 0.005, -1.3], color: FRAME }),
    // Rocker panels: body colour carried DOWN past the door's bottom edge to
    // the frame. Without them the black hull showed as a dark stripe under
    // the doors between the arches, which on a truck this tall read as the
    // body floating above its own chassis.
    rockerL: prop({ geometry: box(0.05, ROCKER - 0.54, 2.34), pos: [-(SKIN - 0.025), (0.54 + ROCKER) / 2, -0.45], color: slot(1) }),
    rockerR: prop({ geometry: box(0.05, ROCKER - 0.54, 2.34), pos: [SKIN - 0.025, (0.54 + ROCKER) / 2, -0.45], color: slot(1) }),
    // (No body crease. A strip run down the flank at mid-door height read as
    // a BAR bolted across the doors rather than a pressed line — prims are
    // opaque boxes with hard shadows, so a 5 cm proud strip is a rail, not a
    // crease. Sheet-metal detail like this wants a material or a normal, not
    // geometry; leaving the flank clean is better than faking it.)
    // Chrome bed rail caps: the line the eye follows from the belt back.
    railCapL: prop({ geometry: box(0.11, 0.05, 1.9), pos: [-0.855, SHOULDER + 0.02, 1.5], color: CHROME }),
    railCapR: prop({ geometry: box(0.11, 0.05, 1.9), pos: [0.855, SHOULDER + 0.02, 1.5], color: CHROME }),
    exhaust: prop({ geometry: cylinder(0.5, 0.05), pos: [-0.6, 0.42, 2.5], geomRot: tubeAlongZ, color: 0x6e767e }),
  },
  swing: {
    // Working tailgate: hinged at the bed-floor rear edge, 0 = closed upright,
    // 1.62 ≈ flat open (a loading ramp level with the bed). Narrower than the
    // bed shell so it swings clear of the taillight bars. No latch — the kit's
    // detent motor holds it at either end; beam-grab (LMB) to pull it down or
    // push it back up.
    bedTail: {
      part: { geometry: box(1.42, 0.46, 0.09), pos: [0, 1.4, 2.46], rot: qAxisAngle([1, 0, 0], -0.08), density: 1.0, extraMass: 0.3, color: slot(1) },
      anchor: [0, 1.17, 2.52],
      axis: 'x',
      limits: [0, 1.7],
      // The tailgate is an inverted pendulum — a spring detent alone can't
      // hold it against gravity. So GEOMETRY holds it: the hinge (z 2.52)
      // sits BEHIND the panel COM (z 2.46) and the closed panel leans a touch
      // inward, so gravity presses it into the closed limit (0) — rock-solid
      // at rest, no detent fighting. The detent only needs to catch it OPEN,
      // so the hold is TINY (at the ×27 budget the implicit motor is far
      // more rigid than its nominal number — the old 1000 became beam-proof);
      // the moving-latch ×8 still pins it shut on the road.
      hold: 15,
    },
    // Openable doors: Y-axis hinges at each door's LEADING edge (A-pillar for
    // the fronts, B-pillar for the rears). Left doors open through NEGATIVE
    // joint angles, right doors positive (pinned by the L/R door tests) —
    // the detent measures magnitude, so both sides share one mechanism. A
    // door swings in a HORIZONTAL plane (no gravity component), so its hold
    // resists only drive jiggle — and at the ×27 budget the implicit motor
    // runs effectively stiffer than its nominal number (the old 400 became
    // beam-proof; 100 still doesn't flap: the moving-latch ×8 covers the
    // road). Skins sit PROUD of the hull (face ±0.89 vs hull edge ±0.85 —
    // the hull peeking past the panels read as a gap along the rocker).
    // Handle + beltline sill are trim: they swing WITH their door, so
    // nothing bars the open doorway.
    doorFL: {
      part: shell({ geometry: box(0.06, DOOR_H, DOOR_D), pos: [-(SKIN - 0.03), DOOR_Y, -0.9825], extraMass: 0.3, color: slot(1) }),
      anchor: [-(SKIN - 0.03), DOOR_Y, -1.45],
      axis: 'y',
      limits: [-1.15, 0],
      hold: 100,
      trim: {
        handleFL: prop({ geometry: box(0.03, 0.035, 0.17), pos: [-(SKIN + 0.01), HANDLE_Y, -0.66], color: CHROME }),
      },
    },
    doorFR: {
      part: shell({ geometry: box(0.06, DOOR_H, DOOR_D), pos: [SKIN - 0.03, DOOR_Y, -0.9825], extraMass: 0.3, color: slot(1) }),
      anchor: [SKIN - 0.03, DOOR_Y, -1.45],
      axis: 'y',
      limits: [0, 1.15],
      hold: 100,
      trim: {
        handleFR: prop({ geometry: box(0.03, 0.035, 0.17), pos: [SKIN + 0.01, HANDLE_Y, -0.66], color: CHROME }),
      },
    },
    doorRL: {
      part: shell({ geometry: box(0.06, DOOR_H, DOOR_D), pos: [-(SKIN - 0.03), DOOR_Y, -0.0475], extraMass: 0.3, color: slot(1) }),
      anchor: [-(SKIN - 0.03), DOOR_Y, -0.5],
      axis: 'y',
      limits: [-1.15, 0],
      hold: 100,
      trim: {
        handleRL: prop({ geometry: box(0.03, 0.035, 0.17), pos: [-(SKIN + 0.01), HANDLE_Y, 0.28], color: CHROME }),
      },
    },
    doorRR: {
      part: shell({ geometry: box(0.06, DOOR_H, DOOR_D), pos: [SKIN - 0.03, DOOR_Y, -0.0475], extraMass: 0.3, color: slot(1) }),
      anchor: [SKIN - 0.03, DOOR_Y, -0.5],
      axis: 'y',
      limits: [0, 1.15],
      hold: 100,
      trim: {
        handleRR: prop({ geometry: box(0.03, 0.035, 0.17), pos: [SKIN + 0.01, HANDLE_Y, 0.28], color: CHROME }),
      },
    },
  },
}

function buildTruck() {
  // The kit's derived wheel truing is VIEW data (M1 split) — route it to the
  // view export below, never into the sim def.
  const { wheelPose, ...asm } = assemble(truckSpec)
  const def = defineEntity({
    ...asm,
    // A truck-shaped hull cannot clear its own steered-tyre arcs — without
    // this the tyres wedge into the chassis and it rides on the penetration
    // instead of the springs (bounce, random launches, folded wheels). schizo ADR 0013.
    selfCollide: false,
    // Tow source: the app hooks a trailer's ball to this rear point (H while
    // driving). Capability, not def name — op-driving data, so it stays SIM.
    hitch: { anchor: HITCH_ANCHOR },
    seats: truckSpec.seats,
    colorSlots: [FRAME, BODY_C],
    ...driveScript(truckSpec),
  })
  const view: ViewDef = {
    // Explicit footprint — auto-derive ignores geomRot, so the spun wheels
    // would skew it. The item owns its own palette metadata. Width covers the
    // arch flares (outer edge ±1.18), the truck's widest fixed point.
    paletteHints: { size: [2.4, 2.0 + CAB_LIFT, 5.8], lift: 0.05 },
    // The cab wheel + spoke turn with the real steering: derived render-side
    // from the replicated front-hub rotation (ViewDef.spin) about the
    // raked column axis (part-local z). Ratio 6 ≈ 140° at full lock.
    spin: [
      { part: 'steerWheel', hub: 'wFLHub', axis: [0, 0, 1], ratio: 6 },
      { part: 'steerSpoke', hub: 'wFLHub', axis: [0, 0, 1], ratio: 6 },
    ],
    // Working lights (render-only, see ViewDef.lamps): headlights burn while
    // someone drives; the taillights LAYER — a dim-red running glow while
    // driving that brightens to full red on the brake (later group outranks
    // earlier, so brake beats running on the same lens); reverse is white.
    // Off-lens TAIL_C (0x701418) → running 0xc21a16 → brake 0xff2016.
    //
    // The headlights also THROW LIGHT (LampBeam): a spotlight per lens,
    // dipped and aimed down the nose, so they pool on the road, sweep with
    // the steering, and actually light the warehouse and anything you drive
    // at — the lens re-tint alone read as "slightly paler plastic" in
    // daylight, which is not a working headlight.
    //
    // Switched, not automatic: OFF by default, F toggles (VehicleFlags.LIGHTS,
    // a latch in the drive script). So a parked truck costs the renderer
    // nothing until someone asks for light, and the running lights come up
    // with the heads the way a real switch works.
    lamps: [
      // BOTH lenses glow; ONE of them throws the beam (next group). Splitting
      // the tint from the light is the whole optimization — see below.
      { parts: ['headL', 'headR'], color: 0xffefaa, when: { flag: VehicleFlags.LIGHTS } },
      {
        parts: ['headL'],
        color: 0xffefaa,
        when: { flag: VehicleFlags.LIGHTS },
        // ONE beam, on the centreline, doing the work two used to.
        //
        // A `beam` is built per PART, so the obvious spelling — both lenses in
        // one group — put two shadow-casting spotlights 1.4 m apart in the
        // scene, and that is expensive twice over: every shadow-casting light
        // re-renders the entire instanced pool set into its own depth map
        // (`frustumCulled = false` — ADR 0011's postscript), and every lit
        // fragment pays a PCF-soft shadow lookup per light.
        //
        // It also looked WORSE. Each cone is ~31 m across at 20 m, so at 1.4 m
        // apart the two overlap almost perfectly — but each one LIT the other's
        // shadow. A zombie in the road threw two half-shadows with a small dark
        // core where they crossed, when what the night wants is one long black
        // silhouette. Collapsing to a single source costs half and reads
        // darker, which is the rare optimization that is also the better look.
        //
        // So: attached to headL, with the offset cancelling that lens's own
        // x = −0.7 to put the source between the two lenses. Intensity is the
        // SUM of the pair (2 × 42): illuminance adds, and everywhere inside
        // both old cones — which is nearly all of the lit road — the pair
        // summed to 84, so one light at 84 reproduces the pool it replaced.
        //
        // Reach past the stopping distance at this truck's ~50 km/h, spread
        // wide enough for a pool rather than a dot. The z offset clears the
        // SOURCE of its own bodywork (nose is −Z): the lens sits at z −2.73
        // and the front bumper's face at −2.88, so anything shallower buries
        // the light inside the bumper box and it lights the truck's own chrome
        // instead of the road.
        // Sized for NIGHT (the world went dark — content/world/environment):
        // this is now the only real light source in the game, so it reaches
        // past the fog's near band (25 m) and throws far enough to drive at
        // speed. Wide-ish cone + soft penumbra so the pool has an edge you can
        // read the road by instead of a hard disc.
        // `decay` well under the physical 2 is the number that makes this
        // driveable: on an inverse square the tarmac at the bumper burns out
        // while 40 m ahead is nearly black, which is a photograph of a
        // headlight rather than a headlight. At 1.15 the pool carries down
        // the road, so the intensity can come back down too.
        beam: {
          angle: 0.66, distance: 60, intensity: 84, decay: 1.15, penumbra: 0.45,
          dir: [0, -0.17, -1], offset: [0.7, 0, -0.3],
          // The one light in this world worth a shadow pass: at night the
          // long silhouettes a crowd throws down the road ARE the beam.
          shadow: true,
        },
      },
      { parts: ['tailL', 'tailR'], color: 0xc21a16, when: { flag: VehicleFlags.LIGHTS } },
      { parts: ['tailL', 'tailR'], color: 0xff2016, when: { flag: VehicleFlags.BRAKE } },
      { parts: ['revL', 'revR'], color: 0xffffff, when: { flag: VehicleFlags.REVERSE } },
    ],
    wheelPose,
  }
  return { def, view }
}

const built = buildTruck()
export default built.def
export const view = built.view
