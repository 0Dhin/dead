import * as THREE from 'three'
import type { V3 } from '@schizo/engine'
import type { ShotSpec } from '../def'
import { puffTexture } from './puff'

/**
 * Shot effects: a muzzle flash and a fading tracer line per shot. Two feeds,
 * both in createApp's frame loop: the LOCAL gun relays its exact shot from
 * script state (shotFrom/shotTo), and every REMOTE gun announces shots on the
 * action one-shot lane (animActionSeq) — the replica derives muzzle/direction
 * from the gun pose + wielder aim it already has. Nothing new rides the wire.
 * (A FIRE flags bit was the earlier sketch; rejected — a 1-tick bit can fall
 * between 20 Hz state sends, the seq lane is built for one-shots.)
 *
 * Tracers are POOLED: each shot reuses an idle Line (rewriting its two
 * endpoints + resetting its fade) instead of allocating a material + geometry +
 * Line the GC then reaps 0.09s later. The pool grows to the peak concurrent
 * tracer count and never shrinks, so steady-state fire is allocation-free — the
 * hot-path discipline the whole renderer keeps.
 */

const TRACER_LIFE = 0.09
const FLASH_LIFE = 0.05
// The pre-seam constants, now the DEFAULTS a weapon overrides via
// ViewDef.shot (see ShotSpec): a def that declares nothing renders exactly
// as every gun did before the seam existed.
const FLASH_TINT = 0xffd992
const LIGHT_RANGE = 6
// The wisp: a couple of slow grey sprites that rise off the muzzle after the
// flash dies — the lingering evidence combat-feel.md's VFX row asks for.
// Scaled by the weapon's flash size; sustained fire stacks them into a haze.
const WISP_PER_SHOT = 2
const WISP_LIFE = 0.9
const WISP_TINT = 0x9aa0a6
const WISP_OPACITY = 0.16 // a breath, not a smokescreen — the flash must stay readable
const WISP_SIZE = 0.06
const WISP_RISE = 0.35 // m/s of buoyant drift

/**
 * Alpha below which a burst sprite fragment is DISCARDED rather than blended
 * (ADR 0041 — docs/decisions/0041-a-billboard-discards-or-ao-reads-its-corners.md).
 *
 * On the AO tiers the scene pass writes a `normal` attachment that is not
 * alpha-blended, and a sprite has no `normal` attribute — so a billboard's
 * empty corners overwrote it with garbage and GTAO painted a dark block the
 * size of the quad. Verified live: a stream of impact bursts drew rectangular
 * dark blocks along the cloud edge until this was set.
 *
 * The tracers below are the same class of object (`THREE.Line`, no normal) and
 * are knowingly left alone — the ADR says why.
 */
const BURST_ALPHA_CUTOFF = 0.02

// --- Impact bursts: a pooled particle puff + a positional
// thud at the hit point. Kind by what the ray struck: 'flesh' (the chunky
// core of a hit — BloodFX layers the spray, mist and splats over it, ADR
// 0070), and the rest keyed off the part's surface tag (schizo ADR 0021, via
// surfaceImpactKind) — 'metal' sparks, 'wood' chips, 'concrete' pale grit,
// 'dust' the tan catch-all for dirt and the untagged.
const IMPACT_PARTICLES = 12
// BotW-style puffs: dust/concrete are soft clouds that bloom out, hang
// (slight buoyancy + drag), and fade; flesh stays small, quick, and dark —
// it is the wound's core, and the volume rides BloodFX; metal is a handful of
// tiny fast HDR sparks that die young (the one kind that must BLOOM); wood
// throws heavier chips that drop.
const IMPACT_LIFE: Record<ImpactKind, number> = { flesh: 0.32, dust: 0.7, concrete: 0.5, metal: 0.22, wood: 0.45, glass: 0.3, splash: 0.6 }
const IMPACT_COLOR: Record<ImpactKind, number> = { flesh: 0x9c1f14, dust: 0xcfc0a0, concrete: 0xa8a49b, metal: 0xffc86e, wood: 0x6f5433, glass: 0xd8ecf4, splash: 0xd9eefc }
const IMPACT_SIZE: Record<ImpactKind, number> = { flesh: 0.09, dust: 0.22, concrete: 0.15, metal: 0.05, wood: 0.09, glass: 0.05, splash: 0.17 }
const IMPACT_GRAV: Record<ImpactKind, number> = { flesh: 7, dust: -0.4, concrete: 2, metal: 6, wood: 7, glass: 8, splash: 9 }
const IMPACT_DRAG: Record<ImpactKind, number> = { flesh: 0, dust: 2.5, concrete: 1.8, metal: 0.4, wood: 0.6, glass: 0.3, splash: 0.9 }
const IMPACT_SPREAD: Record<ImpactKind, number> = { flesh: 1.6, dust: 1.1, concrete: 1.3, metal: 2.6, wood: 1.7, glass: 2.2, splash: 2.4 }
// Sparks must clear the bloom threshold or they are grit; everything else
// stays matte (1).
const IMPACT_HDR: Record<ImpactKind, number> = { flesh: 1, dust: 1, concrete: 1, metal: 2.6, wood: 1, glass: 1.7, splash: 1.25 }

export type ImpactKind = 'flesh' | 'dust' | 'concrete' | 'metal' | 'wood' | 'glass' | 'splash'

/** Surface tag → impact kind: the framework's default read of schizo ADR
 *  0021's vocabulary. Untagged (and anything unknown) falls back to the tan
 *  dust every surface got before tags reached the shot. */
export function surfaceImpactKind(surface: string | undefined): ImpactKind {
  switch (surface) {
    case 'metal': return 'metal'
    case 'wood': return 'wood'
    case 'glass': return 'glass'
    case 'concrete':
    case 'tarmac': return 'concrete'
    // A liquid volume's top (ADR 0105): the shot stopped at the surface.
    case 'water': return 'splash'
    default: return 'dust'
  }
}

// Bursts are SPRITES, not THREE.Points: WebGPU's point-list topology is a
// hard 1px (isPoints → PointList in the backend; PointsMaterial.size is
// ignored), which made the old Points bursts invisible. Sprites billboard
// natively on the WebGPU path and give the soft scaled puff the look bible
// wants anyway. One shared material per burst carries color/opacity.
//
// The sprite texture is `render/puff.ts`'s, not a private copy any more. The
// duplicate that used to live here carried the same two defects that file now
// documents — mipmaps flattening a distant sprite into a uniform block, and
// black fully-transparent texels bleeding a dark rim under bilinear — and a
// second copy meant fixing them twice. A burst takes its colour from
// `mat.color`, so only the texture's ALPHA is load-bearing here.
interface Burst {
  sprites: THREE.Sprite[]
  mat: THREE.SpriteMaterial
  vel: Float32Array
  kind: ImpactKind
  t: number // seconds since spawned; >= its life means idle
}

interface Wisp {
  sprite: THREE.Sprite
  mat: THREE.SpriteMaterial
  vel: Float32Array // one xyz
  size: number
  t: number // >= WISP_LIFE means idle
}

interface Tracer {
  line: THREE.Line
  mat: THREE.LineBasicMaterial
  pos: THREE.BufferAttribute
  t: number // seconds since fired; >= TRACER_LIFE means idle (free to reuse)
}

/**
 * Pool ceilings. Each pool grows on demand and never shrinks, so without a
 * cap a long firefight left hundreds of sprites in the scene for the session
 * (566 counted after one, most of them idle). At the cap the OLDEST live entry
 * is reused — a tracer or a puff cut short by a frame is invisible, an
 * unbounded pool is not. Sized to the sustained-fire high-water marks
 * (~12 rps: ~2 tracers, ~24 wisps, ~9 bursts) with room over them.
 */
const TRACER_POOL_MAX = 12
const WISP_POOL_MAX = 48
const BURST_POOL_MAX = 24

/** The entry furthest through its life — what a full pool gives up. */
const oldest = <T extends { t: number }>(xs: readonly T[]): T => {
  let o = xs[0]!
  for (const x of xs) if (x.t > o.t) o = x
  return o
}

export class ShotFX {
  private tracers: Tracer[] = []
  private bursts: Burst[] = []
  private wisps: Wisp[] = []
  private flash: THREE.Mesh
  private flashMat: THREE.MeshBasicMaterial
  private flashT = FLASH_LIFE
  private flashSize = 1
  // The muzzle light: ONE point light repositioned per shot (like the flash
  // mesh — the newest shot wins a same-frame collision, which nobody can see
  // at 50 ms). BUILT ONCE IN THE CONSTRUCTOR, AND IT STAYS (ADR 0011): a
  // light entering or leaving the scene — visible counts — changes the light
  // count and recompiles every lit material's pipeline, and the first cut of
  // this toggled `visible` per shot, which recompiled the WORLD on every
  // trigger pull. Felt immediately as shooting being choppy. On and off are
  // an intensity dimmer; the cost is one light slot that shades to nothing.
  private muzzleLight: THREE.PointLight
  private lightPeak = 0
  // Impact thuds: buffers synthesized ONCE per kind on the listener's own
  // context (no asset files at the framework layer), played through a small
  // pool of positional nodes at the hit point. No listener → silent FX.
  private thuds = new Map<ImpactKind, AudioBuffer>()
  private thudPool: Array<{ holder: THREE.Group; sound: THREE.PositionalAudio }> = []

  constructor(
    private scene: THREE.Scene,
    private listener?: THREE.AudioListener,
  ) {
    // Color is set per shot (the weapon may tint it); shot() applies the HDR
    // push there — lit scene surfaces top out ~1.1 in the linear pass, so the
    // bloom threshold (view.ts) can only isolate emitters that go brighter.
    this.flashMat = new THREE.MeshBasicMaterial({ color: FLASH_TINT, transparent: true, opacity: 0.95 })
    this.flash = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), this.flashMat)
    this.flash.visible = false
    scene.add(this.flash)
    // In the scene from frame one so its pipelines compile during load — see
    // the field's ADR 0011 note. Intensity 0 until a weapon's shot asks.
    this.muzzleLight = new THREE.PointLight(FLASH_TINT, 0, LIGHT_RANGE)
    scene.add(this.muzzleLight)
    puffTexture() // warm the shared burst sprite texture — not on the first shot
  }

  /** Add one idle tracer to the pool. Endpoints are rewritten per shot, so its
   *  bounds go stale — skip frustum culling rather than recompute them. */
  private makeTracer(): Tracer {
    const geo = new THREE.BufferGeometry()
    const pos = new THREE.BufferAttribute(new Float32Array(6), 3)
    pos.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('position', pos)
    const mat = new THREE.LineBasicMaterial({ color: 0xffe9b0, transparent: true, opacity: 0.9 })
    mat.color.multiplyScalar(2.2) // over bloom threshold: tracers glow, walls don't
    const line = new THREE.Line(geo, mat)
    line.frustumCulled = false
    line.visible = false
    this.scene.add(line)
    const tr: Tracer = { line, mat, pos, t: TRACER_LIFE }
    this.tracers.push(tr)
    return tr
  }

  shot(from: V3, to: V3, spec?: ShotSpec): void {
    // A weapon that is not a gun (ADR 0074) opts out of the barrel half of this
    // — flash, tracer and smoke together — and keeps everything the CALLER does
    // with a landed hit: the burst, the bleed, the hitmarker, the kick. An axe
    // has a hit; it does not have a muzzle.
    if (spec?.tracer === false) return
    // Grab the first idle slot (no closure — this runs on every shot); grow only
    // when every pooled tracer is still mid-fade.
    let tr: Tracer | undefined
    for (const t of this.tracers) {
      if (t.t >= TRACER_LIFE) { tr = t; break }
    }
    if (!tr) tr = this.tracers.length < TRACER_POOL_MAX ? this.makeTracer() : oldest(this.tracers)
    const a = tr.pos.array as Float32Array
    a[0] = from[0]; a[1] = from[1]; a[2] = from[2]
    a[3] = to[0]; a[4] = to[1]; a[5] = to[2]
    tr.pos.needsUpdate = true
    tr.mat.opacity = 0.9
    tr.line.visible = true
    tr.t = 0
    const tint = spec?.flash?.tint ?? FLASH_TINT
    this.flashSize = spec?.flash?.size ?? 1
    // Same HDR push the constructor applies — the tint may change per shot,
    // and it still has to clear the bloom threshold.
    this.flashMat.color.setHex(tint).multiplyScalar(3)
    this.flash.position.set(from[0], from[1], from[2])
    this.flash.scale.setScalar(this.flashSize)
    this.flash.visible = true
    this.flash.matrixWorldAutoUpdate = true
    this.flashT = 0
    // Muzzle smoke, scaled by the same flash size (a bigger bang smokes more).
    for (let i = 0; i < WISP_PER_SHOT; i++) {
      let wp: Wisp | undefined
      for (const c of this.wisps) {
        if (c.t >= WISP_LIFE) { wp = c; break }
      }
      if (!wp && this.wisps.length >= WISP_POOL_MAX) wp = oldest(this.wisps)
      if (!wp) {
        const mat = new THREE.SpriteMaterial({
          map: puffTexture(), color: WISP_TINT, transparent: true,
          opacity: WISP_OPACITY, depthWrite: false, alphaTest: BURST_ALPHA_CUTOFF, // ADR 0041
        })
        const sprite = new THREE.Sprite(mat)
        // A hidden pooled sprite is not walked — see `makeBurst`.
        sprite.visible = false
        sprite.matrixWorldAutoUpdate = false
        this.scene.add(sprite)
        wp = { sprite, mat, vel: new Float32Array(3), size: WISP_SIZE, t: WISP_LIFE }
        this.wisps.push(wp)
      }
      wp.sprite.position.set(from[0], from[1], from[2])
      wp.size = WISP_SIZE * this.flashSize
      wp.sprite.scale.set(wp.size, wp.size, 1)
      wp.mat.opacity = WISP_OPACITY
      wp.sprite.visible = true
      wp.sprite.matrixWorldAutoUpdate = true
      wp.vel[0] = (Math.random() - 0.5) * 0.25
      wp.vel[1] = WISP_RISE * (0.7 + Math.random() * 0.6)
      wp.vel[2] = (Math.random() - 0.5) * 0.25
      wp.t = 0
    }
    const peak = spec?.light?.intensity ?? 0
    this.lightPeak = peak
    if (peak > 0) {
      // Color/distance/intensity/position are all uniforms — no pipeline
      // event (ADR 0011). `visible` is never touched.
      this.muzzleLight.color.setHex(tint)
      this.muzzleLight.distance = spec?.light?.range ?? LIGHT_RANGE
      this.muzzleLight.intensity = peak
      this.muzzleLight.position.set(from[0], from[1], from[2])
    }
  }

  /** Add one idle burst to the pool (same growth discipline as tracers). */
  private makeBurst(): Burst {
    const mat = new THREE.SpriteMaterial({
      map: puffTexture(),
      transparent: true,
      opacity: 1,
      depthWrite: false,
      alphaTest: BURST_ALPHA_CUTOFF, // ADR 0041
    })
    const sprites: THREE.Sprite[] = []
    for (let i = 0; i < IMPACT_PARTICLES; i++) {
      const s = new THREE.Sprite(mat)
      s.visible = false
      // `matrixWorldAutoUpdate` follows `visible` on every pooled sprite:
      // three's world-matrix walk skips a subtree with it off, and an
      // invisible sprite was otherwise composing a matrix every frame. At
      // 566 pooled sprites that was a measurable slice of the CPU frame.
      s.matrixWorldAutoUpdate = false
      this.scene.add(s)
      sprites.push(s)
    }
    const b: Burst = { sprites, mat, vel: new Float32Array(IMPACT_PARTICLES * 3), kind: 'dust', t: 99 }
    this.bursts.push(b)
    return b
  }

  /** Synthesize the thud for a kind once — soft low thup for flesh, a drier
   *  mid puff for dust. Sample math only; no asset pipeline at this layer. */
  private thudBuffer(kind: ImpactKind): AudioBuffer | null {
    if (!this.listener) return null
    let buf = this.thuds.get(kind) ?? null
    if (buf) return buf
    const ctx = this.listener.context
    const dur = kind === 'flesh' ? 0.09 : kind === 'metal' ? 0.16 : kind === 'glass' ? 0.12 : kind === 'wood' ? 0.1 : kind === 'splash' ? 0.2 : 0.14
    const n = Math.floor(ctx.sampleRate * dur)
    buf = ctx.createBuffer(1, n, ctx.sampleRate)
    const d = buf.getChannelData(0)
    let lp = 0
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate
      const w = Math.random() * 2 - 1
      if (kind === 'flesh') {
        lp += (w - lp) * 0.12 // heavy lowpass: a wet thup
        d[i] = (lp * 2.4 + Math.sin(2 * Math.PI * 130 * t) * 0.5) * Math.exp(-t * 42)
      } else if (kind === 'glass') {
        // A clink shading into scatter: high inharmonic partials + late noise.
        d[i] = (Math.sin(2 * Math.PI * 3600 * t) * 0.4 + Math.sin(2 * Math.PI * 5150 * t) * 0.25 + lp * 0.45) * Math.exp(-t * 34)
        lp += (w - lp) * 0.65
      } else if (kind === 'metal') {
        // A tink: two close inharmonic partials ringing out — noise stays low.
        d[i] = (Math.sin(2 * Math.PI * 2350 * t) * 0.5 + Math.sin(2 * Math.PI * 3170 * t) * 0.3 + lp * 0.2) * Math.exp(-t * 30)
        lp += (w - lp) * 0.5
      } else if (kind === 'wood') {
        // A thock: a knock's low partial under a fast noise attack.
        lp += (w - lp) * 0.22
        d[i] = (lp * 1.8 + Math.sin(2 * Math.PI * 420 * t) * 0.4) * Math.exp(-t * 48)
      } else if (kind === 'splash') {
        // A plop: a partial that FALLS in pitch (the bubble closing) under a
        // wet, lowpassed hiss that outlasts it.
        lp += (w - lp) * 0.18
        d[i] = (Math.sin(2 * Math.PI * (380 - 1100 * t) * t) * 0.55 * Math.exp(-t * 40) + lp * 1.4 * Math.exp(-t * 16))
      } else {
        lp += (w - lp) * 0.3 // brighter: dirt/grit scatter
        d[i] = lp * 1.6 * Math.exp(-t * 26)
      }
    }
    this.thuds.set(kind, buf)
    return buf
  }

  private playThud(kind: ImpactKind, at: V3): void {
    const buf = this.thudBuffer(kind)
    if (!buf || !this.listener) return
    let slot = this.thudPool.find((s) => !s.sound.isPlaying)
    if (!slot && this.thudPool.length >= 8) return // cap: a volley won't stack 50 nodes
    if (!slot) {
      const holder = new THREE.Group()
      this.scene.add(holder)
      const sound = new THREE.PositionalAudio(this.listener)
      sound.setRefDistance(5)
      holder.add(sound)
      slot = { holder, sound }
      this.thudPool.push(slot)
    }
    slot.holder.position.set(at[0], at[1], at[2])
    slot.sound.setBuffer(buf)
    slot.sound.setVolume(kind === 'flesh' ? 0.8 : kind === 'metal' || kind === 'glass' ? 0.5 : kind === 'splash' ? 0.7 : 0.55)
    slot.sound.play()
  }

  /**
   * An impact at `point`: kind-colored particle puff sprayed around `back`
   * (unit, roughly toward the shooter — surface normal or reversed fire
   * dir both read fine) + the positional thud. Shooter calls it with its
   * exact raycast hit; remote replicas with their derived tracer endpoint.
   */
  impact(point: V3, back: V3, kind: ImpactKind): void {
    let b: Burst | undefined
    for (const c of this.bursts) {
      if (c.t >= IMPACT_LIFE[c.kind]) { b = c; break }
    }
    if (!b) b = this.bursts.length < BURST_POOL_MAX ? this.makeBurst() : oldest(this.bursts)
    b.kind = kind
    b.mat.color.setHex(IMPACT_COLOR[kind]).multiplyScalar(IMPACT_HDR[kind])
    b.mat.opacity = 1
    const size = IMPACT_SIZE[kind]
    const spread = IMPACT_SPREAD[kind]
    for (let i = 0; i < IMPACT_PARTICLES; i++) {
      const s = b.sprites[i]
      s.position.set(point[0], point[1], point[2])
      s.scale.set(size, size, 1)
      s.visible = true
      s.matrixWorldAutoUpdate = true
      // Hemisphere around `back` + jitter — render-side Math.random is fine.
      // A splash ignores `back`: water throws UP whatever the angle in.
      const upward = kind === 'splash'
      b.vel[i * 3] = ((upward ? 0 : back[0] * 0.8) + (Math.random() - 0.5) * (upward ? 0.7 : 1)) * spread
      b.vel[i * 3 + 1] = ((upward ? 0.7 : back[1] * 0.8) + (Math.random() - (upward ? 0 : 0.2))) * spread
      b.vel[i * 3 + 2] = ((upward ? 0 : back[2] * 0.8) + (Math.random() - 0.5) * (upward ? 0.7 : 1)) * spread
    }
    b.t = 0
    this.playThud(kind, point)
  }

  frame(dt: number): void {
    for (const tr of this.tracers) {
      if (tr.t >= TRACER_LIFE) continue // already idle
      tr.t += dt
      if (tr.t >= TRACER_LIFE) tr.line.visible = false // done — back to the pool
      else tr.mat.opacity = 0.9 * (1 - tr.t / TRACER_LIFE)
    }
    for (const b of this.bursts) {
      const life = IMPACT_LIFE[b.kind]
      if (b.t >= life) continue
      b.t += dt
      if (b.t >= life) {
        for (const s of b.sprites) {
          s.visible = false
          s.matrixWorldAutoUpdate = false
        }
        continue
      }
      const g = IMPACT_GRAV[b.kind]
      const drag = Math.exp(-IMPACT_DRAG[b.kind] * dt) // dust blooms then hangs
      const grow = 1 + (b.t / life) * 1.5 // puffs expand as they fade
      const size = IMPACT_SIZE[b.kind] * grow
      for (let i = 0; i < IMPACT_PARTICLES; i++) {
        const s = b.sprites[i]
        s.position.x += b.vel[i * 3] * dt
        s.position.y += b.vel[i * 3 + 1] * dt
        s.position.z += b.vel[i * 3 + 2] * dt
        s.scale.set(size, size, 1)
        b.vel[i * 3] *= drag
        b.vel[i * 3 + 1] = b.vel[i * 3 + 1] * drag - g * dt
        b.vel[i * 3 + 2] *= drag
      }
      b.mat.opacity = 1 - b.t / life
    }
    for (const wp of this.wisps) {
      if (wp.t >= WISP_LIFE) continue
      wp.t += dt
      if (wp.t >= WISP_LIFE) {
        wp.sprite.visible = false
        wp.sprite.matrixWorldAutoUpdate = false
        continue
      }
      const k = wp.t / WISP_LIFE
      wp.sprite.position.x += wp.vel[0] * dt
      wp.sprite.position.y += wp.vel[1] * dt
      wp.sprite.position.z += wp.vel[2] * dt
      const sz = wp.size * (1 + k * 3) // thins as it spreads
      wp.sprite.scale.set(sz, sz, 1)
      wp.mat.opacity = WISP_OPACITY * (1 - k)
    }
    if (this.flash.visible) {
      this.flashT += dt
      if (this.flashT >= FLASH_LIFE) {
        this.flash.visible = false
        this.flash.matrixWorldAutoUpdate = false
        this.muzzleLight.intensity = 0 // dimmed, never hidden — ADR 0011
      } else {
        const k = this.flashT / FLASH_LIFE
        const s = this.flashSize * (1 + k * 1.6) // bloom out as it dies
        this.flash.scale.set(s, s, s)
        this.flashMat.opacity = 0.95 * (1 - k)
        // The light dies WITH the flash — one event, one envelope.
        if (this.lightPeak > 0) this.muzzleLight.intensity = this.lightPeak * (1 - k)
      }
    }
  }
}

/**
 * Shooter-side confirm sounds (ADR 0066's dealing lane): the weapon's OWN
 * hit/kill one-shots (ShotSpec.confirm), played FLAT on the listener — this
 * is feedback for the shooter's ear, not an event in the world, which is why
 * it is not a positional emitter. Buffers cached per URL; a tiny node pool so
 * a fast string can overlap; volume rides the sfx setting like footsteps.
 */
export class ConfirmFX {
  private buffers = new Map<string, AudioBuffer | null>()
  private pool: THREE.Audio[] = []

  constructor(private listener?: THREE.AudioListener) {}

  /** Start a URL's load now — createApp warms every declared confirm at
   *  startup, or the FIRST kill of a session would be the silent one. */
  preload(url: string): void {
    if (this.buffers.has(url)) return
    this.buffers.set(url, null) // reserve — never double-load one URL
    new THREE.AudioLoader()
      .loadAsync(url)
      .then((b) => { this.buffers.set(url, b) })
      .catch(() => { /* a missing confirm stays silent, never throws */ })
  }

  play(url: string, volume: number): void {
    const listener = this.listener
    if (!listener) return
    const buf = this.buffers.get(url)
    if (buf === undefined) {
      this.preload(url) // late warm; this one stays silent, the next plays
      return
    }
    if (!buf) return
    const sfxRaw = localStorage.getItem('schizo.setting.audio.sfx')
    const sfxMul = sfxRaw === null || sfxRaw.trim() === '' ? 1 : Math.max(0, Math.min(1, Number(sfxRaw)))
    let node = this.pool.find((n) => !n.isPlaying)
    if (!node && this.pool.length >= 4) return // a volley of kills is one chord, not a klaxon
    if (!node) {
      node = new THREE.Audio(listener)
      this.pool.push(node)
    }
    node.setBuffer(buf)
    node.setVolume(volume * sfxMul)
    node.play()
  }
}

/**
 * Footstep FX: a small pool of PositionalAudio nodes that play footstep
 * sounds at the pawn's position, driven by a speed-based timer. No per-entity
 * emitters — one shared pool, like ShotFX's thud pool. The caller checks
 * speed each frame and calls `step()` when the timer fires.
 */
export class FootstepFX {
  private pool: Array<{ holder: THREE.Group; sound: THREE.PositionalAudio }> = []
  private buffers: (AudioBuffer | null)[] = []
  private stepIdx = 0
  private timer = 0

  // `scene`/`listener` are plain parameters, not `private` fields: the pool
  // below is built from them in this constructor and nothing reads them after,
  // so keeping them as properties trips noUnusedLocals.
  constructor(
    scene: THREE.Scene,
    listener: THREE.AudioListener,
    urls: string[],
  ) {
    const loader = new THREE.AudioLoader()
    for (const url of urls) {
      loader.loadAsync(url).then((buf) => { this.buffers.push(buf) }).catch(() => { this.buffers.push(null) })
    }
    // Pre-create 4 nodes in the pool (enough for overlapping steps)
    for (let i = 0; i < 4; i++) {
      const holder = new THREE.Group()
      scene.add(holder)
      const sound = new THREE.PositionalAudio(listener)
      sound.setRefDistance(2.5)
      sound.setRolloffFactor(1.5)
      holder.add(sound)
      this.pool.push({ holder, sound })
    }
  }

  /**
   * Call each frame with the pawn's position and horizontal speed.
   * Returns true if a step fired this frame.
   */
  update(dt: number, pos: V3, speed: number, onGround: boolean): boolean {
    if (!onGround || speed < 1.5 || this.buffers.length === 0) {
      this.timer = 0
      return false
    }
    // Step interval: flat-ish through walking, ramps steep once running.
    // Walk (3-5 m/s) ≈ 0.50-0.40s, sprint (7+ m/s) ≈ 0.30-0.22s.
    const interval = 0.55 - Math.min(0.33, Math.max(0, speed - 2) * 0.05)
    this.timer += dt
    if (this.timer < interval) return false
    this.timer = 0
    this.play(pos)
    return true
  }

  private play(pos: V3): void {
    const buf = this.buffers[this.stepIdx % this.buffers.length]
    if (!buf) return
    this.stepIdx++
    // SFX volume from settings (read on each step — cheap, infrequent)
    const sfxRaw = localStorage.getItem('schizo.setting.audio.sfx')
    const sfxMul = sfxRaw === null || sfxRaw.trim() === '' ? 1 : Math.max(0, Math.min(1, Number(sfxRaw)))
    const slot = this.pool.find((s) => !s.sound.isPlaying) ?? this.pool[0]
    slot.holder.position.set(pos[0], pos[1], pos[2])
    slot.sound.setBuffer(buf)
    slot.sound.setVolume(0.6 * sfxMul)
    if (slot.sound.isPlaying) slot.sound.stop()
    slot.sound.play()
  }
}

/**
 * Groan FX: a small pool of PositionalAudio nodes that play zombie groans
 * from nearby zombies' positions on a timer. No per-entity emitters —
 * scans the world for the nearest zombies and plays from their position.
 * Total nodes: 6, not 200.
 */
export class GroanFX {
  private pool: Array<{ holder: THREE.Group; sound: THREE.PositionalAudio }> = []
  private buffers: (AudioBuffer | null)[] = []
  private groanIdx = 0
  private timer = 0

  // Plain parameter, not a `private` field — see FootstepFX above.
  constructor(
    scene: THREE.Scene,
    listener: THREE.AudioListener,
    urls: string[],
  ) {
    const loader = new THREE.AudioLoader()
    for (const url of urls) {
      loader.loadAsync(url).then((buf) => { this.buffers.push(buf) }).catch(() => { this.buffers.push(null) })
    }
    for (let i = 0; i < 6; i++) {
      const holder = new THREE.Group()
      scene.add(holder)
      const sound = new THREE.PositionalAudio(listener)
      sound.setRefDistance(8)
      sound.setRolloffFactor(1.2)
      holder.add(sound)
      this.pool.push({ holder, sound })
    }
  }

  /**
   * Call each frame. Scans for nearby zombies (any `zombie*` def) within
   * 30m and plays a groan from one of their positions every ~2-4 seconds.
   */
  update(dt: number, listenerPos: THREE.Vector3, entities: Iterable<{ id: number; defName: string; partIds: Map<string, number> }>, bodies: Map<number, { currPos: V3 }>): void {
    if (this.buffers.length === 0) return
    this.timer += dt
    const interval = 3.5
    if (this.timer < interval) return
    this.timer = 0

    const nearby: V3[] = []
    for (const ent of entities) {
      if (!ent.defName.startsWith('zombie')) continue
      const bodyId = ent.partIds.values().next().value
      if (bodyId === undefined) continue
      const rec = bodies.get(bodyId)
      if (!rec) continue
      const dx = rec.currPos[0] - listenerPos.x
      const dz = rec.currPos[2] - listenerPos.z
      if (Math.hypot(dx, dz) < 30) nearby.push(rec.currPos)
    }
    if (nearby.length === 0) return

    const count = Math.min(nearby.length, 1 + (Math.random() < 0.4 ? 1 : 0))
    for (let i = 0; i < count; i++) {
      const pos = nearby[Math.floor(Math.random() * nearby.length)]
      this.play(pos)
    }
  }

  private play(pos: V3): void {
    const buf = this.buffers[this.groanIdx % this.buffers.length]
    if (!buf) return
    this.groanIdx++
    const sfxRaw = localStorage.getItem('schizo.setting.audio.sfx')
    const sfxMul = sfxRaw === null || sfxRaw.trim() === '' ? 1 : Math.max(0, Math.min(1, Number(sfxRaw)))
    const slot = this.pool.find((s) => !s.sound.isPlaying) ?? this.pool[0]
    slot.holder.position.set(pos[0], pos[1], pos[2])
    slot.sound.setBuffer(buf)
    slot.sound.setVolume((0.3 + Math.random() * 0.2) * sfxMul)
    if (slot.sound.isPlaying) slot.sound.stop()
    slot.sound.play()
  }
}
