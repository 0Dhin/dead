import * as THREE from 'three'
import { directorNum, directorReader } from './director.view'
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
 *  · base — always on once the AudioContext is running. `loop` on the
 *    element so a single bed cannot die at its end (the dt-clocked chain
 *    used to miss the restart). Autoplay still needs a click.
 *  · beds — ambience.mp3 then ambience2.mp3 then back, overlapped with an
 *    equal-power crossfade timed off each element's own playback clock.
 *  · wave — wavestart.mp3, a short stinger, faded in on the START of
 *    wave 2 and every wave after (pauseCd falling edge, wave >= 2).
 *
 * ── THE BEDS ARE STREAMED, AND THAT IS THE POINT ──────────────────────────
 *
 * The three long layers used to arrive through `THREE.AudioLoader`, which is
 * `decodeAudioData` — the WHOLE file becomes an AudioBuffer of 32-bit floats
 * that lives as long as the tab. At their real lengths that is 415 s + 180 s
 * + 128 s, or roughly 160 + 69 + 49 MB of PCM: ~280 MB of a phone's budget
 * spent on a background wash nobody is looking at, before the world has drawn
 * a triangle.
 *
 * So a bed is an `<audio>` element handed to
 * `THREE.Audio.setMediaElementSource`, which decodes a few seconds ahead and
 * feeds the SAME gain node the decoded voices use. Nothing downstream of the
 * gain changed, which is why the mix below is the mix that was here before.
 *
 * The trade, stated plainly: `setMediaElementSource` sets
 * `hasPlaybackControl = false` on the three object, so `play`/`stop`/`setLoop`
 * /`isPlaying` there are inert and merely warn. The ELEMENT owns transport,
 * the three object owns gain. That split is the whole reason `Stream` exists
 * next to `Voice` rather than being another flag on it.
 *
 * The stinger stays a decoded buffer: it is ~11 s (~180 KB), it has to start
 * on the frame the wave does, and a media element's `play()` is a promise
 * that lands whenever it lands.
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

/** A decoded one-shot. The stinger, and nothing else — see the header. */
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

/** A streamed layer: one `<audio>` element into one THREE.Audio gain node.
 *  Nothing is fetched until `arm()` — an element with no `src` makes no
 *  request — which runs on the first frame the AudioContext is running, so
 *  ~9 MB of beds stay off the boot's critical path. */
class Stream {
  readonly node: THREE.Audio
  private readonly el: HTMLAudioElement
  private readonly src: string
  private wired = false
  /** The element reported an error (404, unsupported codec, decode fail).
   *  The mixer skips a broken layer rather than restarting it every frame. */
  broken = false

  constructor(listener: THREE.AudioListener, src: string, loop: boolean) {
    this.node = new THREE.Audio(listener)
    this.src = src
    this.el = document.createElement('audio')
    this.el.preload = 'auto'
    // Same origin today. Set anyway, because the day these assets move to a
    // CDN a media node without CORS is TAINTED — it plays to the speakers
    // and feeds silence to the graph, which is a bug with no error message.
    this.el.crossOrigin = 'anonymous'
    this.el.loop = loop
    this.node.setVolume(0)
  }

  /** Point the element at its file and splice it into the graph. Once. */
  arm(): void {
    if (this.wired) return
    this.wired = true
    this.el.addEventListener('error', () => {
      this.broken = true
      console.error(`soundscape stream failed (${this.src}):`, this.el.error?.message ?? 'unknown')
    })
    this.el.src = this.src
    // One MediaElementAudioSourceNode per element, ever — a second call on
    // the same element throws. Here, so the fetch and the wiring share a
    // single "the context is live now" moment.
    this.node.setMediaElementSource(this.el)
  }

  /** `paused` flips false synchronously inside `play()` and back to true if
   *  the promise rejects, so this is also "did the last play() take". */
  get playing(): boolean {
    return this.wired && !this.el.paused && !this.el.ended
  }

  /** How far into the clip — the ELEMENT's clock, not the context's. A
   *  stream stalls on a slow network while a wall clock runs on, and the
   *  crossfade would start into a bed the outgoing one has not reached. */
  get elapsed(): number {
    return this.el.currentTime
  }

  /** NaN until `loadedmetadata`; 0 tells the caller to wait rather than
   *  divide by it. */
  get duration(): number {
    const d = this.el.duration
    return Number.isFinite(d) && d > 0 ? d : 0
  }

  set loop(on: boolean) {
    this.el.loop = on
  }

  /** From the top. A rejected `play()` is normal (the context can be running
   *  before the element's own gate is satisfied) and leaves `playing` false,
   *  so the mixer simply asks again next frame. */
  play(): void {
    if (this.broken || !this.wired) return
    this.el.currentTime = 0
    void this.el.play().catch(() => {})
  }

  stop(): void {
    if (!this.wired) return
    this.el.pause()
    this.el.currentTime = 0
  }

  setVolume(v: number): void {
    this.node.setVolume(v < 0 ? 0 : v)
  }
}

/**
 * The cycling beds: a playlist of streams with an equal-power overlap at
 * each join.
 *
 * One stream per bed rather than two voices sharing a playlist, because a
 * media element cannot be in two places at once — the element IS the clip.
 * The overlap is therefore two elements playing at once, which is what the
 * old two-voice arrangement was simulating.
 */
class BedChain {
  private readonly beds: Stream[]
  private cur: Stream | null = null
  private nextOn = false

  constructor(beds: Stream[]) {
    this.beds = beds
  }

  get playing(): boolean {
    return this.beds.some((b) => b.playing)
  }

  /** Hand every bed its `src`. Nothing is fetched before this. */
  arm(): void {
    for (const b of this.beds) b.arm()
  }

  /** The next live bed after `s`, cycling. Returns `s` itself when it is the
   *  only one left standing — the caller reads that as "loop, don't fade". */
  private after(s: Stream | null): Stream | null {
    const live = this.beds.filter((b) => !b.broken)
    if (live.length === 0) return null
    if (!s) return live[0] ?? null
    const i = live.indexOf(s)
    if (i < 0) return live[0] ?? null
    return live[(i + 1) % live.length] ?? null
  }

  /** Begin the first bed. No-op if every bed is broken. */
  begin(): void {
    const first = this.after(null)
    if (!first) return
    for (const b of this.beds) b.stop()
    this.cur = first
    this.nextOn = false
    first.loop = this.after(first) === first
    first.play()
  }

  /**
   * Advance the chain. `fade` is the overlap; `master` is the layer gain
   * already multiplied by the ambience setting and the intro fade.
   */
  tick(fade: number, master: number): void {
    const cur = this.cur
    if (!cur || !this.playing) return
    const nxt = this.after(cur)

    // Only one bed survived. It cannot cross-fade with itself, so it loops
    // and holds — a join you can hear beats an ambience that stops.
    if (nxt === cur) {
      cur.loop = true
      cur.setVolume(master)
      return
    }

    const dur = cur.duration
    // `loadedmetadata` has not landed: hold and wait. Dividing by a NaN
    // duration would fade to the next bed on the first frame.
    if (dur <= 0) {
      cur.setVolume(master)
      return
    }

    const mix = crossfadeGains(cur.elapsed, dur, fade)
    if (mix.nextShouldPlay && !this.nextOn && nxt) {
      nxt.loop = false
      nxt.play()
      this.nextOn = true
    }
    cur.setVolume(mix.current * master)
    if (this.nextOn && nxt) nxt.setVolume(mix.next * master)

    // The element ended or died (stall, short decode, tab freeze): don't sit
    // on a dead stream waiting for a clock that already passed.
    if (!cur.playing) {
      if (nxt) {
        if (!this.nextOn) {
          nxt.loop = false
          nxt.play()
        }
        nxt.setVolume(master)
      }
      this.promote(nxt)
      return
    }

    if (cur.elapsed >= dur && this.nextOn) this.promote(nxt)
  }

  private promote(nxt: Stream | null): void {
    this.cur?.stop()
    this.cur = nxt
    this.nextOn = false
  }
}

export function makeSoundscape(view: View): { update: (f: EnvFrame) => void } {
  let listener: THREE.AudioListener | null = null
  let base: Stream | null = null
  let beds: BedChain | null = null
  let wave: Voice | null = null

  /** The stinger, and only the stinger, is decoded — see the header. */
  let waveBuf: AudioBuffer | null = null
  /** Set on the first frame the context is running: the src assignments and
   *  the one decode both hang off it, so nothing is fetched before the
   *  player's first gesture. */
  let armed = false

  let intro = 0
  let prevPause = 0
  let waveAge = -1

  const readDirector = directorReader()
  const directorOf = (f: EnvFrame): { wave: number; pauseCd: number } => {
    const st = readDirector(f)
    return { wave: directorNum(st?.wave), pauseCd: directorNum(st?.pauseCd) }
  }

  const boot = (got: THREE.AudioListener): void => {
    listener = got
    base = new Stream(got, baseUrl, true)
    beds = new BedChain([new Stream(got, bedAUrl, false), new Stream(got, bedBUrl, false)])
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
      if (ear.context.state !== 'running') return

      // FIRST GESTURE. The context only reaches `running` after one, so this
      // is the earliest honest moment to spend the network — and the last
      // moment the boot can be blamed for it.
      if (!armed) {
        armed = true
        base?.arm()
        beds?.arm()
        void load(waveUrl).then((buf) => {
          waveBuf = buf
        })
      }

      intro = Math.min(1, intro + f.dt / INTRO_FADE)
      const mul = ambienceMul() * intro

      // The element's own `loop` is the truth for the base bed, not our age
      // clock. If the stream ever dies we ask it to start again.
      if (base && !base.broken && !base.playing) base.play()
      if (base?.playing) base.setVolume(BASE_GAIN * mul)

      if (beds && !beds.playing) beds.begin()
      beds?.tick(BED_FADE, BED_GAIN * mul)

      const clock = directorOf(f)
      // The Director bumps `wave` at the CLEAR and spends pauseCd as the
      // breather; the incoming wave actually STARTS when that clock hits 0.
      const started = prevPause > 0 && clock.pauseCd === 0 && clock.wave >= WAVE_STINGER_FROM
      prevPause = clock.pauseCd
      if (started && wave && waveBuf) {
        wave.start(waveBuf)
        waveAge = 0
      }
      if (wave && wave.live && waveBuf) {
        wave.tick(f.dt)
        waveAge = wave.age
        const rise = Math.min(1, waveAge / WAVE_FADE)
        wave.setVolume(WAVE_GAIN * mul * rise)
        if (waveAge >= waveBuf.duration) wave.stop()
      }
    },
  }
}
