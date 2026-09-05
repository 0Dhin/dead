/**
 * ViewDef — the RENDER half of an entity definition.
 *
 * Schizo splits fy's single EntityDef by one rule: data a client reads to
 * SUBMIT OPS is sim data (@schizo/engine EntityDef); data read only to DRAW
 * is view data (this file). A ViewDef is registered client-side only, keyed by
 * the same name as its SimDef, and never enters the determinism domain: it is
 * never hashed, never on the wire, and the server never loads it.
 *
 * This module is deliberately three-free (types + tiny helpers only) so node
 * tooling — the server manifest, `schizo check`, tests — can typecheck view
 * files without a DOM.
 *
 * Deliberately NOT here (nested render hints that stay on the sim def, where
 * splitting would force parallel per-seat/per-slot overlay structures for
 * zero gain — they are unhashed either way): PartDef.color, colorSlots
 * (resolved engine-side at spawn), SeatDef.posture/hideRider, SlotDef.bone*,
 * WieldSpec grips. And hitch/hitchBall, which LOOK like view data but drive
 * the auto-hitch joint op — op-driving data is sim data.
 */
import type { ColorSlot, PrimGeom, Q4, SpawnParams, V3 } from '@schizo/engine'
import type { MoveModule } from './render/rig/moves'
import type { Euler3 } from './render/rig/tuning'
import type { ActionDef } from './render/rig/actions'

/** Re-exported so CONTENT can name the euler targets a `poseClip` writes —
 *  content imports `@schizo/*` only, never a package's inner path (P1). */
export type { Euler3 }

// ---------------------------------------------------------------------------
// Rigs — render-only prim-bone skeletons with procedural animation. Pure
// data: the sim never reads this. Poses are DERIVED on every replica from
// already-replicated state (velocity, facing, seat occupancy), so animation
// costs zero bandwidth and cannot desync.
// ---------------------------------------------------------------------------

export interface BoneDef {
  geom: PrimGeom
  /** Parent bone name; undefined = root (follows the entity's first part). */
  parent?: string
  /** Attach point in the PARENT bone's space (entity space for the root). */
  pivot: V3
  /** Geometry center relative to this bone's pivot (bone-local). */
  offset: V3
  /** Base rotation at the pivot (animation applies within it) — angled
   *  details on static skins (a raked pistol grip), like PartDef.geomRot. */
  rot?: Q4
  color?: number | ColorSlot
}

/**
 * What a `pose: 'custom'` driver receives each frame. The contract mirrors
 * the built-in biped: write LOCAL YXZ eulers into `angles` per bone name;
 * the runtime FK-composes parent chains from the entity's interpolated root
 * and draws the bones. Not the determinism domain — drivers are render code
 * (Math.sin is fine, raycasts are fine), living in the entity's own
 * `anim/*.view.ts` files. This is Layer 2's escape hatch: a morphology the
 * built-in humanoid doesn't cover (quadruped, tentacle) is a driver
 * composing the Layer-1 primitives from `@schizo/client/anim`.
 */
export interface CustomRigCtx {
  /** Live sim access — READ ONLY by convention (probe raycasts are fine). */
  world: unknown
  /** The entity instance (read speed/flags/seats off replicated state). */
  ent: unknown
  dt: number
  /** Local euler targets per bone — persistent across frames (ease in the
   *  driver by lerping toward targets). Entries exist for every bone. */
  angles: Record<string, { x: number; y: number; z: number }>
  /** Root pelvis adjustments this frame (world-Y drop, lateral sway). */
  bobY: number
  swayX: number
  /** Typed motion read for one of the entity's parts (the FIRST part when
   *  omitted — the root). `pos` is the current tick position; `rot` the
   *  current tick rotation (the body frame the FK root composes from — read
   *  yaw off this when the sim steers the body); `vel` the tick-delta
   *  velocity (m/s) — replicated state, identical on every replica, the
   *  same derivation the biped driver uses. Null while the body is missing
   *  (spawn/despawn edges). Reach for THIS before casting the `world`/`ent`
   *  escape hatches. */
  partMotion(part?: string): { pos: V3; rot: Q4; vel: V3 } | null
  /** Typed read of the replicated anim-intent lanes (`ctx.setAnim` /
   *  `ctx.triggerAnim` on the sim side): `state`/`flags` are the entity's
   *  current intent, `action`+`actionSeq` the one-shot lane — edge-detect
   *  `actionSeq` in driver scratch and run a local clock, the same trick
   *  the biped's action registry uses. For a custom rig the numbering is
   *  the entity's own contract (the AnimState enum is the HUMANOID's).
   *  Derived on every replica, never hashed — same rationale as
   *  `partMotion`: reach for this before casting `ent`. */
  intent(): { state: number; flags: number; action: number; actionSeq: number }
}



/**
 * What a STATIC rig's `partMotion` driver receives each frame — the hook for a
 * weapon's OWN moving parts.
 *
 * A slide cycling, a bolt travelling, a magazine leaving its well. Every one of
 * those is a local translation of one bone along the weapon's own axes, so that
 * is all this offers: write metres into `move[bone]` and the static composition
 * adds them to that bone's pivot in its parent's frame (a weapon's local −z is
 * its muzzle, so a slide going back is `+z`).
 *
 * ── WHY NOT `pose: 'custom'`, WHICH IS THE OBVIOUS ANSWER ─────────────────
 *
 * Because it would break ADR 0014. Animated rigs are posed in the FIRST pass of
 * `frame()` and static skins in a SECOND pass that runs after, and the whole
 * reason the second pass exists is that a wielded weapon reads its holder's
 * already-posed hand (`winst.posed`) to draw itself IN that hand. Moving a
 * weapon to `custom` moves it out of the pass that glues it to the hand — the
 * gun would animate its slide beautifully while floating off the palm.
 *
 * So this is a driver INSIDE the static branch instead. It is deliberately much
 * smaller than `CustomRigCtx`: no bone rotations, no root adjustments, no pose
 * ownership — a static skin still rides its body rigidly, and this only says
 * which of its parts have slid.
 *
 * RENDER domain like every `*.view.ts`, and driven off REPLICATED lanes
 * (`intent()`), so a teammate's slide cycles too — the same lane the body's
 * recoil reads since `WieldSpec.fireAction` (ADR 0066).
 */
export interface PartMotionCtx {
  /** The weapon's entity instance. */
  ent: unknown
  dt: number
  /** Bone name → local translation (metres, parent frame). An entry exists for
   *  every bone; all-zero is the authored rest, which is what a driver should
   *  ease back to rather than assigning once and forgetting. */
  move: Record<string, { x: number; y: number; z: number }>
  /** The same replicated anim lanes `CustomRigCtx` exposes — for a weapon that
   *  is its OWN namespace: its `ACTION_FIRE`/`ACTION_RELOAD` and its own flags.
   *  Edge-detect `actionSeq` in driver scratch and run a local clock. */
  intent(): { state: number; flags: number; action: number; actionSeq: number }
}

/**
 * One drawn bone's link to a standing-doll physics part (schizo ADR 0026 R2 — the
 * cohesion contract): while a hit has a region's tone down, the rig blends
 * this bone's world transform toward the streamed part's pose. Pure data —
 * the view names its world's part; the driver stays generic.
 */
export interface DollTrack {
  /** The entity part this bone reads (a ghosted doll body, replicated). */
  part: string
  /** Bone PIVOT in the part's body frame at rest (both skeletons are
   *  authored upright in the same entity frame, so the rest relative
   *  rotation is identity and this offset is the whole registration). */
  offset: V3
  /**
   * Which lane of the replicated tone word (`ctx.setTone`) governs this bone.
   * The blend weight IS `1 − tone[region]` — the cohesion contract, read
   * straight off the sim rather than approximated.
   *
   * This replaced a per-zone `flinch: [head, chest, legs]` triple plus a
   * `stagger` scalar on every track: two hand-tuned tables that existed only
   * because the renderer could not see the number the sim already had, and
   * that had to be re-tuned in lockstep with it by hand. The sim's own
   * per-region dips carry all of what they encoded — including the things
   * they could not, like a side hit softening the NEAR arm harder than the
   * far one.
   */
  region: number
  /**
   * Scales this bone's share of that weight (default 1). Not a second tuning
   * table — the one job left is excluding a bone the rig must keep owning
   * whatever the muscles are doing: the pelvis carries the gait bob and the
   * sim pins it to the carrier anyway, so it takes `0` and joins only for a
   * full ragdoll, where the doll owns the body outright.
   */
  weight?: number
}

export interface RigDef {
  bones: Record<string, BoneDef>
  /**
   * Movement states this character has, as declarative modules
   * (`render/rig/moves.ts`, ADR 0005). Omitted means the stock traversal set.
   *
   * It lives on the RIG rather than on a global registry because "can this
   * thing vault?" is a property of the character, not of the game — and
   * because that is how everything else in this kit is wired: content declares
   * what it is, the framework composes. A game that wants no traversal at all
   * passes `[]` and stops paying for hang, vault and wallrun entirely.
   */
  moves?: readonly MoveModule[]
  /** Physics parts whose visuals the rig replaces (render-hidden). */
  hideParts: string[]
  /** Pose driver: owns bone-name semantics. 'biped' is the built-in
   *  humanoid (expects the fy bone names); 'static' skins never animate —
   *  bones ride the body rigidly (props); 'custom' runs `driver` each
   *  frame (creatures — see CustomRigCtx). */
  pose: 'biped' | 'static' | 'custom'
  /** Required when pose === 'custom'. */
  driver?: (c: CustomRigCtx) => void
  /** STATIC rigs only: a weapon's own moving parts, per drawn frame. See
   *  `PartMotionCtx` — including why this is not `pose: 'custom'`. */
  partMotion?: (c: PartMotionCtx) => void
  /**
   * Standing-doll tracks (schizo ADR 0026 R2), bone name → DollTrack. Presence
   * REPLACES the FK flinch overlay with the physical one: the flinch lane's
   * decoded zone + envelope pick the blend weights, and drawn bones read
   * the doll's actual bodies — drawn bone = slerp(rig, doll, weight). At
   * weight 0 the blend is skipped entirely, byte-for-byte: the golden
   * digests are the regression net for exactly that (ragdoll.md §6).
   */
  doll?: Record<string, DollTrack>
  /**
   * Give every instance of this def its OWN walk, derived from its entity id
   * (docs/horde-procgen.md A5).
   *
   * A crowd of procedurally identical bodies marches in **perfect unison**:
   * every rig starts its gait phase at 0 and integrates the same dt, so a
   * hundred zombies at the same speed put the same foot down on the same
   * frame. That is the strongest "these are copies" tell a horde has, and it
   * costs nothing to fix — the bodies are already generated, so their gaits
   * can be too. Phase offset, stride length and a slight permanent limp, all
   * from one hash of the id.
   *
   * OPT-IN per def, and that is the whole reason it is a flag: it is derived
   * from `ent.id`, so switching it on globally would give the golden
   * scenarios' pawn a nonzero phase and move every digest. A def that does
   * not ask for it is byte-identical to before.
   *
   * Costs no wire and no state — the id is already replicated, and every
   * replica derives the same signature from it.
   */
  signature?: boolean
  /**
   * Speed anchors (m/s) for the gait's speed→pose mapping. Omitted = the
   * player calibration (WALK_REF 2.5 → RUN_REF 7).
   *
   * The gait machine blends walk→run by ABSOLUTE speed, tuned for a pawn
   * whose run is 7. A creature whose top speed is 3.4 therefore sits at
   * runFrac ≈ 0.2 forever: leg cadence high (phase integrates raw speed),
   * but only a fifth of the run's stride length, lean and arm drive — the
   * fast little scurry that reads as comedy. Setting `{ walk, run }` to the
   * creature's OWN cruise/chase speeds makes its chase read as a full run
   * through the exact same machine — a parameter set, not a new path.
   */
  gait?: { walk: number; run: number }
  /**
   * AUTHORED POSE — baked clips drive this creature's locomotion states.
   *
   * The hook exists because the clip tables are CONTENT and the rig is
   * framework: `packages/` must never import `content/`, so the rig cannot
   * sample a clip itself. It calls back into whatever content hands it.
   *
   * Deliberately narrow. It does NOT replace the biped driver the way
   * `pose: 'custom'` does — a zombie is a humanoid and wants the whole
   * pipeline (foot IK, the doll blend, overlays, moves, the action lane).
   * This substitutes one thing: where the leg and arm swing comes from.
   *
   * Called ONCE per posed frame, after the state dispatch has written the
   * generated pose — gait, idle or air — so content sees the composed pose and
   * blends over it. One call site rather than one per state is deliberate: it
   * is what stops the framework needing a new hook every time content wants
   * another clip, which is the whole point of having a seam.
   *
   * Absent, every path below is byte-identical to before, which is what keeps
   * the goldens still.
   */
  poseClip?: PoseClipSource
  /**
   * TRIGGERED poses this creature owns, keyed by its own action id.
   *
   * The action id space is PER DEF — the same convention the weapons state
   * ("the deagle's own action namespace, per-def, like anim flags"), which is
   * why two guns can both call their shot `1`. What makes a RIGGED def
   * different is that the drawn rig also consults a SHARED registry of stock
   * actions, so a low id on a rigged creature can collide with one of those.
   * Ids from 32 up are the reserved content range (`AnimAction`), and the pawn
   * already sits there with `ACTION_EQUIP = 32`.
   *
   * Consulted BEFORE the stock table, so a def may also override a stock id
   * deliberately rather than by accident.
   *
   * Why this lane and not `poseClip`: a triggered pose needs a TRIGGER, and
   * script state never reaches a replica. The one-shot anim lane is already
   * replicated (`ctx.triggerAnim`), which is the rule docs/animation.md
   * states — "if a pose needs information physics can't show, it rides an
   * intent lane, never a new stream". The zombie's swipe gets away with script
   * state only because it drives MUSCLES and the physical result replicates.
   */
  actions?: Record<number, ActionDef>
}

/** What the rig hands content on each posed frame (see `PoseClipSource`). */
export interface PoseClipCtx {
  /** The DISTANCE-driven gait phase in radians — `speed·dt·2π / stride`
   *  accumulated, already carrying this entity's signature offset.
   *
   *  Sample a locomotion clip on THIS, never on wall time. It is what makes a
   *  foot stay put on the ground: the clip advances because the body moved, so
   *  it cannot slide however the speed changes. */
  phase: number
  /**
   * Seconds since this rig was created, for clips with no ground to lock to.
   *
   * An IDLE has no stride, so phase tells it nothing — it wants a wall clock.
   * Per instance and never reset, which also means two bodies that spawned at
   * different moments idle out of step with each other for free.
   */
  idleT: number
  /**
   * 0 at this creature's WALK anchor, 1 at its RUN anchor (`RigDef.gait`).
   *
   * The blend axis to band clips on, and the reason is that it is CALIBRATED
   * PER CREATURE where raw m/s is not. A window written in m/s is written for
   * one body: measured against the shipped variants, a `[1.4, 2.8]` window left
   * the tiny zombie (chase 1.4) inside its WALK clip at full sprint and the
   * super zombie (shamble 2.4) past it while merely wandering. `runFrac` is
   * derived from each variant's own speed row, so bands stated in it are right
   * for all four without a table of exceptions.
   */
  runFrac: number
  /** Horizontal speed, m/s. Mostly to tell a standing body from a moving one —
   *  prefer `runFrac` for anything that bands by pace. */
  speed: number
  /**
   * WHICH WAY the body is travelling, in its OWN frame: the fraction of the
   * travel that is forward (−1 backward … +1 forward) and the fraction that
   * is to its right. Together a unit vector while moving; `fwdFrac` is 1 and
   * `latFrac` 0 when standing still.
   *
   * Speed is a magnitude, and for anything that can move in a direction it
   * does not name it cannot be enough. A body whose FACING and TRAVEL are
   * independent is the sharp case, and flight is the sharp case of that: the
   * pawn flies where it looks, so a jetpack going sideways or backwards is a
   * body facing one way and being dragged another (ADR 0111). A pose that
   * leans "into the travel" off `speed` alone leans forward for all four, and
   * three of them are wrong.
   *
   * The rig's own gait has read these since it was written (they are what
   * makes a backpedal careful and a strafe swing its legs sideways); this
   * publishes the same two numbers rather than deriving a second pair.
   */
  fwdFrac: number
  latFrac: number
  /**
   * Eased crouch weight, 0..1 — the same one the rig folds its own crouch on.
   *
   * A STANCE, not a state: it is 1 while prowling and mid-way through the fold,
   * so a clip banded on it eases in with the body instead of snapping at the
   * button. Content cannot derive this — the flag is replicated intent and the
   * ease is the renderer's — which is why it is here rather than inferred from
   * speed. First read by the pawn's crouch posture (`pawn/gait-clips.view.ts`).
   */
  crouch: number
  /**
   * Eased STAGGER weight, 0..1 — the doll's stumble window as a blend axis.
   *
   * `crouch`'s reasoning exactly: the flag is replicated intent
   * (`AnimFlags.STAGGER`, set for the whole of the doll's stumble) and the ease
   * is the renderer's, so content can derive neither from what else it is
   * given. Asymmetric — in with the hit, out slower as the body straightens.
   *
   * What it is FOR: the window is 1.48 s after a zombie swipe and the physical
   * stumble is over in a third of it, so a hurt POSTURE is the only thing that
   * can cover the rest (`pawn/pose-clips.view.ts`, ADR 0062).
   */
  stagger: number
  /**
   * Eased weapon-in-hands weight, 0..1 — the rig's own `wieldBlend`.
   *
   * A held weapon is SEATED IN THE CHEST FRAME (ADR 0024), so an authored
   * torso rotation does not just move a torso: it swings the gun. Content that
   * poses the upper body has to be able to stand down for it, and cannot
   * derive this — the pairing rule is the sim's and the ease is the
   * renderer's. First read by the pawn's gait clips, which fade out as the
   * weapon takes the body.
   */
  wield: number
  /**
   * …and how far that weapon is UP (ADR 0113): the aim weight, the mount's
   * seat weight, and the point-shoot weight, each 0..1 and the rig's own
   * eases. `wield` alone is the wrong gate for an authored torso: a weapon
   * pinned at the hip in the yaw frame does not move when the chest does —
   * the arm reaches wherever the chest went — so the walk and the idle can
   * keep their authored torso and legs at the CARRY, and only stand down as
   * the weapon comes up to a chest the seat and the sight line depend on.
   * Read by the pawn's gait clips, which used to stand down for `wield` alone
   * and drew an armed walk as the bare generator.
   */
  aim: number
  mount: number
  point: number
  /**
   * Eased RELOAD weight, 0..1 — off the held weapon's own replicated flag
   * (`WieldSpec.reloadFlag`), so it is right on a teammate and not only on the
   * holder.
   *
   * Here rather than derived for the same reason `wield` is: content cannot see
   * it. A neutral script may not read another entity's anim lanes at all — the
   * lanes land at wire-arrival ticks, which differ per replica, so a sim read
   * would desync (`WielderCtx.itemFlags` exists precisely to confine that fact
   * to a derive call). The renderer is under no such rule, and this is the one
   * place a POSE can be told a magazine is being changed.
   *
   * What it is FOR: the reload is the one window where an authored upper body
   * does not fight the weapon. The mount is already down, the gun cannot fire,
   * and the support hand has been let go — so the off arm and the head are free
   * for the length of the swap, and nothing else in the frame wants them.
   */
  reload: number
  /** Seconds since this reload began (`RigInst.reloadT`) — the envelope to map
   *  a swap clip onto, the way `landT` is for a landing. Large and meaningless
   *  when `reload` is 0. */
  reloadT: number
  /**
   * Eased SWING weight, 0..1 — off the held weapon's own replicated flag
   * (`WieldSpec.swingFlag`), the melee counterpart of `reload`
   * ([ADR 0074](../../../../docs/decisions/0074-a-swing-is-a-window-the-body-fills.md)).
   *
   * Here rather than derived for the reason `reload` is: content cannot see it.
   * The swing's countdown is script state on the ITEM and script state never
   * rides the wire, so a body swinging an axe would otherwise be a body
   * standing still with a weapon moving through the air beside it.
   *
   * What it is FOR is the inverse of the reload's job. A reload is the window
   * where the weapon's owners LET GO of the body; a swing is the window where
   * they take it — the torso turns into the arc, the legs plant, the free arm
   * counterbalances. Both are windows, which is why they are the same shape.
   */
  swing: number
  /**
   * Seconds since this swing began, reset on the flag's rising edge.
   *
   * Load-bearing in a way `reloadT` is not: a combo has to know *how far into
   * which hit* it is, and a 0..1 ease cannot say. The weight is the authority,
   * the clock is the envelope, and a melee policy reads both.
   */
  swingT: number
  /**
   * Eased 0..1: the held weapon is one that SWINGS, and this is how much of it
   * the body is wearing — `wield`, gated on the weapon declaring `swingFlag`.
   *
   * `swing` is a WINDOW and this is a STATE, which is the whole difference. A
   * body only spends a fraction of a second in a swing and the rest of a fight
   * standing there holding the thing, and standing there is what the shipped
   * axe had nothing at all for: the pin put the weapon in the hand, the IK
   * dragged one arm down to it, and everything else was a person standing
   * normally with an axe attached.
   *
   * No new per-def bit, deliberately. `swingFlag` already means "this is a
   * weapon that gets swung", which is exactly the population that wants a
   * stance — so this is derived rather than declared, and it is 0 for every gun
   * in the kit, which keeps the goldens where they are.
   */
  melee: number
  /**
   * WHICH stance, as the held weapon's own flag bits say
   * (`WieldSpec.stanceMask`, masked and un-shifted — compare against the same
   * constants the weapon sets).
   *
   * LATCHED for the drawn window rather than read live: a weapon drops its
   * flags on the tick a swing ends while `swing` is still easing out over the
   * next few frames, so a live read would report "some other swing" for exactly
   * the frames the follow-through is being drawn.
   */
  stance: number
  /**
   * Metres of clear air below the body's CENTRE, or `Infinity` when the probe
   * finds nothing (`FALL_RAY` is 7 body heights).
   *
   * The driver a fall needs and `vy` cannot be. Vertical speed saturates about
   * half a second into any drop — a body 60 m up and a body 2 m up report the
   * same number — so a pose that wants to brace for an impact has to be told
   * one is coming. Distance rather than time-to-impact on purpose: the ray is
   * what the renderer actually measured, and `dist / |vy|` is content's to
   * compute with whatever pacing it wants, the same way `landT` hands over
   * seconds and lets content state its own envelope.
   *
   * The SOLE sits a capsule-half below this; subtract it if that matters.
   */
  groundDist: number
  /**
   * Which pose the state dispatch wrote this frame. One discriminant rather
   * than accumulating booleans, because the distinctions carry gates:
   * a landing clip must not play while `air` (a bunny-hop would drag its
   * recovery into the next jump), and an air clip must not play while `hover`
   * (the hover owns its own pose and is also off the ground).
   */
  /**
   * FELT ACCELERATION, m/s² — horizontal (signed, along travel) and vertical.
   * Both eased and clamped by the rig, so they are a momentum SENSE rather
   * than a raw derivative that would jerk on a snapshot cadence.
   *
   * Velocity says how fast you are going; acceleration says what is being
   * DONE to you, and that is the difference between a pose that is correct
   * and one that reads as physical. A jetpack is the sharp case: at cruise
   * every velocity driver is constant, so a velocity-only pose is frozen
   * exactly while the machine is working hardest (ADR 0081).
   *
   * Limbs LAG a body that is being accelerated — under lift they hang further
   * behind it, on a cut they float up — which is the whole of what a viewer
   * reads as weight.
   */
  accel: number
  accelY: number
  mode: 'ground' | 'air' | 'hover' | 'fall' | 'wind' | 'swim'
  /**
   * Vertical velocity, m/s — the AIRBORNE driver from the recipe. A fall can
   * last any length of time, so neither a stride nor a wall clock describes
   * the air; `vy` does: positive decelerating to 0 at the apex, negative
   * growing while falling. Content maps it against its own creature's jump
   * velocity, which is what makes "how far into the leap" a per-creature
   * answer.
   */
  vy: number
  /**
   * Seconds since the last touchdown, and how hard it was (0..1, the rig's
   * own SOFT→HARD ramp — 0 is a light step-down, 1 a crash).
   *
   * The REACTION driver from the recipe: a landing rides its own physical
   * envelope, not a stride and not a wall clock. Time-since rather than a
   * normalised phase on purpose — the rig's envelope shape stays the rig's,
   * and content states its own pacing as policy, the same way the zombie
   * states its bands. `landT` starts at 99 on a fresh body, so "never landed"
   * is simply far past any window.
   */
  landT: number
  landSev: number
  /**
   * The occupied seat's `SeatDef.posture` tag, or `null` when this body is not
   * in a seat.
   *
   * Content cannot derive it — the tag is the MOUNT's def data and a rider has
   * no lane that carries it — and a seat is the one state where content used
   * to be told nothing at all, because the rig claimed the pose outright. It
   * is an open string on purpose, exactly as the engine holds it: the rig
   * looks it up in its own posture table for the base pose, and hands the raw
   * tag through so a `seated` clip can decide whether this is a seat it has
   * anything to say about.
   */
  posture: string | null
  /**
   * Eased YAW RATE, rad/s — how fast this body is turning, positive to the
   * left, the same signal the rig banks its own gait on.
   *
   * Here for the reason `crouch` and `stagger` are: the ease is the
   * renderer's, and content sees speed but never direction, so a turn is
   * invisible to it. What it is FOR is asymmetry — a body going round a
   * corner is not doing the same thing with both sides, and the sharp case is
   * a wheelchair, where the two hands are doing measurably different jobs and
   * one of them is dragging a rim.
   */
  turn: number
  /** This entity's id: the same seed `signature` derives from, so a per-body
   *  choice made here lands identically on every replica with nothing on the
   *  wire and nothing in state. */
  id: number
  /**
   * The body is in the rig's FAR band (past 50 m, well into the fog, posed
   * every 4th frame with foot IK and probes already dropped). A policy may
   * spend less here — one clip layer instead of a crossfade — because nothing
   * a crossfade adds is a pixel wide out there. Never set without a LOD
   * centre, so the goldens never see it. Optional: older policies ignore it.
   */
  far?: boolean
  /**
   * The replicated `AnimState` this body is in, the one it was in before, and
   * SECONDS since the change — the rig's own state clock (ADR 0106).
   *
   * Every mode above is derived from these plus the physics, and content could
   * get by on `mode` alone for a POSE. It cannot for a BEAT. An ignition, a
   * thrust cut, a wall catch, a kick off a wall and a peel off one are all
   * things that happen AT an edge and are over in a quarter of a second, and
   * the only honest driver for one is "how long ago did the state change, and
   * from what". Same shape as `landT`: a clock the rig keeps, an envelope
   * content states. `stateT` starts large on a fresh body, so "never changed"
   * is simply far past any window.
   */
  state: number
  prevState: number
  stateT: number
  /** The raw replicated `AnimFlags` byte, now and as it was in the previous
   *  state — for the modifier a beat needs that no eased weight above carries
   *  (which side the wall was on, on the frame after the kick left it). */
  flags: number
  prevFlags: number
  /**
   * How far the LIVE travel heading has swung off the body's smoothed root
   * path, in radians — the rig's own turn LEAD, positive to the left, the
   * anticipatory half of what it banks its gait on.
   *
   * `turn` is the facing's rate and is structurally blind to a turn taken by
   * travel rather than by facing — strafing round a corner measures 0.00 on
   * it for the whole run. This sees it, and it sees it the instant the curve
   * begins. What it is FOR is the head: a body going somewhere new looks
   * there before it gets there.
   */
  lead: number
  /**
   * THE SKID (ADR 0108): seconds since this body last pulled up hard from
   * speed, and how hard — 0..1 across a jog's stop to a full sprint's. A
   * stop is a REACTION and rides its own envelope like a landing does; the
   * rig fires the clock off the felt deceleration and content states the
   * pose. `skidT` starts large, so "never stopped" is past any window.
   */
  skidT: number
  skidSev: number
  /** Which foot the gait had out front at the plant: +1 the left, −1 the right. */
  skidDir: number
  /**
   * THE PIVOT (ADR 0108): seconds since the travel heading last swung hard
   * off the root path at speed, how hard (0..1 across a cut to a full
   * reversal), and which way (+1 left, −1 right, the sign of `lead` at the
   * moment it fired). A turn taken at a sprint is a plant and a push, not a
   * lean, and it happens once — so it is a clock and not a weight.
   */
  pivotT: number
  pivotSev: number
  pivotDir: number
}

export interface PoseClipSource {
  /**
   * Metres of ground this entity covers in one full gait cycle, at this point
   * in the walk→run blend.
   *
   * This is the phase↔distance lock and the whole reason feet do not slide:
   * the rig advances phase by `speed·dt·2π / stride`, so declaring the clip's
   * OWN stride makes one cycle of it cover exactly the ground travelled.
   *
   * Takes `runFrac` because a walk clip and a run clip cover different ground
   * per cycle, and content is the only thing that knows which pair this body
   * is blending between. When declared, the rig does no stride lerp of its
   * own — one owner, not two.
   *
   * OPTIONAL, and absent means "my clips do not own locomotion": the rig keeps
   * its procedural stride untouched. The pawn is the case that forced the
   * split — its landing is a REACTION clip, and a reaction must not hijack the
   * distance the gait covers per cycle.
   */
  stride?(id: number, runFrac: number): number
  /** Blend this entity's clip over the already-written procedural targets. */
  apply(t: Record<string, Partial<Euler3>>, c: PoseClipCtx): void
  /**
   * After the wield IK has placed the lead arm.
   *
   * `apply` runs BEFORE the two-bone solve, so a trim on `armR` / `foreArmR`
   * / `handR` is overwritten the moment a weapon is in the hand — which is
   * exactly when you want to dress the hold. This pass is additive on the
   * IK result, empty by default, so the goldens do not move (ADR 0075).
   */
  afterIk?(t: Record<string, Partial<Euler3>>, c: PoseClipCtx): void
  /**
   * The SEAT's lane: called over the posture pose while this body occupies a
   * seat, in place of `apply` (which a seat still sits out — see below).
   *
   * A seat claims the pose. `apply`, the action lane, the overlays, the foot
   * IK and the gait are all switched off while seated, and rightly: the body
   * is pinned to a mount and its velocity is the mount's, so every driver
   * those passes read is describing the vehicle rather than the person. What
   * was left was a STATIC table per posture, and for a truck driver that is
   * the whole answer — a hand on a wheel does not move.
   *
   * It is not the answer for a machine the rider DRIVES WITH THEIR BODY. A
   * hand-propelled wheelchair is the case that forced this: the push cycle is
   * the vehicle, the arms are the engine, and a still pose over spinning
   * wheels reads as a ghost pushing it. So the seat gets one hook, content
   * owns what happens inside it, and the framework keeps knowing nothing about
   * postures beyond the table it looks the base pose up in.
   *
   * Additive and optional, so nothing existing moves: absent — which is every
   * shipped clip source until one wants it — a seated body is its posture and
   * nothing else, byte for byte as before. `PoseClipCtx.posture` says WHICH
   * seat, so one implementation can serve every mount a character sits in and
   * return early for the ones it has no opinion about.
   */
  seated?(t: Record<string, Partial<Euler3>>, c: PoseClipCtx): void
}

/**
 * Opt this item into the build-tool place palette. Presence alone makes it
 * placeable; the ghost footprint (`size`) and rest height (`lift`) AUTO-DERIVE
 * from the sim parts' bounding box unless overridden here. `params` are the
 * spawn params to place it with (e.g. a crate's size). An empty `{}` means
 * "placeable, everything derived".
 */
export interface PaletteHints {
  label?: string
  size?: V3
  lift?: number
  params?: SpawnParams
}

/**
 * Render-only lamp groups: the client re-tints these parts' instances to
 * `color` while the condition holds (base part color otherwise). Conditions
 * are facts every replica already has: `possessed` (someone holds the driving
 * seat — headlights) or an animFlags bit (holder-known input intent — brake/
 * reverse; each def's script owns its own flag namespace).
 */
export interface LampGroup {
  parts: string[]
  color: number
  when: { possessed?: boolean; flag?: number }
  /**
   * Make this group CAST light, not just glow (see LampBeam). Omit and the
   * group stays a pure lens re-tint — which is all lamps did before, and all
   * a taillight ever needs.
   */
  beam?: LampBeam
}

/**
 * A real light thrown by a lamp group: one spotlight per lamp part, parked at
 * that part and aimed in the BODY frame, alive only while its group's
 * condition holds. Declared beside the lens colour so one statement covers
 * both halves of a working light — the lens brightening and the road lighting
 * up — and both derive from the same replicated facts, so a remote truck's
 * headlights light the road for every viewer with nothing on the wire.
 *
 * Costs a real light in the scene while lit, so this is for the few lamps
 * that genuinely illuminate (headlights, a work lamp), never for indicators.
 * Shadows are deliberately off: a shadow-casting pair per vehicle is a big
 * bill for a beam pool nobody inspects, and the cel material reads a
 * spotlight's falloff perfectly well without one.
 */
export interface LampBeam {
  /** Cone half-angle (rad). Wide enough to pool on the road, not a laser. */
  angle?: number
  /** Reach (m) — the spotlight's distance, where its falloff ends. */
  distance?: number
  intensity?: number
  /**
   * Falloff exponent (three's SpotLight.decay). 2 is physically correct and
   * is the wrong look for a headlight you are supposed to DRIVE by: on an
   * inverse square, the metre in front of the bumper blows out white while
   * 40 m ahead — where you actually need to see — gets a sixteenth as much.
   * Values near 1 spread the same light down the road. Defaults to 2 so a
   * lamp that says nothing behaves the way three does.
   */
  decay?: number
  /** Soft cone edge, 0..1 (three's SpotLight.penumbra). */
  penumbra?: number
  /** Aim in the BODY frame; default straight ahead and slightly down
   *  ([0, −0.18, −1] — a dipped beam, since the nose is −Z). */
  dir?: V3
  /** Nudge from the lamp part's centre, body frame — push the source just
   *  clear of its own lens so the housing isn't lit from inside. */
  offset?: V3
  /**
   * Fraction of the holder's replicated aim pitch (rad per rad) added to the
   * aim, about the part's own X axis. 0 — the default — keeps the beam fixed
   * in the body frame, which is what every VEHICLE wants: the hull points the
   * light. A light a CHARACTER carries is the opposite — their capsule never
   * pitches, so a body-mounted beam cannot follow the eyes at all without
   * this. 1 makes a head-mounted lamp aim exactly where its wearer looks, and
   * the PITCH costs nothing to replicate (`aimPitch` already is). Whether the
   * beam is on at all is a separate question the wire may not answer — see
   * `ANIM_LIGHT` in `@schizo/body`.
   */
  lookPitch?: number
  /** Optional light colour; defaults to the group's lit lens `color`. */
  tint?: number
  /**
   * Cast shadows from this beam. OFF by default — a shadow-casting light is
   * a whole extra depth pass over everything in its cone, which is a lot to
   * pay for a lamp nobody looks past. Worth it for the one light that IS the
   * scene: headlights at night, where the shadows a crowd throws down the
   * road are most of what makes the beam read as a beam.
   */
  shadow?: boolean
  /**
   * Shadow map resolution (default 1024). The depth pass's fill cost scales
   * with this squared, and every instanced pool renders into the map
   * UNCULLED (`frustumCulled = false`), so it is the one per-beam cost knob
   * that doesn't touch the look's structure — only its edge. A hand torch
   * reads BETTER at 512: the silhouette softens into a bigger, blurrier
   * blob, which is the spook, for a quarter of the 1024 fill.
   */
  mapSize?: number
  /**
   * Shadow-camera NEAR plane (m). Defaults to 0.5, which is a vehicle's
   * number: nothing a headlight is meant to shadow is ever within half a
   * metre of the lens, and the tighter depth range is worth the precision.
   *
   * **A beam a CHARACTER carries needs this small, and the failure it
   * prevents is the one that reads as "the light is coming from the wrong
   * way".** Geometry nearer than the near plane is clipped out of the shadow
   * map entirely — so it cannot occlude — and a hand torch's own wielder is
   * exactly that geometry: the hand at ~0.2 m, the forearm, the hip the lamp
   * sits beside. At 0.5 the beam passed straight THROUGH the arm holding it
   * and lit the body behind, which is not a subtle artifact once a
   * third-person camera can see it. Small enough to take in the hand is the
   * whole requirement; it costs depth precision at the far end of the throw,
   * which is why it is a per-beam choice and not a new default.
   */
  shadowNear?: number
}

/**
 * Render-only derived spinners: the client re-poses `part`'s instance by an
 * extra rotation about `axis` (part-LOCAL, before geomRot) of ratio × the
 * live steering angle, measured from the replicated rotations of `hub` (a
 * steered hub part) vs `part`'s own body. Remote vehicles' steering wheels
 * turn for free; nothing rides the wire.
 */
export interface SpinPose {
  part: string
  hub: string
  axis: V3
  ratio: number
}

/**
 * Render-only wheel truing: rebuild each wheel's DRAWN rotation as
 * base ∘ steerYaw(ref vs base) ∘ spin(wheel vs ref), discarding the off-axis
 * flex the joint chain accumulates under load. The sim is untouched — physics
 * keeps its flex; only the instances are re-posed. `extras` are cosmetic
 * bodies welded to the wheel (rim, hub cap) that must be re-posed with it.
 */
export interface WheelPose {
  wheel: string
  ref: string
  base: string
  extras?: string[]
}

/**
 * GLB model skin: the sim stays prim colliders (the server never loads
 * assets); this drapes a loaded model over the replicated parts. Nodes pose
 * with the exact shared interpolation the prim pools use (sampleBodyPose +
 * the spin/steer render override), anchored in the part's BODY frame
 * PRE-geomRot — author mapped nodes around their own origin, matching the
 * part origin. Until the asset resolves, prims draw (the fallback IS the
 * prim look); mapped parts' prims hide once bound. v1: scene-graph clones
 * per entity (no instancing); lamps/wheelPose don't retarget GLB nodes.
 */
export interface ModelSkin {
  /** Asset URL — in a world, `import truckUrl from './truck.glb'`. Either
   *  this or `make`. */
  src?: string
  /**
   * A PROCEDURAL skin (ADR 0094): build the scene from the spawn params
   * instead of loading it — a tree grown from a seed, a rock cragged from
   * one. Returns the same shape a GLB load does (`{ scene, animations? }`);
   * typed loose so this module stays three-free. Called once per entity at
   * bind; share geometry across calls yourself (a cache by archetype) and
   * hand back fresh meshes, because the binder clones what it is given.
   */
  make?: (params: SpawnParams) => unknown
  /** GLB node name → part name. Named nodes are detached to ride their
   *  parts; the remaining scene rides `root` (default: the def's first
   *  part). */
  nodeMap?: Record<string, string>
  /** Part the un-mapped scene remainder rides (default: first part). */
  root?: string
  /** Parts whose prim instances hide once the model binds. Default: the
   *  parts referenced by nodeMap + root. 'all' hides every part. */
  hideParts?: string[] | 'all'
  /** Visual-only fit: uniform scale / body-frame offset+rotation applied to
   *  every bound node group. */
  scale?: number
  offset?: V3
  rot?: Q4
  /** Snap named GLB bones onto the sim sockets: `grip` → wieldable.grip,
   *  muzzle BONE axis → body −Z (not the handle-to-slide diagonal). Roll
   *  puts the grip bone's +Y toward sights-up (+Y). Author offset/rot still
   *  win if set. */
  align?: { grip: string; muzzle: string }
  /** Play a named GLB clip when `animAction` matches. Same one-shot lane
   *  audio already uses (`onAction`). LoopOnce; a repeat seq restarts. */
  clips?: { name: string; onAction: number }[]
}

/** Derived state handed to a loop emitter's `drive` each frame — facts
 *  every replica already has (the audio-as-derived-state rule: sounds are a
 *  pure function of replicated state, zero bandwidth, cannot desync). */
export interface AudioDriveState {
  /** Emitting part's horizontal speed (m/s), from the replicated stream. */
  speed: number
  possessed: boolean
  animFlags: number
  animState: number
  /** Max slip (m/s) over the emitter's declared `wheels` (0 if none) — derived
   *  from vehicleSlip, for a tire-screech loop gain. */
  maxWheelSlip: number
  /**
   * Wearer's replicated anim lanes, or null when unworn. Same fact the
   * jetpack's flame already reads (`EmitterDriveState.worn`, ADR 0077) — a
   * pack has no script, so thrust sound is a fact about the pawn.
   */
  worn: { animState: number; animFlags: number } | null
}

/**
 * One sound on an entity (ViewDef.audio, keyed by a local name). Files live
 * IN the entity's folder and are imported by its view.ts (`?url`) — the sim
 * manifest never sees them. Loops drive gain/rate from derived state;
 * one-shots fire on anim-intent edges (a flag bit rising, an action seq
 * bump) — the same lanes the rig reads. Collision impacts are deferred
 * (they need a per-replica engine impact-event API).
 */
export interface AudioEmitter {
  src: string
  /**
   * Alternate takes for ONE-SHOTS (ADR 0068): each fire picks a different
   * buffer from [src, ...alts] — never the same one twice in a row — so a
   * horde of swipes (or a magazine of shots) stops sounding like one file
   * on a key. Loops ignore this.
   */
  alts?: string[]
  /**
   * ± fraction of playback-rate randomization per one-shot (0.06 ≈ ±one
   * semitone). The cheapest variation there is — it helps even a single
   * placeholder file — and it is render-side randomness, nothing streamed.
   */
  rateJitter?: number
  /** Part the sound emits from (default: the def's first part). */
  part?: string
  volume?: number
  /** Positional rolloff reference distance (m, default 4). */
  refDistance?: number
  /** LOOP: called each frame; gain 0 idles the loop. */
  drive?: (s: AudioDriveState) => { gain: number; rate?: number }
  /** Wheels whose max slip feeds `s.maxWheelSlip` (a tire-screech loop). */
  wheels?: string[]
  /** ONE-SHOT: play when this animFlags bit RISES. */
  onFlag?: number
  /** ONE-SHOT: play when AnimAction fires with this value (seq bump). An
   *  array matches any of its values — e.g. the 24-id flinch block (combat
   *) plays one hurt sound whatever the direction/zone. */
  onAction?: number | number[]
}

/** Derived state handed to a continuous emitter's `drive` each frame — the
 *  smoke/dust analogue of AudioDriveState, all replica-derived (no wire data).
 *  `wheelSlip` is per named wheel (empty for hull-anchored emitters like the
 *  exhaust); a wheel emitter's `drive(s, wheel)` reads `s.wheelSlip[wheel]`. */
export interface EmitterDriveState {
  /**
   * The facts of the thing WEARING this entity, or null when nothing is.
   *
   * A worn item has no motion, no throttle and no anim intent of its own — the
   * jetpack is a box with no script, and whether it is firing is a fact about
   * the pawn's legs. Without this an emitter on gear could only read its own
   * (permanently idle) lanes, and the only way to draw a thruster would be to
   * give every wearable a script whose one job is to copy its wearer.
   *
   * Only the replicated anim lanes, deliberately: they are what a worn thing
   * can honestly ask about its host, and they are already on every replica, so
   * a remote player's pack lights up for free.
   */
  worn: { animState: number; animFlags: number } | null
  speed: number
  forwardSpeed: number
  /** Δ forwardSpeed / dt — accelerating (engine load) is +, a lift/brake is −.
   *  Exhaust density keys off this; a backfire fires on a hard negative. */
  forwardAccel: number
  possessed: boolean
  animFlags: number
  animState: number
  /** Per named wheel: instantaneous slip (m/s) — immediate onset. */
  wheelSlip: Record<string, number>
  /** Per named wheel: tire HEAT 0..1 (builds with slip, lingers after) — the
   *  premium driver for smoke thickness. */
  wheelHeat: Record<string, number>
}

/**
 * One continuous particle emitter (ViewDef.emitters, keyed by a local name).
 * Soft billboard sprites (THREE.Points is 1px on WebGPU), emitted over time at
 * a rate scaled by a derived 0..1 `drive` intensity, then buoyant + growing +
 * fading over `life`. Render-only, a pure function of replicated state. The
 * anchor is a part+offset OR a set of `wheels` whose ground-contact points
 * emit, each driven by that wheel's slip.
 *
 * It was `VehicleEmitter` while exhaust smoke and tire dust were the only
 * things using it. `jet` + `emissive` + `ramp` make it a FIRE emitter too (the
 * jetpack's thrusters, ADR 0077), and a type named for one of its callers is a
 * type that gets copied rather than reused. The vehicle-shaped fields (`wheels`,
 * `surfaceColors`, the wheel drive argument) stay: they are a real anchoring
 * MODE, not a category.
 */
export interface ParticleEmitter {
  /** Hull anchor part (default: first part). Ignored when `wheels` is set. */
  part?: string
  /** Emit offset in the anchor part's body frame — or, with `bone`, in that
   *  drawn bone's frame. */
  offset?: V3
  /**
   * Emit at a DRAWN RIG BONE instead of at a physics body.
   *
   * The sim body is often not where the thing you can see is. A worn item is
   * the sharp case: its body is pinned to the wearer's rigid CAPSULE while the
   * rig draws it on the wearer's chest BONE, and those are tens of centimetres
   * apart — enough that a jetpack's flame visibly detached from the jetpack.
   * The same gap exists on anything with a static skin, where the collider is a
   * proxy and the silhouette is bones (every weapon in this game).
   *
   * Named rather than indexed so it reads as the thing it is (`nozzleL`), and
   * falls back to the body anchor when the rig has no instance yet or the bone
   * is unknown — a first frame, a body too far to pose, a def without a rig.
   */
  bone?: string
  /** Emit at each of these wheels' ground contacts instead of part+offset;
   *  `drive(s, wheel)` is called per wheel with that wheel's slip. */
  wheels?: string[]
  /** Particles/sec per source at intensity 1. */
  rate: number
  /** CONTINUOUS emission: 0..1 intensity this frame (like AudioEmitter.drive's
   *  gain). Omit for a burst-only emitter (e.g. a backfire). */
  drive?: (s: EmitterDriveState, wheel?: string) => number
  /** ONE-SHOT burst: fires `burstCount` particles on the RISING edge of this
   *  predicate (edge-detected + debounced) — e.g. a backfire on throttle-lift. */
  burst?: (s: EmitterDriveState, wheel?: string) => boolean
  /** Particles per burst (default 8). */
  burstCount?: number
  /** Sprite tint (a soft, cel-consistent colour) — the fallback when
   *  `surfaceColors` doesn't cover the wheel's surface, and the base a `ramp`
   *  replaces. */
  color: number
  /**
   * COLOUR OVER LIFE — the difference between smoke and FIRE.
   *
   * Stops sampled evenly across `0..life` and lerped in RGB. Fire's tell is a
   * TEMPERATURE GRADIENT along one plume, which is why it is a ramp and not a
   * second emitter: two emitters are two clouds and they drift apart.
   *
   * **With `emissive`, only the first stop or two may exceed the bloom
   * threshold.** The colour is scaled by an HDR multiplier so the core glows,
   * and a ramp authored bright throughout puts every channel over it — which
   * is white, at every age, with the gradient invisible underneath. That
   * shipped once (ADR 0080); `site/test/flame-ramps.test.ts` now pins it for
   * this game's ramps.
   *
   * RGB rather than a perceptual space is a real choice: a blackbody ramp
   * hugs the warm edge of the gamut where the two barely differ, and RGB keeps
   * this a per-particle multiply on the frame path. A ramp that crosses the
   * colour wheel WILL band — fire does not cross it.
   *
   * `ramp` beats `color`; a per-surface `surfaceColors` tint beats both (a
   * wheel's dust never wants a flame ramp).
   */
  ramp?: number[]
  /**
   * Per-surface dust tint (option C): maps a `PartDef.surface` tag to the
   * sprite colour over that ground — grey burnout smoke on 'tarmac', tan dust
   * on 'dirt'/'sand'. Presence makes it an ALLOW-LIST: a wheel over an
   * untagged or unlisted surface emits NOTHING (e.g. no dust over water). Only
   * meaningful for `wheels` emitters (the surface rides the wheel down-probe).
   */
  surfaceColors?: Record<string, number>
  /**
   * Depth-soft particles: use a SpriteNodeMaterial that fades the sprite as it
   * nears the opaque scene behind it (WebGPU depth), removing the hard billboard
   * intersection seam where smoke cuts through the ground/truck. Costs a depth
   * sample per fragment; default false (plain alpha sprite).
   */
  soft?: boolean
  /** Sprite scale [spawn, end-of-life] — grows as it fades. */
  size: [number, number]
  /** Particle lifetime (s). */
  life: number
  /** Upward acceleration (m/s²): smoke rises, dust ~0. */
  buoyancy?: number
  /** Peak opacity, faded to 0 over life. Default 0.5. */
  opacity?: number
  /** Initial random velocity spread (m/s). Default 0.3. */
  spread?: number
  /** Directional launch velocity (m/s) in the anchor part's BODY frame,
   *  rotated to world at spawn — so particles eject along an axis (an afterfire
   *  jetting BACK out the tailpipe) instead of only scattering by `spread`.
   *  Added on top of `spread`. Wheel emitters use the hull frame. Default none. */
  jet?: V3
  /** Additive HDR sprites (colour ×~2.6) so they BLOOM — a backfire flash.
   *  Default false (soft alpha smoke). */
  emissive?: boolean
  /** Per-sprite random rotation + this spin rate (rad/s) — smoke variety. */
  spin?: number
  /** Random ± fraction on spawn size (0..1) — breaks up uniform billboards. */
  sizeJitter?: number
  /** Sideways turbulence sway (m/s) over life — curling smoke. */
  turbulence?: number
  /**
   * 0..1 of the EMITTER's own world velocity handed to each particle at birth.
   *
   * Without it a plume beads: particles are born at rest in world space, so a
   * moving emitter leaves each one exactly where it was made and the gap
   * between them is `speed / rate` — visibly separated dots at any real pace.
   * Exhaust genuinely does leave the nozzle carrying the vehicle's motion, so
   * this is physical rather than a cheat.
   *
   * Short of 1 for a flame: the gas decouples almost at once, and full
   * inheritance makes the plume ride along as a rigid attachment.
   */
  inherit?: number
  /**
   * The sprite's SHAPE.
   *
   * `puff` — the soft radial disc, from a texture. Smoke, dust, a bullet
   * spall: things that genuinely are round.
   *
   * `flame` — a per-fragment TEARDROP on a node material, no texture at all
   * (ADR 0080). A disc is the wrong silhouette for fire at any density, and it
   * is what makes a plume read as a row of circles however tightly they are
   * packed. Pair it with `stretch`, which turns the quad to lie along the
   * particle's own motion: together they draw a tongue instead of a dot.
   *
   * Default `puff`.
   */
  texture?: 'puff' | 'flame'
  /**
   * Stretch each sprite along its own SCREEN-SPACE velocity, by this many
   * multiples of its size at full pace (0 = round, the default).
   *
   * The classic fix for "the particles look like circles", and it is about
   * motion rather than shape: a fast particle IS elongated — it covers ground
   * during the frame you are looking at it — and drawing it round is the tell.
   * It also helps close the gaps between neighbours, since a stretched sprite
   * reaches its neighbour's birthplace.
   *
   * KEEP IT MILD. Past about 1 a tapered sprite reads as a repeated DART, and
   * a recognisable repeated shape gives a particle system away faster than a
   * round blob does — which is the opposite of the point.
   *
   * Costs one view-space transform per live particle per frame, so it is
   * opt-in: the horde's dust and smoke do not pay for the jetpack's flame.
   */
  stretch?: number
  /**
   * CAST LIGHT while this emitter burns — the difference between fire and a
   * decal of fire.
   *
   * A single `PointLight` at the emitter's anchor, built ONCE and dimmed
   * ([ADR 0011](../../../docs/decisions/0011-a-light-is-built-once-and-dimmed.md)),
   * never per particle. Its intensity follows the same 0..1 `drive` the
   * emission does — including `flicker` — so the ground under a thruster
   * pulses with the flame instead of sitting under a constant lamp.
   *
   * A POINT light, deliberately: `content/world/volumetric.view.ts` raymarches
   * every SPOT in the scene, so a directional flame light would put a
   * per-frame volumetric cost on a thing that can be on for a whole flight.
   */
  light?: { color: number; range: number; intensity: number }
  /**
   * 0..1 — how much the flame gutters. Modulates emission rate AND the light
   * together, off a smooth per-emitter noise, so the plume and the pool of
   * light it throws breathe as one thing.
   *
   * A constant `drive` is the loudest tell that fire is a particle system: real
   * flame is never steady, and the eye reads steadiness as "decal" long before
   * it can say why. Render-only, so it may use a wall clock and `Math` freely.
   */
  flicker?: number
}

/**
 * Ground skid marks laid by a vehicle's wheels (ViewDef.skid) — dark, soft,
 * world-space decal segments dropped where a wheel slips + is grounded, fading
 * over `life`. Render-only, derived from wheel slip (vehicleSlip).
 */
export interface SkidMark {
  /** Wheels that lay marks (the same names as wheelPose). */
  wheels: string[]
  /** Slip speed (m/s) at which a wheel starts marking. Default 5. */
  slipThreshold?: number
  /** Tire-HEAT gate (0..1): a wheel lays no mark until its heat (built by
   *  SUSTAINED slip, not a momentary chirp) crosses this — so a quick flick
   *  scuffs nothing and only a genuine lockup / burnout / hard drift leaves
   *  rubber (GTA-sparing). The mark then darkens with heat. Default 0.1. */
  heatGate?: number
  /** Minimum HULL speed (m/s) to lay a mark — so pulling away from a stop
   *  (launch wheelspin spikes slip while barely moving) leaves no rubber; marks
   *  need real pace, like a drift. Default 0 (no speed gate). */
  minSpeed?: number
  /** Mark colour (dark) — used when `surfaces` is absent, or as the fallback
   *  tint. Default 0x1a1512. */
  color?: number
  /**
   * Per-surface mark policy (option C): maps a `PartDef.surface` tag to the
   * rubber-scuff tint on that ground (rubber-dark on 'tarmac', browner on
   * 'dirt', pale on 'sand', …). Presence makes it an ALLOW-LIST: only its
   * surfaces mark, so a wheel over an untagged or unlisted surface (water, a
   * crate) lays nothing. Absent → mark every grounded surface with `color`.
   * The surface comes from the per-wheel down-probe (RaycastHit.surface).
   */
  surfaces?: Record<string, number>
  /** Mark width (m) ≈ tyre width. Default 0.34. */
  width?: number
  /** Seconds to fade out. Default 6. */
  life?: number
  /** Hard cap on live marks for this vehicle (ring buffer). Default 256. */
  cap?: number
}

/**
 * A body dissolving out, decided by the thing itself.
 *
 * Return `null` for "solid" (the overwhelmingly common answer, and the cheap
 * one — the renderer writes nothing), a single number for a whole-entity
 * fade, or a map of BONE NAME → 0..1 for parts that go at different times.
 * Bones the map omits are solid.
 *
 * It runs on every replica, once per frame, and takes the entity so it can
 * read REPLICATED state — which is the whole discipline: a fade derived from
 * a counter every client already has costs nothing on the wire and cannot
 * disagree between them. Render code, so `Math.*` is fine here; do not write
 * to the entity.
 *
 * The escape-hatch shape is deliberate and matches `pose: 'custom'`. WHICH
 * bones fade and WHEN is a fact about a particular creature — a severed arm
 * runs its own clock, ahead of the corpse it came off — and a declarative
 * spec general enough to say that would be a small language nobody asked for.
 */
/**
 * What THIS weapon's shot looks and feels like — per-def numbers for the
 * pooled shot FX, the camera, and the pad (see ViewDef.shot).
 *
 * Before this, every layer of the shot chord was one hardcoded constant in
 * createApp: the .50AE flashed, kicked and buzzed exactly like the carbine,
 * and giving either its own read meant editing the framework. Now the weapon
 * declares numbers and the framework renders them — the same shape as
 * `audio`/`lamps`/`emitters`. Every field is optional; an absent field (or an
 * absent block) keeps the framework default, which is the pre-seam behavior.
 */
export interface ShotSpec {
  /** Muzzle flash: scale on the shared flash mesh (1 = the default pistol
   *  flash) and its tint (default the shared warm 0xffd992). Kept SHORT by
   *  the framework on purpose — a flash that lingers makes a gun feel slow. */
  flash?: { size?: number; tint?: number }
  /**
   * Draw the flash, the tracer and the muzzle smoke at all (default true).
   *
   * `false` is what lets a weapon that is NOT a gun reuse everything else on
   * this record. The whole hit chord — the impact burst, the flesh bleed, the
   * hitmarker, the kill confirm, the camera punch — is keyed off the weapon's
   * generic shot state (`WeaponStateView`), so an axe that records its hit gets
   * all of it for free. What it must not also get is a bullet streak leaving
   * its haft and a muzzle flash on its blade.
   *
   * Named for the tracer because that is the loudest of the three; it gates the
   * flash and the smoke wisp with it, since no weapon wants one without the
   * others (ADR 0074).
   */
  tracer?: boolean
  /**
   * Muzzle light: a real pooled point light for the flash's life, so the shot
   * lights the wall beside it — which sells the bang more than the sprite
   * does. Absent/0 intensity = no light (the default; a real light is a real
   * cost, so a weapon asks for it).
   */
  light?: { intensity?: number; range?: number }
  /**
   * The camera's involuntary share of the shot, HOLDER-ONLY. `pitch`/`yaw`
   * write the real look accumulator — recoil the player fights back down, so
   * it stays permanent by design (`yaw` is the half-range of a random jitter).
   * `fov` is degrees of punch that decays on the juice spring — the
   * involuntary flinch, which never moves the crosshair (aim is
   * orientation-based).
   *
   * `pattern` replaces the pitch+jitter pair with a LEARNABLE per-burst
   * sequence: `[pitch, yaw]` rad per consecutive shot, clamped at the last
   * entry, index reset after a pause (Counter-Strike's lesson). It lives on
   * the CAMERA on purpose — the bullets stay on the crosshair and the
   * pattern is what the player's hand learns to counter; a sim-side pattern
   * would make the crosshair lie, which is the same reason ADR 0019 refused
   * bullet magnetism.
   */
  kick?: { pitch?: number; yaw?: number; fov?: number; pattern?: ReadonlyArray<readonly [number, number]> }
  /** Haptics for this weapon's shot (see rumble.ts SHOT for the default —
   *  bright, not heavy). */
  rumble?: { strong?: number; weak?: number; ms?: number }
  /** Ejected brass per shot (render/impacts.ts). Absent = none — a weapon
   *  asks for its own litter; `size` scales the shared brass box (a rifle
   *  case is longer than a pistol's). */
  casing?: { size?: number }
  /** Bullet-hole decal scale (default 1). Holes are laid for every gun on
   *  `still` surface hits — permanence is the world's response, like the
   *  impact puff — so this only tunes how big a calibre reads. */
  hole?: { size?: number }
  /**
   * Shooter-side confirm sounds, played FLAT on the listener (not positional
   * — this is for the shooter's ear, not the world): `src` on a flesh hit,
   * `killSrc` (falling back to `src`) on the kill confirm. The audio half of
   * the hitmarker/kill chord — the deliberate hitstop substitute.
   */
  confirm?: { src?: string; volume?: number; killSrc?: string; killVolume?: number }
}

// ---------------------------------------------------------------------------
// Speed lines (ADR 0115) — the drawn stroke a fast body leaves behind
// ---------------------------------------------------------------------------

/**
 * How a stroke's HALF-WIDTH runs from its tail (u = 0) to its head (u = 1).
 *
 * A constant-width line reads as wire, every time. What separates ink from
 * wire is that the width is a curve, and which curve says what kind of mark it
 * is — so this is a named vocabulary rather than a number, and the names are
 * the four an inker would recognise.
 */
export type StrokeTaper =
  /** Hairline tail swelling to a blunt head — a thing that went THAT way. */
  | 'comet'
  /** Hairline at both ends, fat in the middle: a brush laid down and lifted.
   *  The calligraphic mark, and the right one for a limb's arc. */
  | 'brush'
  /** Fat tail narrowing to a point — the head is where the ink ran out. Reads
   *  as ACCELERATION, because the mark is thickest where the motion began. */
  | 'wedge'
  /** Nearly even, barely tapered at the tips. For the thin background ryūsen
   *  that must not compete with the body. */
  | 'hair'

/**
 * A stroke's ink: what colour, how opaque, and how it dies.
 *
 * TWO STOPS, not one, and this is the field that makes the effect read as
 * DRAWN rather than as a particle. A single-colour line is at the mercy of
 * whatever is behind it — white ink vanishes against a noon sky and black ink
 * vanishes in a night alley. A cel inker's answer is a line with two values: a
 * bright core inside a darker rim. That pair survives any background, because
 * whichever half loses contrast, the other half has it.
 */
export interface StrokeInk {
  /** The core, as sRGB hex. Kept UNDER the bloom threshold on purpose — a
   *  stroke that blooms stops being ink and becomes a laser (the lesson
   *  `content/fx/flame.view.ts` pays for at length). */
  color: number
  /** The rim around it. Darker than `color` in a bright scene, and it is the
   *  half doing the work when the background is pale. */
  rim: number
  /**
   * The FLOOR on how much of the half-width the core keeps, 0..1.
   *
   * Not the core's size — the rim is a constant pen width in PIXELS (one
   * inker's outline, whatever the mark), so the core is normally whatever is
   * left over. This is what stops a mark that has shrunk to the width of that
   * outline from becoming all rim: at 0.7 the core never drops below seven
   * tenths of the stroke, which is what a thin BACKGROUND line wants, and at
   * 0.5 a bold mark gets the full pen width of rim on each side.
   */
  core?: number
  /** Peak opacity. */
  alpha: number
  /**
   * How many discrete levels the fade steps down through — THE most important
   * number in this file, and the reason the effect reads as animation instead
   * of as a shader.
   *
   * Hand-drawn speed lines are redrawn on every cel, so they do not fade: they
   * are there, then they are fainter, then they are gone, and they jitter in
   * between. A smoothly-interpolated alpha ramp is the single loudest tell
   * that a computer drew the mark. 3 is a cel; 1 is a hard cut; 0 is a
   * continuous fade, which is available and is the wrong answer.
   */
  steps?: number
  /**
   * How much of the fade is spent ERASING from the tail forward, 0..1.
   *
   * At 0 the whole stroke dims together. At 1 the ink is consumed from the
   * tail toward the head as it dies, so the mark retracts to where the limb
   * went rather than dissolving in place. Retraction reads as the eye catching
   * up with the motion, which is what a smear is FOR.
   */
  erase?: number
}

/**
 * THE LIMB STROKES (動線 dōsen) — a drawn bone leaves a trace of the arc it
 * just swept.
 *
 * This is the family that shows the ANIMATION. It is gated on the bone's speed
 * IN THE BODY'S OWN FRAME, so it fires when the limb is working and stays
 * silent when the whole body is merely travelling fast in a fixed pose — which
 * is the wake's job, one interface down.
 */
export interface LimbStrokes {
  /** Which DRAWN bones trail. Four is a lot; two hands is usually enough, and
   *  every extra bone is another mark competing for the same silhouette. */
  bones: string[]
  /** m/s (body-relative) the bone must exceed before it draws at all. */
  gate: number
  /** …and where it draws at full width and opacity. */
  full: number
  /** Seconds of the bone's own past one stroke traces. Longer than about a
   *  fifth of a second and the arc stops being a gesture and becomes a hoop. */
  span: number
  /**
   * How much of the BODY's own travel the stroke keeps, 0..1.
   *
   * The knob nobody expects and everybody needs. At 1 the stroke is the bone's
   * raw world path, so a sprint turns every limb into the same horizontal
   * streak and the animation disappears into the travel. At 0 the arc is
   * lifted off the travel entirely and drawn where the body is now — pure
   * gesture, but pinned to the character and reading as decoration. The truth
   * is in between: enough travel to say "moving", enough arc to say "moving
   * LIKE THIS".
   */
  travel: number
  /**
   * Metres the head is held OFF the bone. Positive holds it back, negative
   * lets it lead past.
   *
   * An inker's rule: a motion line does not touch the thing it belongs to. The
   * gap is the air the limb displaced, and without it the mark welds to the
   * hand and reads as a growth.
   */
  gap: number
  /** Half-width (m) at the taper's fat point, at `full`. */
  width: number
  /** Seconds a stroke lives. */
  life: number
  taper?: StrokeTaper
  /** Overrides on the spec's shared ink. */
  ink?: Partial<StrokeInk>
}

/**
 * THE WAKE (流線 ryūsen) — the air a whole body displaces.
 *
 * Straight, thin, behind, and OFF the body: the background device, drawn in
 * the plate rather than on the character. Gated on the body's own speed, so it
 * is the family that answers "running" and "falling" while the limbs answer
 * "running LIKE THIS".
 */
export interface WakeStrokes {
  /** m/s the body must exceed. */
  gate: number
  /** …and where the wake is at full strength. */
  full: number
  /** Strokes per emission step at `full`, rounded up by the gain. Small. A
   *  wake of twenty lines is weather, not speed. */
  count: number
  /** Metres off the body's travel axis the strokes are scattered. Should
   *  clear the silhouette — a stroke drawn THROUGH the body reads as a scar. */
  spread: number
  /** Metres long at `full`. */
  length: number
  width: number
  life: number
  /**
   * How much the wake SPIKES on acceleration, as a multiplier on the gain at
   * full surge. 0 turns it off.
   *
   * The correction that separates a wake from wallpaper. The eye reads CHANGE
   * of speed, not speed — a constant sprint at a constant line density stops
   * being information within about a second, and the player's brain filters it
   * out exactly the way it filters out a hum. Hanging extra marks on the
   * acceleration puts them where the read is: the moment of hitting the
   * sprint, the moment the ground drops away. Around 1 doubles the wake on a
   * hard launch and leaves the cruise alone.
   */
  surge?: number
  taper?: StrokeTaper
  ink?: Partial<StrokeInk>
}

/**
 * A BURST (集中線 shūchūsen) — the punctuation at one moment.
 *
 * Radial, very short-lived, and fired on an EDGE rather than held. The one
 * family that must never be continuous: a burst that lingers is a starburst
 * decal stuck to the character.
 */
export interface BurstStrokes {
  count: number
  /** Metres from the body's centre the strokes START — the hole in the middle
   *  of a focus-line spray, which is what the character sits in. */
  inner: number
  length: number
  width: number
  life: number
  /**
   * 0 sprays radially in the SCREEN plane (the manga focus line, which reads
   * the same from any camera); 1 sprays along the body's travel axis (a
   * take-off, which has a direction and should show it). In between mixes.
   */
  along?: number
  taper?: StrokeTaper
  ink?: Partial<StrokeInk>
}

/**
 * The moments a burst may be hung on — every one an EDGE the rig already
 * knows, so nothing new is derived and nothing rides the wire.
 *
 * There is deliberately no `swing`. A melee stroke needs no special case: the
 * hand holding the axe is moving fast in the body's frame, so `limbs` already
 * draws it, and a second device on the same instant would double the mark.
 */
export type StrokeMoment =
  /** The frame the feet leave — the wind-up state ending (ADR 0083). */
  | 'takeoff'
  /** The frame they arrive, scaled by how hard. */
  | 'land'
  /** Pulling up from a sprint (ADR 0108). */
  | 'skid'
  /** Cutting hard at speed (ADR 0108). */
  | 'pivot'
  /** Leaving a wall — a run along one or up one (ADR 0109). */
  | 'wall'

/**
 * SPEED LINES (ADR 0115) — the drawn marks a fast body leaves, as data.
 *
 * Declared per def, beside `lamps` and `emitters` and for the same reason: the
 * mechanism is the framework's and every number that decides what it LOOKS
 * like is content's. A def with no block draws nothing, which is the default
 * for everything in the world that is not the player.
 */
export interface SpeedLinesSpec {
  /** The ink all three families inherit and may override in part. */
  ink: StrokeInk
  /**
   * Hz a stroke may be BORN at — the cel step, and the second-most important
   * number here after `ink.steps`.
   *
   * Every family on a body steps TOGETHER, which is not an economy: a hand-
   * drawn frame carries all of its marks at once, and independent emitters
   * per limb read as four unrelated effects sharing a character. 10–14 is the
   * band that reads as drawn; at 30 the marks stop being marks and become a
   * ribbon.
   */
  rate?: number
  limbs?: LimbStrokes
  wake?: WakeStrokes
  /** Punctuation, keyed by the moment it fires on. */
  bursts?: Partial<Record<StrokeMoment, BurstStrokes>>
  /**
   * An `AnimFlags` mask that silences every family while any of its bits are
   * set on the body.
   *
   * Because the times NOT to draw are as much of the design as the times to.
   * A stylisation is an interruption, and the moment a player is reading the
   * screen rather than moving through it — down the sights, lining up a shot —
   * is the moment marks flying off their own hands stop being expression and
   * start being clutter. The mask is content's to name; the mechanism never
   * learns which bit means what.
   */
  quiet?: number
  /** Metres from the camera past which this body draws none. A stroke two
   *  hundred metres away is one bright pixel of noise. */
  range?: number
}

export type FadeDriver = (ent: unknown) => number | Record<string, number> | null

export interface ViewDef {
  /** Render-only prim-bone skeleton (procedural animation). */
  rig?: RigDef
  /** Dissolve this entity's drawn bones out. See {@link FadeDriver}. */
  fade?: FadeDriver
  /** VRM avatar draped over the POSED rig (requires `rig`): the humanoid
   *  retargets the rig's bone worlds every frame, so the same profile
   *  animates prim characters and avatars. Shape defined by the client's
   *  AvatarSkin (render module) — kept loose here so this module stays
   *  three-free. */
  avatar?: { src: string; boneMap?: Record<string, string>; scale?: number; faceYaw?: number; hipFit?: number }
  /** GLB model skin draped over the physics parts (see ModelSkin). */
  model?: ModelSkin
  /** Place-tool palette opt-in + ghost metadata. */
  paletteHints?: PaletteHints
  /** Condition-tinted part instances (headlights, brake lights). */
  lamps?: LampGroup[]
  /** Steering-derived extra rotations (dashboard wheel). */
  spin?: SpinPose[]
  /** Drawn-wheel truing against the hull. */
  wheelPose?: WheelPose[]
  /** Colocated positional sound emitters (see AudioEmitter). */
  audio?: Record<string, AudioEmitter>
  /** What this weapon's shot looks and feels like (see ShotSpec). Only read
   *  for defs with `wieldable`; absent = the framework defaults. */
  shot?: ShotSpec
  /** Continuous particle emitters — exhaust smoke, tire dust (see ParticleEmitter). */
  emitters?: Record<string, ParticleEmitter>
  /** Ground skid marks laid by slipping wheels (see SkidMark). */
  skid?: SkidMark
  /** The drawn marks this body leaves when it moves fast (see SpeedLinesSpec,
   *  ADR 0115). Absent = none, which is every def but the player's. */
  speedLines?: SpeedLinesSpec
  /** Custom material for this def's prim instances (schizo ADR 0016 — the blessed
   *  TSL seam): a factory returning a three Material, typically a TSL node
   *  material. Type kept loose so this module stays three-free; the render
   *  layer narrows it. The def's parts still draw instanced — they get
   *  their own per-def pools — and the factory runs ONCE per def.
   *  Rig-replaced bones keep the stock cel material. */
  material?: () => unknown
  /** Per-PART material overrides (generalizes `material`): part name → factory.
   *  Only the named parts get a custom pool; every other part keeps the def's
   *  `material` (or the stock cel). Parts that share the SAME factory reference
   *  share ONE pool (one draw call) — e.g. all four wheels → one `tireMaterial`.
   *  This is how tyres/rims get their look without repainting the hull. */
  partMaterial?: Record<string, () => unknown>
}

/** All of a world's views, keyed by the matching SimDef's registry name. */
export type Views = Record<string, ViewDef>

