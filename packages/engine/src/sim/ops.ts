import type { Q4, V3 } from '../math'
import type { PrefabData, SpawnParams } from '../entity/def'

/**
 * Structural ops — every mutation of world composition flows through here in
 * a totally-ordered stream. Same op stream + same tick boundaries ⇒
 * bit-identical Rapier worlds (the determinism foundation). Locally the
 * LocalSequencer orders ops; in M3 the server does, over the same types.
 */
export type Op =
  /** vel: initial linear velocity for every part (ragdolls inherit a crash). */
  | { t: 'spawn'; id: number; def: string; pos: V3; rot: Q4; params?: SpawnParams; owner: number; vel?: V3 }
  | { t: 'despawn'; id: number }
  | { t: 'possess'; id: number; client: number | null; seat: string }
  /** Server-granted authority change (Fiedler take, ordered by the hub). */
  | { t: 'claim'; id: number; holder: number | null; seq: number }
  /**
   * Island came to rest on its holder: exact state, release to neutral.
   * awake: snap-and-keep-simulating — the server hands off a leaver's held
   * entities this way (every replica converges on one exact state and
   * determinism owns the fall from there, instead of each simulating its
   * own jitter-delayed view).
   */
  | {
      t: 'rest'
      id: number
      seq: number
      parts: Array<{ pos: V3; rot: Q4 }>
      awake?: boolean
      /** The holder's script state + rng at release (schizo ADR 0012).
       *  Non-holders froze their copies at the claim tick, and the
       *  released NEUTRAL script runs on every replica — resuming on
       *  divergent state forks the world. Absent (old rests) = replicas
       *  keep their local copy, the pre-v2 behavior. */
      state?: Record<string, unknown>
      rng?: number
    }
  /** Runtime joint between two entities (weld/hinge tools, the tow hitch). */
  | {
      t: 'joint'
      jointId: number
      kind: 'fixed' | 'revolute' | 'spherical'
      a: { ent: number; part: string }
      b: { ent: number; part: string }
      anchorA: V3
      anchorB: V3
      axis?: V3
      /**
       * Mate on connect: rigidly LEVEL entity B about its anchor (keep yaw)
       * and carry it (whole assembly, velocities zeroed) so anchorB lands
       * exactly on anchorA's world point BEFORE the joint is created — the
       * joint is then born satisfied AND the parts visibly seat (the tow ball
       * in its coupler), instead of coupling across an invisible gap. Pure
       * function of replicated state at the tick boundary, so every replica
       * mates identically. Skipped (joint still created) if B is possessed or
       * already world-jointed — never teleport someone's ride or fight
       * another joint.
       */
      mate?: boolean
    }
  | { t: 'unjoint'; jointId: number }
  /** Register a runtime entity definition (save-as-prefab). */
  | { t: 'defineDef'; name: string; data: PrefabData }
  /** Toggle static (frozen) state of a whole entity. */
  | { t: 'freeze'; id: number; on: boolean }
  /**
   * Toggle an entity's colliders to sensors (no solid contacts). Replicated
   * as an op because EVERY replica's physics must agree — a solid pawn
   * placed at a vehicle seat would fight the cabin's colliders on replicas
   * that don't run its script. Used by the seat enter/exit flow.
   */
  | { t: 'ghost'; id: number; on: boolean }
  /**
   * Wear/stow an item in a wearer's attachment slot (item = null clears it).
   * An op — not script state — because every replica derives the worn item's
   * pose from this fact (the ridesOwnerSeat trick): it must flip at the same
   * tick boundary everywhere or replicas pin the item to different frames.
   * Applying it also toggles the item's colliders to sensors (no solid
   * contacts against the wearer, no authority-stealing contact islands) —
   * folded into the op so sensor state can never detach from worn state.
   * Apply-time guards re-check slot/item availability: ops execute ticks
   * after hub validation, so racing same-window requests no-op here,
   * identically on every replica. NOTE: assumes wearers are player-owned
   * (authority goes to `wearer.owner`); an owner-0 wearer would leave the
   * item held-by-nobody.
   */
  | { t: 'gear'; id: number; slot: string; item: number | null }
  /**
   * Break a part off an entity: remove its named intra-entity joint (a `weld_`
   * or `swing_`), so the part becomes a loose body of the SAME entity — still
   * in partIds, still streamed and hashed, just no longer attached, so the
   * crash impulse flings it away. An op (not script state) because every
   * replica's physics must drop the joint at the same tick boundary or their
   * worlds diverge. The part is never despawned (part lists are structural);
   * a torn-off bumper just lies around. schizo ADR 0014.
   */
  | { t: 'detach'; id: number; joint: string }
  /**
   * A landed hit on `target` (schizo ADR 0014). The shooter's
   * replica computed point/dir/part with its own authoritative raycast — those
   * facts are BAKED into the op (the det-ok pattern: computed once, replicated
   * to all), never re-derived. Sequenced because the shooter does NOT hold the
   * target: the target's own authority must apply damage/impulse (a shooter-side
   * impulse on a possessed pawn is just divergence its stream corrects away),
   * and every replica must agree the hit happened. Only entities defining
   * `onHit` are ever targeted — shooters keep the direct-impulse path for
   * plain props.
   */
  | ({ t: 'hit' } & HitInfo)

/**
 * The hit op's payload — also the shape `ctx.requestHit` emits and `reqHit`
 * carries. `amount`/`impulse`/`kind` are WORLD vocabulary (damage points,
 * N·s, 'bullet'); the engine transports them untouched and the target's
 * `onHit` decides what they mean.
 */
export interface HitInfo {
  target: number
  /** Which part of the target the ray struck ('' when unknown). */
  part: string
  /** World-space hit point + unit direction of travel, from the shooter's ray. */
  point: V3
  dir: V3
  amount: number
  impulse: number
  kind: string
  /** Entity id of the attacker (a fired weapon passes its WIELDER). */
  source: number
}

export interface OpEnvelope {
  seq: number
  op: Op
}

/** The world-bootstrap contract: anything that can spawn an entity at
 *  seeding time — the offline LocalSequencer here, or the hub's op
 *  scheduler. A world's `bootstrap(s)` (world/world.ts) writes against
 *  this, so the same curated scene seeds both paths. */
export interface SpawnSubmitter {
  spawn(def: string, pos: V3, rot: Q4, owner: number, params?: SpawnParams): number
}

export class LocalSequencer {
  private seq = 0
  private nextId: number
  private queue: OpEnvelope[] = []

  constructor(firstEntityId = 1) {
    this.nextId = firstEntityId
  }

  allocId(): number {
    return this.nextId++
  }

  submit(op: Op): void {
    this.queue.push({ seq: ++this.seq, op })
  }

  spawn(def: string, pos: V3, rot: Q4, owner: number, params?: SpawnParams): number {
    const id = this.allocId()
    this.submit({ t: 'spawn', id, def, pos, rot, params, owner })
    return id
  }

  /** Ops to apply at the next tick boundary. */
  drain(): OpEnvelope[] {
    const out = this.queue
    this.queue = []
    return out
  }
}
