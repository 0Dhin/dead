import * as THREE from 'three'
import { SpriteNodeMaterial } from 'three/webgpu'
import { materialOpacity, texture } from 'three/tsl'
import { qRotate, type EntityInst, type Q4, type SimWorld, type V3 } from '@schizo/engine'
import type { EmitterDriveState, ParticleEmitter, Views } from '../def'
import { flameAlpha, puffTexture, softParticleFade } from './puff'
import type { VehicleFx, VehicleFxState } from './vehicleFx'

/**
 * Continuous + burst particle emitters (ViewDef.emitters) — burnout smoke,
 * exhaust, backfire — the derived-state way (lamps/spin/audio pattern): scan
 * entities, read the emitter spec + the shared VehicleFxState, emit render-only
 * sprites. Nothing rides the wire.
 *
 * Premium timing: smoke intensity keys off tire HEAT (VehicleFxState), so it
 * BUILDS during a sustained drift and LINGERS after — not the old instant on/off.
 * Sprites get random rotation + size jitter + turbulence so smoke doesn't read
 * as uniform billboards. A `burst` emitter fires a one-shot batch on a rising
 * edge (backfire); `emissive` makes those HDR-additive so they bloom.
 *
 * GROUND-TRUTHED: a wheel emitter emits at the per-wheel down-probe contact, so
 * an airborne wheel (contact null) kicks up NOTHING — no more mid-air dust off a
 * jump or a flip. Dust also keys to the probed SURFACE: `surfaceColors` maps a
 * surface tag to its dust tint (grey burnout rubber on tarmac, tan on dirt) and
 * doubles as an allow-list (unlisted surface → no dust). `soft: true` swaps the
 * sprite for a depth-fading SpriteNodeMaterial so smoke melts into the ground/
 * truck instead of showing a hard billboard intersection seam (WebGPU depth).
 *
 * Perf: each emitter owns a pooled sprite ring (grown to its peak, never shrunk
 * — alloc-free steady state) with a hard cap, and emission scales DOWN with
 * camera distance (LOD) — smoke overdraw is the main cost. THREE.Points is 1px
 * on WebGPU, so these are billboard sprites.
 */

/**
 * Alpha below which a sprite fragment is DISCARDED rather than blended
 * (ADR 0041 — docs/decisions/0041-a-billboard-discards-or-ao-reads-its-corners.md).
 *
 * Not a picture decision. On the AO tiers the scene pass writes a second
 * attachment (`normal: normalView`), that attachment is NOT alpha-blended, and
 * `THREE.Sprite`'s geometry is `position` + `uv` with no `normal`. So every
 * fragment of a billboard — corners included, at any alpha — overwrote the
 * normal buffer with garbage while `depthWrite: false` left the depth of the
 * surface behind it. GTAO read the mismatch and multiplied a dark block the
 * size of the quad over the composite. On a burst of smoke that reads as
 * rectangular dark blocks stair-stepping along the cloud's edge.
 *
 * Cheap twice over: it also skips blending for the discarded fragments, and
 * overdraw is the dominant cost of this whole system.
 */
const ALPHA_CUTOFF = 0.02
const SOFT_FADE_M = 0.6 // m: a soft sprite fades to nothing within this of the scene behind it
const DRAG = 1.6 // horizontal velocity decay (1/s)
const HDR = 2.6 // emissive colour multiplier — over the bloom threshold (view.ts 1.15)
const BURST_COOLDOWN = 0.35 // s between bursts from one source (backfire debounce)
const LOD_NEAR = 35 // m — full emission within this
const LOD_FAR = 130 // m — zero emission beyond this
const IDENTITY: Q4 = [0, 0, 0, 1] // jet frame fallback when the hull body is missing
/** Flame tongue shape (ADR 0080). A softer falloff than the puff's 1.6 — fire
 *  has no rim, it has a glow that runs out — and a strong taper, so the tail
 *  comes to a point and neighbouring particles read as one flowing plume
 *  rather than as a row of heads. */
const FLAME_FALLOFF = 1.15
const FLAME_TAPER = 0.85
/** Speed (m/s) at which `stretch` reaches its declared multiple. A jetpack's
 *  plume leaves at ~7 and the exhaust drifts at ~2, so the elongation reads on
 *  the fire and barely touches the smoke — which is what you want, since smoke
 *  genuinely is round. */
const STRETCH_REF_SPEED = 8

/**
 * Guttering: a smooth 0..1 wobble from three incommensurate sines.
 *
 * Cheap, allocation-free, and never repeats at any period the eye can catch —
 * which a single sine does, immediately, and which reads worse than no flicker
 * at all. `phase` separates two thrusters on one pack so they do not pulse in
 * lockstep, and `t` is a render clock: this is view code, so no determinism
 * rule applies (D1–D3 are the sim's).
 */
const gutter = (t: number, phase: number): number => {
  const a = Math.sin(t * 13.1 + phase)
  const b = Math.sin(t * 21.7 + phase * 1.7)
  const c = Math.sin(t * 34.3 + phase * 2.3)
  return (a + b * 0.6 + c * 0.35) / 1.95 // → about −1..1
}

/**
 * Flatten `ParticleEmitter.ramp` to r,g,b triples in 0..1, once at bind time.
 * Per frame this is read per live particle, so the hex unpack must not be.
 *
 * `scale` carries the emissive HDR multiplier, baked in HERE rather than
 * applied per particle. It has to be baked SOMEWHERE: the single-tint path
 * multiplies the material's base colour once at construction, and a ramp that
 * skipped it would write plain LDR colours straight over that base — a flame
 * that silently stopped blooming, which is most of what makes it read as fire.
 */
const flattenRamp = (stops: number[] | undefined, scale: number): Float32Array => {
  if (!stops || stops.length === 0) return new Float32Array(0)
  const out = new Float32Array(stops.length * 3)
  for (let i = 0; i < stops.length; i++) {
    out[i * 3] = (((stops[i] >> 16) & 0xff) / 255) * scale
    out[i * 3 + 1] = (((stops[i] >> 8) & 0xff) / 255) * scale
    out[i * 3 + 2] = ((stops[i] & 0xff) / 255) * scale
  }
  return out
}

/**
 * Sample a flattened ramp at `f` (0..1 of life) into `out`, lerping between
 * the two bracketing stops. Writes through a THREE.Color the caller already
 * owns — this runs per live particle per frame, so it allocates nothing.
 */
const rampAt = (ramp: Float32Array, f: number, out: THREE.Color): void => {
  const n = ramp.length / 3
  if (n === 1) {
    out.setRGB(ramp[0], ramp[1], ramp[2])
    return
  }
  // `f` can reach exactly 1 on the frame a particle expires, so clamp the
  // upper index rather than reading past the end into zeros — which would
  // flash the last particle of every burst black.
  const x = Math.min(Math.max(f, 0), 1) * (n - 1)
  const i = Math.min(Math.floor(x), n - 2)
  const t = x - i
  const a = i * 3
  const b = a + 3
  out.setRGB(
    ramp[a] + (ramp[b] - ramp[a]) * t,
    ramp[a + 1] + (ramp[b + 1] - ramp[a + 1]) * t,
    ramp[a + 2] + (ramp[b + 2] - ramp[a + 2]) * t,
  )
}

interface Pool {
  sprites: THREE.Sprite[]
  mats: Array<THREE.SpriteMaterial | SpriteNodeMaterial>
  vel: Float32Array // 3 per
  age: Float32Array // >= life[k] means idle
  life: Float32Array
  sizeMul: Float32Array // per-particle size variance
  phase: Float32Array // per-particle turbulence phase
  size0: number
  size1: number
  buoyancy: number
  peakOpacity: number
  spin: number
  turbulence: number
  /** Multiples of size to stretch along screen-space motion (0 = round). */
  stretch: number
  light: THREE.PointLight | null
  /** Peak intensity the light dims UP to — `light.intensity` is the live
   *  value, so the target has to live somewhere (ADR 0011). */
  lightPeak: number
  flicker: number
  /** Per-pool phase, so two thrusters on one pack gutter independently. */
  phase0: number
  /** Colour-over-life stops, flattened to r,g,b triples in 0..1 — the fire
   *  ramp. Empty for a single-tint emitter, which skips the work entirely. */
  ramp: Float32Array
  /** A per-surface tint claimed this particle, so the ramp must not overwrite
   *  it (dust never wants a flame ramp). One byte per particle, not a branch
   *  on the emitter: the same pool serves both on a wheel emitter. */
  tinted: Uint8Array
}

interface EmitterInst {
  em: ParticleEmitter
  sources: string[] // wheel names, or [''] for a hull-anchored emitter
  pool: Pool
  emitAcc: Map<string, number> // continuous emission accumulator
  prevBurst: Map<string, boolean> // burst edge detection
  cooldown: Map<string, number> // burst debounce timer
  /** Last frame's anchor per source — the whole of what velocity inheritance
   *  and sub-frame spawning need, and cheaper than asking for a velocity the
   *  bone path does not have. */
  prevPoint: Map<string, V3>
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)

/** Per-surface dust policy (headless-testable). With `surfaceColors` the map is
 *  an ALLOW-LIST: emit only on a listed surface, tinted to its colour; an
 *  unlisted or unknown surface emits nothing. Without it, always emit with the
 *  base colour. */
export function dustPolicy(em: ParticleEmitter, surface: string | undefined): { emit: boolean; tint?: number } {
  if (!em.surfaceColors) return { emit: true }
  if (surface === undefined) return { emit: false }
  const tint = em.surfaceColors[surface]
  return tint === undefined ? { emit: false } : { emit: true, tint }
}

export class EmitterSync {
  private instances = new Map<number, EmitterInst[]>()

  constructor(
    private scene: THREE.Scene,
    private views: Views,
    private camera: THREE.Camera,
  ) {}

  /** Seconds of rendered time, for `gutter`. */
  private t = 0
  /**
   * The frame's already-computed drawn bones for an entity, when a rig is
   * around to share them (`RigRenderer.boneWorldOf` — the app wires it).
   *
   * The same seam `AimSystem.pairedWeapon` runs on, and for the same reason:
   * the rig has posed by the time emitters run, so asking it is free where
   * recomputing a bone's world transform would not be. Unset (tests, rig-less
   * apps), a `bone` emitter falls back to its body anchor.
   */
  bones: ((id: number) => ReadonlyMap<string, THREE.Matrix4> | null) | null = null

  /** Scratch for the bone anchor — this runs per emitter per frame. */
  private mScratch = new THREE.Matrix4()
  private vScratch = new THREE.Vector3()
  private qScratch = new THREE.Quaternion()
  private sScratch = new THREE.Vector3()

  frame(world: SimWorld, dt: number, fx: VehicleFxState): void {
    // A render clock for the guttering. View-side, so a wall-ish accumulator is
    // fine — nothing downstream of it reaches the sim.
    this.t += dt
    for (const ent of world.entities.values()) {
      const emitters = this.views[ent.defName]?.emitters
      if (emitters && !this.instances.has(ent.id)) this.instances.set(ent.id, this.bind(emitters))
    }
    for (const [id, insts] of this.instances) {
      const ent = world.entities.get(id)
      if (!ent) {
        for (const i of insts) this.dispose(i)
        this.instances.delete(id)
        continue
      }
      const vfx = fx.get(id)
      const lod = this.lod(world, ent)
      const state = this.driveState(world, ent, vfx)
      for (const i of insts) this.update(world, ent, i, state, vfx, lod, dt)
    }
  }

  private driveState(world: SimWorld, ent: EntityInst, vfx: VehicleFx | undefined): EmitterDriveState {
    // A worn thing borrows its wearer's anim lanes — see EmitterDriveState.worn.
    // `wornOn` is the sim's own reverse gear index, so this is a map lookup
    // rather than a scan, and it is null for everything that is not gear.
    const on = world.wornOn(ent.id)
    const wearer = on ? world.entities.get(on.wearer) : undefined
    const wheelSlip: Record<string, number> = {}
    const wheelHeat: Record<string, number> = {}
    if (vfx) for (const [n, w] of Object.entries(vfx.wheels)) ((wheelSlip[n] = w.slip), (wheelHeat[n] = w.heat))
    return {
      worn: wearer ? { animState: wearer.animState, animFlags: wearer.animFlags } : null,
      speed: vfx?.speed ?? 0,
      forwardSpeed: vfx?.forwardSpeed ?? 0,
      forwardAccel: vfx?.forwardAccel ?? 0,
      possessed: ent.possessedBy !== null,
      animFlags: ent.animFlags,
      animState: ent.animState,
      wheelSlip,
      wheelHeat,
    }
  }

  private update(
    world: SimWorld,
    ent: EntityInst,
    i: EmitterInst,
    state: EmitterDriveState,
    vfx: VehicleFx | undefined,
    lod: number,
    dt: number,
  ): void {
    this.integrate(i.pool, dt)
    for (const src of i.sources) {
      const anchor = this.emitAnchor(world, ent, i.em, src, vfx)
      const point = anchor?.point ?? null
      // Directional launch: the emitter's body-frame `jet` rotated into world
      // (an afterfire shooting BACK out the tailpipe). undefined ⇒ scatter only.
      const jet = i.em.jet && anchor ? qRotate(anchor.rot, i.em.jet) : undefined
      // Continuous emission (smoke/dust) — intensity × distance LOD, keyed to
      // the wheel's probed SURFACE: an emitter with `surfaceColors` only emits
      // on its listed surfaces, tinted per surface (grey rubber vs tan dust).
      if (i.em.drive) {
        const surface = src ? vfx?.wheels[src]?.surface : undefined
        const { emit, tint } = dustPolicy(i.em, surface)
        // Guttering rides on TOP of the drive and never above it: a flame that
        // is off must stay off, so this scales 1 down rather than modulating
        // around it. `flicker` 0 leaves every existing emitter byte-identical.
        const flick = i.pool.flicker > 0 ? 1 - i.pool.flicker * (0.5 + 0.5 * gutter(this.t, i.pool.phase0)) : 1
        const intensity = emit ? clamp01(i.em.drive(state, src || undefined)) * lod * flick : 0
        // The light follows the SAME number the emission does, so the pool of
        // light on the ground breathes with the plume instead of sitting under
        // it as a constant lamp. Dimmed, never added/removed (ADR 0011).
        if (i.pool.light && point) {
          i.pool.light.position.set(point[0], point[1], point[2])
          i.pool.light.intensity = i.pool.lightPeak * intensity
        }
        if (intensity > 0 && point) {
          /**
           * TWO FIXES FOR ONE ARTEFACT: a plume that beads into separate dots
           * once the emitter moves.
           *
           * Particles are born at rest in world space, so a moving emitter
           * leaves each one exactly where it was made — the gap between them is
           * `speed / rate`, which at a jetpack's pace is a visible string of
           * beads rather than a flame.
           *
           * INHERIT hands each particle a share of the emitter's own velocity,
           * so the plume travels with the thing making it and drag pulls it
           * apart from there. That is also what actually happens: exhaust
           * leaves the nozzle carrying the vehicle's motion.
           *
           * SUB-FRAME SPAWNING places this frame's batch ALONG the path the
           * anchor travelled rather than all at its final position. Emission is
           * continuous and frames are not; without this a 60 Hz frame at
           * 14 m/s stamps every particle it owes into one 23 cm gap.
           *
           * Both need only last frame's anchor, which is why neither asks the
           * body for a velocity — the bone path has none to give.
           */
          const prev = i.prevPoint.get(src)
          const inherit = i.em.inherit ?? 0
          const carry: V3 | undefined =
            prev && inherit > 0 && dt > 0
              ? [
                  ((point[0] - prev[0]) / dt) * inherit,
                  ((point[1] - prev[1]) / dt) * inherit,
                  ((point[2] - prev[2]) / dt) * inherit,
                ]
              : undefined
          const acc0 = (i.emitAcc.get(src) ?? 0) + i.em.rate * intensity * dt
          const n = Math.floor(acc0)
          for (let k = 0; k < n; k++) {
            // Oldest first, at the far end of the travelled segment — so the
            // batch reads as a trail laid down over the frame, not a clump.
            const f = n > 1 ? (k + 1) / n : 1
            const at: V3 =
              prev ?
                [
                  prev[0] + (point[0] - prev[0]) * f,
                  prev[1] + (point[1] - prev[1]) * f,
                  prev[2] + (point[2] - prev[2]) * f,
                ]
              : point
            this.spawn(i.pool, i.em, at, jet, tint, carry)
          }
          i.emitAcc.set(src, acc0 - n)
        } else i.emitAcc.set(src, 0)
        // Tracked whether or not we emitted, so the first particle after a
        // pause does not inherit a stale velocity across the gap.
        if (point) i.prevPoint.set(src, point)
        else i.prevPoint.delete(src)
      }
      // Burst emission (backfire) — one-shot batch on the rising edge, debounced.
      if (i.em.burst) {
        const cd = Math.max(0, (i.cooldown.get(src) ?? 0) - dt)
        i.cooldown.set(src, cd)
        const fire = i.em.burst(state, src || undefined)
        const prev = i.prevBurst.get(src) ?? false
        if (fire && !prev && cd <= 0 && point && lod > 0) {
          for (let k = 0; k < (i.em.burstCount ?? 8); k++) this.spawn(i.pool, i.em, point, jet)
          i.cooldown.set(src, BURST_COOLDOWN)
        }
        i.prevBurst.set(src, fire)
      }
    }
  }

  /** Emit anchor: the world point + the frame its `jet` is expressed in. A
   *  wheel emitter emits at the ground contact (jet in the hull frame); a hull
   *  emitter at its part + body-frame offset (jet in that part's frame). */
  private emitAnchor(
    world: SimWorld,
    ent: EntityInst,
    em: ParticleEmitter,
    src: string,
    vfx: VehicleFx | undefined,
  ): { point: V3; rot: Q4 } | null {
    const hullId = ent.partIds.values().next().value as number | undefined
    if (src) {
      const p = vfx?.wheels[src]?.contact
      if (!p) return null
      const hb = hullId !== undefined ? world.bodies.get(hullId) : undefined
      return { point: p, rot: hb?.currRot ?? IDENTITY }
    }
    // A DRAWN BONE wins when the emitter names one and the rig has posed it:
    // the bone is where the thing you can see is, and the body underneath is
    // often a proxy metres from it (see ParticleEmitter.bone).
    if (em.bone) {
      const bw = this.bones?.(ent.id)?.get(em.bone)
      if (bw) {
        this.mScratch.copy(bw).decompose(this.vScratch, this.qScratch, this.sScratch)
        const rot: Q4 = [this.qScratch.x, this.qScratch.y, this.qScratch.z, this.qScratch.w]
        const boff = qRotate(rot, em.offset ?? [0, 0, 0])
        return {
          point: [this.vScratch.x + boff[0], this.vScratch.y + boff[1], this.vScratch.z + boff[2]],
          rot,
        }
      }
      // Fall through to the body: a first frame, a body too far to pose, or a
      // def whose rig lost the bone. A flame at the proxy beats no flame.
    }
    const partId = em.part ? ent.partIds.get(em.part) : hullId
    const rec = partId !== undefined ? world.bodies.get(partId) : undefined
    if (!rec) return null
    const off = qRotate(rec.currRot, em.offset ?? [0, 0, 0])
    return { point: [rec.currPos[0] + off[0], rec.currPos[1] + off[1], rec.currPos[2] + off[2]], rot: rec.currRot }
  }

  private spawn(pool: Pool, em: ParticleEmitter, point: V3, jet?: V3, tint?: number, carry?: V3): void {
    let k = -1
    for (let j = 0; j < pool.age.length; j++)
      if (pool.age[j] >= pool.life[j]) {
        k = j
        break
      }
    if (k < 0) return // pool at its hard cap — drop (over-draw guard)
    const spread = em.spread ?? 0.3
    pool.vel[k * 3] = (carry?.[0] ?? 0) + (jet?.[0] ?? 0) + (Math.random() - 0.5) * spread
    pool.vel[k * 3 + 1] = (carry?.[1] ?? 0) + (jet?.[1] ?? 0) + Math.random() * 0.4 * spread + (em.emissive ? 0 : 0.1)
    pool.vel[k * 3 + 2] = (carry?.[2] ?? 0) + (jet?.[2] ?? 0) + (Math.random() - 0.5) * spread
    pool.age[k] = 0
    pool.life[k] = em.life * (0.7 + Math.random() * 0.6)
    pool.sizeMul[k] = 1 + (Math.random() * 2 - 1) * (em.sizeJitter ?? 0)
    pool.phase[k] = Math.random() * Math.PI * 2
    const s = pool.sprites[k]
    s.position.set(point[0], point[1], point[2])
    const sz = pool.size0 * pool.sizeMul[k]
    s.scale.set(sz, sz, 1)
    s.visible = true
    const mat = pool.mats[k]
    mat.opacity = pool.peakOpacity
    // A stretched sprite's rotation is its VELOCITY's, so a random start would
    // be overwritten on the next integrate anyway — and for one frame would
    // point the tongue somewhere arbitrary.
    if (pool.spin && pool.stretch === 0) mat.rotation = Math.random() * Math.PI * 2
    if (tint !== undefined) mat.color.set(tint) // per-surface dust colour
    pool.tinted[k] = tint !== undefined ? 1 : 0
    // Seed the ramp's head, or the first drawn frame wears the previous
    // particle's dying colour — visible as a dull fleck at the nozzle mouth.
    if (pool.ramp.length > 0 && tint === undefined) rampAt(pool.ramp, 0, mat.color)
  }

  private integrate(pool: Pool, dt: number): void {
    const drag = Math.exp(-DRAG * dt)
    for (let k = 0; k < pool.age.length; k++) {
      if (pool.age[k] >= pool.life[k]) continue
      pool.age[k] += dt
      const s = pool.sprites[k]
      if (pool.age[k] >= pool.life[k]) {
        s.visible = false
        continue
      }
      const f = pool.age[k] / pool.life[k]
      // Turbulence: a sideways sway that curls the smoke (per-particle phase).
      if (pool.turbulence) {
        pool.vel[k * 3] += pool.turbulence * Math.sin(pool.age[k] * 4 + pool.phase[k]) * dt
        pool.vel[k * 3 + 2] += pool.turbulence * Math.cos(pool.age[k] * 3.3 + pool.phase[k]) * dt
      }
      s.position.x += pool.vel[k * 3] * dt
      s.position.y += pool.vel[k * 3 + 1] * dt
      s.position.z += pool.vel[k * 3 + 2] * dt
      pool.vel[k * 3] *= drag
      pool.vel[k * 3 + 1] += pool.buoyancy * dt
      pool.vel[k * 3 + 2] *= drag
      const size = (pool.size0 + (pool.size1 - pool.size0) * f) * pool.sizeMul[k]
      const mat = pool.mats[k]
      if (pool.stretch > 0) {
        /**
         * VELOCITY STRETCH (ADR 0080) — the classic answer to "the particles
         * look like circles", and it is about motion rather than shape: a fast
         * particle genuinely IS elongated over the frame you are looking at
         * it, and drawing it round is the tell.
         *
         * A sprite always faces the camera, so the alignment has to happen in
         * SCREEN space. `mat.rotation` turns the quad there, and a non-uniform
         * `scale` stretches it along its own local axis — so the two together
         * point the tongue down the particle's apparent motion.
         *
         * Velocity goes to VIEW space by the camera's inverse world matrix,
         * which for the direction is a pure rotation: no projection, no divide,
         * no per-particle matrix build. `atan2(-vx, vy)` because the sprite's
         * long axis is its local +Y and `rotation` is clockwise in screen
         * space.
         *
         * A particle that is barely moving keeps its round head — the stretch
         * scales with speed against `STRETCH_REF_SPEED`, so the tail of a plume
         * relaxes back to a disc as drag takes it, which is what fire does.
         */
        const vX = pool.vel[k * 3]
        const vY = pool.vel[k * 3 + 1]
        const vZ = pool.vel[k * 3 + 2]
        // `transformDirection` NORMALISES, so the magnitude has to be measured
        // in world space and re-applied. Taking the length of the transformed
        // vector instead gives 1 for every particle at every speed, which
        // stretches a hovering ember exactly as hard as a jet — the first cut
        // did that, and the test below is what caught it.
        const speed3 = Math.hypot(vX, vY, vZ)
        this.vScratch.set(vX, vY, vZ).transformDirection(this.camera.matrixWorldInverse)
        // How much of that motion is ACROSS the screen. A particle flying
        // straight at the camera has none, and it is right that it stays a
        // disc — that is genuinely its silhouette.
        const planar = Math.hypot(this.vScratch.x, this.vScratch.y)
        const along = Math.min((speed3 * planar) / STRETCH_REF_SPEED, 1) * pool.stretch
        s.scale.set(size, size * (1 + along), 1)
        // Below a whisker of screen motion the direction is noise, and a sprite
        // that spins to chase it flickers. Hold the last angle instead.
        if (planar > 0.02) mat.rotation = Math.atan2(-this.vScratch.x, this.vScratch.y)
      } else {
        s.scale.set(size, size, 1)
        // Spin and stretch are EXCLUSIVE: a stretched sprite's rotation is its
        // velocity's, and adding a spin would twist the tongue off the line it
        // is meant to be lying along. Round sprites keep their tumble.
        if (pool.spin) mat.rotation += pool.spin * dt
      }
      mat.opacity = pool.peakOpacity * (1 - f)
      // The fire ramp. Skipped whole when there is none, and skipped per
      // particle when a surface tint already claimed the colour.
      if (pool.ramp.length > 0 && pool.tinted[k] === 0) rampAt(pool.ramp, f, mat.color)
    }
  }

  private lod(world: SimWorld, ent: EntityInst): number {
    const hullId = ent.partIds.values().next().value as number | undefined
    const hb = hullId !== undefined ? world.bodies.get(hullId) : undefined
    if (!hb) return 1
    const c = this.camera.position
    const dx = hb.currPos[0] - c.x
    const dy = hb.currPos[1] - c.y
    const dz = hb.currPos[2] - c.z
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (d <= LOD_NEAR) return 1
    if (d >= LOD_FAR) return 0
    return 1 - (d - LOD_NEAR) / (LOD_FAR - LOD_NEAR)
  }

  private bind(emitters: Record<string, ParticleEmitter>): EmitterInst[] {
    const insts: EmitterInst[] = []
    for (const em of Object.values(emitters)) {
      const sources = em.wheels && em.wheels.length ? em.wheels : ['']
      // Peak concurrent = continuous rate × jittered max life × sources, plus a
      // burst's worth, plus headroom.
      const cap = Math.ceil((em.drive ? em.rate * em.life * 1.3 : 0) * sources.length + (em.burstCount ?? 0) * 2) + 8
      insts.push({
        em,
        sources,
        pool: this.makePool(em, cap),
        emitAcc: new Map(),
        prevBurst: new Map(),
        cooldown: new Map(),
        prevPoint: new Map(),
      })
    }
    return insts
  }

  private makePool(em: ParticleEmitter, n: number): Pool {
    const tex = puffTexture()
    // A FLAME draws its shape per fragment and takes no texture at all — the
    // teardrop has to survive a 4:1 stretch, and a texture sampled that
    // anisotropically smears its texels into streaks (ADR 0080).
    const flame = em.texture === 'flame'
    const sprites: THREE.Sprite[] = []
    const mats: Array<THREE.SpriteMaterial | SpriteNodeMaterial> = []
    const base = new THREE.Color(em.color)
    if (em.emissive) base.multiplyScalar(HDR) // over the bloom threshold → glows
    const blending = em.emissive ? THREE.AdditiveBlending : THREE.NormalBlending
    for (let k = 0; k < n; k++) {
      let mat: THREE.SpriteMaterial | SpriteNodeMaterial
      if (flame) {
        mat = new SpriteNodeMaterial({ color: base, transparent: true, opacity: 0, depthWrite: false, blending })
        mat.alphaTest = ALPHA_CUTOFF // ADR 0041
        // `materialOpacity` is the per-sprite age fade, still written through
        // `mat.opacity` by the integrate loop — the same wiring the soft path
        // uses, so the two agree about what "opacity" means.
        mat.opacityNode = flameAlpha(FLAME_FALLOFF, FLAME_TAPER).mul(materialOpacity)
      } else if (em.soft) {
        // Depth-soft sprite (WebGPU): alpha = tread-soft radial texture × the
        // per-sprite age fade (materialOpacity, still written via mat.opacity)
        // × a soft depth fade, so the billboard melts into whatever's behind it
        // instead of showing a hard intersection seam against the ground/truck.
        mat = new SpriteNodeMaterial({ color: base, transparent: true, opacity: 0, depthWrite: false, blending })
        mat.alphaTest = ALPHA_CUTOFF // ADR 0041
        mat.opacityNode = texture(tex).a.mul(materialOpacity).mul(softParticleFade(SOFT_FADE_M))
      } else {
        mat = new THREE.SpriteMaterial({ map: tex, color: base, transparent: true, opacity: 0, depthWrite: false, blending })
        mat.alphaTest = ALPHA_CUTOFF // ADR 0041
      }
      const s = new THREE.Sprite(mat)
      s.visible = false
      this.scene.add(s)
      sprites.push(s)
      mats.push(mat)
    }
    return {
      sprites,
      mats,
      vel: new Float32Array(n * 3),
      age: new Float32Array(n).fill(1),
      life: new Float32Array(n).fill(1),
      sizeMul: new Float32Array(n).fill(1),
      phase: new Float32Array(n),
      size0: em.size[0],
      size1: em.size[1],
      buoyancy: em.buoyancy ?? 0,
      peakOpacity: em.opacity ?? 0.5,
      spin: em.spin ?? 0,
      turbulence: em.turbulence ?? 0,
      stretch: em.stretch ?? 0,
      ramp: flattenRamp(em.ramp, em.emissive ? HDR : 1),
      tinted: new Uint8Array(n),
      // Built once and dimmed (ADR 0011) — at intensity 0 it costs a light
      // slot and nothing else, and a flame that flicks a light in and out of
      // the scene graph is a rebuild per takeoff.
      light: em.light ? this.makeLight(em.light) : null,
      lightPeak: em.light?.intensity ?? 0,
      flicker: em.flicker ?? 0,
      phase0: Math.random() * Math.PI * 2,
    }
  }

  private makeLight(spec: NonNullable<ParticleEmitter['light']>): THREE.PointLight {
    const l = new THREE.PointLight(spec.color, 0, spec.range)
    // No shadow map. A flame is a big soft source and the shadow it would cast
    // is mostly noise, at the cost of a cubemap render per frame on something
    // that can be lit for a whole flight.
    l.castShadow = false
    this.scene.add(l)
    return l
  }

  private dispose(inst: EmitterInst): void {
    for (const s of inst.pool.sprites) s.removeFromParent()
    for (const m of inst.pool.mats) m.dispose()
    // The light is in the scene graph, not on a sprite — a despawned entity
    // that left one behind would light the empty ground where it died.
    inst.pool.light?.removeFromParent()
    inst.pool.light?.dispose()
  }
}
