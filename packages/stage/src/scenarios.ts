import { Buttons, neutralInput, type InputFrame, type SimWorld, type V3 } from '@schizo/engine'

/**
 * A scenario is fy's unit of "an animation": a stage layout plus a pure
 * `tick → InputFrame` script into a REAL offline sim. (The shape comes from
 * fy's own anim-editor plan, which is not carried into this repo — only the
 * ADRs the code cites are, see docs/decisions/README.md. Nothing here depends
 * on reading it.)
 * Purity is the scrub contract — same tick must always produce the same
 * frame, so scripts branch on `t` only, never on captured mutable state.
 *
 * Climb/wallrun geometry is frozen crates (the `size` spawn param + a freeze
 * op) — no new content defs for the tool. The trigger-dependent scripts
 * (vault/hang/wallrun) are best-effort until feel-checked in the studio;
 * tuning them is editing THIS file, which is the point.
 */

export interface StageProp {
  def: string
  pos: V3
  /** Spawn param for defs that take one (crate size). */
  size?: number
  /**
   * Identity height vs the adult capsule (ADR 0007), for a creature whose size
   * is a SPAWN param rather than part of its def.
   *
   * Without it a scenario can only stage a variant at adult height, which is
   * not the body the game puts on screen — and the gait is what a Creatures
   * scenario exists to show, so staging the wrong body defeats it.
   */
  height?: number
  /** Freeze after spawn — walls/obstacles must not be shoved by the pawn. */
  freeze?: boolean
}

export interface Scenario {
  name: string
  group: 'Ground' | 'Air' | 'Climb' | 'Rides' | 'Gear' | 'Actions' | 'Knockdown' | 'Creatures'
  /** Timeline length in sim ticks (60/s). */
  ticks: number
  /** Pawn spawn; default drops just above the floor at the origin. */
  spawnPos?: V3
  props?: StageProp[]
  /** Which tuning groups this scenario exercises — the Tune tab's context
   *  filter (case-insensitive substring match on the `// ---` group titles).
   *  What you're watching is what you're offered to tune. */
  tuning?: string[]
  /** Named beats — timeline markers (▲, hover for the label, click to jump).
   *  Display-only, unlike the clip keyframe ◆s, which are editable. */
  beats?: Array<{ t: number; label: string }>
  /**
   * This scenario exists to be LOOKED AT, and `golden-parity` sits it out.
   *
   * Parity is a claim about the shared pose pipeline: run the frozen fixture
   * pawn and the shipped one through the same script and the bones must agree
   * to a rounding step. That is only meaningful where the two worlds stay in
   * lockstep, and a scenario built for the eye tends not to — it parks in long
   * holds, crosses more blend ramps, and stages heavier props, all of which
   * give Rapier's ULP-sensitive contact bookkeeping room to put the two runs a
   * fraction of a tick apart. What comes out is a transient spike inside a
   * ramp that converges immediately, which is noise wearing a regression's
   * clothes.
   *
   * Set it only when the parity claim is carried elsewhere. `rifle hold` can,
   * because `wield + fire` runs the same wield pipeline and matches BIT for
   * bit (measured 2026-08-16, max Δ 0.00e+0 across every sampled bone).
   */
  studioOnly?: boolean
  /** Boot the pawn straight into a NAMED seat of props[prop] — for postures
   *  the E-flow can't reach (interact always fills the driver seat first). */
  seatIn?: { prop: number; seat: string }
  /** Boot the pawn WEARING props[prop] in a named gear slot — the jetpack on
   *  its back, for the flight scenarios. The same gear op the E-flow emits;
   *  a script cannot aim E at a prop, so the scenario declares it. */
  wearing?: { prop: number; slot: string }
  input(t: number): InputFrame
  /**
   * A deterministic per-tick side effect, run just before the world steps.
   *
   * Input alone cannot express "and now get hit by a truck", which is exactly
   * what the ragdoll and get-up scenarios need. Like `input`, this MUST be a
   * pure function of `t` — the scrub contract is reset-and-replay, so a hook
   * that branches on captured mutable state desynchronises the moment you
   * drag the timeline backwards.
   */
  at?(world: SimWorld, pawnId: number, t: number): void
}

/** Base frame: settled fall-in is part of every timeline (tick 0 = spawn). */
const f = (mut?: (fr: InputFrame) => void): InputFrame => {
  const fr = neutralInput()
  mut?.(fr)
  return fr
}

const fwd = (speed: number, buttons = 0) =>
  f((fr) => {
    fr.move = [0, 0, -speed]
    fr.buttons = buttons
  })

export const SCENARIOS: Scenario[] = [
  // --- Ground -------------------------------------------------------------
  {
    name: 'idle',
    tuning: ['gait', 'idle breaks', 'momentum'],
    group: 'Ground',
    ticks: 420, // long enough for an idle break (IDLE_BREAK_MIN at 7s)
    input: () => f(),
  },
  {
    name: 'walk → run → sprint',
    beats: [{ t: 90, label: 'walk' }, { t: 260, label: 'run' }, { t: 430, label: 'sprint' }],
    tuning: ['gait', 'foot-plant', 'sprint', 'momentum', 'velocity'],
    group: 'Ground',
    ticks: 600,
    input: (t) => {
      if (t < 90) return f() // settle in
      if (t < 260) return fwd(0.35) // analog walk
      if (t < 430) return fwd(1) // full run
      return fwd(1, Buttons.BOOST) // sprint punch
    },
  },
  {
    name: 'sprint stop',
    beats: [{ t: 150, label: 'stop' }],
    tuning: ['momentum', 'sprint'],
    group: 'Ground',
    ticks: 260, // a full sprint, then the stick lets go: the skid (ADR 0108)
    input: (t) => {
      if (t < 40) return f()
      if (t < 150) return fwd(1, Buttons.BOOST)
      return f()
    },
  },
  {
    name: 'sprint pivot',
    beats: [{ t: 150, label: 'pivot' }],
    tuning: ['momentum', 'turning', 'sprint'],
    group: 'Ground',
    ticks: 300, // a full sprint, then the look and the stick both swing round: the plant and push (ADR 0108)
    input: (t) => {
      if (t < 40) return f()
      if (t < 150) return fwd(1, Buttons.BOOST)
      return f((fr) => {
        fr.yaw = Math.PI
        fr.move = [0, 0, -1]
        fr.buttons = Buttons.BOOST
      })
    },
  },
  {
    name: 'strafe box',
    tuning: ['gait', 'strafe', 'backpedal', 'foot-plant', 'turning'],
    group: 'Ground',
    ticks: 540,
    input: (t) => {
      if (t < 60) return f()
      const leg = Math.floor((t - 60) / 120) % 4
      // right → back → left → forward: covers strafe sway both sides + backpedal.
      const moves: [number, number, number][] = [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]]
      return f((fr) => (fr.move = moves[leg]))
    },
  },
  {
    name: 'turn in place',
    beats: [{ t: 60, label: 'turn' }],
    tuning: ['gait', 'turning', 'foot-plant', 'idle breaks'],
    group: 'Ground',
    ticks: 420, // idle repositioning steps — the yaw drags the feet around
    input: (t) => f((fr) => (fr.yaw = t < 60 ? 0 : ((t - 60) / 300) * Math.PI * 2)),
  },
  {
    name: 'crouch walk',
    beats: [{ t: 60, label: 'crouch' }, { t: 150, label: 'prowl' }],
    tuning: ['crouch', 'gait', 'foot-plant'],
    group: 'Ground',
    ticks: 420,
    input: (t) => {
      if (t < 60) return f()
      if (t < 150) return f((fr) => (fr.buttons = Buttons.CROUCH)) // settle into the prowl
      return f((fr) => {
        fr.move = [0, 0, -0.6]
        fr.buttons = Buttons.CROUCH
      })
    },
  },
  {
    name: 'stop settle',
    beats: [{ t: 60, label: 'sprint' }, { t: 240, label: 'stop' }],
    tuning: ['momentum', 'gait', 'sprint'],
    group: 'Ground',
    ticks: 360, // sprint → dead stop: the momentum rock + settle dip
    input: (t) => (t < 60 ? f() : t < 240 ? fwd(1, Buttons.BOOST) : f()),
  },

  // --- Air ----------------------------------------------------------------
  {
    name: 'jump arc',
    beats: [{ t: 150, label: 'jump' }],
    tuning: ['apex', 'landing', 'gait'],
    group: 'Air',
    ticks: 300,
    input: (t) => {
      if (t < 90) return f()
      if (t < 150) return fwd(1)
      if (t === 150) return fwd(1, Buttons.JUMP)
      return fwd(1)
    },
  },
  // The flight scenarios WEAR the jetpack (ADR 0076: the shipped pawn's flight
  // is granted by what is on its back, and the toggle key does nothing bare),
  // and thrust is a HELD jump once airborne (ADR 0078). The frozen golden
  // pawn has no pack and flies on the TOGGLE, so the input presses both: the
  // toggle plus an up-stick for the golden body, the held jump for the shipped
  // one — each ignores the other's key, and both fly.
  {
    name: 'hover',
    beats: [{ t: 60, label: 'thrust' }, { t: 130, label: 'let go' }],
    tuning: ['gait'],
    group: 'Air',
    ticks: 360, // thrust up, then let go — the declared FLY stance, then the fall
    props: [{ def: 'jetpack', pos: [0, 0.5, 3] }],
    wearing: { prop: 0, slot: 'back' },
    input: (t) => {
      if (t === 60) return f((fr) => { fr.buttons = Buttons.FLY_TOGGLE | Buttons.JUMP; fr.move = [0, 1, 0] })
      if (t > 60 && t < 130) return f((fr) => { fr.buttons = Buttons.JUMP; fr.move = [0, 1, 0] })
      return f()
    },
  },
  {
    name: 'fly forward',
    // The frozen golden pawn cannot climb a wall / wear a pack; parity is
    // carried by `site/test/wallclimb.test.ts` and `pawn-fly.test.ts`.
    studioOnly: true,
    beats: [{ t: 60, label: 'thrust' }, { t: 100, label: 'forward' }, { t: 280, label: 'cut' }],
    tuning: ['gait'],
    group: 'Air',
    ticks: 360, // thrust up, then drive forward to cruise — the rig's fly move
    // pitches the skeleton into the travel (ADR 0106) — then let go: the cut
    props: [{ def: 'jetpack', pos: [0, 0.5, 3] }],
    wearing: { prop: 0, slot: 'back' },
    input: (t) => {
      if (t < 60) return f()
      if (t === 60) return f((fr) => { fr.buttons = Buttons.FLY_TOGGLE | Buttons.JUMP; fr.move = [0, 1, 0] })
      if (t < 100) return f((fr) => { fr.buttons = Buttons.JUMP; fr.move = [0, 1, 0] })
      if (t < 280) return fwd(1, Buttons.JUMP)
      return fwd(1)
    },
  },
  {
    name: 'fly drift',
    // The frozen golden pawn cannot wear a pack; parity is carried by
    // `site/test/pawn-fly.test.ts`.
    studioOnly: true,
    beats: [{ t: 60, label: 'thrust' }, { t: 110, label: 'fwd' }, { t: 190, label: 'right' }, { t: 270, label: 'back' }, { t: 350, label: 'left' }],
    tuning: ['gait'],
    group: 'Air',
    ticks: 430,
    // The four directions, at one look (ADR 0111). The pawn flies where it
    // LOOKS and steers relative to it, so travel and facing come apart here
    // and nowhere else: forward, then a drift right, then a burn straight
    // back, then left — the yaw never moves. What the rig has to do is lean
    // into each of them rather than into the facing.
    props: [{ def: 'jetpack', pos: [0, 0.5, 3] }],
    wearing: { prop: 0, slot: 'back' },
    input: (t) => {
      const hold = (x: number, z: number) => f((fr) => { fr.move = [x, 0, z]; fr.buttons = Buttons.JUMP })
      if (t < 60) return f()
      if (t === 60) return f((fr) => { fr.buttons = Buttons.FLY_TOGGLE | Buttons.JUMP; fr.move = [0, 1, 0] })
      if (t < 110) return f((fr) => { fr.buttons = Buttons.JUMP; fr.move = [0, 1, 0] })
      if (t < 190) return hold(0, -1)
      if (t < 270) return hold(1, 0)
      if (t < 350) return hold(0, 1)
      return hold(-1, 0)
    },
  },
  {
    name: 'hard land',
    beats: [{ t: 95, label: 'impact' }],
    tuning: ['landing'],
    group: 'Air',
    ticks: 300, // long fall → full-severity absorb + hand plant + recovery
    spawnPos: [0, 12, 0],
    input: () => f(),
  },

  // --- Climb (frozen-crate geometry; feel-check the trigger timings) -------
  {
    name: 'vault',
    beats: [{ t: 120, label: 'vault' }],
    tuning: ['speed vault', 'landing', 'sprint'],
    group: 'Climb',
    ticks: 360,
    props: [{ def: 'crate', pos: [0, 0.55, -8], size: 1.1, freeze: true }],
    input: (t) => (t < 60 ? f() : fwd(1, Buttons.BOOST)), // sprint straight at the low box
  },
  {
    name: 'hang + mantle',
    beats: [{ t: 150, label: 'leap' }, { t: 165, label: 'catch' }, { t: 380, label: 'mantle' }],
    tuning: ['ledge', 'reach', 'apex'],
    group: 'Climb',
    ticks: 540,
    // 2.6m: the lip sits inside the grab window at the jump's apex (a 3m
    // face is uncatchable — feet peak ~0.59, window tops out at 2.15).
    props: [{ def: 'crate', pos: [0, 1.3, -7.5], size: 2.6, freeze: true }],
    input: (t) => {
      if (t < 60) return f()
      if (t < 150) return fwd(1)
      if (t === 150) return fwd(1, Buttons.JUMP) // leap at the face → the reach → grab
      if (t < 165) return fwd(1)
      if (t < 380) return f() // release W BEFORE hangHold expires — dangle, breathe
      if (t < 440) return fwd(1) // W: mantle up and over
      return f() // stand on top (don't walk off the far side)
    },
  },
  {
    name: 'hang shimmy',
    beats: [{ t: 150, label: 'leap' }, { t: 210, label: 'shimmy R' }, { t: 320, label: 'shimmy L' }],
    tuning: ['ledge', 'reach'],
    group: 'Climb',
    ticks: 540,
    props: [{ def: 'crate', pos: [0, 1.3, -7.5], size: 2.6, freeze: true }],
    input: (t) => {
      if (t < 60) return f()
      if (t < 150) return fwd(1)
      if (t === 150) return fwd(1, Buttons.JUMP)
      if (t < 165) return fwd(1) // release W before hangHold expires — no early mantle
      if (t < 210) return f()
      const leg = Math.floor((t - 210) / 110) % 2 // shimmy right, then left
      return f((fr) => (fr.move = [leg === 0 ? 1 : -1, 0, 0]))
    },
  },
  {
    name: 'hang ledge end',
    // Shimmy right until the crate runs out, and keep pushing: the outer hand
    // grips the corner, the body turns to look round it, and the hand feels
    // along the wall past it for a hold that is not there (ADR 0112). Then
    // the stick lets go and the body settles back onto the corner.
    beats: [{ t: 150, label: 'leap' }, { t: 270, label: 'corner' }, { t: 300, label: 'reach' }, { t: 420, label: 'release' }],
    tuning: ['ledge', 'reach'],
    group: 'Climb',
    ticks: 480,
    props: [{ def: 'crate', pos: [0, 1.3, -7.5], size: 2.6, freeze: true }],
    input: (t) => {
      if (t < 60) return f()
      if (t < 150) return fwd(1)
      if (t === 150) return fwd(1, Buttons.JUMP)
      if (t < 165) return fwd(1)
      if (t < 210) return f()
      if (t < 420) return f((fr) => (fr.move = [1, 0, 0]))
      return f()
    },
  },
  {
    name: 'wallrun R',
    beats: [{ t: 130, label: 'leap' }, { t: 144, label: 'engage' }],
    tuning: ['wall-run', 'sprint'],
    group: 'Climb',
    ticks: 420,
    // The lane matters: the engage probe reaches 0.75m sideways, so the run-up
    // hugs the face (x=0.45 vs the 0.9 wall plane — in reach, no rubbing).
    // Drifting into the wall instead cuts the corner into the row's FRONT face
    // and wall-slide bleeds the sprint below the engage speed. JUMP stays HELD
    // after the leap: the tap gives the short hop (~0.6m), under the 0.9m
    // engage clearance — the full-apex held jump is the move.
    spawnPos: [0.45, 2.2, 9], // far enough back that the engage lands at the row's START
    props: [
      { def: 'crate', pos: [2.4, 1.5, -6], size: 3.0, freeze: true },
      { def: 'crate', pos: [2.4, 1.5, -9], size: 3.0, freeze: true },
      { def: 'crate', pos: [2.4, 1.5, -12], size: 3.0, freeze: true },
    ],
    input: (t) => {
      if (t < 60) return f()
      if (t < 130) return fwd(1, Buttons.BOOST) // build sprint speed along the wall
      if (t < 200) return f((fr) => {
        fr.move = [0.15, 0, -1] // leap at 130 (held — no re-edge), press the face
        fr.buttons = Buttons.BOOST | Buttons.JUMP
      })
      return f((fr) => {
        fr.move = [0.15, 0, -1]
        fr.buttons = Buttons.BOOST
      })
    },
  },

  {
    name: 'wallclimb',
    // The frozen golden pawn cannot climb a wall / wear a pack; parity is
    // carried by `site/test/wallclimb.test.ts` and `pawn-fly.test.ts`.
    studioOnly: true,
    beats: [{ t: 120, label: 'leap' }, { t: 127, label: 'catch' }, { t: 175, label: 'peel' }],
    tuning: ['wall-climb', 'sprint'],
    group: 'Climb',
    ticks: 330,
    // A 6 m face dead ahead, 12.5 m from the spawn: the sprint arrives at it
    // around t 132, the leap at 120 lifts off at 124 (the wind) a metre short
    // of it, and the engage probe finds the face two ticks later at full
    // speed, still rising — leap any later and the capsule touches first,
    // and the slide has already spent the speed the climb converts. The lip
    // is at 6 m — out of a ~3 m climb's reach — so this one runs out and PEELS.
    spawnPos: [0, 2.2, 9],
    props: [
      { def: 'crate', pos: [0, 3, -6.5], size: 6.0, freeze: true },
      { def: 'crate', pos: [6, 3, -6.5], size: 6.0, freeze: true },
    ],
    input: (t) => {
      if (t < 60) return f()
      if (t < 120) return fwd(1, Buttons.BOOST)
      if (t < 136) return fwd(1, Buttons.BOOST | Buttons.JUMP)
      return fwd(1, Buttons.BOOST)
    },
  },
  {
    name: 'wallclimb → wallrun',
    // The frozen golden pawn cannot climb a wall / wear a pack; parity is
    // carried by `site/test/wallclimb.test.ts` and `pawn-fly.test.ts`.
    studioOnly: true,
    beats: [{ t: 120, label: 'leap' }, { t: 127, label: 'catch' }, { t: 145, label: 'steer' }],
    tuning: ['wall-climb', 'wall-run'],
    group: 'Climb',
    ticks: 330,
    // The same wall, and at 145 the stick goes RIGHT while the climb still
    // has speed: the climb rolls into the sideways run along the face, which
    // rises into it on the climb's remaining lift. Two crates so the face is
    // 12 m wide — room to run along.
    spawnPos: [0, 2.2, 9],
    props: [
      { def: 'crate', pos: [0, 3, -6.5], size: 6.0, freeze: true },
      { def: 'crate', pos: [6, 3, -6.5], size: 6.0, freeze: true },
    ],
    input: (t) => {
      if (t < 60) return f()
      if (t < 120) return fwd(1, Buttons.BOOST)
      if (t < 136) return fwd(1, Buttons.BOOST | Buttons.JUMP)
      if (t < 145) return fwd(1, Buttons.BOOST)
      return f((fr) => {
        fr.move = [1, 0, -0.3]
        fr.buttons = Buttons.BOOST
      })
    },
  },
  {
    name: 'wallclimb kick',
    // The frozen golden pawn cannot climb a wall / wear a pack; parity is
    // carried by `site/test/wallclimb.test.ts` and `pawn-fly.test.ts`.
    studioOnly: true,
    beats: [{ t: 120, label: 'leap' }, { t: 127, label: 'catch' }, { t: 150, label: 'kick' }],
    tuning: ['wall-climb'],
    group: 'Climb',
    ticks: 300,
    // …and at 150 a fresh JUMP press kicks BACKWARDS off the face — a leap,
    // with the climb's tuck-and-arch on it.
    spawnPos: [0, 2.2, 9],
    props: [
      { def: 'crate', pos: [0, 3, -6.5], size: 6.0, freeze: true },
      { def: 'crate', pos: [6, 3, -6.5], size: 6.0, freeze: true },
    ],
    input: (t) => {
      if (t < 60) return f()
      if (t < 120) return fwd(1, Buttons.BOOST)
      if (t < 136) return fwd(1, Buttons.BOOST | Buttons.JUMP)
      if (t < 150) return fwd(1, Buttons.BOOST)
      if (t < 160) return fwd(1, Buttons.BOOST | Buttons.JUMP)
      return fwd(1, Buttons.BOOST)
    },
  },
  {
    name: 'wallclimb → ledge',
    // The frozen golden pawn cannot climb a wall / wear a pack; parity is
    // carried by `site/test/wallclimb.test.ts` and `pawn-fly.test.ts`.
    studioOnly: true,
    beats: [{ t: 120, label: 'leap' }, { t: 127, label: 'catch' }, { t: 150, label: 'lip' }],
    tuning: ['wall-climb', 'hang'],
    group: 'Climb',
    ticks: 330,
    // A 3.6 m wall: the lip is inside the climb's reach, so the run up it
    // ends with the hands on the lip — the hang, and from there the mantle.
    spawnPos: [0, 2.2, 9],
    props: [{ def: 'crate', pos: [0, 1.8, -5.3], size: 3.6, freeze: true }],
    input: (t) => {
      if (t < 60) return f()
      if (t < 120) return fwd(1, Buttons.BOOST)
      if (t < 136) return fwd(1, Buttons.BOOST | Buttons.JUMP)
      return fwd(1, Buttons.BOOST)
    },
  },

  // --- Rides (needs the stage's offline mirror — seats flow as ops). One
  // scenario per SITTING POSTURE so the gizmo arms the right pose table:
  // the truck seat shows the upright chair (SEATED_POSE), the truck bed the
  // LEDGE_SIT. Driving starts by pressing E — onInteract takes the driver seat.
  {
    name: 'truck seat',
    beats: [{ t: 104, label: 'sit (E)' }],
    tuning: [],
    group: 'Rides',
    ticks: 420,
    props: [{ def: 'truck', pos: [0, 0.7, -6] }],
    input: (t) => {
      if (t < 60) return f()
      if (t < 100) return fwd(0.5) // stroll up to the truck
      if (t === 104) return f((fr) => {
        // E, looking at the cab/body — a tall solid target; the driver seat
        // is taken by onInteract regardless of which solid part the ray hits.
        fr.buttons = Buttons.INTERACT
        fr.pitch = -0.2
      })
      return f() // sit: SEATED_POSE (chair) drives the rig
    },
  },
  {
    name: 'truck bed seat',
    tuning: [],
    group: 'Rides',
    ticks: 300,
    props: [{ def: 'truck', pos: [0, 0.7, -6] }],
    // The E-flow always takes the driver seat, so boot directly into the bed
    // bench — this scenario exists to author/pin the LEDGE_SIT posture.
    seatIn: { prop: 0, seat: 'bedL' },
    input: () => f(),
  },
  // --- Gear ---------------------------------------------------------------
  // (Restored 2026-07-19 with the weapons port — the stage registers the
  // deagle from the pawn package's frozen weapon fixtures.)
  {
    name: 'wield + fire',
    tuning: ['recoil', 'gait'],
    group: 'Gear',
    ticks: 540,
    props: [{ def: 'deagle', pos: [0, 0.3, -2.5] }],
    beats: [
      { t: 94, label: 'equip' },
      { t: 250, label: 'aim' },
      { t: 310, label: 'fire ×3' },
      { t: 430, label: 'stow' },
    ],
    input: (t) => {
      if (t < 60) return f()
      if (t < 90) return fwd(0.5) // stroll to the parked deagle
      if (t === 94) return f((fr) => {
        fr.buttons = Buttons.INTERACT // E, looking steeply down (floor gun)
        fr.pitch = -1.1
      })
      if (t < 160) return f() // the draw sweep plays
      if (t < 250) return fwd(0.5) // gun walk
      if (t === 310 || t === 335 || t === 360) return f((fr) => (fr.buttons = Buttons.AIM | Buttons.GRAB)) // shots
      if (t < 420) return f((fr) => (fr.buttons = Buttons.AIM)) // aim stance
      if (t === 430) return f((fr) => (fr.buttons = Buttons.HOLSTER)) // Q → hip
      return f()
    },
  },
  {
    // The HOLD, as opposed to the shot. `wield + fire` above exercises the
    // verbs — draw, aim, fire, stow — and moves through all of them too fast
    // to judge any one; this one parks in each pose long enough to orbit the
    // camera around it, which is the only way a silhouette gets looked at.
    // Ordered worst-case last: the stances that were broken (crouch-walk) and
    // the ones that stress reach (steep up/down) come after the plain one, so
    // a regression shows up as "it was fine and then it wasn't".
    name: 'rifle hold',
    tuning: ['aim stance', 'grip', 'recoil', 'gait'],
    group: 'Gear',
    // Measured before setting this: 12,465 of ~17,000 sampled components are
    // bit-identical and only three ticks in the whole 900 exceed 1e-3 — t100
    // (1.3e-2, a finger curl six ticks into the draw sweep) and t360/t410
    // (~3e-3, the aim-walk and crouch ramps). All three are one blend ramp
    // resolving a fraction of a tick apart, and the pose either side matches.
    studioOnly: true,
    ticks: 1200,
    props: [{ def: 'rifle', pos: [0, 0.3, -2.5] }],
    beats: [
      { t: 94, label: 'equip' },
      { t: 170, label: 'low port (ready carry)' },
      { t: 250, label: 'SHOULDERED — the pose' },
      { t: 360, label: 'aim walk' },
      { t: 440, label: 'crouch aim' },
      { t: 520, label: 'crouch aim walk' },
      { t: 600, label: 'look down' },
      { t: 660, label: 'look up' },
      { t: 720, label: 'turnaround (yaw sweep)' },
      { t: 800, label: 'HIP FIRE, standing' },
      { t: 860, label: 'hip fire, walking' },
      { t: 920, label: 'aimed burst' },
      { t: 980, label: 'RELOAD (the mag fetch)' },
      { t: 1110, label: 'back on target' },
    ],
    input: (t) => {
      const aim = (mut?: (fr: InputFrame) => void): InputFrame =>
        f((fr) => {
          fr.buttons = Buttons.AIM
          mut?.(fr)
        })
      if (t < 60) return f()
      if (t < 90) return fwd(0.5) // stroll to the parked rifle
      if (t === 94) return f((fr) => { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1 })
      if (t < 240) return t < 200 ? f() : fwd(0.6) // the draw sweep, then the two-hand carry walk
      if (t < 340) return aim() // SHOULDERED, standing, level — orbit this one
      if (t < 420) return aim((fr) => (fr.move = [0, 0, -0.7]))
      if (t === 420) return aim((fr) => (fr.buttons = Buttons.AIM | Buttons.CROUCH))
      if (t < 500) return aim()
      if (t < 580) return aim((fr) => (fr.move = [0, 0, -0.7]))
      if (t === 580) return aim((fr) => (fr.buttons = Buttons.AIM | Buttons.CROUCH)) // stand back up
      if (t < 640) return aim((fr) => (fr.pitch = -0.7))
      if (t < 700) return aim((fr) => (fr.pitch = 0.5))
      // A full turn under a HELD aim: the body spins, the camera does not, so
      // playback alone gives the silhouette from every side. Absolute yaw, so
      // scrubbing backwards lands on the same angle it did going forwards.
      if (t < 800) return aim((fr) => (fr.yaw = ((t - 700) / 100) * Math.PI * 2))
      // HIP FIRE — the trigger down with the aim UP. Its own beats because it
      // is its own pose: the gun comes off the shoulder to a point along the
      // look, the body squares up, and until this was staged nobody had ever
      // watched it. Standing, then walking, because the point-shoot is the
      // pose you move in.
      if (t < 860) return f((fr) => (fr.buttons = Buttons.GRAB))
      if (t < 920) return f((fr) => { fr.buttons = Buttons.GRAB; fr.move = [0, 0, -0.8] })
      // …then a burst, then an EARLY reload — R rather than a run to dry.
      // Emptying this magazine takes 30 rounds at a six-tick cadence, which is
      // 180 ticks of held trigger to reach the one beat worth watching; the
      // button exists precisely so a player need not spend it to change it.
      if (t < 960) return aim((fr) => (fr.buttons = Buttons.AIM | Buttons.GRAB))
      if (t === 980) return aim((fr) => (fr.buttons = Buttons.AIM | Buttons.RELOAD))
      if (t < 1110) return aim() // the swap, held aimed — the mount comes down for it
      return f((fr) => (fr.move = [0, 0, -0.5])) // back down to the carry
    },
  },

  {
    // The pistol's hold, the same way `rifle hold` reads the rifle's — long
    // parks, one stance each, the worst cases last. A pistol is NOT a small
    // rifle: nothing touches the body, the off hand only joins as the aim
    // comes up (no `supportRest`), and the whole read lives in the arms.
    name: 'deagle hold',
    tuning: ['aim stance', 'grip', 'recoil', 'gait'],
    group: 'Gear',
    studioOnly: true,
    ticks: 1220,
    props: [{ def: 'deagle', pos: [0, 0.3, -2.5] }],
    beats: [
      { t: 94, label: 'equip' },
      { t: 170, label: 'low carry (one-handed)' },
      { t: 250, label: 'EXTENDED — the pose' },
      { t: 360, label: 'aim walk' },
      { t: 440, label: 'crouch aim' },
      { t: 520, label: 'crouch aim walk' },
      { t: 600, label: 'look down' },
      { t: 660, label: 'look up' },
      { t: 720, label: 'turnaround (yaw sweep)' },
      { t: 800, label: 'HIP FIRE, standing' },
      { t: 860, label: 'hip fire, walking' },
      { t: 920, label: 'aimed fire — seven rounds' },
      { t: 1050, label: 'DRY → the mag fetch' },
      { t: 1140, label: 'back on target' },
    ],
    input: (t) => {
      const aim = (mut?: (fr: InputFrame) => void): InputFrame =>
        f((fr) => {
          fr.buttons = Buttons.AIM
          mut?.(fr)
        })
      if (t < 60) return f()
      if (t < 90) return fwd(0.5)
      if (t === 94) return f((fr) => { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1 })
      if (t < 240) return t < 200 ? f() : fwd(0.6) // draw sweep, then the one-hand carry walk
      if (t < 340) return aim() // EXTENDED, standing, level — orbit this one
      if (t < 420) return aim((fr) => (fr.move = [0, 0, -0.7]))
      if (t === 420) return aim((fr) => (fr.buttons = Buttons.AIM | Buttons.CROUCH))
      if (t < 500) return aim()
      if (t < 580) return aim((fr) => (fr.move = [0, 0, -0.7]))
      if (t === 580) return aim((fr) => (fr.buttons = Buttons.AIM | Buttons.CROUCH))
      if (t < 640) return aim((fr) => (fr.pitch = -0.7))
      if (t < 700) return aim((fr) => (fr.pitch = 0.5))
      if (t < 800) return aim((fr) => (fr.yaw = ((t - 700) / 100) * Math.PI * 2))
      // HIP FIRE, its own beats — see `rifle hold`. A pistol's point-shoot is a
      // different pose again: the off hand never joins it, so what there is to
      // look at is one arm and the body behind it.
      if (t < 860) return f((fr) => { if ((t - 800) % 18 < 3) fr.buttons = Buttons.GRAB })
      if (t < 920) return f((fr) => {
        fr.move = [0, 0, -0.8]
        if ((t - 860) % 18 < 3) fr.buttons = Buttons.GRAB
      })
      // SEVEN PRESSES, not one hold. This beat promised "fire → dry → reload"
      // and held the trigger down for sixty ticks — on a SEMI-AUTO, where
      // `fire = w.use && !st.prevUse` means exactly one round leaves the gun.
      // Measured before the fix: mag 7 → 6 at tick 802 and nothing after it for
      // the rest of the scenario, so the reload pose this scenario exists to
      // show had never once played in the tool built for looking at poses.
      //
      // Eighteen ticks apart, against a 16-tick cooldown: the seventh round
      // goes at 908, the empty reload runs 90 ticks from there, and the gun is
      // back up around 1010.
      if (t < 1040) {
        return aim((fr) => {
          if ((t - 920) % 18 < 3) fr.buttons = Buttons.AIM | Buttons.GRAB
        })
      }
      if (t < 1140) return aim() // the swap, held aimed
      return f((fr) => (fr.move = [0, 0, -0.5]))
    },
  },

  {
    // THE THIRD GUN, and the first time it has been staged at all. Same shape
    // as `deagle hold` — it is the same class of weapon and the comparison is
    // the point — but it is NOT the same thing to look at: this one is a
    // skinned GLB riding the hidden sim box (`ViewDef.model`) rather than a
    // prim build, so what it tests is the OTHER draw path. A pose that reads on
    // sixteen boxes can still land wrong on a mesh whose grip is 2 cm from
    // where the socket says it is, and nothing has ever checked.
    //
    // It also carries the moving parts the prim guns get from `partMotion`
    // through a different door: `EmoteShoot`/`EmoteReload` on the mesh itself,
    // fired off the same action lane.
    name: 'combat-pistol hold',
    tuning: ['aim stance', 'grip', 'recoil', 'gait'],
    group: 'Gear',
    studioOnly: true,
    ticks: 1000,
    props: [{ def: 'combat-pistol', pos: [0, 0.3, -2.5] }],
    beats: [
      { t: 94, label: 'equip' },
      { t: 170, label: 'low carry (one-handed)' },
      { t: 250, label: 'EXTENDED — the pose' },
      { t: 360, label: 'aim walk' },
      { t: 440, label: 'crouch aim' },
      { t: 520, label: 'crouch aim walk' },
      { t: 600, label: 'look down' },
      { t: 660, label: 'look up' },
      { t: 720, label: 'HIP FIRE' },
      { t: 800, label: 'aimed fire → dry' },
      { t: 900, label: 'the mag fetch' },
    ],
    input: (t) => {
      const aim = (mut?: (fr: InputFrame) => void): InputFrame =>
        f((fr) => {
          fr.buttons = Buttons.AIM
          mut?.(fr)
        })
      if (t < 60) return f()
      if (t < 90) return fwd(0.5)
      if (t === 94) return f((fr) => { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1 })
      if (t < 240) return t < 200 ? f() : fwd(0.6)
      if (t < 340) return aim()
      if (t < 420) return aim((fr) => (fr.move = [0, 0, -0.7]))
      if (t === 420) return aim((fr) => (fr.buttons = Buttons.AIM | Buttons.CROUCH))
      if (t < 500) return aim()
      if (t < 580) return aim((fr) => (fr.move = [0, 0, -0.7]))
      if (t === 580) return aim((fr) => (fr.buttons = Buttons.AIM | Buttons.CROUCH))
      if (t < 640) return aim((fr) => (fr.pitch = -0.7))
      if (t < 700) return aim((fr) => (fr.pitch = 0.5))
      // Hip fire, walking — a service pistol's point-shoot is the pose it
      // actually gets used in.
      if (t < 800) {
        return f((fr) => {
          fr.move = [0, 0, -0.7]
          if ((t - 720) % 12 < 3) fr.buttons = Buttons.GRAB
        })
      }
      // Fifteen rounds at a ten-tick cooldown: pressed every twelve, the
      // magazine is dry around 980 and the swap runs from there.
      if (t < 900) return aim((fr) => { if ((t - 800) % 12 < 3) fr.buttons = Buttons.AIM | Buttons.GRAB })
      return aim()
    },
  },

  {
    /**
     * THE AXE (docs/melee.md) — and what there is to look at here is not what
     * the gun scenarios show.
     *
     * A gun's pose is judged at REST, because that is where a shooter spends
     * 99% of its time and the shot itself is aim-true whatever the arms are
     * doing. An axe is the other way round: the arc IS the hitbox, so the
     * frames that matter are the fast ones, and the question at each is
     * whether the drawn body agrees with where the damage was computed.
     *
     * So the beats park on the carry, hold a BLOCK, tap the one strike, then
     * attack from the block, then charge (tap vs full hold), then swing on the
     * move — where the legs argument shows up (the clip moves its own legs
     * 115°, so the stride has to win that argument or a body stops to swing).
     *
     * WHAT TO CHECK, beyond the silhouette rules in weapon-hold.md:
     *  · does the EDGE lead the arc, or is it being swung flat?
     *  · does the body commit BEFORE the strike, or arrive after it?
     *  · does the block read as covering, fist in, haft across the face?
     *  · does the attack from the block just FALL, or wind around first?
     *  · does it walk home (or back to the block if RMB is held), or snap?
     *  · and the two the CARRY beats are for: does a hanging axe read as held
     *    rather than presented, and does it trail the body when you move? Both
     *    are poses a measurement can only bound, not judge.
     */
    name: 'axe swing',
    tuning: ['melee arc', 'swing window', 'gait'],
    group: 'Gear',
    studioOnly: true,
    ticks: 1200,
    props: [{ def: 'axe', pos: [0, 0.3, -2.5] }],
    beats: [
      { t: 94, label: 'equip' },
      { t: 200, label: 'the carry — orbit this one' },
      { t: 270, label: 'BLOCK (RMB) from rest' },
      { t: 360, label: 'ONE tap' },
      { t: 500, label: 'attack from the block' },
      { t: 700, label: 'CHARGE — tap, the low line' },
      { t: 785, label: 'CHARGE — full, raised, across the neck' },
      { t: 830, label: 'walking' },
      { t: 950, label: 'running' },
      { t: 1060, label: 'crouched' },
      { t: 1140, label: 'back to the carry' },
    ],
    input: (t) => {
      if (t < 60) return f()
      if (t < 90) return fwd(0.5)
      if (t === 94) return f((fr) => { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1 })
      // The draw sweep, then the carry — held still, because a stance is judged
      // standing still.
      if (t < 250) return f()
      if (t < 340) return f((fr) => (fr.buttons = Buttons.AIM)) // the block, from rest
      // ONE tap: four ticks of press, then nothing — a single stroke and its
      // fall back to the carry.
      if (t < 440) return f((fr) => { if (t >= 360 && t < 364) fr.buttons = Buttons.GRAB })
      // Attack FROM the block: raise RMB, tap LMB while it is up, stay blocked
      // through the fall. Not the old catch-in-guard combo — the down clip
      // just plays off the still.
      if (t < 700) {
        return f((fr) => {
          const k = t - 440
          if (k < 40) fr.buttons = Buttons.AIM
          else if (k < 46) fr.buttons = Buttons.AIM | Buttons.GRAB
          else if (k < 100) fr.buttons = Buttons.AIM
        })
      }
      // THE CHARGE FAN — two authored ends, everything between interpolated.
      // A short tap (12 ticks) and a full hold (40 against CHARGE_TICKS 34).
      // The half-charge used to be a third beat; it is the lerp of these two
      // and does not need its own hold (ADR 0075).
      if (t < 830) {
        return f((fr) => {
          if ((t >= 700 && t < 712) || (t >= 785 && t < 825))
            fr.buttons = Buttons.GRAB
        })
      }
      // …and now the legs have a second owner. Walk, then run — TAPPING, since
      // a held button charges rather than repeating.
      const tap = (from: number): boolean => (t - from) % 40 < 4
      if (t < 900) return f((fr) => { if (tap(830)) fr.buttons = Buttons.GRAB; fr.move = [0, 0, -0.55] })
      if (t < 1010) return f((fr) => { if (tap(830)) fr.buttons = Buttons.GRAB; fr.move = [0, 0, -1] })
      // Carrying it at a run with NO swing — the other half of what a carry has
      // to survive, and the beat that shows the inertial trail.
      if (t < 1040) return f((fr) => (fr.move = [0, 0, -1]))
      if (t === 1040) return f((fr) => (fr.buttons = Buttons.CROUCH))
      if (t < 1130) return f((fr) => { if (tap(1041)) fr.buttons = Buttons.GRAB })
      if (t === 1130) return f((fr) => (fr.buttons = Buttons.CROUCH))
      return f()
    },
  },

  // --- Actions --------------------------------------------------------------
  {
    name: 'wave',
    tuning: ['idle breaks'],
    group: 'Actions',
    ticks: 300,
    input: (t) => (t === 90 ? f((fr) => (fr.buttons = Buttons.EMOTE)) : f()),
  },
  {
    name: 'wave strafing',
    tuning: ['strafe', 'gait'],
    group: 'Actions',
    ticks: 360, // the action layers OVER the gait — both must read
    input: (t) => {
      const base = (fr: InputFrame): void => {
        fr.move = [t < 60 ? 0 : 0.7, 0, 0]
      }
      if (t === 120) return f((fr) => {
        base(fr)
        fr.buttons = Buttons.EMOTE
      })
      return f(base)
    },
  },

  // --- Knockdown -------------------------------------------------------------
  // The get-up cases. `at` throws the pawn, because input cannot express
  // "and now get hit by a truck", and the whole point of these is to watch
  // the body arrive in a particular orientation and stand back up from it.
  //
  // Deliberately one per LANDING rather than one per throw: what the get-up
  // branches on is how the body ends up lying, so that is what the scenario
  // list has to make it easy to compare.
  ...([
    ['knockdown back', [0, 0, 9], [0, 0, 0]],
    ['knockdown front', [0, 0, -9], [0, 0, 0]],
    ['knockdown side', [9, 0, 0], [0, 0, 0]],
    ['knockdown tumble', [6, 2, -6], [0, 14, 0]],
    ['knockdown heavy', [0, -2, 0], [10, 0, 4]],
  ] as [string, V3, V3][]).map(([name, vel, spin]): Scenario => ({
    name,
    group: 'Knockdown',
    ticks: 540, // long enough for tumble + settle + the whole rise
    tuning: ['getup', 'stagger', 'doll'],
    beats: [{ t: 30, label: 'thrown' }],
    input: () => f(),
    at: (world, pawnId, t) => {
      if (t !== 30) return
      const ent = world.entities.get(pawnId)
      if (!ent) return
      ent.ctx.part('body').setVelocity(vel)
      crashPawn(ent)
      ent.ctx.part('pelvis').setAngvel(spin)
    },
  })),

  // --- The one camera-owned shot ------------------------------------------
  // DEATH (ADR 0114). The pawn stands, and at the thirtieth tick takes a hit
  // the size of its whole health bar through the same door a bullet uses
  // (`def.onHit` → `pawnTakeHit`), so the death is the real one: the doll
  // becomes the corpse, the wound hand clutches, the corpse timer runs. What
  // the studio's `game cam` shows over it is the book's `death` shot — the
  // slow circling pull-back from a little above, the bars, the focus on the
  // body — blending in from wherever the tripod was.
  //
  // Knockdown group: the parity sweep excludes it by filter, the way it
  // excludes the other knockdowns — a corpse makes no claim about the pose
  // pipeline.
  {
    name: 'shot dead',
    group: 'Knockdown',
    ticks: 420,
    tuning: ['doll'],
    beats: [
      { t: 30, label: 'the hit' },
      { t: 80, label: 'the pull-back' },
    ],
    input: () => neutralInput(),
    at: (world, pawnId, t) => {
      if (t !== 30) return
      const ent = world.entities.get(pawnId)
      if (!ent) return
      const body = world.bodies.get(ent.partIds.get('body') ?? -1)
      const p = body ? body.currPos : [0, 1, 0]
      ent.def.onHit?.(ent.ctx, {
        part: 'body',
        point: [p[0], p[1] + 0.3, p[2] - 0.3],
        dir: [0, 0, 1],
        amount: 1000,
        impulse: 40,
        kind: 'bullet',
        source: -1,
      })
    },
  },

  // --- Creatures -----------------------------------------------------------
  // A zombie is just a def, so it stages as a PROP — no stage change was
  // needed for any of this. `props` already spawns anything in the registry,
  // and the studio's pack registers shipped content, so the creature that
  // walks in here is the one the game runs, brain and all.
  //
  // Every scenario below is `studioOnly`. That is not optional: `golden-parity`
  // sweeps `SCENARIOS` by FILTER rather than by name
  // (`s.group !== 'Knockdown' && !s.studioOnly`), so anything added anywhere is
  // swept into it, and a scenario whose whole point is a second creature with
  // its own AI makes no parity claim about the pawn's pose pipeline at all.
  {
    name: 'zombie yell',
    group: 'Creatures',
    // FIRST SIGHT — the beat that had no body language until now. In the game
    // it fires on the 0→1 edge of `seen`; here it is fired directly, because
    // the stage spawns the pawn as `player` and creature AI looks for `pawn`,
    // so nothing staged can ever acquire it as a target.
    //
    // What to look for: the yell is an OVERLAY. The body should keep doing
    // whatever it was doing underneath — a zombie that froze for the length of
    // a yell while it should be charging would be worse than no yell at all.
    // And it should END: the lane's envelope eases 0 → 1 → 0, so the pose must
    // hand back rather than stick.
    tuning: ['idle breaks', 'gait'],
    ticks: 480,
    studioOnly: true,
    spawnPos: [0, 1.1, 4],
    props: [{ def: 'zombie', pos: [0, 1.0, 0] }],
    beats: [{ t: 120, label: 'sights you' }],
    input: () => f(),
    at: (world, _pawnId, t) => {
      if (t !== 120) return
      for (const ent of world.entities.values()) {
        if (ent.defName !== 'zombie') continue
        const st = ent.state as { doll?: { mode: number } }
        if (st.doll?.mode === 1) continue
        // 34 = the zombie's own YELL id. Written out rather than imported: the
        // stage is framework and must not reach into content.
        ent.ctx.triggerAnim(34)
        return
      }
    },
  },
  {
    name: 'zombie idle',
    group: 'Creatures',
    // THE IDLE — the posture a zombie stands in with nothing to chase.
    //
    // What to look for: that the two bodies are NOT breathing in unison (the
    // idle rides a per-instance clock from spawn), and that the generated idle
    // still reads through the clip — weight shifts, breathing, and the
    // occasional idle break. The clip supplies posture at partial authority
    // precisely so none of that is traded away for a subtle sway.
    tuning: ['idle breaks', 'gait'],
    ticks: 900,
    studioOnly: true,
    spawnPos: [0, 1.1, 5],
    props: [
      { def: 'zombie', pos: [-1.2, 1.0, 0] },
      { def: 'zombie', pos: [1.2, 1.0, 0] },
    ],
    input: () => f(),
    at: (world, _pawnId, t) => {
      // Park them: no wander leg, no rest countdown running them off. Pure in
      // `t`, and re-asserted every tick because the brain's own wander would
      // otherwise pick a heading and walk them out of frame.
      if (t < 10) return
      for (const ent of world.entities.values()) {
        if (ent.defName !== 'zombie') continue
        const st = ent.state as { wx: number; wz: number; rest: number; doll?: { mode: number } }
        if (st.doll?.mode === 1) continue
        st.wx = 0
        st.wz = 0
        st.rest = 600
      }
    },
  },
  {
    name: 'zombie walk',
    group: 'Creatures',
    // THE AUTHORED WALK (docs/animation-scale.md §3): a baked clip driving the
    // drawn gait, blended over the generator and phase-locked to distance.
    //
    // What to look for, in order of how easily it hides:
    //  · FEET SLIDING — the clip advances on distance, so a foot that is down
    //    should stay on its patch of ground. This is the one a screenshot
    //    cannot show and a slow scrub can.
    //  · The two bodies should be walking DIFFERENTLY. They are given adjacent
    //    ids on purpose: `clip-gait.view.ts` picks between two clips off the
    //    id, and `signature` puts a phase/stride/limp on top, so neighbours
    //    must not be in step.
    //  · The foot IK planting a foot that is still swinging — the reason each
    //    clip declares where its own heel strikes.
    tuning: ['gait', 'foot-plant', 'doll'],
    ticks: 900,
    studioOnly: true,
    spawnPos: [0, 1.1, 4],
    props: [
      { def: 'zombie', pos: [-4, 1.0, -2] },
      { def: 'zombie', pos: [-4, 1.0, 1] },
    ],
    beats: [{ t: 30, label: 'shamble' }, { t: 450, label: 'chase' }],
    input: () => f(),
    at: (world, _pawnId, t) => {
      // Point them across the stage and keep them off their rest timer. Pure
      // in `t` — the same write on the same tick every replay, which is what
      // the reset-and-replay scrub contract needs. Re-asserted every tick
      // rather than once because the brain's own wander would otherwise pick a
      // new heading and turn them around mid-shot.
      if (t < 20) return
      for (const ent of world.entities.values()) {
        if (ent.defName !== 'zombie') continue
        const st = ent.state as { wx: number; wz: number; rest: number; seen: number; doll?: { mode: number } }
        if (st.doll?.mode === 1) continue
        st.wx = t < 450 ? 1 : -1
        st.wz = 0
        st.rest = 0
        // Past the beat they have "seen" something and lurch, which is what
        // crosses the walk→run band. Watch the crossover, not just the ends.
        st.seen = t < 450 ? 0 : 1
      }
    },
  },
  {
    name: 'zombie swipe',
    group: 'Creatures',
    // The acting tier, watchable (docs/animation-scale.md §5 phase 3): the
    // zombie swings a BAKED CLIP through its muscles. What to look for is not
    // that the arms move — it is that they are being ACTED OUT rather than
    // played back, so the swing takes the doll blend and the world can cut it.
    tuning: ['doll', 'stagger'],
    ticks: 420,
    studioOnly: true,
    spawnPos: [0, 1.1, 0],
    props: [{ def: 'zombie', pos: [1.7, 1.0, 0] }],
    beats: [{ t: 90, label: 'gather' }, { t: 108, label: 'swing' }],
    input: () => f(),
    at: (world, _pawnId, t) => swingAt(world, t, 90),
  },
  {
    name: 'zombie swipe, shoved',
    group: 'Creatures',
    // …and the same swing, interrupted. The acting tier's done-criterion is
    // "a zombie's swipe can be shoved out of, visibly", which is a claim about
    // what happens MID-CLIP — so the shove lands while the arm is still
    // swinging, and the swing must DROP rather than finish on the way down.
    //
    // A mixer cannot do this: it owns the drawn pose for the clip's duration,
    // which is exactly why the old GLB path had to carve out an exception so a
    // ragdoll could cut it. Here there is no exception — the clip is a set of
    // motor targets, so the body having something more urgent to do simply
    // ends it.
    tuning: ['doll', 'stagger', 'getup'],
    ticks: 600,
    studioOnly: true,
    spawnPos: [0, 1.1, 0],
    props: [{ def: 'zombie', pos: [1.7, 1.0, 0] }],
    beats: [{ t: 108, label: 'swing' }, { t: 140, label: 'shoved' }],
    input: () => f(),
    at: (world, _pawnId, t) => {
      swingAt(world, t, 90)
      if (t !== 140) return
      for (const ent of world.entities.values()) {
        if (ent.defName !== 'zombie') continue
        const st = ent.state as { doll?: { mode: number; ragTicks: number; settle: number; bh: unknown } }
        if (!st.doll || st.doll.mode === 1) continue
        ent.ctx.part('body').setVelocity([-7, 2.5, 0])
        ent.ctx.part('pelvis').setAngvel([0, 6, 4])
        st.doll.mode = 1
        st.doll.ragTicks = 0
        st.doll.settle = 90
        st.doll.bh = {
          phase: 0, phaseTicks: 0, writhePhase: 0, settleBeat: 55,
          seeded: false, still: 0, roll: 0, gp: 0, from: null, anchor: null,
          mirror: false, rate: 1,
        }
        return
      }
    },
  },
  {
    name: 'zombie variants',
    group: 'Creatures',
    // THE FOUR VARIANTS, SIDE BY SIDE, WALKING — the one thing no scenario had.
    //
    // Every Creatures scenario above stages `zombie` and only `zombie`, so the
    // tank, the tiny and the super have never been watched move. That is a
    // gap with a specific consequence, and `clip-gait.view.ts` states it in
    // its own tempo table: a phase-locked clip has no say in its playback
    // rate, so each variant plays the shared walk at `itsSpeed / nativeSpeed`
    // — 0.41x for the tank, 2.20x for the tiny — and the same file warns that
    // "a clip shown far from the tempo it was animated at reads as a
    // different, worse animation". Those multipliers were COMPUTED. Nothing
    // ever looked at them.
    //
    // Heights are the shipped ones (ADR 0007 identity height), because a tank
    // at adult height is not the body the game draws and its stride would be
    // wrong with it. They mirror `content/creatures/waves.ts`, which a package
    // cannot import — `site/test/scenario-variants.test.ts` pins them equal so
    // the copy cannot drift.
    //
    // What to look for, in the order it hides:
    //  · TEMPO against size. A tank is slow because it is heavy, not because
    //    someone slowed a film down; if it reads as the second, the anchor is
    //    wrong rather than the clip.
    //  · The tiny at 2.2x — the fastest playback in the game, and the one most
    //    likely to whip.
    //  · FEET SLIDING, per variant. The clip advances on distance, so a short
    //    stride and a long one must both keep a planted foot planted.
    tuning: ['gait', 'foot-plant', 'doll'],
    ticks: 900,
    studioOnly: true,
    spawnPos: [0, 1.1, 5],
    props: [
      { def: 'zombie', pos: [-5, 1.0, -3] },
      { def: 'zombie-tank', pos: [-5, 1.4, -1], height: 1.28 },
      { def: 'zombie-super', pos: [-5, 1.3, 1], height: 1.18 },
      { def: 'zombie-tiny', pos: [-5, 0.7, 3], height: 0.58 },
    ],
    beats: [{ t: 30, label: 'shamble' }, { t: 450, label: 'chase' }],
    input: () => f(),
    at: (world, _pawnId, t) => {
      // Same drive as `zombie walk`, and pure in `t` for the same reason: the
      // scrub is a reset-and-replay, so every tick's write must be a function
      // of the tick alone. Re-asserted every tick because the wander would
      // otherwise turn them around mid-shot.
      if (t < 20) return
      for (const ent of world.entities.values()) {
        if (!ent.defName.startsWith('zombie')) continue
        const st = ent.state as { wx: number; wz: number; rest: number; seen: number; doll?: { mode: number } }
        if (st.doll?.mode === 1) continue
        st.wx = t < 450 ? 1 : -1
        st.wz = 0
        st.rest = 0
        st.seen = t < 450 ? 0 : 1
      }
    },
  },
]

/**
 * Make the staged zombie GATHER at tick `beat`, so its swing plays out.
 *
 * It has to be poked, and the reason is a genuine trap rather than a
 * shortcut. The stage spawns the pawn under the def name **`player`**
 * (`studioPack` registers the live pawn def under a second name — "that
 * rename is the one piece of glue here"), while creature AI looks for
 * entities named `pawn`. So `ctx.entityIds('pawn')` finds NOTHING on this
 * stage and no staged creature can ever acquire the pawn as a target, however
 * close it stands.
 *
 * Renaming the spawn would fix that and move every golden with it —
 * `buildStage`'s op sequence is what `golden-scenarios` and `golden-parity`
 * replay. So the scenario drives the strike directly, exactly as the Knockdown
 * group drives a crash: "input cannot express 'and now get hit by a truck'".
 *
 * Pure in `t`, which the scrub contract requires — a seek is reset-and-replay,
 * so this must do the same thing on tick `beat` every time it is replayed.
 */
function swingAt(world: SimWorld, t: number, beat: number): void {
  if (t !== beat) return
  for (const ent of world.entities.values()) {
    if (ent.defName !== 'zombie') continue
    const st = ent.state as { windup: number; doll?: { mode: number } }
    if (st.doll?.mode === 1) continue
    // The zombie's own gather length. Setting the WINDUP rather than the swipe
    // clock means the whole authored chain runs — telegraph, release, clip —
    // which is what should be watched, not just the clip.
    st.windup = 18
    return
  }
}

/**
 * Put the pawn into RAGDOLL from a scenario.
 *
 * The stage lives in the client package and must not import `@schizo/body`
 * (the client knows nothing about any particular character), so this reaches
 * the pawn the way any other script would: through the entity's own state.
 * `dollCrash` is what the pawn's own Δv detector calls; setting the same
 * fields is the studio's equivalent of being hit by something.
 */
function crashPawn(ent: { state: unknown; ctx: { part(n: string): { velocity(): V3 } } }): void {
  const st = ent.state as { doll?: { mode: number; bh: unknown; ragTicks: number; settle: number } }
  if (!st.doll || st.doll.mode === 1) return
  st.doll.mode = 1
  st.doll.ragTicks = 0
  st.doll.settle = 90
  // A fresh behaviour state, shaped like body/src/behaviors.ts's — the studio
  // cannot import it, so this mirrors its initial values. If that struct
  // gains a field this hands it `undefined`, which the behaviour seeds on its
  // first tick anyway (`seeded`), so the failure mode is benign.
  st.doll.bh = {
    phase: 0, phaseTicks: 0, writhePhase: 0, settleBeat: 55,
    seeded: false, still: 0, roll: 0, gp: 0, from: null, anchor: null,
    mirror: false, rate: 1,
  }
}
