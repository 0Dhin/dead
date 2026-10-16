import * as THREE from 'three'
import type { EntityInst, SimWorld } from '@schizo/engine'
import type { AudioDriveState, AudioEmitter, Views } from '../def'
import type { VehicleFxState } from './vehicleFx'

/** Module scratch (hot-loop allocation rule): the listener world position. */
const _lp = new THREE.Vector3()

/**
 * Positional audio, the derived-state way (ViewDef.audio): every sound is a
 * pure function of replicated state — loop gain/rate from `drive`,
 * one-shots from anim-intent EDGES (flag rise, action seq bump) — so remote
 * entities sound right for free and nothing rides the wire. Emitters attach
 * to their part's interpolated position; the listener rides the camera.
 *
 * The decision LOGIC is pure (emitterFrame below, headless-tested); this
 * class is the thin three/WebAudio plumbing around it. The AudioContext
 * starts suspended by autoplay policy — the app resumes it on the first
 * pointer-lock click.
 */

// --- Emitters live OUTSIDE the scene graph (ADR 0052). A PositionalAudio
// needs exactly one thing from three: a current `matrixWorld` for its
// panner. It does not need scene membership for that — `emitterTick`
// composes the detached holder by hand (`updateMatrixWorld(true)` on a
// parentless root is the same matrices, the same panner write). In the
// scene, the 924 holders + 924 sounds at horde-300 were ~1,850 of the
// graph's 6,610 nodes, recomposed by EVERY frame's walk (three's walk
// visits every child, visible or not — 2026-08-25 profile); detached, they
// cost only their own tick, and only while audible.
//
// --- The audibility cull on top: at 15× refDistance the panner rolloff has
// a sound under 1/15 gain — inaudible under any horde mix — so beyond OUT
// the loop stops and the tick skips the matrix + panner work entirely; back
// inside IN it resumes. Two radii so a pacing body at the boundary cannot
// flap. Ambience (refDistance ≥ 40 — the Director's ring) and bodyless
// emitters are never culled.
const AUDIO_CULL_OUT = 15 // × refDistance — silence and stop updating beyond this
const AUDIO_CULL_IN = 12 // × refDistance — resume inside this
/** Nodes a ONE-SHOT emitter may ring at once (ADR 0068): a 6-tick rifle
 *  cadence over a ~0.4 s report needs 3 for gapless tails; a 4th would be
 *  buried under the newest anyway. Loops always use exactly one. */
const ONESHOT_POOL = 3

/** Pure pick of the next one-shot take (ADR 0068): uniform over the OTHER
 *  takes, so two fires in a row never repeat a buffer (with one take there is
 *  nothing to avoid). `rand` is the caller's 0..1 draw — injected so the
 *  choice is testable. */
export function nextAlt(last: number, count: number, rand: number): number {
  if (count <= 1) return 0
  const step = 1 + Math.min(count - 2, Math.floor(rand * (count - 1)))
  return (last + step) % count
}

/** Pure cull decision — the testable half of the audibility cull. `null`
 *  means hold the current state (the hysteresis band, or already there). */
export function cullDecision(culled: boolean, d2: number, refDistance: number): 'out' | 'in' | null {
  const r2 = refDistance * refDistance
  if (!culled && d2 > r2 * AUDIO_CULL_OUT * AUDIO_CULL_OUT) return 'out'
  if (culled && d2 < r2 * AUDIO_CULL_IN * AUDIO_CULL_IN) return 'in'
  return null
}

export interface EmitterSignals {
  drive: { gain: number; rate: number } | null
  /** One-shot should fire this frame (edge detected). */
  fire: boolean
}

/** Pure per-frame emitter decision — the testable core. `prev` carries the
 *  last frame's flags/action seq for edge detection (mutated in place). */
export function emitterFrame(
  em: AudioEmitter,
  s: AudioDriveState,
  actionSeq: number,
  action: number,
  prev: { flags: number; actionSeq: number },
): EmitterSignals {
  const out: EmitterSignals = { drive: null, fire: false }
  if (em.drive) {
    const d = em.drive(s)
    out.drive = { gain: Math.max(0, d.gain), rate: d.rate ?? 1 }
  }
  if (em.onFlag !== undefined && em.onFlag !== 0 && (s.animFlags & em.onFlag) !== 0 && (prev.flags & em.onFlag) === 0) {
    out.fire = true
  }
  if (em.onAction !== undefined && actionSeq !== prev.actionSeq) {
    const match = Array.isArray(em.onAction) ? em.onAction.includes(action) : action === em.onAction
    if (match) out.fire = true
  }
  prev.flags = s.animFlags
  prev.actionSeq = actionSeq
  return out
}

interface EmitterInst {
  /** The loop node — and one-shot pool slot 0 (`shots[0] === sound`). */
  sound: THREE.PositionalAudio
  /** One-shot pool (ADR 0068), grown lazily to ONESHOT_POOL: a new fire takes
   *  a free node so the previous report's tail rings out instead of being
   *  cut by its own successor. All parented to the one holder. */
  shots: THREE.PositionalAudio[]
  /** The takes: [src, ...alts] resolved to buffers, and the last one played. */
  bufs: AudioBuffer[]
  lastBuf: number
  holder: THREE.Group
  em: AudioEmitter
  prev: { flags: number; actionSeq: number }
  bodyPart: string | undefined
  /** Audibility-culled: any loop is stopped and the tick skips this
   *  emitter's matrix + panner work until it walks back into earshot. */
  culled: boolean
}

export class AudioSync {
  readonly listener: THREE.AudioListener
  private instances = new Map<number, EmitterInst[]>()
  private buffers = new Map<string, Promise<AudioBuffer | null>>()
  private loader = new THREE.AudioLoader()
  /** Volume multipliers from settings — read once per frame, applied per emitter. */
  private sfxMul = 1
  private ambienceMul = 0.8

  // No scene parameter, deliberately: emitters never join the scene graph
  // (the block at the top of this file) — the listener rides the camera and
  // every holder is a detached root this class composes itself.
  constructor(
    private views: Views,
    camera: THREE.Camera,
  ) {
    this.listener = new THREE.AudioListener()
    camera.add(this.listener)
  }

  /** Autoplay policy: call from a user-gesture handler once. */
  /**
   * The WORLD was replaced (joinMatch): drop everything. Entity ids carry
   * over between worlds and name different things, so the per-frame sweep —
   * which only drops MISSING ids — would keep the old world's state on
   * whatever reuses them.
   * A bind still loading sees its array orphaned and adds nothing.
   */
  reset(): void {
    for (const insts of this.instances.values()) for (const i of insts) i.sound.stop()
    this.instances.clear()
  }

  resume(): void {
    const ctx = this.listener.context
    if (ctx.state === 'suspended') void ctx.resume()
  }

  /** Set the master volume (0-1). Delegates to the AudioListener's gain node. */
  setMasterVolume(v: number): void {
    this.listener.setMasterVolume(Math.max(0, Math.min(1, v)))
  }

  private buffer(src: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(src)
    if (!p) {
      p = this.loader.loadAsync(src).catch((err) => {
        console.error(`audio failed to load (${src}):`, err)
        return null
      })
      this.buffers.set(src, p)
    }
    return p
  }

  frame(world: SimWorld, _dt: number, fx: VehicleFxState): void {
    // Read volume settings once per frame (3 localStorage reads, not per-emitter)
    const raw = (k: string): number => {
      const v = localStorage.getItem(`schizo.setting.${k}`)
      return v === null || v.trim() === '' ? 1 : Math.max(0, Math.min(1, Number(v)))
    }
    const master = raw('audio.master')
    const sfx = raw('audio.sfx')
    const ambience = raw('audio.ambience')
    this.listener.setMasterVolume(master)
    this.sfxMul = sfx
    this.ambienceMul = ambience
    // The listener's world position, once per frame — every emitter's cull
    // distance measures against it.
    this.listener.getWorldPosition(_lp)

    for (const ent of world.entities.values()) {
      const audio = this.views[ent.defName]?.audio
      if (!audio) continue
      if (!this.instances.has(ent.id)) {
        this.instances.set(ent.id, [])
        void this.bind(world, ent, audio)
      }
    }
    for (const [id, insts] of this.instances) {
      const ent = world.entities.get(id)
      if (!ent) {
        for (const i of insts) i.sound.stop()
        this.instances.delete(id)
        continue
      }
      // Max wheel slip (for a tire-screech loop) from the shared fx state —
      // screech is INSTANT on slip (not heat), so it uses raw slip.
      let maxWheelSlip = 0
      const vfx = fx.get(id)
      if (vfx) for (const w of Object.values(vfx.wheels)) if (w.slip > maxWheelSlip) maxWheelSlip = w.slip
      for (const i of insts) this.emitterTick(world, ent, i, maxWheelSlip)
    }
  }

  private async bind(world: SimWorld, ent: EntityInst, audio: Record<string, AudioEmitter>): Promise<void> {
    const insts = this.instances.get(ent.id)
    if (!insts) return
    for (const em of Object.values(audio)) {
      const loaded = await Promise.all([em.src, ...(em.alts ?? [])].map((u) => this.buffer(u)))
      const bufs = loaded.filter((b): b is AudioBuffer => b !== null)
      const buf = bufs[0]
      if (!buf || !world.entities.has(ent.id)) continue
      if (this.instances.get(ent.id) !== insts) return // reset() while loading
      // Deliberately NOT scene.add'd — see the emitters-outside-the-graph
      // block at the top. The holder is a detached root `emitterTick`
      // composes by hand; the sound's own local transform never changes.
      const holder = new THREE.Group()
      const sound = new THREE.PositionalAudio(this.listener)
      sound.setBuffer(buf)
      sound.setRefDistance(em.refDistance ?? 4)
      sound.setVolume(em.volume ?? 1)
      sound.matrixAutoUpdate = false
      holder.add(sound)
      if (em.drive) {
        sound.setLoop(true)
        sound.setVolume(0) // idles until the drive raises it
        sound.play()
      }
      insts.push({
        sound,
        shots: [sound],
        bufs,
        lastBuf: 0,
        holder,
        em,
        prev: { flags: ent.animFlags, actionSeq: ent.animActionSeq ?? 0 },
        bodyPart: em.part,
        culled: false,
      })
    }
  }

  private emitterTick(world: SimWorld, ent: EntityInst, i: EmitterInst, maxWheelSlip: number): void {
    const bodyId = i.bodyPart ? ent.partIds.get(i.bodyPart) : ent.partIds.values().next().value
    const rec = bodyId !== undefined ? world.bodies.get(bodyId) : undefined
    // Ambience = high refDistance (Director=50). Everything else = SFX.
    const isAmbience = (i.em.refDistance ?? 4) >= 40
    // The audibility cull (tunables at the top). Never for ambience or a
    // bodyless emitter — there is no distance to be far at.
    if (rec && !isAmbience) {
      const dx = rec.currPos[0] - _lp.x
      const dy = rec.currPos[1] - _lp.y
      const dz = rec.currPos[2] - _lp.z
      const d = cullDecision(i.culled, dx * dx + dy * dy + dz * dz, i.em.refDistance ?? 4)
      if (d === 'out') {
        for (const n of i.shots) if (n.isPlaying) n.stop()
        i.culled = true
      } else if (d === 'in') {
        if (i.em.drive && i.sound.buffer) i.sound.play()
        i.culled = false
      }
    }
    // Bodyless entities (Director) still run drive/fire — ambience is a loop
    // that needs its gain set even when there's no body to position.
    // A worn thing borrows its wearer's anim lanes — see AudioDriveState.worn.
    const on = world.wornOn(ent.id)
    const wearer = on ? world.entities.get(on.wearer) : undefined
    const s: AudioDriveState = {
      speed: rec ? Math.hypot((rec.currPos[0] - rec.prevPos[0]) * 60, (rec.currPos[2] - rec.prevPos[2]) * 60) : 0,
      possessed: ent.possessedBy !== null,
      animFlags: ent.animFlags,
      animState: ent.animState,
      maxWheelSlip,
      worn: wearer ? { animState: wearer.animState, animFlags: wearer.animFlags } : null,
    }
    // `emitterFrame` runs even while culled — its `prev` edge bookkeeping
    // must stay current, or a stale action seq would mis-fire a one-shot the
    // frame the emitter walks back into earshot. Only the OUTPUTS are muted.
    const sig = emitterFrame(i.em, s, ent.animActionSeq ?? 0, ent.animAction ?? 0, i.prev)
    if (i.culled) return
    const channelMul = isAmbience ? this.ambienceMul : this.sfxMul
    if (sig.drive) {
      i.sound.setVolume(sig.drive.gain * (i.em.volume ?? 1) * channelMul)
      i.sound.setPlaybackRate(sig.drive.rate)
    }
    if (sig.fire && i.bufs.length > 0) {
      // ADR 0068: a free pool node (grown to the cap, else steal slot 0) so
      // the last report's tail rings out; a fresh take, never the same one
      // twice in a row; a small pitch jitter. A DRIVEN emitter keeps its one
      // node — a loop restarting on another buffer would be two loops.
      let node = i.em.drive ? i.sound : i.shots.find((n) => !n.isPlaying)
      if (!node) {
        if (i.shots.length < ONESHOT_POOL) {
          node = new THREE.PositionalAudio(this.listener)
          node.setRefDistance(i.em.refDistance ?? 4)
          node.matrixAutoUpdate = false
          i.holder.add(node)
          i.shots.push(node)
        } else {
          node = i.shots[0]
        }
      }
      i.lastBuf = nextAlt(i.lastBuf, i.bufs.length, Math.random())
      if (node.isPlaying) node.stop()
      node.setBuffer(i.bufs[i.lastBuf])
      node.setVolume((i.em.volume ?? 1) * channelMul)
      const j = i.em.rateJitter ?? 0
      node.setPlaybackRate(j > 0 ? 1 + (Math.random() * 2 - 1) * j : 1)
      node.play()
    }
    // The matrix + panner pass — the work the scene walk used to do for the
    // holder — ONLY while a node is playing: a silent emitter's panner
    // position cannot matter, and at an idle horde-300 that is ~900 one-shot
    // emitters paying nothing. Runs AFTER the fire above, so a fresh
    // one-shot's first audio frame already carries its position.
    if (rec) {
      let playing = false
      for (const n of i.shots) if (n.isPlaying) { playing = true; break }
      if (playing) {
        i.holder.position.set(rec.currPos[0], rec.currPos[1], rec.currPos[2])
        i.holder.updateMatrixWorld(true)
      }
    }
  }
}
