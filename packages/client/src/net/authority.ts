import {
  DT,
  LocalSequencer,
  PILOT_SEAT,
  ReplayRecorder,
  Registry,
  SimWorld,
  bodyIdOf,
  driveSeatOf,
  gearOps,
  qIdent,
  ragdollOps,
  seatEnterOps,
  unseatOps,
  type InputFrame,
  type Op,
  type Q4,
  type Replay,
  type SpawnParams,
  type SpawnSubmitter,
  type V3,
} from '@schizo/engine'
import type { OnlineGame } from './session'

/**
 * One end of a runtime joint: an entity and the part on it.
 *
 * It lived in `tools/tool.ts` while the in-game build tools were the headline
 * caller of `joint()`. They are gone (ADR 0076) and this is not — the truck's
 * tow hitch runs on `hitch()`, and every flow that welds something at runtime
 * takes a pair of these. It was always an op-lane type wearing a tool's
 * clothes; this is its own house.
 */
export type ExternalRef = { ent: number; part: string }

/** The joint kinds a flow may build at runtime (the op lane's set). */
type JointDefKind = 'fixed' | 'revolute' | 'spherical'

/**
 * The catch-up ceiling — at most this many fixed steps per rendered frame.
 *
 * Without it the accumulator loop is the textbook "spiral of death": when a
 * tick costs more than its share of the frame, the frame overruns, owes MORE
 * ticks, and each one makes the next frame longer. Captured live 2026-08-25
 * in a staged 80-zombie press: the only bound was the outer 0.25 s dt clamp,
 * and the panel read SIM 117.9 ms ×15 at 29 fps — fifteen 7.9 ms ticks in
 * one frame, forever. Two is the standard choice (one tick of genuine
 * catch-up headroom; more just deepens the hole — Gaffer on Games' "free
 * the physics", every engine's maxSubSteps). The refused whole ticks are
 * shed in `step` below, which is a deliberate trade: under sustained
 * overload the WORLD runs slightly slower than the wall clock, which nobody
 * perceives, instead of the FRAME dying, which everybody does.
 */
const MAX_CATCHUP_STEPS = 2

/**
 * The Authority — the thing that OWNS the world and advances it.
 *
 * schizo's central seam. The client submits intents and pumps frames; it never
 * knows whether the sim is stepping in this tab or inside a Durable Object on
 * the far side of a socket. Two implementations, one interface:
 *
 * - {@link LocalAuthority}  — in-process, 0 ms. Solo games; the sim runs here.
 * - {@link RemoteAuthority} — a session to an authoritative hub. Match games.
 *
 * WHY this exists rather than letting solo reach straight into `SimWorld`:
 * it is the entire reason "single-player now, multiplayer later" is a swap
 * instead of a rewrite. A solo fast path that bypasses this interface is the
 * failure mode — it looks harmless, and it silently turns the multiplayer
 * milestone back into a port. Solo runs through here from day one so that the
 * day a game flips to `net: 'match'`, nothing in the game changes.
 *
 * The methods are INTENTS, not commands: a local authority applies them at the
 * next tick boundary through its own sequencer, a remote one asks the hub and
 * finds out a round trip later. Neither is synchronous, so no caller may
 * assume the world changed by the time the call returns.
 */
export interface Authority {
  /** The world being rendered. Read freely; mutate only through the intents. */
  readonly world: SimWorld
  readonly clientId: number
  /** The local player's entity, or null in a pawnless (spectator) game. */
  readonly playerId: number | null

  spawn(def: string, pos: V3, rot: Q4, params?: SpawnParams): void
  despawn(id: number): void
  joint(kind: JointDefKind, a: ExternalRef, b: ExternalRef, anchorA: V3, anchorB: V3, axis?: V3): void
  /** The auto-hitch ball joint (a tow coupling) — a `mate` spherical.
   *  Returns the joint id to pass back to {@link unjoint} on uncouple. */
  hitch(a: ExternalRef, b: ExternalRef, anchorA: V3, anchorB: V3): number
  unjoint(jointId: number): void
  freeze(id: number, on: boolean): void

  /**
   * Advance by `dt` seconds, sampling input as the authority needs it. BOTH
   * sample once per fixed step they run — a local one through its sequencer, a
   * remote one inside `stepToClock`, which also sends that frame to the hub.
   * Returns the render interpolation alpha.
   *
   * This said "a remote one samples once per frame and sends", which
   * `session.ts` has never done: the sampler is called inside the tick loop, so
   * a client that renders slowly still delivers one input frame per tick rather
   * than starving the hub. That distinction became load-bearing when the frame
   * rate turned into a player setting (ADR 0043) — a 30 fps cap in a match
   * clumps the sends into pairs, which `stepToward` already accounts for, but
   * does not thin them.
   */
  step(dt: number, sample: () => InputFrame): number

  /** The live hub session when remote, else null. Diagnostics/HUD ONLY —
   *  gameplay must never branch on it, or the seam has already leaked. */
  readonly session: OnlineGame | null
}

export interface LocalAuthorityOptions {
  registry: Registry
  seed?: number
  /** Called to seed the curated starting scene before the pawn spawns. */
  bootstrap?: (s: SpawnSubmitter) => void
  /** Wire render pools to the world the instant it exists (before bootstrap). */
  wireWorld?: (w: SimWorld) => void
  pawn?: {
    def: string
    spawnPos?: V3
    spawnParams?: SpawnParams
    identity?: (client: number) => SpawnParams
  }
  /** The def the crash/death ragdoll swap spawns; null disables the flow. */
  ragdollDef?: string | null
  /**
   * Record this session as a {@link Replay}. Costs one shallow input compare
   * per tick, so it is cheap enough to leave on in development — which is the
   * point: the bug worth a replay is the one you did not expect. Read it back
   * with {@link LocalAuthority.replay}.
   */
  record?: boolean | { checkpointEvery?: number }
  /** The world content hash, stamped into a recording so a replay from other
   *  world code is refused rather than mistaken for a divergence. */
  worldHash?: string
  /** Rapier solver iterations for THIS world (engine `DEFAULT_SOLVER_ITERATIONS`
   *  when omitted). Solo only by construction — a match's world is the hub's. */
  solverIterations?: number
}

/**
 * The in-process authority: a `SimWorld` plus the `LocalSequencer` that orders
 * its ops. This is the whole of solo multiplayer — one client, holding
 * everything, sequencing its own ops at tick boundaries.
 *
 * The `onLocal*` handlers below mirror the hub's request flows one-for-one
 * (reqSeat, reqGear, reqRagdoll, reqDetach, reqHit). That mirroring is
 * deliberate and load-bearing: it is what makes a game's behavior identical
 * whichever authority it is talking to, and any drift between the two is a bug
 * in the seam rather than a quirk of solo mode.
 */
export class LocalAuthority implements Authority {
  readonly session = null
  readonly clientId = 1
  readonly world: SimWorld
  playerId: number | null = null

  private readonly seq = new LocalSequencer()
  private accumulator = 0
  private nextJointId = 1
  private recorder: ReplayRecorder | null = null

  private constructor(world: SimWorld) {
    this.world = world
  }

  static async create(opts: LocalAuthorityOptions): Promise<LocalAuthority> {
    const world = await SimWorld.create({ registry: opts.registry, seed: opts.seed ?? 7, localClient: 1, solverIterations: opts.solverIterations })
    const auth = new LocalAuthority(world)
    opts.wireWorld?.(world)
    opts.bootstrap?.(auth.seq)
    if (opts.pawn) {
      const p = opts.pawn
      auth.playerId = auth.seq.spawn(p.def, p.spawnPos ?? [0, 3, 6], qIdent(), auth.clientId, {
        ...(p.identity?.(auth.clientId) ?? {}),
        ...p.spawnParams,
      })
      auth.seq.submit({ t: 'possess', id: auth.playerId, client: auth.clientId, seat: PILOT_SEAT })
    }
    if (opts.record) {
      auth.recorder = new ReplayRecorder({
        seed: opts.seed ?? 7,
        worldHash: opts.worldHash,
        checkpointEvery: typeof opts.record === 'object' ? opts.record.checkpointEvery : undefined,
      })
    }
    auth.wireFlows(opts)
    return auth
  }

  /** Every hub request flow, mirrored locally. See the class comment. */
  private wireFlows(opts: LocalAuthorityOptions): void {
    const { world, seq, clientId } = this
    const ragdollDef = opts.ragdollDef ?? null
    const registry = opts.registry
    const identityOf = opts.pawn?.identity

    world.reconfigure({
      // Mirror the hub: a held script's spawn/despawn must go through the
      // sequencer. Island-take claims a zombie the moment it touches you, so
      // wave-death `ctx.despawn()` is held — without this hook it is refused.
      onHeldScriptSpawn: (def, at, owner) => {
        seq.spawn(def, at.pos, at.rot, owner, at.params)
      },
      onHeldScriptDespawn: (id) => {
        seq.submit({ t: 'despawn', id })
      },
      onLocalTake: (id) => {
        const ent = world.entities.get(id)
        if (ent) seq.submit({ t: 'claim', id, holder: clientId, seq: ent.authSeq + 1 })
      },
      onLocalRest: (id, parts) => {
        const ent = world.entities.get(id)
        if (ent) seq.submit({ t: 'rest', id, seq: ent.authSeq, parts })
      },
      onLocalSeatRequest: (id, seat) => {
        // Mirrors reqSeat: driver path hands the pawn off, passenger path only
        // ghosts it (the pawn stays possessed).
        const pawnId = this.playerId
        if (pawnId === null) return
        const ent = world.entities.get(id)
        const sd = ent?.def.seats?.[seat]
        if (!ent || !sd) return
        if (ent.occupants[seat] !== undefined) return
        if (sd.drives && ent.possessedBy !== null) return
        for (const op of seatEnterOps({ pawnId, targetId: id, seat, client: clientId, drives: sd.drives === true })) seq.submit(op)
      },
      onLocalGearRequest: (id, slot, item) => {
        // Mirrors reqGear: same one-place validation. Sensor toggling rides
        // inside the gear op itself.
        if (!world.validGear(id, slot, item)) return
        for (const op of gearOps({ wearerId: id, slot, item })) seq.submit(op)
      },
      onLocalUnseat: () => {
        const pawnId = this.playerId
        if (pawnId === null) return
        for (const ent of world.entities.values()) {
          for (const [seatName, who] of Object.entries(ent.occupants)) {
            if (who !== clientId) continue
            const sd = ent.def.seats?.[seatName]
            for (const op of unseatOps({ pawnId, targetId: ent.id, seatName, client: clientId, drives: sd?.drives === true, despawnOnExit: sd?.despawnOnExit === true })) seq.submit(op)
            return
          }
        }
      },
      onLocalRagdoll: (o) => {
        // Mirrors reqRagdoll, incl. the death fields (exact crash
        // velocity + the deadTicks param).
        const pawnId = this.playerId
        if (pawnId === null || ragdollDef === null) return
        const pawn = world.entities.get(pawnId)
        if (!pawn || pawn.possessedBy !== clientId) return
        const rec = world.bodies.get(bodyIdOf(pawnId, 0))
        if (!rec) return
        const t = rec.rb.translation()
        const q = rec.rb.rotation()
        const lv = rec.rb.linvel()
        const rag = seq.allocId()
        const vel: V3 = o?.vel ?? [lv.x, lv.y, lv.z]
        const identity = identityOf?.(clientId) ?? {}
        const params = {
          ...identity,
          ...(o?.deadTicks ? { deadTicks: o.deadTicks } : {}),
          ...(o?.wound !== undefined ? { wound: o.wound } : {}),
        }
        for (const op of ragdollOps({ pawnId, ragId: rag, client: clientId, pos: [t.x, t.y, t.z], rot: [q.x, q.y, q.z, q.w], vel, ragdollDef, driveSeat: driveSeatOf(registry.get(ragdollDef)), params })) seq.submit(op)
      },
      onLocalDetach: (id, joint) => {
        // Mirrors reqDetach: only the holder may break its parts. Idempotent.
        //
        // …and a NEUTRAL entity may break its own, which is the same rule
        // `ctx.spawn` already applies one screen up: nobody holds it, so this
        // replica's deterministic script speaks for it. Without that clause a
        // hub-driven creature's `ctx.requestDetach` was a silent no-op in solo
        // — hub-driven entities run neutral here (nothing claims them), so
        // `effectiveHolder` is null and the request fell on the floor. That is
        // the same hole `onLocalHitRequest` had, found the same way: the
        // feature was built, the tests were green, and nothing came off.
        const ent = world.entities.get(id)
        if (!ent) return
        const holder = world.effectiveHolder(ent)
        if (holder === clientId || holder === null) seq.submit({ t: 'detach', id, joint })
      },
      onLocalHitRequest: (req) => {
        // Mirrors reqHit: same one-place gate (target exists + defines onHit).
        const target = world.entities.get(req.target)
        if (target?.def.onHit) seq.submit({ t: 'hit', ...req })
      },
    })
  }

  /** Raw op submission — local only, and only for flows the hub owns remotely
   *  (the despawn unseat cascade). Not on the Authority interface on purpose. */
  private submit(op: Op): void {
    this.seq.submit(op)
  }

  spawn(def: string, pos: V3, rot: Q4, params?: SpawnParams): void {
    this.seq.spawn(def, pos, rot, this.clientId, params)
  }

  /**
   * Run a bootstrap-shaped seeder against the sequencer after creation
   * (`SchizoApp.seed`, ADR 0119). The SAME submitter `opts.bootstrap` got —
   * neutral owner, ordered envelopes, drained at the next `step` — so a
   * population seeded here is the population a boot would have placed, only
   * later. Local only by construction; a match's world is the hub's.
   */
  seed(fn: (s: SpawnSubmitter) => void): void {
    fn(this.seq)
  }

  despawn(id: number): void {
    // Mirror the hub: unseat occupants before despawning, or the pawn is
    // stranded ghosted with its seat state dangling.
    const ent = this.world.entities.get(id)
    for (const [seatName, who] of Object.entries(ent?.occupants ?? {})) {
      this.submit({ t: 'possess', id, client: null, seat: seatName })
      if (this.playerId !== null) this.submit({ t: 'ghost', id: this.playerId, on: false })
      if (ent!.def.seats?.[seatName]?.drives && this.playerId !== null) {
        this.submit({ t: 'possess', id: this.playerId, client: who, seat: PILOT_SEAT })
      }
    }
    this.submit({ t: 'despawn', id })
  }

  joint(kind: JointDefKind, a: ExternalRef, b: ExternalRef, anchorA: V3, anchorB: V3, axis?: V3): void {
    this.submit({ t: 'joint', jointId: this.nextJointId++, kind, a, b, anchorA, anchorB, axis })
  }

  hitch(a: ExternalRef, b: ExternalRef, anchorA: V3, anchorB: V3): number {
    const jointId = this.nextJointId++
    this.submit({ t: 'joint', jointId, kind: 'spherical', a, b, anchorA, anchorB, mate: true })
    return jointId
  }

  unjoint(jointId: number): void {
    this.submit({ t: 'unjoint', jointId })
  }

  freeze(id: number, on: boolean): void {
    this.submit({ t: 'freeze', id, on })
  }

  /**
   * The fixed-timestep accumulator. The sim advances in exact DT steps
   * regardless of frame rate, and the leftover becomes the render alpha — the
   * same decoupling a hub does server-side, which is why a game feels
   * identical on either authority.
   */
  step(dt: number, sample: () => InputFrame): number {
    this.accumulator += dt
    let stepped = 0
    while (this.accumulator >= DT && stepped < MAX_CATCHUP_STEPS) {
      const frame = sample()
      const envs = this.seq.drain()
      // Record BEFORE stepping: a replay is the inputs that produced the
      // world, not the world they produced.
      if (this.recorder) {
        this.recorder.input(this.world.tick, this.clientId, frame)
        this.recorder.ops(this.world.tick, envs)
      }
      this.world.setInput(this.clientId, frame)
      this.world.step(envs)
      this.recorder?.stepped(this.world)
      this.accumulator -= DT
      stepped++
    }
    // Whole ticks the cap refused are SHED, not owed: an overloaded machine
    // runs fractionally slow instead of spiraling. The sub-tick remainder is
    // kept — it is the render alpha, and dropping it would pop the
    // interpolation. Only this LOCAL authority sheds time; a hub ticks on
    // its own interval and a match client tracks the hub's clock.
    if (this.accumulator >= DT) this.accumulator %= DT
    return this.accumulator / DT
  }

  /**
   * The session so far as a replay, or null if recording is off. Safe to call
   * mid-session — it stamps a checkpoint at the current tick and returns a
   * verifiable artifact, which is what makes 'grab a replay of what just
   * happened' a thing a player can do.
   */
  replay(): Replay | null {
    return this.recorder ? this.recorder.finish(this.world) : null
  }
}

/**
 * The remote authority: a hub owns the world, this client sends input and
 * renders what comes back. A thin adapter over the session — the session keeps
 * its richer surface for diagnostics; this is the part gameplay may touch.
 */
export class RemoteAuthority implements Authority {
  private nextJointId = 1
  constructor(private readonly game: OnlineGame) {}

  get session(): OnlineGame { return this.game }
  get world(): SimWorld { return this.game.world }
  get clientId(): number { return this.game.clientId }
  /** Spectator hubs join with pawnId -1 — no local pawn, free camera. */
  get playerId(): number | null { return this.game.pawnId >= 0 ? this.game.pawnId : null }

  spawn(def: string, pos: V3, rot: Q4, params?: SpawnParams): void { this.game.reqSpawn(def, pos, rot, params) }
  despawn(id: number): void { this.game.reqDespawn(id) }
  joint(kind: JointDefKind, a: ExternalRef, b: ExternalRef, anchorA: V3, anchorB: V3, axis?: V3): void {
    this.game.reqJoint(kind, a, b, anchorA, anchorB, axis)
  }
  hitch(a: ExternalRef, b: ExternalRef, anchorA: V3, anchorB: V3): number {
    this.game.reqJoint('spherical', a, b, anchorA, anchorB, undefined, true)
    // The hub assigns the real id; this mirrors the counter the client has
    // always used to address its own uncouple. Pre-existing behavior, moved
    // inside the seam rather than changed here.
    return this.nextJointId++
  }
  unjoint(jointId: number): void { this.game.reqUnjoint(jointId) }
  freeze(id: number, on: boolean): void { this.game.reqFreeze(id, on) }

  step(_dt: number, sample: () => InputFrame): number {
    this.game.update(sample)
    return this.game.renderAlpha()
  }
}
