import type { ViewDef } from '@schizo/client/def'
import { box, cylinder, dCos, dSin, defineEntity, fixedJoint, qAxisAngle, revolute, slot, type JointDef, type PartDef } from '@schizo/engine'
import {
  assembleSwing,
  buildSwings,
  dressWheel,
  prop,
  scaleMasses,
  shell,
  parkAssembly,
  tickSwings,
  tubeAlongZ,
  CHROME,
  FRAME,
  type SwingDef,
} from '../kit'

/**
 * A drop-deck car-hauler trailer — a lightly-active NEUTRAL entity: two rigid
 * rear wheels on a wide track, a low wooden deck you drive vehicles onto, an
 * A-FRAME drawbar narrowing to a single coupler, and a fold-down rear
 * RAMP/GATE. Unhitched it rests nose-down (the mass sits ahead of the axle, so
 * the frame's front edge tips to the ground — a stable two-wheels-plus-nose
 * tripod). Hitched to a truck's rear via a SPHERICAL joint at the coupler (the
 * app's H action — same joint op the weld tool uses), the truck carries the
 * drawbar and it articulates freely, like the ball coupling it is.
 *
 * Spherical matters: the tripod rest means the trailer is ALWAYS tilted at
 * connect time, and any joint that constrains orientation (revolute was tried)
 * corrects that tilt in one solver step — launching both bodies.
 *
 * The rear ramp is a `swing` panel (limited revolute + two-pose detent, the
 * exact machinery the truck's tailgate/doors use — shared from kit.ts). Down,
 * it rests on the ground as a ramp you drive a vehicle up; raised, its closed
 * detent LATCHES while towing so cargo stays put. Because the trailer has no
 * drive script, it runs the detent from its own tiny `onTick` — a neutral
 * script that motors a joint every tick, exactly like the ceiling fan. The gate
 * angle is pure body state on the normal stream: no new wire data (netcode
 * invariant #2), no spawn/despawn (invariant #3).
 *
 * selfCollide: false — like every vehicle (schizo ADR 0013), the deck/rails/tongue
 * overlap the chassis box and wheels they are welded near; intra-trailer
 * contacts would fight the welds. Cross-entity collision is unaffected: a vehicle
 * drives up the (solid) ramp onto the (solid) deck normally.
 *
 * The coupler seat is declared on the def as `hitchBall` (its point in the
 * chassis body frame), so the app's tow action anchors the joint there by
 * capability — never by def name — without re-deriving the geometry (schizo ADR 0010).
 */

// MASS BUDGET: ~440 kg real (a single-axle car-hauler; schizo ADR 0016). Parts are
// authored in feel units; scaleMasses lifts everything ×TRAILER_MASS_SCALE
// (chassis spine ~215 kg, deck ~110, each wheel ~19, gate ~40 — see GATE).
// The mass-budget test pins the total.
const TRAILER_MASS_SCALE = 27

// —— Stance (drop-deck): a LOW deck makes the fold-down ramp shallow enough to
// drive a vehicle up, and drops the COM so a loaded trailer tracks instead of
// wagging. Every welded part subtracts CHASSIS_Y to land in the chassis body
// frame, so the whole trailer moves with this one number.
const CHASSIS_Y = 0.4 // dense frame-spine center (the mass lives here, low)
const WHEEL_R = 0.36
const TRACK = 1.1 // half-track: wide for tripod stability AND to clear the deck for loading
const AXLE_Z = 1.4 // rear axle, behind the deck centre
const DECK_TOP = 0.57 // top face of the wooden deck — the ramp climbs to here
const DECK_REAR = 1.6 // z of the deck's rear edge (the ramp hinge line)
const DECK_FRONT = -1.4 // z of the deck's front edge (the A-frame springs from here)

// —— Coupler: the single point the truck's tow ball seats into. The seat sits
// at world y 0.40 to meet the truck's rear ball (truck HITCH_ANCHOR world y),
// at the tip of the drawbar. Keep these two in sync with truck.ts's hitch.
const HITCH_SEAT_Y = 0.4 // world height the coupler mates the truck ball at
const COUPLER_Z = -1.9 // drawbar tip, well ahead of the deck
/** The coupler seat in the trailer CHASSIS body frame — the hitch joint's
 *  trailer-side anchor, declared on the def as `hitchBall`. */
const BALL_ANCHOR: [number, number, number] = [0, HITCH_SEAT_Y - CHASSIS_Y, COUPLER_Z]

// —— Rear ramp/gate: a solid panel hinged at the deck's rear-top edge. Closed
// (joint angle 0) it stands as a wall that retains cargo, leaning a touch
// inward so gravity presses it into the closed limit (the truck-tailgate
// trick — a detent alone can't balance an upright panel). Opened past the
// detent midpoint it folds down-and-back to rest on the ground as a ramp.
// Longer panel = gentler ramp but a taller stowed wall; 1.45 m is the balance.
const GATE_LEN = 1.45 // panel length (tall when up, the ramp run when down)
const GATE_LEAN = -0.13 // rad: closed pose tips the top slightly inward → gravity holds it shut
const GATE_OPEN = 2.0 // rad from closed to the ground-resting ramp pose

// Parking brake: velocity-0 axle-motor torque (N·m, real units) locking each
// wheel while UNHITCHED. Without it the trailer free-rolls forever, and a
// beam-tug on the gate just scoots the whole 440 kg assembly instead of
// articulating the hinge (measured: z +9 m in 1.5 s of pulling — the actual
// "can't pull the ramp down" bug). Sized to LOCK outright (rolling then costs
// tyre grip, ~4–6 kN of ground friction — more than a normal gate-drag ever
// transmits); a ramming truck (~270 kN drive) just skids it aside.
const PARK_TORQUE = 2e4

// —— Colours. slot(1) is the wood deck; the frame/rails/tongue stay dark metal.
const WOOD = 0x8a6a43 // deck planks
const WOOD_DK = 0x6f5233 // plank seams
const REFLECT_R = 0x8a1410 // rear reflector / tail-light lens (static — no driver to light)
const REFLECT_A = 0xb8791a // amber side marker

/** The rear ramp/gate swing definition (built + ticked via the shared kit). */
const GATE: SwingDef = {
  // SOLID panel at ~40 kg REAL (authored ×TRAILER_MASS_SCALE): a 120 kg vehicle
  // drives on it, so it needs real inertia (3:1 load ratio — inside the
  // shell-mass rule), but no heavier — the grab beam's pull scales with the
  // grabbed mass only up to BEAM_REF_MASS, so an overweight gate turns
  // un-openable (exactly the bug this number fixes).
  // Centre = hinge + half the panel up its own (leaned) axis, so its BOTTOM
  // edge sits exactly on the hinge line. Rotation about +x maps local up to
  // (0, cos θ, sin θ); dCos/dSin keep it in the determinism domain.
  part: shell({
    geometry: box(1.85, GATE_LEN, 0.08),
    pos: [0, DECK_TOP + dCos(GATE_LEAN) * GATE_LEN * 0.5, DECK_REAR + dSin(GATE_LEAN) * GATE_LEN * 0.5],
    rot: qAxisAngle([1, 0, 0], GATE_LEAN),
    density: 1.0,
    extraMass: 1.27,
    color: FRAME,
  }),
  anchor: [0, DECK_TOP, DECK_REAR], // hinge at the deck rear-top edge
  axis: 'x',
  limits: [0, GATE_OPEN],
  // Falls open once cracked past ~34° (0.3 × travel): the beam's pull-reaction
  // drags the whole trailer, so the beam can't be asked to carry the panel all
  // the way to half-travel — it cracks the first third, the detent + gravity
  // lay it down the rest (measured: a max-clamp yank reaches ~53° dragging).
  midFrac: 0.3,
  // The OPEN ramp rests on the ground — gravity holds it, the detent barely
  // needs to (~110 N·m real, just enough to finish laying it down). Anything
  // more is spring the beam must FIGHT to lift it closed again (at the full
  // 600 the close-lift lost: spring + gravity beat the beam and dragged the
  // trailer instead).
  holdOpen: 4,
  // Detent hold (feel units — buildSwings lifts it ×TRAILER_MASS_SCALE to
  // ~600 N·m/rad real). Sized for its ACTUAL job, no fatter — this is the
  // "can't pull the ramp down" fix: every N·m of hold is N·m the beam must
  // out-pull, and the reaction drags the whole trailer (which trips the
  // >2 m/s closed-LATCH and slams the gate — the measured failure spiral).
  // At rest it needs to beat cargo shoved against it under a hard stop
  // (~360 N·m from a 120 kg vehicle) — 600 covers that; while MOVING the latch
  // multiplies it ×8 to ~4,800 (towing security); and the beam's ~4,800 N max
  // pull out-torques the midpoint hold ~8× — an easy, reliable drag-open.
  hold: 22,
}

function buildTrailer() {
  const parts: Record<string, PartDef> = {
    // Low dense chassis spine — the mass sits here (like the truck hull) so a
    // loaded trailer tracks instead of wagging, and the COM stays low.
    chassis: { geometry: box(1.0, 0.22, 3.0), pos: [0, CHASSIS_Y, 0], density: 3.0, extraMass: 6, friction: 0.4, color: slot(0) },
  }
  const joints: Record<string, JointDef> = {}

  // Rigid wheels (no suspension chain — a passive entity has no tick to run the
  // spring motor); a plain axle revolute per side, dressed by the kit.
  const wheels = [
    { name: 'wL', pos: [-TRACK, WHEEL_R, AXLE_Z] as [number, number, number], r: WHEEL_R, w: 0.28 },
    { name: 'wR', pos: [TRACK, WHEEL_R, AXLE_Z] as [number, number, number], r: WHEEL_R, w: 0.28 },
  ]
  for (const w of wheels) {
    dressWheel(parts, joints, w, { friction: 1.8 })
    joints[`axle_${w.name}`] = revolute('chassis', w.name, {
      anchorA: [w.pos[0], w.pos[1] - CHASSIS_Y, w.pos[2]],
      anchorB: [0, 0, 0],
      axis: 'x',
    })
  }

  // Deck + rails + tongue + trim (all welded to the chassis). SOLID where cargo
  // or a driven-on vehicle touches it (deck, rails, front wall); SENSOR for the
  // cosmetic tongue/fenders/lights (schizo ADR 0013 SOLID/SENSOR split).
  const cargo: Record<string, PartDef> = {
    // —— Wooden flatbed deck: a real surface you drive onto. Its edges just
    // clear the wheel inner faces (±0.96), so no tyre pokes through it.
    deck: shell({ geometry: box(1.9, 0.08, 3.0), pos: [0, DECK_TOP - 0.04, 0.1], extraMass: 4, color: slot(1) }),
    // Plank seams — thin darker strips laid on the deck top, running the length.
    plank1: prop({ geometry: box(0.05, 0.02, 2.9), pos: [-0.55, DECK_TOP + 0.01, 0.1], color: WOOD_DK }),
    plank2: prop({ geometry: box(0.05, 0.02, 2.9), pos: [0, DECK_TOP + 0.01, 0.1], color: WOOD_DK }),
    plank3: prop({ geometry: box(0.05, 0.02, 2.9), pos: [0.55, DECK_TOP + 0.01, 0.1], color: WOOD_DK }),

    // —— Side curb rails + a taller front headboard: SOLID, so cargo (and a
    // loaded vehicle) is contained. Low enough to see/load over the sides; the
    // rear is left open for the ramp/gate.
    railL: shell({ geometry: box(0.06, 0.26, 3.0), pos: [-0.93, DECK_TOP + 0.13, 0.1], extraMass: 0.5, color: FRAME }),
    railR: shell({ geometry: box(0.06, 0.26, 3.0), pos: [0.93, DECK_TOP + 0.13, 0.1], extraMass: 0.5, color: FRAME }),
    headboard: shell({ geometry: box(1.92, 0.5, 0.07), pos: [0, DECK_TOP + 0.25, DECK_FRONT], extraMass: 0.8, color: FRAME }),

    // Stake pockets — small blocks along the rails (tie-down points).
    pocketL1: prop({ geometry: box(0.09, 0.1, 0.12), pos: [-0.95, DECK_TOP + 0.06, -0.6], color: FRAME }),
    pocketL2: prop({ geometry: box(0.09, 0.1, 0.12), pos: [-0.95, DECK_TOP + 0.06, 0.8], color: FRAME }),
    pocketR1: prop({ geometry: box(0.09, 0.1, 0.12), pos: [0.95, DECK_TOP + 0.06, -0.6], color: FRAME }),
    pocketR2: prop({ geometry: box(0.09, 0.1, 0.12), pos: [0.95, DECK_TOP + 0.06, 0.8], color: FRAME }),
    // D-ring tie-downs recessed in the deck.
    ringL: prop({ geometry: cylinder(0.02, 0.05), pos: [-0.6, DECK_TOP + 0.02, 0.1], geomRot: tubeAlongZ, color: CHROME }),
    ringR: prop({ geometry: cylinder(0.02, 0.05), pos: [0.6, DECK_TOP + 0.02, 0.1], geomRot: tubeAlongZ, color: CHROME }),

    // Fenders over the wheels (sensor — a loaded vehicle's tyres pass through them
    // to rest on the solid deck; they just hide the trailer's own tyre tops).
    fenderL: prop({ geometry: box(0.54, 0.16, 1.05), pos: [-TRACK, 0.78, AXLE_Z], color: FRAME }),
    fenderR: prop({ geometry: box(0.54, 0.16, 1.05), pos: [TRACK, 0.78, AXLE_Z], color: FRAME }),

    // —— A-frame drawbar: two struts spring from the deck-front corners and
    // CONVERGE to a single central drawbar, which reaches forward to ONE
    // coupler. This is the clear, single connection point (was three parallel
    // poles). The struts are yawed about Y to angle inward-forward.
    strutL: prop({ geometry: box(0.08, 0.1, 0.62), pos: [-0.29, HITCH_SEAT_Y + 0.02, -1.55], rot: qAxisAngle([0, 1, 0], -0.72), color: FRAME }),
    strutR: prop({ geometry: box(0.08, 0.1, 0.62), pos: [0.29, HITCH_SEAT_Y + 0.02, -1.55], rot: qAxisAngle([0, 1, 0], 0.72), color: FRAME }),
    drawbar: prop({ geometry: box(0.12, 0.12, 0.55), pos: [0, HITCH_SEAT_Y + 0.02, -1.68], color: FRAME }),
    // The coupler head at the very tip — chrome, unmistakable: this is what you
    // back the truck's tow ball into. A small latch handle sits on top.
    coupler: prop({ geometry: box(0.18, 0.16, 0.24), pos: [0, HITCH_SEAT_Y + 0.03, -1.88], color: CHROME }),
    couplerLatch: prop({ geometry: box(0.05, 0.12, 0.05), pos: [0, HITCH_SEAT_Y + 0.16, -1.85], color: FRAME }),

    // —— Rear crossbar carrying the lights + plate, below the ramp hinge.
    rearBar: prop({ geometry: box(1.9, 0.1, 0.08), pos: [0, DECK_TOP - 0.12, DECK_REAR + 0.02], color: FRAME }),
    tailL: prop({ geometry: box(0.16, 0.12, 0.05), pos: [-0.8, DECK_TOP - 0.12, DECK_REAR + 0.06], color: REFLECT_R }),
    tailR: prop({ geometry: box(0.16, 0.12, 0.05), pos: [0.8, DECK_TOP - 0.12, DECK_REAR + 0.06], color: REFLECT_R }),
    plate: prop({ geometry: box(0.34, 0.14, 0.03), pos: [0, DECK_TOP - 0.12, DECK_REAR + 0.06], color: 0xcfcabb }),
    // Amber side markers near the rear corners.
    markL: prop({ geometry: box(0.05, 0.08, 0.14), pos: [-0.96, DECK_TOP + 0.02, 1.1], color: REFLECT_A }),
    markR: prop({ geometry: box(0.05, 0.08, 0.14), pos: [0.96, DECK_TOP + 0.02, 1.1], color: REFLECT_A }),
  }
  Object.assign(parts, cargo)
  // Weld the cargo parts to the chassis (chassis frame → subtract CHASSIS_Y).
  for (const [name, part] of Object.entries(cargo)) {
    const p = part.pos ?? [0, 0, 0]
    joints[`weld_${name}`] = fixedJoint('chassis', name, [p[0], p[1] - CHASSIS_Y, p[2]], [0, 0, 0])
  }

  // Rear ramp/gate: the shared swing machinery builds the panel + hinge; the
  // onTick below runs its detent (hold lifted to the real-mass budget).
  assembleSwing(parts, joints, 'gate', GATE, CHASSIS_Y)
  const gateSwings = buildSwings({ gate: GATE }, TRAILER_MASS_SCALE)
  // Lift every part to the real-mass budget — LAST, after wheels/cargo/gate,
  // so the whole assembly scales uniformly (see kit scaleMasses).
  scaleMasses(parts, TRAILER_MASS_SCALE)

  const PART_NAMES = Object.keys(parts)
  const def = defineEntity({
    parts,
    joints,
    selfCollide: false,
    colorSlots: [FRAME, WOOD],
    // Tow target: the app latches a truck's hitch onto this coupler seat.
    // Op-driving data (the auto-hitch joint op reads it) — stays SIM.
    hitchBall: { anchor: BALL_ANCHOR },
    // While TOWED the trailer joins the driver's authority island, so this
    // script only runs on the driver's replica — everyone else's gate detent
    // goes dead and the panel would flop between stream snaps (the remote
    // steered-wheel thrash, trailer edition). The engine freezes it there.
    // Axles stay free: towed wheels roll on their streamed angvel.
    remoteHoldJoints: ['swing_gate'],
    // The trailer is passive but for two jobs: hold the rear ramp at whichever
    // end of travel it is nearest (closed=latched while rolling, open=down as a
    // ramp), and park its wheels while unhitched (see PARK_TORQUE). Neutral
    // script → runs on every replica, deterministic, input-free; gate angle and
    // wheel state ride the normal body stream (no netcode). `jointed()` is
    // op-replicated (the hitch joint), so every replica picks the same branch.
    // Like the ceiling fan's motor tick, a sanctioned neutral-entity script.
    onTick(ctx) {
      const chassis = ctx.part('chassis')
      const v = chassis.velocity()
      const speed = Math.sqrt(v[0] * v[0] + v[2] * v[2])
      const hitched = chassis.jointed()
      // The closed-gate LATCH (tickSwings' speed arg) keys on speed only while
      // HITCHED: "moving" must mean "being towed" — a beam-drag on the gate
      // accelerates the unhitched trailer past the latch threshold and the ×8
      // hold slams the ramp back shut mid-pull (the measured failure spiral).
      // Unhitched, the base detent alone owns the gate.
      tickSwings(ctx, gateSwings, chassis.rotation(), hitched ? speed : 0)
      // Constant motor targets never wake a sleeping body (the kit's
      // suspension rule), so a parked trailer still sleeps to zero cost.
      // Force 0 = motor OFF (the ctx cap maps it to an epsilon max force —
      // raw Rapier reads 0 as UNLIMITED, which hard-locked the towed wheels
      // into a skid: the "trailer slides weird while driving" bug).
      const park = hitched ? 0 : PARK_TORQUE
      ctx.motor('axle_wL').velocity(0, park)
      ctx.motor('axle_wR').velocity(0, park)
      // The weld lattice rings below Rapier's sleep threshold forever —
      // hand-park it once settled (see parkAssembly for the measurements).
      parkAssembly(ctx, PART_NAMES, hitched, speed)
    },
  })
  const view: ViewDef = {
    paletteHints: { size: [2.7, 1.6, 4.2], lift: 0.05 },
    // Render truing (see ViewDef.wheelPose): axles hang straight off the
    // chassis, so it is both ref and base — steer extraction is identically 0.
    wheelPose: wheels.map((w) => ({
      wheel: w.name,
      ref: 'chassis',
      base: 'chassis',
      extras: [`${w.name}Rim`, `${w.name}Boss`],
    })),
  }
  return { def, view }
}

const built = buildTrailer()
export default built.def
export const view = built.view
