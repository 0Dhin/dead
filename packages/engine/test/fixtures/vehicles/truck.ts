import { box, cylinder, defineEntity, qAxisAngle, slot } from '@schizo/engine'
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
} from './kit'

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
// Factory paint jobs (T key in the place tool): [frame, body] per colorSlots.
// The frame stays dark on all of them — only the body color sells the variant.
const TRUCK_PAINTS: number[][] = [
  [0x2a2e32, BODY_C], // stock blue
  [0x2a2e32, 0x8f3226], // oxide red
  [0x2a2e32, 0x3c5f42], // forest green
  [0x2a2e32, 0x2b2d31], // graphite
  [0x2a2e32, 0xd9d7cf], // oxford white
]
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

// Wheel/axle geometry the body is dimensioned around (see the arches + bed).
const WHEEL_R = 0.44 // 32" tyre → 0.88 m dia; radius sets ride height + clearance
const TRACK = 0.865 // half-track: wheels at ±0.865 (1.73 m track)
const AXLE_F = -1.8 // front axle z
const AXLE_R = 1.8 // rear axle z (3.6 m wheelbase)
// One travel definition feeds both the suspension and the arch clearance.
const TRAVEL: [number, number] = [-0.07, 0.12]
// Arch bottom clears the tyre top through FULL compression (+2 cm visual gap)
// — derived, so a tyre or travel retune can never clip the tyre into the
// flare again. 0.88 + 0.12 + 0.02 → bottom 1.02, box center 1.09.
const ARCH_H = 0.14
const ARCH_Y = WHEEL_R * 2 + TRAVEL[1] + 0.02 + ARCH_H / 2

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
  // this and it washes out, more just grabs without tightening the line.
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
  // pushes/understeers safely rather than snapping the tail). Gentle by design —
  // the kit clamps each bar so a bump can't launch it. Feel-tuned knob.
  antiRoll: { front: 900, rear: 650 },
  seats: {
    // Capsule CENTER, dropped so riders sit IN the cab (hip ~0.98, head ~1.63
    // clears the ~1.97 roof). A SuperCrew seats four: front buckets + rear
    // bench behind the B-pillars; all 'chair' posture. Mount z puts the hip
    // snug against the seat BACK (cushion center −0.1) — forward of that the
    // rider floats ahead of the seat and the hands overshoot the wheel.
    driver: { part: 'chassis', mount: [-0.42, 0.24, -0.92], drives: true, posture: 'chair' },
    passenger: { part: 'chassis', mount: [0.42, 0.24, -0.92] },
    rearL: { part: 'chassis', mount: [-0.42, 0.24, 0.08] },
    rearR: { part: 'chassis', mount: [0.42, 0.24, 0.08] },
    // Bed benches: ride in the back, butts on the floor against the front
    // wall, legs out toward the tailgate. Mounted ON bedFloor (the seat pin
    // is part-relative, so they ride the sprung bed). Declared LAST so
    // E-interact fills the cab before the bed.
    bedL: { part: 'bedFloor', mount: [-0.42, 0.15, -0.75], posture: 'ledge' },
    bedR: { part: 'bedFloor', mount: [0.42, 0.15, -0.75], posture: 'ledge' },
  },
  // Heavier, planted feel — governed, not fast; boost is the "get moving" gear.
  topSpeed: 12.5,
  // ~+25% effective weight at top speed (0.25·~75kg·9.8 / 12.5² ≈ 1.2):
  // plants the fast end without running the anti-roll bars stiff at ALL speeds.
  downforce: 1.2,
  handling: {
    steerRate: 5.0,
    // Unwind ~2× faster than turn-in: keyboard steering has no self-centering
    // stick, and a heavy truck that holds its lock through the corner exit
    // fishtails into a counter-slalom.
    steerReturnRate: 9.0,
    // Catchable slides (the GTA assist): ~6° of correction at a 17° slip,
    // capped at ~10° so the assist never owns the wheel outright.
    counterSteer: { gain: 0.35, max: 0.18 },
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
    // so the flick needs more commanded lock to break the tail loose — this
    // is what keeps handbrake-drift initiation sharp post-shimmy-fix.
    handbrakeSteerFade: 0.25,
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
    bedFloor: { geometry: box(1.62, 0.1, 1.9), pos: [0, 1.12, 1.5], density: 1.1, extraMass: 8, color: slot(1) },
    bedSideL: { geometry: box(0.09, 0.5, 1.9), pos: [-0.855, 1.42, 1.5], density: 1.1, extraMass: 1, color: slot(1) },
    bedSideR: { geometry: box(0.09, 0.5, 1.9), pos: [0.855, 1.42, 1.5], density: 1.1, extraMass: 1, color: slot(1) },
    bedFront: { geometry: box(1.62, 0.52, 0.09), pos: [0, 1.43, 0.505], density: 1.1, extraMass: 1, color: slot(1) },
    // (bedTail is a SWING panel now — see truckSpec.swing below.)

    // —— SHELL closed cab (SuperCrew: 4 doors, roof, tinted front/rear glass;
    // side-window openings left open so the driver shows through) ——
    // Windscreen rakes back-and-up: its TOP meets the roof's front edge
    // (y≈1.87, z≈-1.50), its base sits on the cowl above the hood. +X rotation
    // tips the top toward the cabin (a -X tip leans it forward, wrong).
    windscreen: shell({ geometry: box(1.46, 0.66, 0.06), pos: [0, 1.56, -1.6], rot: qAxisAngle([1, 0, 0], 0.31), extraMass: 2, color: GLASS_C }),
    cabRoof: shell({ geometry: box(1.5, 0.1, 1.92), pos: [0, 1.92, -0.55], extraMass: 8, color: slot(1) }),
    cabRear: shell({ geometry: box(1.46, 0.6, 0.05), pos: [0, 1.55, 0.44], color: GLASS_C }),
    // A-pillars run up the windscreen sides, cowl corner → roof front corner
    // (same rake as the glass). B/C frame the door + rear window openings.
    pillarAL: prop({ geometry: box(0.09, 0.66, 0.09), pos: [-0.71, 1.56, -1.6], rot: qAxisAngle([1, 0, 0], 0.31), color: slot(1) }),
    pillarAR: prop({ geometry: box(0.09, 0.66, 0.09), pos: [0.71, 1.56, -1.6], rot: qAxisAngle([1, 0, 0], 0.31), color: slot(1) }),
    pillarBL: prop({ geometry: box(0.09, 0.85, 0.09), pos: [-0.73, 1.5, -0.55], color: slot(1) }),
    pillarBR: prop({ geometry: box(0.09, 0.85, 0.09), pos: [0.73, 1.5, -0.55], color: slot(1) }),
    pillarCL: prop({ geometry: box(0.1, 0.8, 0.1), pos: [-0.73, 1.52, 0.42], color: slot(1) }),
    pillarCR: prop({ geometry: box(0.1, 0.8, 0.1), pos: [0.73, 1.52, 0.42], color: slot(1) }),
    // (The four doors — and their beltline sill caps — are SWING panels now;
    // see truckSpec.swing below. The sill rides each DOOR, so it swings away
    // with it: no fixed bar left across the door opening to climb over.)

    // —— SENSOR cab interior, visible through the window gaps: dash under the
    // cowl, raked steering column + wheel at the driver seat, two front
    // buckets, rear bench. Seat cushion tops ≈0.95 carry the hip at 0.98.
    dash: prop({ geometry: box(1.44, 0.18, 0.34), pos: [0, 1.2, -1.52], color: FRAME }),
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

    // —— SHELL hood + bold squared front (F-150 face): narrower grille flanked
    // by big C-clamp headlight blocks out to the hood edges; front quarter
    // panels close the bumper-to-hood sides ahead of the wheel arches (THE
    // see-through gap between the truck's base and the front fenders).
    hood: shell({ geometry: box(1.66, 0.16, 1.3), pos: [0, 1.12, -2.1], extraMass: 5, color: slot(1) }),
    grille: shell({ geometry: box(1.16, 0.52, 0.1), pos: [0, 0.98, -2.72], color: FRAME }),
    grilleBar1: prop({ geometry: box(1.06, 0.06, 0.12), pos: [0, 1.12, -2.73], color: CHROME }),
    grilleBar2: prop({ geometry: box(1.06, 0.06, 0.12), pos: [0, 0.9, -2.73], color: CHROME }),
    headL: prop({ geometry: box(0.24, 0.3, 0.1), pos: [-0.71, 1.06, -2.73], color: LIGHT_C }),
    headR: prop({ geometry: box(0.24, 0.3, 0.1), pos: [0.71, 1.06, -2.73], color: LIGHT_C }),
    fenderL: prop({ geometry: box(0.06, 0.35, 0.5), pos: [-0.83, 0.9, -2.49], color: slot(1) }),
    fenderR: prop({ geometry: box(0.06, 0.35, 0.5), pos: [0.83, 0.9, -2.49], color: slot(1) }),
    bumperF: shell({ geometry: box(1.74, 0.26, 0.2), pos: [0, 0.62, -2.78], extraMass: 1.5, color: CHROME }),

    // —— SHELL rear bumper + SENSOR tall taillight bars flanking the tailgate,
    // white reverse lenses riding their faces, valance closing the below-bed
    // rear face down to the bumper ——
    bumperR: shell({ geometry: box(1.74, 0.26, 0.2), pos: [0, 0.66, 2.58], extraMass: 1.5, color: CHROME }),
    rearValance: prop({ geometry: box(1.62, 0.38, 0.06), pos: [0, 0.98, 2.41], color: slot(1) }),
    tailL: prop({ geometry: box(0.15, 0.5, 0.09), pos: [-0.79, 1.38, 2.52], color: TAIL_C }),
    tailR: prop({ geometry: box(0.15, 0.5, 0.09), pos: [0.79, 1.38, 2.52], color: TAIL_C }),
    revL: prop({ geometry: box(0.12, 0.12, 0.03), pos: [-0.79, 1.24, 2.575], color: REV_C }),
    revR: prop({ geometry: box(0.12, 0.12, 0.03), pos: [0.79, 1.24, 2.575], color: REV_C }),

    // —— SENSOR bed skirts: the bed sides' sheet metal continued DOWN to the
    // hull (the front quarter panels' job, rearward) — without these there is
    // a see-through band between the bed sides' bottom edge (1.17) and the
    // black hull top (0.98) along the bed flanks, fore and aft of the rear
    // arch. Faces flush with the bed sides' outer plane; edges overlap their
    // neighbours a touch (blocky modelling: overlap beats hairline gaps).
    skirtFL: prop({ geometry: box(0.06, 0.27, 0.66), pos: [-0.87, 1.04, 0.88], color: slot(1) }),
    skirtFR: prop({ geometry: box(0.06, 0.27, 0.66), pos: [0.87, 1.04, 0.88], color: slot(1) }),
    skirtAL: prop({ geometry: box(0.06, 0.27, 0.16), pos: [-0.87, 1.04, 2.37], color: slot(1) }),
    skirtAR: prop({ geometry: box(0.06, 0.27, 0.16), pos: [0.87, 1.04, 2.37], color: slot(1) }),

    // —— SENSOR flared wheel arches: top blade at the derived clearance height
    // (ARCH_Y — never clips a fully compressed tyre) + fore/aft flare drops
    // framing each wheel opening down toward the rocker line.
    archFL: prop({ geometry: box(0.56, ARCH_H, 1.0), pos: [-0.9, ARCH_Y, AXLE_F], color: slot(1) }),
    archFR: prop({ geometry: box(0.56, ARCH_H, 1.0), pos: [0.9, ARCH_Y, AXLE_F], color: slot(1) }),
    archRL: prop({ geometry: box(0.56, ARCH_H, 1.0), pos: [-0.9, ARCH_Y, AXLE_R], color: slot(1) }),
    archRR: prop({ geometry: box(0.56, ARCH_H, 1.0), pos: [0.9, ARCH_Y, AXLE_R], color: slot(1) }),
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
    boardL: prop({ geometry: box(0.12, 0.06, 2.0), pos: [-0.86, 0.64, -0.5], color: FRAME }),
    boardR: prop({ geometry: box(0.12, 0.06, 2.0), pos: [0.86, 0.64, -0.5], color: FRAME }),
    mirrorL: prop({ geometry: box(0.07, 0.15, 0.11), pos: [-0.96, 1.42, -1.28], color: FRAME }),
    mirrorR: prop({ geometry: box(0.07, 0.15, 0.11), pos: [0.96, 1.42, -1.28], color: FRAME }),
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
      part: shell({ geometry: box(0.06, 0.56, 0.9), pos: [-0.86, 1.03, -1.0], extraMass: 0.3, color: slot(1) }),
      anchor: [-0.86, 1.03, -1.45],
      axis: 'y',
      limits: [-1.15, 0],
      hold: 100,
      trim: {
        handleFL: prop({ geometry: box(0.03, 0.035, 0.17), pos: [-0.9, 1.24, -0.66], color: CHROME }),
        beltFL: prop({ geometry: box(0.06, 0.07, 0.86), pos: [-0.87, 1.33, -1.0], color: FRAME_SOFT }),
      },
    },
    doorFR: {
      part: shell({ geometry: box(0.06, 0.56, 0.9), pos: [0.86, 1.03, -1.0], extraMass: 0.3, color: slot(1) }),
      anchor: [0.86, 1.03, -1.45],
      axis: 'y',
      limits: [0, 1.15],
      hold: 100,
      trim: {
        handleFR: prop({ geometry: box(0.03, 0.035, 0.17), pos: [0.9, 1.24, -0.66], color: CHROME }),
        beltFR: prop({ geometry: box(0.06, 0.07, 0.86), pos: [0.87, 1.33, -1.0], color: FRAME_SOFT }),
      },
    },
    doorRL: {
      part: shell({ geometry: box(0.06, 0.56, 0.9), pos: [-0.86, 1.03, -0.05], extraMass: 0.3, color: slot(1) }),
      anchor: [-0.86, 1.03, -0.5],
      axis: 'y',
      limits: [-1.15, 0],
      hold: 100,
      trim: {
        handleRL: prop({ geometry: box(0.03, 0.035, 0.17), pos: [-0.9, 1.24, 0.28], color: CHROME }),
        beltRL: prop({ geometry: box(0.06, 0.07, 0.86), pos: [-0.87, 1.33, -0.05], color: FRAME_SOFT }),
      },
    },
    doorRR: {
      part: shell({ geometry: box(0.06, 0.56, 0.9), pos: [0.86, 1.03, -0.05], extraMass: 0.3, color: slot(1) }),
      anchor: [0.86, 1.03, -0.5],
      axis: 'y',
      limits: [0, 1.15],
      hold: 100,
      trim: {
        handleRR: prop({ geometry: box(0.03, 0.035, 0.17), pos: [0.9, 1.24, 0.28], color: CHROME }),
        beltRR: prop({ geometry: box(0.06, 0.07, 0.86), pos: [0.87, 1.33, -0.05], color: FRAME_SOFT }),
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
    paletteHints: { size: [2.4, 2.0, 5.8], lift: 0.05, variants: TRUCK_PAINTS },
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
    lamps: [
      { parts: ['headL', 'headR'], color: 0xffefaa, when: { possessed: true } },
      { parts: ['tailL', 'tailR'], color: 0xc21a16, when: { possessed: true } },
      { parts: ['tailL', 'tailR'], color: 0xff2016, when: { flag: VehicleFlags.BRAKE } },
      { parts: ['revL', 'revR'], color: 0xffffff, when: { flag: VehicleFlags.REVERSE } },
    ],
    wheelPose,
  }
  return { def, view }
}

const built = buildTruck()
export const truck = built.def
export const truckView = built.view
