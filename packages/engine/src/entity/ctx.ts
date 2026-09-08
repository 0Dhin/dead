import type { Q4, V3 } from '../math'
import type { Rng } from '../util/rng'
import type { InputFrame } from './input'
import type { AttachSpec, SeatPosture, SpawnParams, WieldSpec } from './def'

/** Opaque, serializable reference to some body in the world (any entity). */
export interface ExternalBodyRef {
  entityId: number
  part: string
}

/**
 * Capability handle to a rigid body. Scripts get these for their own parts
 * and (via raycast/collision) for other entities' parts. Applying forces to
 * a body you don't own is the hook where authority takes happen (M4).
 */
export interface BodyCap {
  ref: ExternalBodyRef
  position(): V3
  rotation(): Q4
  velocity(): V3
  angvel(): V3
  mass(): number
  isDynamic(): boolean
  /** How many parts the body's ENTITY has (1 = a loose prop, carryable). */
  partCount(): number
  /** True if the entity is weld/hinge-jointed to OTHER entities (not loose). */
  jointed(): boolean
  /** The entity's weapon spec, if it is one (def.wieldable). */
  wieldable(): WieldSpec | null
  /** The entity's attach spec, if it can be worn/holstered (def.attach). */
  attach(): AttachSpec | null
  /**
   * True if a DIFFERENT client currently holds authority over this body —
   * i.e. someone else is driving/pinning it (a weapon in another player's
   * hand). Use it to refuse stealing it. Client-relative, like the authority
   * takes themselves: only sound in a possessed (single-owner) script, which
   * runs on exactly one client; never call it from a neutral entity's script.
   */
  heldByOther(): boolean
  /**
   * True if the entity defines `onHit` — it wants sequenced hits (damage)
   * instead of raw shooter-side impulses. A weapon script branches on this:
   * hittable → `ctx.requestHit` (the target's authority reacts), plain
   * dynamic prop → `applyImpulseAt` (physics is the whole story).
   */
  hittable(): boolean
  /**
   * True if the entity defines `onInteract` or has `seats` — E does something
   * with it beyond being picked up.
   *
   * It exists so a pawn can tell "the ray found a door" from "the ray found the
   * floor", which is the whole basis of a forgiving pickup (ADR 0026): the ray
   * keeps first refusal over anything that answers to the key, and only when it
   * comes back with scenery does the pawn look around for the thing you
   * probably meant.
   */
  interactable(): boolean
  /** True if the entity declares `repelPeers` (see EntityDef) — a crowd
   *  body whose script expects to be pushed apart from, and to push apart,
   *  its peers. */
  repelsPeers(): boolean
  /** Conservative bounding radius of this part's prim. */
  boundRadius(): number
  pointToWorld(local: V3): V3
  pointToLocal(world: V3): V3
  velocityAt(worldPoint: V3): V3
  applyImpulse(imp: V3): void
  applyImpulseAt(imp: V3, worldPoint: V3): void
  /**
   * Angular impulse (N·m·s) about the body's centre of mass — the free-body
   * assist muscles can't express: chest-upright righting, a mid-air tuck,
   * spin bleed-off. Same determinism class as applyImpulse: any script may
   * call it; the impulse is part of the deterministic step.
   */
  applyTorqueImpulse(t: V3): void
  setVelocity(v: V3): void
  setAngvel(v: V3): void
  /** Teleport-style placement (pawn facing, script-driven attachments). */
  setPosition(p: V3): void
  setRotation(q: Q4): void
  /**
   * Resize a CAPSULE body to a new total height (tip-to-tip), keeping its
   * radius — the generic "shrinkable body" primitive (a pawn crouching under a
   * ledge, a creature ducking). No-op on non-capsule bodies. Resizes the live
   * Rapier collider and updates the stored geom so queries/render agree; the
   * body's rest height then settles via contact + the script's own gravity, so
   * a shrink drops the body (feet planted) and a grow needs headroom above.
   * Mutates physics — only sound from a possessed (single-writer) script, never
   * a neutral one (its collider would then differ per replica, unhashed).
   */
  setCapsuleHeight(total: number): void
  /**
   * Set this body's collider friction coefficient (all its colliders). The
   * generic "grip varies" primitive — a tyre whose grip a script shapes by
   * surface + slip (a slip-curve traction model), a boot that slides on ice.
   * Mutates the live Rapier collider; it is re-derived every tick from
   * replicated state, so it is NOT snapshotted. Deterministic only if the
   * script sets it from deterministic inputs; and — like the other mutators —
   * only sound from a possessed (single-writer) script, never a neutral one
   * (its collider would then differ per replica, unhashed). */
  setFriction(f: number): void
  /** Multiply angular velocity by f (cheap held-object stabilizer). */
  dampAngular(f: number): void
  /**
   * Replace this body's collision groups: `group` = 16 membership bits,
   * `collidesWith` = 16 filter bits (two colliders interact only if each's
   * membership intersects the other's filter). The regime switch primitive —
   * a doll ghosts the world upright, collides staggering. Mutates the live
   * colliders and is NOT snapshotted (like setFriction): re-derive it every
   * tick from replicated state, and — like the other mutators — only from a
   * single-writer script, never a neutral one.
   */
  setCollisionGroups(group: number, collidesWith: number): void
  /**
   * Toggle the body's motion locks at runtime — the other regime-switch
   * primitive (schizo ADR 0027): a standing doll's pelvis is fully locked (the
   * script pin owns it; the solver must not drag it), a RAGDOLLING one is
   * fully free (the tumble owns it). Same discipline as
   * `setCollisionGroups`: re-derive every tick from replicated state,
   * single-writer scripts only.
   */
  setLockedMotion(rotations: boolean, translations: boolean): void
  wake(): void
  /**
   * Put this body to sleep NOW — the LOD primitive (the inverse of `wake`).
   * A sleeping body costs the solver nothing and keeps its pose, velocity
   * and motor configuration for the wake. The caller owns the consequences:
   * a slept body ignores its motors until something wakes it (an impulse, a
   * teleport-write, an explicit `wake`), so only sleep what a script will
   * deliberately re-drive on wake — the standing doll's hibernate
   * (@schizo/body doll.ts) is the canonical user. Same single-writer
   * discipline as the other regime mutators.
   */
  sleep(): void
}

export interface MotorCap {
  /** Velocity motor (e.g. wheel axles, windmills). factor = damping strength. */
  velocity(target: number, factor?: number): void
  /** Position motor (e.g. steering). */
  targetAngle(target: number, stiffness?: number, damping?: number): void
  /**
   * Full-orientation position motor on a SPHERICAL joint — the muscle
   * primitive (schizo ADR 0026). `target` is the desired rotation of part B
   * relative to part A (a pose-table entry), decomposed to the joint's three
   * angular axes via the rotation vector and driven by the solver's
   * implicit per-axis motors (raw API — the typed wrapper never exposed
   * spherical motors). This build has NO motor max-force: stability comes
   * from the acceleration-based motor model (gains are mass-independent),
   * critical damping, and the joint's own limits. Stiffness 0 relaxes the
   * muscle (an epsilon keeps the motor from becoming an infinite brake —
   * same gotcha as `velocity`). No-op on non-spherical joints.
   */
  trackRotation(target: Q4, stiffness?: number, damping?: number): void
}

export interface RaycastHit {
  ref: ExternalBodyRef
  body: BodyCap
  point: V3
  normal: V3
  distance: number
  /** The struck part's `PartDef.surface` tag ('tarmac' / 'dirt' / …), or
   *  undefined if untagged. Def-static, resolved from the hit body — a
   *  render-side vehicle reads it to key tire marks / dust to the ground
   *  (never hashed, never on the wire; both replicas load the same def). */
  surface?: string
}

/** One body a `nearby` sphere query found — a ref to store and a cap to
 *  read. Deliberately no point/normal: proximity is a set question, not a
 *  surface one (ADR 0008). */
export interface NearbyBody {
  ref: ExternalBodyRef
  body: BodyCap
}

/**
 * One peer the crowd index found: which entity, and where its ROOT body is.
 * No `BodyCap` on purpose — a crowd query's whole job is to be cheap, and the
 * position is the only thing separation has ever wanted.
 *
 * REUSED between calls. The array and the objects in it belong to the world
 * and are refilled by the next `peers()` call, so copy anything you intend to
 * keep. This is the allocation discipline the hot loops need (docs/performance.md):
 * a crowd of 400 asking once per tick would otherwise mint 400 arrays and
 * thousands of objects a second, for numbers that are read and dropped inside
 * the same loop.
 */
export interface PeerBody {
  entityId: number
  x: number
  y: number
  z: number
}

/**
 * A sequenced hit arriving at the target's `onHit` (combat arc). Everything
 * here was baked into the hit op by the attacker's replica; the handler runs
 * where the target's script runs (its authority — or every replica when
 * neutral, identically), so mutating state/physics from it is sound.
 * `amount`/`impulse`/`kind` are world vocabulary the engine never interprets.
 */
export interface HitEvent {
  /** Which of this entity's parts was struck ('' when unknown). */
  part: string
  /** World-space hit point + unit direction the hit traveled. */
  point: V3
  dir: V3
  amount: number
  impulse: number
  kind: string
  /** Entity id of the attacker (the wielder for a fired weapon). */
  source: number
}

/**
 * The wielder's frame + input for a tick, handed to a wielded item's `onUse`.
 * The pawn owns the aim correction and lifecycle (equip/drop); the item owns
 * how it's held and used. Runs on the wielder's client (the item's holder), so
 * `eye`/`fwd` are the aim-corrected look ray, safe to raycast from.
 */
export interface WielderCtx {
  /** Aim ray origin (wielder eye) and aim-corrected direction. */
  eye: V3
  fwd: V3
  /** Aim-corrected look rotation (for aim poses). */
  look: Q4
  /** Wielder body transform + velocity to pin the item against. */
  bodyPos: V3
  yaw: Q4
  vel: V3
  crouched: boolean
  /** The wielder entity's id. The item's ctx.raycast excludes the ITEM, not the
   *  wielder, so shot/aim rays must skip this to avoid hitting the holder's own
   *  body (they start at the wielder's eye, inside its capsule). */
  wielder: number
  /** Primary action held (LMB). The item edge-detects if it wants semi-auto. */
  use: boolean
  /** Secondary/aim held (RMB). */
  aim: boolean
  /** Put-away this tick (G) — the pawn clears the wield after the item reacts. */
  drop: boolean
  /** Light-toggle press this tick (F), edge-detected by the pawn. Optional
   *  because only the holder's live drive supplies it — derive-placement
   *  frames and older callers omit it, which reads as "no press". */
  light?: boolean
  /**
   * Reload-press this tick (R), edge-detected by the pawn — optional for the
   * same reason `light` is: only the holder's live drive supplies it.
   *
   * A REQUEST, not a command. The item owns whether it has anything to
   * reload, whether it is already busy, and how long it takes; a gun with a
   * full magazine is expected to do nothing at all with this, silently.
   */
  reload?: boolean
  /**
   * The item's OWN replicated animFlags — supplied ONLY on the derive path
   * (applyDerivedPlacements), never by a holder's live drive (ADR 0031).
   *
   * A derive-placement script poses a REMOTE copy: its script state is a
   * stale local snapshot (the real script runs on the holder), so anything
   * the pose needs must arrive on the wire. The item's flags do — the
   * holder's script streams them via setAnim, like the flashlight latch —
   * and this field is how the derive path reads them back. Presence also
   * TELLS the script which side it is on: absent means "you are the live
   * drive, your own state is the truth".
   *
   * Deliberately NOT a Ctx read capability: replicated lanes land at
   * wire-arrival ticks, which differ per replica — a neutral script's SIM
   * state reading them would desync. Confined to the derive call, whose
   * output is a non-holder-only pin the streams already own.
   */
  itemFlags?: number
  /**
   * WRITTEN BY THE ITEM, read by the wielder after `onUse` returns — the two
   * things a held weapon may ask of the body holding it (ADR 0089). Both are
   * requests the wielder's own script applies under its own authority, so
   * nothing here reaches the sim except through the pawn that owns the body.
   *
   * `push`: a one-shot velocity add, m/s, world frame — a melee strike's
   * step-in. The pawn adds it to this tick's velocity once and its movement
   * blend settles it, which is a lunge rather than a shove.
   *
   * `guard`: 0…1, how much of an incoming FRONTAL hit the held item stops
   * this tick — a raised block. The pawn's damage path scales what gets
   * through by `1 − guard` and answers a blocked hit with a flinch on the
   * guard instead of a stagger.
   */
  push?: V3
  guard?: number
  /**
   * …and the third: **I have taken myself out of your hands this tick.**
   *
   * Written by the item, read by the wielder after `onUse` returns, and
   * handled exactly as a THROW press is — the wield clears, `autoSkip`
   * remembers what left so the automatic pickup does not hand it straight
   * back, and the draw lock holds. The item is then a loose entity running its
   * own `onTick`.
   *
   * It exists because a weapon whose PRIMARY action is leaving your hand could
   * not express that (ADR 0124). `w.drop` is a press the pawn read; an item
   * that wants to fly on the trigger has nothing to write. Faking it by
   * rebinding the throwing axe onto the THROW bit is the thing this replaces:
   * `input.ts` keeps THROW and DROP apart on purpose, and answering "shoot"
   * with a different button is a control scheme the player did not agree to.
   *
   * A REQUEST in name only — the pawn applies it under its own authority, and
   * like `push` and `guard` nothing here reaches the sim except through the
   * body that owns it. Per-tick: an item asks by writing it, and stops asking
   * by not.
   */
  release?: boolean
  /**
   * You are being PUT AWAY this tick — holstered, slung, or stowed by a
   * traversal move that needs the hands.
   *
   * A NOTIFICATION, not a drive. The pose fields carry the wielder's last
   * known frame and every input field is false, so an item must react by
   * SETTLING ITSELF and returning — no firing, no aiming, no pinning. A lit
   * flashlight goes out here rather than burning on a hip nobody can see,
   * which is the whole reason the flag exists: the beam is already gated on
   * being wielded, so without this the switch survives the holster and the
   * gun comes back out lit.
   *
   * Optional for the same reason `light` is: only the holder's live drive
   * supplies it.
   */
  stow?: boolean
}

/**
 * The engine/script contract. Scripts see ONLY this — no three.js, no
 * sockets, no DOM, no wall clock. Sandbox-shaped by design.
 */
export interface Ctx {
  readonly id: number
  readonly tick: number
  /**
   * One opaque, frozen sentinel per world — the same object for every entity
   * in a `SimWorld`, a different object in any other. Content that keeps
   * WORLD-scoped state outside `ctx.state` (a shared per-tick budget, say)
   * must key it on this, or two worlds in one process share the state: the
   * horde bench builds worlds back-to-back, and a multi-room host would
   * cross-couple its rooms (ADR 0027). Deliberately not the world object —
   * scripts get capabilities, never objects with reach.
   */
  readonly worldKey: object
  /** Mutable script state. netVar replication lands in M4. */
  readonly state: Record<string, unknown>
  readonly params: SpawnParams

  part(name: string): BodyCap
  /** Resolve a stored ref; null if that entity/part no longer exists. */
  body(ref: ExternalBodyRef): BodyCap | null
  motor(jointName: string): MotorCap

  /** Input of the client possessing this entity (neutral frame if none). */
  input(): InputFrame
  possessor(): number | null

  /**
   * `phantoms: true` extends the ray over PHANTOM bodies (ADR 0047) — bodies
   * a far-field script has stripped out of the broadphase, which Rapier's
   * ray therefore cannot see. Weapons opt in so a shot connects at any
   * range; probes should not — a phantom is far from every pawn by
   * construction, so it can never be the floor, the wall, or the sight
   * blocker a probe is asking about, and the sweep walks every phantom.
   */
  raycast(
    origin: V3,
    dir: V3,
    maxDist: number,
    opts?: {
      includeSelf?: boolean
      excludeSensors?: boolean
      exclude?: number
      phantoms?: boolean
      /** With `excludeSensors`, still hit LIQUID volumes (ADR 0105) — a shot
       *  wants the water's surface; a ground probe never does. */
      liquids?: boolean
    },
  ): RaycastHit | null

  /**
   * Flip this entity's whole body between physical and PHANTOM (ADR 0047):
   * fixed-type, colliderless rigid bodies — free transform holders the
   * script moves by hand (`setPosition`; `setVelocity`/`velocity` become a
   * logical-velocity mirror the wire streams). Demote strips the colliders;
   * promote rebuilds them from the def and restores momentum, waking only a
   * body whose logical velocity is nonzero. The caller owns the policy —
   * when to flip, how to integrate, how to stay grounded — and must be the
   * authority holder, like any other physical write. Idempotent.
   */
  setPhantom(on: boolean): void

  /**
   * The proximity sense (ADR 0008): every non-ghosted, non-sensor body whose
   * collider intersects the sphere, excluding this entity's own — deduplicated
   * per body and SORTED BY BODY ID, because Rapier's callback order is an
   * implementation detail and replicas must iterate threats identically.
   * Filtering beyond that (dynamic-only, closing speed) is the caller's
   * vocabulary, not the capability's — with ONE exception the engine can act
   * on. A `minMass` ask is answered CONSERVATIVELY — from bounding spheres, so
   * it may include a body whose exact shape sits just outside the radius, and
   * never omits one inside it. `minMass` is a filter the query can push down:
   * heavy bodies are rare
   * and indexed, so asking for them skips the broadphase entirely instead of
   * walking a crowd and rejecting it. At 240 packed the brace's own scan was
   * handing back 239 capsules to find zero vehicles; with `minMass` it reads a
   * list of the handful of things in the world that could ever qualify.
   * First consumer: the anticipation brace (ragdoll.md §11).
   */
  nearby(center: V3, radius: number, opts?: { minMass?: number }): NearbyBody[]

  /**
   * The CROWD sense: peers — the root bodies of entities that declare
   * `repelPeers` — near a point, excluding this entity's own, sorted by
   * entity id so every replica sums them in one order.
   *
   * Why this exists beside `nearby`, which could answer the same question:
   * because at horde scale it is a different question. `nearby` asks the
   * physics broadphase, and a crowd's separation queries were **40 % of a
   * 240-zombie crush tick** — each one a wasm round trip whose candidate set
   * grows with the crowding, handing back thirteen doll parts and a capsule
   * per neighbour so the caller could throw all but the capsule away. This
   * index holds only the bodies a crowd force can act on (a few hundred, not
   * thousands), is rebuilt once per tick and read by everyone, and answers
   * from JS with no boundary crossing at all.
   *
   * Positions are as of the START of this tick's script loop. Nothing moves a
   * body between there and here except a script that teleports one, so this
   * matches what a live query would have said in every case a crowd cares
   * about — and a body that DOES teleport mid-loop reads one tick stale
   * (identically on every replica).
   *
   * The result array and its entries are reused — see `PeerBody`.
   */
  peers(center: V3, radius: number): readonly PeerBody[]

  /**
   * THE FLOW FIELD (ADR 0013): one shared "which way to the goals" answer,
   * derived at runtime from the world's own static geometry — the crowd's
   * navigation on procedural ground, where no baked navmesh can exist.
   *
   * `setFlowGoals` declares what the field flows TOWARD (the director sets
   * the team's positions); the world rebuilds under a fixed cells-per-tick
   * budget, so the cost is flat however often goals move. `flowAt` is one
   * array read: the descent direction, or null where the field has no
   * answer yet (off-field, unreachable, still building) — callers keep
   * their own straight-line fallback for exactly that case.
   *
   * Same determinism footing as every capability here, with one caveat the
   * director already lives with: goals come from whoever calls, so setting
   * them from replica-local reads (pawn positions) is sound only in scripts
   * that run on one machine — hub-driven, like the horde.
   */
  setFlowGoals(goals: V3[]): void
  flowAt(pos: V3): [number, number] | null
  /** True if a walker at `pos` has a route to some current goal. */
  flowReaches(pos: V3): boolean

  /**
   * The static ground's height under (x, z) — the terrain's own surface
   * (ADR 0094), or 0 where the world is the flat slab. What a spawner adds
   * its capsule half-height to; NOT what is built on the ground, which is a
   * raycast's question.
   */
  groundAt(x: number, z: number): number

  /**
   * THE WATER'S SURFACE over (x, z) (ADR 0105): the top of the highest
   * liquid volume standing there, or `-Infinity` on dry ground — so
   * `waterAt(x, z) - feetY` is how deep a body is wading, and negative or
   * `-Infinity` both mean dry. What a script that integrates its own gravity
   * (a pawn, a walker) reads to wade and swim; bodies the solver owns need
   * nothing, the step floats them. Exact and allocation-free, like
   * `groundAt`.
   */
  waterAt(x: number, z: number): number

  /**
   * True on the ONE tick after a prediction correction shifted this
   * entity's bodies (replica-local; always false where the entity's
   * authority runs). A reconcile snap is not a physical event — Δv-based
   * impact detectors must disarm for it exactly as they do for scripted
   * pins, or every contact-zone correction burst forges impacts out of
   * thin air (measured: 885 ticks of local-only stagger against zero on
   * the hub). Deliberate, healed divergence — the prediction lane's rules.
   */
  wasCorrected(): boolean

  /** Run the target entity's onInteract handler (engine-mediated). */
  interact(target: ExternalBodyRef): void

  /**
   * Drive a wielded item's `onUse` handler with this wielder's frame. Runs the
   * item's own script (pin, aim, fire, swing) synchronously, on the wielder's
   * client — the tool equivalent of a vehicle seat routing input. No-op if the
   * item is gone or defines no `onUse`.
   */
  useWielded(item: ExternalBodyRef, w: WielderCtx): void

  /**
   * Ask the hub to seat the local client in this entity's seat. Runs on the
   * interacting client's replica (onInteract), so "this replica's client" is
   * exactly the player who pressed the button.
   */
  requestSeat(seat: string): void
  /** Leave the current seat (server reseats the client's pawn). */
  unseat(): void
  /**
   * Ask the hub to wear/stow `item` in this entity's `slot` (null clears it).
   * Ordered like a seat request: the hub validates fit (SlotDef.accepts vs
   * AttachSpec.fits, slot free, item unworn) and broadcasts a `gear` op, so
   * every replica flips at the same tick and derives the worn item's pose
   * from it. Confirmation is visible via `gear()` a round-trip later — keep
   * hand-pinning until the slot shows the item, and treat a silent timeout
   * as a reject. POSSESSED scripts only (like heldByOther): the hub requires
   * the requester to possess the wearer, and a neutral script would fire the
   * request from every replica at once.
   */
  requestGear(slot: string, item: ExternalBodyRef | null): void
  /** What this entity currently wears: slot → item entity id (replicated). */
  gear(): Readonly<Record<string, number>>
  /**
   * Report a landed hit on `target` for sequencing (combat ledger).
   * Call from the attacking script (a weapon's onUse) with facts from YOUR
   * authoritative raycast; the hub orders it and the TARGET's authority runs
   * its `onHit`. Fire-and-forget with a round-trip's latency — render the
   * attacker-side feedback (tracer, impact burst) from your own ray, never
   * by waiting on the reaction. No-op if the target defines no `onHit`
   * (check `BodyCap.hittable()`; plain props take direct impulses instead).
   * `part` defaults to the target ref's part, `kind` to 'hit', `impulse` to
   * 0, `source` to this entity's id (a weapon should pass its wielder).
   */
  requestHit(
    target: ExternalBodyRef,
    hit: { point: V3; dir: V3; amount: number; impulse?: number; kind?: string; source?: number },
  ): void
  /**
   * Hard hit: ask the hub to swap this client's pawn for a ragdoll.
   * `vel` overrides the crash velocity the hub reads off its (stream-stale)
   * replica — pass the body's own post-impulse velocity so a killing shot's
   * knock carries into the tumble. `deadTicks` marks a DEATH swap (combat
   *): the ragdoll refuses get-ups and unseats itself after that many
   * ticks — the pawn's re-possess hook then respawns.
   */
  ragdoll(opts?: { vel?: V3; deadTicks?: number; wound?: number }): void
  /** Break a part off THIS entity by dropping its named joint (a `weld_` or
   *  `swing_`) — a crash panel flying off. Hub-validated like ragdoll. */
  requestDetach(joint: string): void
  /**
   * Is one of THIS entity's own joints still attached?
   *
   * The read half of `requestDetach`, and it exists because a detach is an OP:
   * the request is validated and sequenced, so it lands a tick later in solo
   * and a round trip later online, and until it does the part is still held on.
   * Without this a script has to REMEMBER what it asked for and assume it
   * happened — which is the thing this codebase says not to do about
   * replicated state, and which goes wrong in exactly the way you would
   * expect: treat a limb as debris while its joint is still there and the
   * solver has a body being pulled two ways.
   *
   * Cheap (one map lookup), truthful after a snapshot import (it reads the
   * live joint table, not a memory), and identical on every replica because
   * ops apply at the same tick boundary everywhere.
   */
  hasJoint(name: string): boolean
  /** Who occupies this entity's seat (null = free). */
  seatOccupant(seat: string): number | null

  /**
   * If this entity's OWNER currently possesses another entity's seat, the
   * world transform of that seat mount — how a pawn script rides along with
   * whatever its player is driving.
   */
  ownerSeat(): { pos: V3; rot: Q4; vel: V3; hideRider: boolean; posture: SeatPosture; eject: number | null } | null

  /**
   * Spawn/despawn from a script. A NEUTRAL script spawns deterministically
   * on every replica (script-driven ids, applied at the next tick
   * boundary). A HELD script's local spawn would exist ONLY on the holder
   * (ledger finding F2), so held-entity spawns either route through the
   * sequencer (hub-driven entities — the hub wires the hook) or are
   * REFUSED loudly. Judged on op-confirmed holds (authHolder/possessedBy),
   * which every replica agrees on — never the optimistic local flag.
   */
  spawn(def: string, at: { pos: V3; rot?: Q4; params?: SpawnParams }): void
  despawn(): void
  /**
   * Ids of live entities (optionally filtered by def name), in spawn
   * order — identical on every replica, so a neutral script may iterate
   * deterministically. The generic "find the pawns" query a hub-driven
   * seeker needs (its single-writer reads of their jitter-buffered poses
   * are sound BECAUSE it is held — see EntityDef.hubDriven).
   *
   * READONLY, and the same array every call until the entity set changes —
   * a horde calls this once per think and a fresh copy each time was pure
   * GC churn. Take `[...ctx.entityIds()]` if you genuinely need your own.
   */
  entityIds(def?: string): readonly number[]

  /**
   * Publish continuous animation intent for the render-side rig: the base
   * pose `state` (an AnimState), orthogonal `flags` (AnimFlags bits), and aim
   * pitch (rad). Rides the state stream to every replica; call each tick — it's
   * a few field writes. Render-only: sim logic must never read it.
   */
  setAnim(state: number, flags: number, aimPitch?: number): void

  /**
   * Publish replicated muscle TONE — six 0..1 lanes packed into one word by
   * `packUnitLanes` (math.ts). Continuous like `setAnim`: call each tick.
   *
   * What a lane MEANS is the script's business, not the engine's — this is
   * relayed as opaquely as `animFlags` bits are, so a character defines its
   * own regions and its rig names the lane per drawn bone. For the stock
   * humanoid that vocabulary lives in `@schizo/body`'s muscle.ts.
   *
   * Why it is on the wire at all: the render blend between the animated pose
   * and the physical one IS `1 − tone` (ragdoll.md §4.2), and a renderer that
   * has to guess it can only approximate with its own hand-tuned envelopes —
   * which then drift from the sim's clock the moment a world tunes either.
   * Costs three bytes a snapshot. Render-only: sim logic must never read it.
   */
  setTone(packed: number): void

  /**
   * Fire a one-shot animation (an AnimAction) — an emote, a melee swing, a
   * reload. Edge-triggered: call once when the action STARTS (not every tick),
   * it bumps a per-entity sequence the rig watches to launch its local clock.
   * Fire-and-forget and drop-tolerant, like all render intent.
   */
  triggerAnim(action: number): void

  /** Deterministic per-entity RNG — survives authority handoff. */
  rng: Rng
}
