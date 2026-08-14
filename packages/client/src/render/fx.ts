import * as THREE from 'three'
import type { V3 } from '@schizo/engine'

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

// --- Impact bursts: a pooled particle puff + a positional
// thud at the hit point. Two kinds by what the ray struck — 'flesh' (a small
// red burst: the LIGHT BLOOD call) and 'dust' (a tan puff for everything
// else). Metal sparks wait on a surface-material field (ledger note).
const IMPACT_PARTICLES = 12
// BotW-style puffs: dust is a soft sand cloud that blooms
// out, hangs (slight buoyancy + drag), and fades; flesh stays small, quick,
// and dark — the combat ledger's LIGHT-blood rule outranks style.
const IMPACT_LIFE: Record<ImpactKind, number> = { flesh: 0.32, dust: 0.7 }
const IMPACT_COLOR: Record<ImpactKind, number> = { flesh: 0x9c1f14, dust: 0xcfc0a0 }
const IMPACT_SIZE: Record<ImpactKind, number> = { flesh: 0.09, dust: 0.22 }
const IMPACT_GRAV: Record<ImpactKind, number> = { flesh: 7, dust: -0.4 }
const IMPACT_DRAG: Record<ImpactKind, number> = { flesh: 0, dust: 2.5 }

export type ImpactKind = 'flesh' | 'dust'

// Bursts are SPRITES, not THREE.Points: WebGPU's point-list topology is a
// hard 1px (isPoints → PointList in the backend; PointsMaterial.size is
// ignored), which made the old Points bursts invisible. Sprites billboard
// natively on the WebGPU path and give the soft scaled puff the look bible
// wants anyway. One shared material per burst carries color/opacity.
interface Burst {
  sprites: THREE.Sprite[]
  mat: THREE.SpriteMaterial
  vel: Float32Array
  kind: ImpactKind
  t: number // seconds since spawned; >= its life means idle
}

interface Tracer {
  line: THREE.Line
  mat: THREE.LineBasicMaterial
  pos: THREE.BufferAttribute
  t: number // seconds since fired; >= TRACER_LIFE means idle (free to reuse)
}

export class ShotFX {
  private tracers: Tracer[] = []
  private bursts: Burst[] = []
  private flash: THREE.Mesh
  private flashMat: THREE.MeshBasicMaterial
  private flashT = FLASH_LIFE
  // Impact thuds: buffers synthesized ONCE per kind on the listener's own
  // context (no asset files at the framework layer), played through a small
  // pool of positional nodes at the hit point. No listener → silent FX.
  private thuds = new Map<ImpactKind, AudioBuffer>()
  private thudPool: Array<{ holder: THREE.Group; sound: THREE.PositionalAudio }> = []

  constructor(
    private scene: THREE.Scene,
    private listener?: THREE.AudioListener,
  ) {
    this.flashMat = new THREE.MeshBasicMaterial({ color: 0xffd992, transparent: true, opacity: 0.95 })
    // HDR push: lit scene surfaces top out ~1.1 in the linear pass, so the
    // bloom threshold (view.ts) can only isolate emitters that go brighter.
    this.flashMat.color.multiplyScalar(3)
    this.flash = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), this.flashMat)
    this.flash.visible = false
    scene.add(this.flash)
    this.puffTexture() // warm the burst sprite texture — not on the first shot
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

  shot(from: V3, to: V3): void {
    // Grab the first idle slot (no closure — this runs on every shot); grow only
    // when every pooled tracer is still mid-fade.
    let tr: Tracer | undefined
    for (const t of this.tracers) {
      if (t.t >= TRACER_LIFE) { tr = t; break }
    }
    if (!tr) tr = this.makeTracer()
    const a = tr.pos.array as Float32Array
    a[0] = from[0]; a[1] = from[1]; a[2] = from[2]
    a[3] = to[0]; a[4] = to[1]; a[5] = to[2]
    tr.pos.needsUpdate = true
    tr.mat.opacity = 0.9
    tr.line.visible = true
    tr.t = 0
    this.flash.position.set(from[0], from[1], from[2])
    this.flash.visible = true
    this.flashT = 0
  }

  /** Soft radial sprite shared by every burst — square points read as
   *  confetti; this reads as a puff. Canvas gradient, built once. */
  private puffTex: THREE.CanvasTexture | null = null
  private puffTexture(): THREE.CanvasTexture {
    if (this.puffTex) return this.puffTex
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const g = c.getContext('2d')!
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.55, 'rgba(255,255,255,0.55)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, 64, 64)
    this.puffTex = new THREE.CanvasTexture(c)
    return this.puffTex
  }

  /** Add one idle burst to the pool (same growth discipline as tracers). */
  private makeBurst(): Burst {
    const mat = new THREE.SpriteMaterial({
      map: this.puffTexture(),
      transparent: true,
      opacity: 1,
      depthWrite: false,
    })
    const sprites: THREE.Sprite[] = []
    for (let i = 0; i < IMPACT_PARTICLES; i++) {
      const s = new THREE.Sprite(mat)
      s.visible = false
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
    const dur = kind === 'flesh' ? 0.09 : 0.14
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
      } else {
        lp += (w - lp) * 0.3 // brighter: dirt scatter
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
    slot.sound.setVolume(kind === 'flesh' ? 0.8 : 0.55)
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
    if (!b) b = this.makeBurst()
    b.kind = kind
    b.mat.color.setHex(IMPACT_COLOR[kind])
    b.mat.opacity = 1
    const size = IMPACT_SIZE[kind]
    const spread = kind === 'flesh' ? 1.6 : 1.1
    for (let i = 0; i < IMPACT_PARTICLES; i++) {
      const s = b.sprites[i]
      s.position.set(point[0], point[1], point[2])
      s.scale.set(size, size, 1)
      s.visible = true
      // Hemisphere around `back` + jitter — render-side Math.random is fine.
      b.vel[i * 3] = (back[0] * 0.8 + (Math.random() - 0.5)) * spread
      b.vel[i * 3 + 1] = (back[1] * 0.8 + (Math.random() - 0.2)) * spread
      b.vel[i * 3 + 2] = (back[2] * 0.8 + (Math.random() - 0.5)) * spread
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
        for (const s of b.sprites) s.visible = false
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
    if (this.flash.visible) {
      this.flashT += dt
      if (this.flashT >= FLASH_LIFE) this.flash.visible = false
      else {
        const s = 1 + (this.flashT / FLASH_LIFE) * 1.6 // bloom out as it dies
        this.flash.scale.set(s, s, s)
        this.flashMat.opacity = 0.95 * (1 - this.flashT / FLASH_LIFE)
      }
    }
  }
}
