import * as THREE from 'three'
import { qAxisAngle, qMul, qRotate, type Q4, type SimWorld, type V3 } from '@schizo/engine'
import type { LampBeam, Views } from '../def'
import { sampleBodyPose, type PrimPools } from './pools'

/**
 * Working lights, the derived-state way (ViewDef.lamps): re-tint a lamp
 * part's instance to its lit color while its group's condition holds, restore
 * the part's base color when nothing lights it. Conditions are facts every
 * replica already has — possession (op-replicated) or an animFlags bit the
 * holder's script streams (render-only, never hashed) — so remote trucks light
 * up for free, and nothing new rides the wire.
 *
 * Resolution is PER PART by priority, not per group, so states LAYER on one
 * lens: the taillight glows dim-red as a running light (possessed) and brightens
 * to full red under braking (a later group). Each frame, groups are walked in
 * def order and the LAST active group targeting a part wins its color; a part no
 * active group touches falls back to its base colour.
 */
// --- Beam defaults (LampBeam). A dipped headlight: a wide-ish cone that
// pools on the road a truck-length ahead rather than a searchlight spot.
const BEAM_ANGLE = 0.62
const BEAM_DISTANCE = 34
const BEAM_INTENSITY = 26
const BEAM_PENUMBRA = 0.55
const BEAM_DIR: V3 = [0, -0.18, -1] // nose is −Z; a touch down, like a dipped beam
const BEAM_OFFSET: V3 = [0, 0, -0.1]
/** Frames a new beam renders its shadow map before it is allowed to freeze —
 *  long enough for the depth pipelines to compile during load rather than on
 *  the first press of the light switch. A handful, not one: the pools are
 *  built lazily as bodies stream in, so the set of shadow-casting materials
 *  is still growing on the frame the truck first appears. */
const BEAM_WARM_FRAMES = 8
/** Default shadow-camera near plane (m) — a vehicle's, where nothing the beam
 *  is meant to shadow is ever within half a metre of the lens and the tighter
 *  range is worth the depth precision. A beam carried by a BODY overrides it
 *  (LampBeam.shadowNear). */
const BEAM_SHADOW_NEAR = 0.5

export class LampSync {
  /** entityId → part id → last colour written, so an unchanged frame is free. */
  private lit = new Map<number, Map<number, number>>()
  /** entityId → `${group}:${part}` → the live spotlight (LampGroup.beam).
   *  Built on the first frame the entity is DRAWN — lit or not — and kept
   *  until it despawns; on and off are a dimmer. ADR 0011 has the why, and
   *  it is the opposite of what the first version did. */
  private beams = new Map<number, Map<string, THREE.SpotLight>>()
  /** Scratch — no per-frame allocation in a system that runs every frame. */
  private sPos = new THREE.Vector3()
  private sQuat = new THREE.Quaternion()
  /** Entities riding a gear slot this frame (rebuilt each frame). A WORN
   *  item's beams are forced dark: a holstered torch presses into the
   *  wearer's back, and a shadow-casting beam is a full uncullable depth
   *  pass over every instanced pool, every frame — the single most
   *  expensive thing a lamp can pay, spent here on a cone nobody reads.
   *  The LENS keeps its lit tint (free), so the switch still reads thrown,
   *  and the beam relights the moment the item leaves the slot (intensity
   *  is a dimmer — no pipeline event, ADR 0011 holds). */
  private worn = new Set<number>()

  /** `alpha` is the render interpolation factor (the pools' own): a beam is
   *  sampled on the SAME interpolated pose its lens is drawn at, or the pool
   *  of light trails the bumper by up to a tick — 23 cm at this truck's top
   *  speed, which reads as the beam lagging the vehicle. */
  frame(world: SimWorld, alpha = 1): void {
    this.worn.clear()
    for (const ent of world.entities.values()) {
      for (const slot in ent.gear) this.worn.add(ent.gear[slot])
    }
    for (const ent of world.entities.values()) {
      const lamps = this.views[ent.defName]?.lamps
      if (!lamps) continue
      let last = this.lit.get(ent.id)
      if (!last) {
        last = new Map()
        this.lit.set(ent.id, last)
      }
      // Desired colour per lamp part: base unless an active group overrides it;
      // later groups outrank earlier ones (running < brake).
      const want = new Map<number, number>()
      for (const [gi, g] of lamps.entries()) {
        const on =
          (g.when.possessed === true && ent.possessedBy !== null) ||
          ((g.when.flag ?? 0) & ent.animFlags) !== 0
        // A carried light that tracks the eyes (LampBeam.lookPitch) reads the
        // holder's replicated aim pitch — the same value the bone overlay uses,
        // so the beam and the head it is mounted on agree about where "up" is.
        const look = g.beam?.lookPitch ? ent.aimPitch * g.beam.lookPitch : 0
        for (const part of g.parts) {
          const bodyId = ent.partIds.get(part)
          const rec = bodyId !== undefined ? world.bodies.get(bodyId) : undefined
          if (!rec) continue
          if (!want.has(rec.id)) want.set(rec.id, rec.color) // seed with base
          if (on) want.set(rec.id, g.color)
          if (g.beam) this.beam(ent.id, `${gi}:${part}`, on && !this.worn.has(ent.id), g, rec, alpha, look)
        }
      }
      for (const [bodyId, color] of want) {
        if (last.get(bodyId) === color) continue
        last.set(bodyId, color)
        this.pools.setColor(bodyId, color)
      }
    }
    // Despawned entities: drop their state so ids reused later start dark.
    for (const id of this.lit.keys()) if (!world.entities.has(id)) this.lit.delete(id)
    for (const id of this.beams.keys()) {
      if (!world.entities.has(id)) this.dropBeams(id)
    }
  }

  /** Park (or extinguish) one lamp part's real light for this frame. `look`
   *  is the LampBeam.lookPitch-scaled aim pitch — 0 for every beam that does
   *  not ask to track the eyes. */
  private beam(
    entId: number,
    key: string,
    on: boolean,
    g: { color: number; beam?: LampBeam },
    rec: Parameters<typeof sampleBodyPose>[0],
    alpha: number,
    look = 0,
  ): void {
    if (!this.scene) return // headless (tests): the tint half still runs
    const b = g.beam ?? {}
    let lights = this.beams.get(entId)
    let light = lights?.get(key)
    if (!light) {
      // BUILT ONCE, AND IT STAYS (ADR 0011). Adding or removing a light
      // changes the scene's light count, and every material's pipeline is
      // compiled against that count — so a light that comes and goes
      // recompiles the world. Players found this immediately: toggling the
      // headlights froze the game for a second or two, every press.
      //
      // So the beam is created the first frame its entity is drawn, whether
      // it is lit or not, and lives until that entity despawns. Switching it
      // off is intensity 0 plus a frozen shadow map — neither touches a
      // pipeline. The cost is a light slot that shades to nothing, which is
      // constant and small; the cost of the alternative is a stall you feel.
      light = new THREE.SpotLight(
        b.tint ?? g.color,
        b.intensity ?? BEAM_INTENSITY,
        b.distance ?? BEAM_DISTANCE,
        b.angle ?? BEAM_ANGLE,
        b.penumbra ?? BEAM_PENUMBRA,
      )
      light.decay = b.decay ?? 2
      light.castShadow = b.shadow === true
      if (light.castShadow) {
        // A spotlight's shadow camera takes its fov from the cone, so the map
        // is spent entirely on what the beam actually lights — 1024 is ample
        // for a 60 m cone and a quarter the memory of the sun's 4096. `far`
        // rides the beam's own reach so nothing renders past the light.
        // (LampBeam.mapSize overrides — a hand torch runs 512 on purpose.)
        const ms = b.mapSize ?? 1024
        light.shadow.mapSize.set(ms, ms)
        // The near plane is what a beam can SEE to shadow, and a hand torch
        // needs to see much closer than a headlight — see LampBeam.shadowNear.
        light.shadow.camera.near = b.shadowNear ?? BEAM_SHADOW_NEAR
        light.shadow.camera.far = b.distance ?? BEAM_DISTANCE
        // Same acne defences the sun uses: normalBias does the work, the
        // depth bias stays small (see defaultLights).
        light.shadow.bias = -0.0005
        light.shadow.normalBias = 0.05
      }
      // A spotlight aims at its target object, so the target has to live in
      // the scene graph too — parenting it to the light would move it WITH
      // the light and the beam would never turn.
      this.scene.add(light)
      this.scene.add(light.target)
      if (!lights) {
        lights = new Map()
        this.beams.set(entId, lights)
      }
      lights.set(key, light)
    }
    // ON/OFF is a dimmer, never a scene-graph edit (see above). A dark beam
    // also stops re-rendering its shadow map, which is the actual per-frame
    // cost of carrying one around switched off.
    light.intensity = on ? b.intensity ?? BEAM_INTENSITY : 0
    if (light.castShadow) {
      // …except for the first WARM frames. Holding a shadow map frozen from
      // birth means its depth pipelines are compiled the first time the
      // player presses the switch — a smaller version of the stall this
      // whole scheme exists to kill, but still a stall, and still on a
      // keypress. Rendering it a few times while the world is loading pays
      // that once, where nobody is driving.
      const warm = (light.userData.warm ?? BEAM_WARM_FRAMES) as number
      light.userData.warm = warm > 0 ? warm - 1 : 0
      light.shadow.autoUpdate = on || warm > 0
    }
    // Source at the lens (interpolated, like the drawn lens), aim along the
    // body frame so the beam sweeps with the steering the hull actually did.
    // Kept up to date even while dark, so switching on never shows a frame
    // of the beam pointing where the truck used to be.
    sampleBodyPose(rec, alpha, this.sPos, this.sQuat)
    const rot: Q4 = [this.sQuat.x, this.sQuat.y, this.sQuat.z, this.sQuat.w]
    // Look-tracking beams (LampBeam.lookPitch) add the scaled aim pitch about
    // X — +x tips an upright bone BACK (overlays.ts), and the body frame is
    // authored upright, so the same sign tips the beam up with a look up.
    const pitched = look
      ? qMul(rot, qAxisAngle([1, 0, 0], look))
      : rot
    const off = qRotate(pitched, b.offset ?? BEAM_OFFSET)
    const dir = qRotate(pitched, b.dir ?? BEAM_DIR)
    light.position.set(this.sPos.x + off[0], this.sPos.y + off[1], this.sPos.z + off[2])
    const reach = b.distance ?? BEAM_DISTANCE
    light.target.position.set(
      light.position.x + dir[0] * reach,
      light.position.y + dir[1] * reach,
      light.position.z + dir[2] * reach,
    )
    light.target.updateMatrixWorld()
  }

  private dropBeams(entId: number): void {
    const lights = this.beams.get(entId)
    if (!lights) return
    for (const light of lights.values()) {
      this.scene?.remove(light.target)
      this.scene?.remove(light)
      light.dispose()
    }
    this.beams.delete(entId)
  }

  /**
   * The WORLD was replaced (joinMatch): drop everything. Entity ids carry
   * over between worlds and name different things, so the per-frame sweep —
   * which only drops MISSING ids — would keep the old world's state on
   * whatever reuses them.
   */
  reset(): void {
    this.dispose()
    this.lit.clear()
  }

  /** Release every live beam (scene teardown — the studio boots new stages). */
  dispose(): void {
    for (const id of [...this.beams.keys()]) this.dropBeams(id)
  }

  constructor(
    private pools: PrimPools,
    private views: Views,
    /** Where beams are added. Omitted → lamps re-tint only, which is what the
     *  headless tests and any beam-less world want. */
    private scene?: THREE.Scene,
  ) {}
}
