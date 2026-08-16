import * as THREE from 'three'
import type { EntityInst, SimWorld } from '@schizo/engine'
import type { AudioDriveState, AudioEmitter, Views } from '../def'
import type { VehicleFxState } from './vehicleFx'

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
  sound: THREE.PositionalAudio
  holder: THREE.Group
  em: AudioEmitter
  prev: { flags: number; actionSeq: number }
  bodyPart: string | undefined
}

export class AudioSync {
  readonly listener: THREE.AudioListener
  private instances = new Map<number, EmitterInst[]>()
  private buffers = new Map<string, Promise<AudioBuffer | null>>()
  private loader = new THREE.AudioLoader()
  /** Volume multipliers from settings — read once per frame, applied per emitter. */
  private sfxMul = 1
  private ambienceMul = 0.8

  constructor(
    private scene: THREE.Scene,
    private views: Views,
    camera: THREE.Camera,
  ) {
    this.listener = new THREE.AudioListener()
    camera.add(this.listener)
  }

  /** Autoplay policy: call from a user-gesture handler once. */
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
        for (const i of insts) {
          i.sound.stop()
          i.holder.removeFromParent()
        }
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
      const buf = await this.buffer(em.src)
      if (!buf || !world.entities.has(ent.id)) continue
      const holder = new THREE.Group()
      this.scene.add(holder)
      const sound = new THREE.PositionalAudio(this.listener)
      sound.setBuffer(buf)
      sound.setRefDistance(em.refDistance ?? 4)
      sound.setVolume(em.volume ?? 1)
      holder.add(sound)
      if (em.drive) {
        sound.setLoop(true)
        sound.setVolume(0) // idles until the drive raises it
        sound.play()
      }
      insts.push({ sound, holder, em, prev: { flags: ent.animFlags, actionSeq: ent.animActionSeq ?? 0 }, bodyPart: em.part })
    }
  }

  private emitterTick(world: SimWorld, ent: EntityInst, i: EmitterInst, maxWheelSlip: number): void {
    const bodyId = i.bodyPart ? ent.partIds.get(i.bodyPart) : ent.partIds.values().next().value
    const rec = bodyId !== undefined ? world.bodies.get(bodyId) : undefined
    if (rec) {
      i.holder.position.set(rec.currPos[0], rec.currPos[1], rec.currPos[2])
    }
    // Bodyless entities (Director) still run drive/fire — ambience is a loop
    // that needs its gain set even when there's no body to position.
    const s: AudioDriveState = {
      speed: rec ? Math.hypot((rec.currPos[0] - rec.prevPos[0]) * 60, (rec.currPos[2] - rec.prevPos[2]) * 60) : 0,
      possessed: ent.possessedBy !== null,
      animFlags: ent.animFlags,
      animState: ent.animState,
      maxWheelSlip,
    }
    const sig = emitterFrame(i.em, s, ent.animActionSeq ?? 0, ent.animAction ?? 0, i.prev)
    // Ambience = high refDistance (Director=50). Everything else = SFX.
    const isAmbience = (i.em.refDistance ?? 4) >= 40
    const channelMul = isAmbience ? this.ambienceMul : this.sfxMul
    if (sig.drive) {
      i.sound.setVolume(sig.drive.gain * (i.em.volume ?? 1) * channelMul)
      i.sound.setPlaybackRate(sig.drive.rate)
    }
    if (sig.fire && i.sound.buffer) {
      i.sound.setVolume((i.em.volume ?? 1) * channelMul)
      if (i.sound.isPlaying) i.sound.stop()
      i.sound.play()
    }
  }
}
