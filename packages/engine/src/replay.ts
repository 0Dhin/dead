import type { InputFrame } from './entity/input'
import type { OpEnvelope } from './sim/ops'
import type { Registry } from './entity/registry'
import { SimWorld } from './sim/world'

/**
 * Deterministic replay — the canary, and a feature.
 *
 * The whole architecture rests on one property: the sim is a pure function of
 * (seed, ops, inputs). That property is what makes exact client prediction
 * possible, what would make lockstep possible, and what lets a bug report be a
 * FILE rather than a paragraph. It is also silently losable — one `Math.sin`
 * in a script and it is gone, in a way nothing else notices.
 *
 * So it is not left as a property we believe; it is an artifact we produce and
 * a check that runs. If {@link verifyReplay} goes red, determinism is gone and
 * so are prediction, replays, and the lockstep option. Treat that failure as
 * load-bearing, never as a test to relax.
 *
 * The format is deliberately plain JSON: a replay must survive being pasted
 * into an issue, stored in R2, or diffed in review.
 */
export const REPLAY_VERSION = 1

export interface ReplayInput {
  tick: number
  client: number
  frame: InputFrame
}

export interface ReplayCheckpoint {
  tick: number
  hash: string
}

export interface Replay {
  version: number
  /** World seed — the other half of the initial condition, with the ops. */
  seed: number
  /**
   * The gen-time world content hash. A replay is only meaningful against the
   * code it was recorded on: replaying old inputs through changed scripts is
   * not a reproduction, it is a different session that happens to share a
   * prefix. Same discipline the save stamp applies (schizo ADR 0011) — refuse
   * loudly rather than produce a plausible lie.
   */
  worldHash?: string
  ticks: number
  /** Ordered structural change, grouped by the tick it applies at. */
  ops: Array<{ tick: number; envs: OpEnvelope[] }>
  /**
   * Input frames, run-length encoded: an entry exists only where a client's
   * frame CHANGED. `SimWorld.setInput` holds the last frame until replaced,
   * so a gap means "unchanged", not "no input" — which makes this exact
   * rather than lossy, and shrinks a still session to almost nothing.
   */
  inputs: ReplayInput[]
  /** World hashes at sampled ticks — what a verify run compares against. */
  checkpoints: ReplayCheckpoint[]
}

const frameEq = (a: InputFrame, b: InputFrame): boolean =>
  a.yaw === b.yaw &&
  a.pitch === b.pitch &&
  a.buttons === b.buttons &&
  a.reach === b.reach &&
  a.slot === b.slot &&
  a.move[0] === b.move[0] &&
  a.move[1] === b.move[1] &&
  a.move[2] === b.move[2]

const cloneFrame = (f: InputFrame): InputFrame => ({
  move: [f.move[0], f.move[1], f.move[2]],
  yaw: f.yaw,
  pitch: f.pitch,
  buttons: f.buttons,
  reach: f.reach,
  slot: f.slot,
})

/**
 * Records a session as it runs. Costs one shallow frame compare per client per
 * tick and nothing else — cheap enough to leave on in development, which is
 * the point: the bug you want a replay of is the one you did not expect.
 */
export class ReplayRecorder {
  private readonly last = new Map<number, InputFrame>()
  private readonly rec: Replay

  constructor(opts: { seed: number; worldHash?: string; checkpointEvery?: number }) {
    this.rec = {
      version: REPLAY_VERSION,
      seed: opts.seed,
      worldHash: opts.worldHash,
      ticks: 0,
      ops: [],
      inputs: [],
      checkpoints: [],
    }
    this.checkpointEvery = opts.checkpointEvery ?? 300
  }

  private readonly checkpointEvery: number

  /** Call with the frame handed to `SimWorld.setInput`, before the step. */
  input(tick: number, client: number, frame: InputFrame): void {
    const prev = this.last.get(client)
    if (prev && frameEq(prev, frame)) return
    const copy = cloneFrame(frame)
    this.last.set(client, copy)
    this.rec.inputs.push({ tick, client, frame: copy })
  }

  /** Call with the envelopes handed to `SimWorld.step`, before the step. */
  ops(tick: number, envs: OpEnvelope[] | undefined): void {
    if (envs && envs.length) this.rec.ops.push({ tick, envs })
  }

  /** Call after the step, with the world, to sample checkpoints. */
  stepped(world: SimWorld): void {
    this.rec.ticks = world.tick
    if (world.tick % this.checkpointEvery === 0) {
      this.rec.checkpoints.push({ tick: world.tick, hash: world.hash() })
    }
  }

  /** Close the recording, stamping a final checkpoint at the end tick. */
  finish(world: SimWorld): Replay {
    this.rec.ticks = world.tick
    const last = this.rec.checkpoints[this.rec.checkpoints.length - 1]
    if (!last || last.tick !== world.tick) {
      this.rec.checkpoints.push({ tick: world.tick, hash: world.hash() })
    }
    return this.rec
  }
}

export interface ReplayResult {
  ok: boolean
  /** The first checkpoint tick whose hash differed, if any. */
  divergedAt?: number
  expected?: string
  actual?: string
  /** Checkpoints compared. */
  checked: number
  /** Why a run is not ok, when nothing diverged. */
  reason?: 'no-checkpoints'
}

/**
 * Re-run a replay and compare every checkpoint. This is the canary's body:
 * a green result proves the sim is still a pure function of its inputs.
 *
 * `worldHash` is checked when both sides carry one — a replay from different
 * world code is refused rather than "verified", because a hash mismatch there
 * would otherwise read as a determinism failure when it is really a version
 * skew.
 */
export async function verifyReplay(
  rec: Replay,
  registry: Registry,
  opts?: { worldHash?: string },
): Promise<ReplayResult> {
  if (rec.version !== REPLAY_VERSION) {
    throw new Error(`replay version ${rec.version} — this build reads v${REPLAY_VERSION}`)
  }
  if (rec.worldHash && opts?.worldHash && rec.worldHash !== opts.worldHash) {
    throw new Error(
      `replay was recorded against world ${rec.worldHash}, this build is ${opts.worldHash} — ` +
        `replaying it would compare different code, not different runs`,
    )
  }

  const world = await SimWorld.create({ registry, seed: rec.seed, localClient: 1 })
  const opsAt = new Map<number, OpEnvelope[]>()
  for (const o of rec.ops) opsAt.set(o.tick, o.envs)
  const inputsAt = new Map<number, ReplayInput[]>()
  for (const i of rec.inputs) {
    const list = inputsAt.get(i.tick)
    if (list) list.push(i)
    else inputsAt.set(i.tick, [i])
  }
  const wantAt = new Map<number, string>()
  for (const c of rec.checkpoints) wantAt.set(c.tick, c.hash)

  let checked = 0
  for (let t = 0; t < rec.ticks; t++) {
    for (const i of inputsAt.get(t) ?? []) world.setInput(i.client, i.frame)
    world.step(opsAt.get(t))
    const want = wantAt.get(world.tick)
    if (want === undefined) continue
    checked++
    const got = world.hash()
    if (got !== want) {
      return { ok: false, divergedAt: world.tick, expected: want, actual: got, checked }
    }
  }
  // A run that compared nothing did not verify anything. Reporting ok here
  // is the most dangerous answer this function can give: it turns 'we never
  // checked' into 'we checked and it was fine', which is exactly the shape a
  // rotted canary takes. Found by calling verify on a zero-tick session.
  if (checked === 0) return { ok: false, checked: 0, reason: 'no-checkpoints' }
  return { ok: true, checked }
}
