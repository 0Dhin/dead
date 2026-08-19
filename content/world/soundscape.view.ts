import * as THREE from 'three'
import type { EnvFrame, View } from '@schizo/client'
import { settings } from '../ui/kit.view'
import { crossfadeGains } from './soundscape-mix.view'
import baseUrl from './baselayerambience.mp3?url'
import bedAUrl from './ambience.mp3?url'
import bedBUrl from './ambience2.mp3?url'
import waveUrl from './wavestart.mp3?url'

/**
 * WHERE THE WORLD'S AMBIENCE LIVES, and it is not on the Director any more.
 *
 * It used to hang off `content/creatures/director/view.ts` as a single
 * positional loop at the origin, which hard-cut at the buffer end. That file
 * is gone — it had become an empty `ViewDef` kept by a comment claiming "the
 * manifest needs a view to register", which is not true (`platform` and
 * `warehouse` register with none, and every consumer does an optional lookup).
 * The layered soundscape below replaced it: it can crossfade and it can read
 * the wave clock, neither of which a single loop could.
 */
/**
 * Layered world soundscape.
 *
 * ViewDef.audio cannot do this: a `drive` loop is `setLoop(true)`, which
 * hard-cuts at the buffer end — that is the abrupt join we already shipped
 * on the Director. The environment update hook already sees the Director
 * and has dt, so the mixer lives here as non-positional THREE.Audio on
 * the same listener AudioSync mounted on the camera.
 *
 * Layers:
 *  · base — always on once the AudioContext is running. Native `setLoop(true)`
 *    so a single bed cannot die at the buffer end (the dt-clocked chain
 *    used to miss the restart). Autoplay still needs a click.
 *  · beds — ambience.mp3 then ambience2.mp3 then back, overlapped with an
 *    equal-power crossfade timed off AudioContext.currentTime.
 *  · wave — wavestart.mp3, a short stinger, faded in on the START of
 *    wave 2 and every wave after (pauseCd falling edge, wave >= 2).
 */

/** Seconds of overlap between the cycling beds. Shortest bed is ~2 min;
 *  4 s is a blend you hear as weather changing, not as a loop point. */
const BED_FADE = 4
/** Fade-in from silence the first time the context starts, so the first
 *  gesture does not slam the whole mix in on one sample. */
const INTRO_FADE = 2.4
/** Wave stinger fade-in. The clip is ~11 s; a 1.6 s rise lets it arrive
 *  without a slap over the beds. */
const WAVE_FADE = 1.6
/** Wave number that first earns the stinger. Wave 1 is the opening quiet. */
const WAVE_STINGER_FROM = 2

/** Layer gains, pre-settings. Base sits under the cycling beds; the
 *  stinger has to read over both. */
const BASE_GAIN = 0.42
const BED_GAIN = 0.38
const WAVE_GAIN = 0.72

const DIRECTOR_DEF = 'director'

const load = (src: string): Promise<AudioBuffer | null> =>
  new THREE.AudioLoader().loadAsync(src).catch((err: unknown) => {
    console.error(`soundscape failed to load (${src}):`, err)
    return null
  })

const listenerOf = (camera: THREE.Object3D): THREE.AudioListener | null => {
  for (const child of camera.children) {
    if (child instanceof THREE.AudioListener) return child
  }
  return null
}

/**
 * The ambience mix, read through the SETTINGS STORE rather than from
 * localStorage directly.
 *
 * This file used to declare its own copy of the key string and its own default
 * of 0.8, while the store's `DEFAULTS.ambienceVolume` is 0.6. On a fresh
 * profile the slider therefore read 0.6 while the world mixed at 0.8, and
 * "reset all" audibly LOWERED the ambience it claimed to restore — two owners
 * of one number, which is exactly what `DEFAULTS` exists to prevent, and its
 * own doc says defaults live in one place so reset "cannot drift".
 */
const ambienceMul = (): number => settings.ambienceVolume()

class Voice {
  readonly node: THREE.Audio
  age = -1

  constructor(listener: THREE.AudioListener) {
    this.node = new THREE.Audio(listener)
  }

  get live(): boolean {
    return this.node.isPlaying
  }

  start(buf: AudioBuffer, loop = false): void {
    this.node.setBuffer(buf)
    this.node.setLoop(loop)
    if (this.node.isPlaying) this.node.stop()
    this.node.play()
    this.age = 0
  }

  stop(): void {
    if (this.node.isPlaying) this.node.stop()
    this.age = -1
  }

  tick(dt: number): void {
    if (this.age >= 0) this.age += dt
  }

  setVolume(v: number): void {
    this.node.setVolume(v < 0 ? 0 : v)
  }
}

/** Two voices on a playlist, equal-power overlap at each join. */
class CrossfadeChain {
  private readonly ctx: AudioContext
  private readonly a: Voice
  private readonly b: Voice
  private cur = 0
  private nextOn = false
  private idx = 0
  /** AudioContext time when the current clip started — NOT frame dt.
   *  Frame dt lags (tab throttle, the 0.25s clamp) and the source then
   *  ends while this chain still thinks it has minutes left. */
  private t0 = 0

  constructor(listener: THREE.AudioListener) {
    this.ctx = listener.context
    this.a = new Voice(listener)
    this.b = new Voice(listener)
  }

  /** Begin the first clip. No-op if the buffer is missing. */
  begin(bufs: (AudioBuffer | null)[]): void {
    const first = bufs[0]
    if (!first) return
    this.idx = 0
    this.nextOn = false
    this.cur = 0
    this.b.stop()
    this.a.start(first)
    this.t0 = this.ctx.currentTime
  }

  get playing(): boolean {
    return this.a.live || this.b.live
  }

  private outgoing(): Voice {
    return this.cur === 0 ? this.a : this.b
  }

  private incoming(): Voice {
    return this.cur === 0 ? this.b : this.a
  }

  private promote(n: number): void {
    this.outgoing().stop()
    this.cur = 1 - this.cur
    this.idx = (this.idx + 1) % n
    this.nextOn = false
    this.t0 = this.ctx.currentTime
  }

  /**
   * Advance the chain. `fade` is the overlap; `master` is the layer gain
   * already multiplied by the ambience setting and the intro fade.
   */
  tick(bufs: (AudioBuffer | null)[], fade: number, master: number): void {
    if (!this.playing) return
    const n = bufs.length
    if (n === 0) return
    const curBuf = bufs[this.idx % n]
    if (!curBuf) return
    const elapsed = this.ctx.currentTime - this.t0
    const nxt = bufs[(this.idx + 1) % n]
    const mix = crossfadeGains(elapsed, curBuf.duration, fade)

    if (mix.nextShouldPlay && !this.nextOn && nxt) {
      this.incoming().start(nxt)
      this.nextOn = true
    }

    const outgoing = this.outgoing()
    const incoming = this.incoming()
    outgoing.setVolume(mix.current * master)
    if (this.nextOn) incoming.setVolume(mix.next * master)

    // Source ended (decoder shorter than duration, tab freeze, etc.):
    // don't sit on a dead voice waiting for a clock that already passed.
    if (!outgoing.live) {
      if (!this.nextOn && nxt) incoming.start(nxt)
      this.promote(n)
      incoming.setVolume(master)
      return
    }

    if (elapsed >= curBuf.duration && this.nextOn) this.promote(n)
  }
}

export function makeSoundscape(view: View): { update: (f: EnvFrame) => void } {
  let listener: THREE.AudioListener | null = null
  let base: Voice | null = null
  let beds: CrossfadeChain | null = null
  let wave: Voice | null = null

  let bufs: {
    base: AudioBuffer | null
    a: AudioBuffer | null
    b: AudioBuffer | null
    wave: AudioBuffer | null
  } | null = null
  void Promise.all([load(baseUrl), load(bedAUrl), load(bedBUrl), load(waveUrl)]).then(([baseB, a, b, w]) => {
    bufs = { base: baseB, a, b, wave: w }
  })

  let intro = 0
  let directorId: number | null = null
  let prevPause = 0
  let waveAge = -1

  const directorOf = (f: EnvFrame): { wave: number; pauseCd: number } => {
    let ent = directorId === null ? undefined : f.world.entities.get(directorId)
    if (ent === undefined || ent.defName !== DIRECTOR_DEF) {
      directorId = null
      for (const [id, e] of f.world.entities) {
        if (e.defName === DIRECTOR_DEF) {
          directorId = id
          ent = e
          break
        }
      }
    }
    const st = ent?.state as { wave?: unknown; pauseCd?: unknown } | undefined
    return {
      wave: typeof st?.wave === 'number' ? st.wave : 0,
      pauseCd: typeof st?.pauseCd === 'number' ? st.pauseCd : 0,
    }
  }

  const boot = (got: THREE.AudioListener): void => {
    listener = got
    base = new Voice(got)
    beds = new CrossfadeChain(got)
    wave = new Voice(got)
  }

  return {
    update(f: EnvFrame): void {
      let ear = listener
      if (!ear) {
        const found = listenerOf(view.camera)
        if (!found) return
        boot(found)
        ear = found
      }
      if (!bufs) return
      if (ear.context.state !== 'running') return

      // Native loop on the base bed: isPlaying is the truth, not our age
      // clock. If the source ever dies we start it again immediately.
      if (base && bufs.base && !base.live) base.start(bufs.base, true)
      if (beds && !beds.playing && (bufs.a || bufs.b)) {
        const list = [bufs.a, bufs.b].filter((x): x is AudioBuffer => x !== null)
        if (list.length > 0) beds.begin(list)
      }

      intro = Math.min(1, intro + f.dt / INTRO_FADE)
      const mul = ambienceMul() * intro

      if (base?.live) base.setVolume(BASE_GAIN * mul)
      const bedList = [bufs.a, bufs.b].filter((x): x is AudioBuffer => x !== null)
      beds?.tick(bedList, BED_FADE, BED_GAIN * mul)

      const clock = directorOf(f)
      // The Director bumps `wave` at the CLEAR and spends pauseCd as the
      // breather; the incoming wave actually STARTS when that clock hits 0.
      const started = prevPause > 0 && clock.pauseCd === 0 && clock.wave >= WAVE_STINGER_FROM
      prevPause = clock.pauseCd
      if (started && wave && bufs.wave) {
        wave.start(bufs.wave)
        waveAge = 0
      }
      if (wave && wave.live && bufs.wave) {
        wave.tick(f.dt)
        waveAge = wave.age
        const rise = Math.min(1, waveAge / WAVE_FADE)
        wave.setVolume(WAVE_GAIN * mul * rise)
        if (waveAge >= bufs.wave.duration) wave.stop()
      }
    },
  }
}
