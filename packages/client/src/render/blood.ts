import * as THREE from 'three'
import { MeshBasicNodeMaterial, SpriteNodeMaterial } from 'three/webgpu'
import { attribute, mix, oneMinus, positionLocal, smoothstep, step, texture, uniform, uv, vec2, vec3 } from 'three/tsl'
import { makeRng, type V3 } from '@schizo/engine'
import { colorToLinear, radialAlpha, softParticleFade } from './puff'

/**
 * Blood (ADR 0070). Airborne drops are dust.view.ts's economy — ballistics in
 * the vertex shader, no CPU integration; splats are impacts.ts's BulletHoles
 * recipe plus an atlas and in-shader drying.
 *
 * A drop never collides. It melts out on the depth-soft fade where its arc
 * meets a surface, and a splat scheduled at spawn time lands there instead —
 * arriving on its own flight time is what reads as liquid rather than as
 * confetti, and it is the only reason the probes below exist.
 *
 * Two things a reader of this file cannot see for themselves. The
 * still-surfaces rule is enforced OUTSIDE it, by createApp's probe wrapper,
 * which is also why every probe must be handed the entity to exclude (see
 * `BloodProbe`). And nothing here rides the wire or reads the sim: the wound
 * feeds are the shooter's own shot and each replica's derived probe, and pools
 * key off the already-replicated DEAD flag.
 *
 * Matte throughout — over the bloom threshold (1.15), blood glows, which is
 * the fastest way for gore to read as cheap.
 */

/** An inclusive-ish [min, max] a feel number is drawn from — the shape most
 *  tunables here take, because every one of them wants variance. */
type Range = [number, number]

// --- Airborne: drops and mist share one draw
const DROP_CAP = 512 // ~31 spawned per wound × 0.6 s life → ~180 live under sustained auto fire
const DROP_GRAV = 16 // heavier than real gravity — arterial throw reads punchy, not floaty
const DROP_FALLOFF = 1.4 // per-fragment disc exponent: a tighter core than a smoke puff, still no rim
const DROP_SOFT_M = 0.22 // depth-soft radius — a drop melts into the floor as its splat lands
const DROP_LIFE: Range = [0.3, 0.6]
const DROP_SIZE: Range = [0.02, 0.05] // m across; the spread is what stops a spray reading as one object
const DROP_GROW = 0.45 // ×size over life — a drop stretches slightly as it flies
const DROP_RISE = 0.3 // m/s added upward: an arc reads better than a flat line
const DROP_ALPHA = 0.88
const DROP_FRESH = 0x8a1a10 // arterial…
const DROP_DARK = 0x54100a // …and venous; one flat colour reads plastic
const ENTRY_COUNT = 10
const ENTRY_SPEED: Range = [1.5, 3.5] // m/s back at the shooter — the small half of the hit
const ENTRY_JITTER = 2.2 // m/s of scatter: entry is a loose spray, not a cone
const EXIT_COUNT = 18 // the exit side IS the read of the hit — bigger than entry on purpose
const EXIT_SPEED: Range = [3.5, 8]
const EXIT_SPREAD = 0.9 // cone half-width as a fraction of forward; past ~1.2 it stops reading as one jet
const MIST_COUNT = 3
const MIST_ALPHA = 0.13 // a breath of red; more than this reads as smoke
const MIST_LIFE: Range = [0.6, 0.8]
const MIST_SIZE: Range = [0.16, 0.24]
const MIST_GRAV = 0.4 // nearly buoyant — mist hangs where the hit was
const MIST_GROW = 2.5 // ×size: it thins as it spreads

// --- Probe geometry: where blood asks the world what it hit
/**
 * How far off the wound a probe starts (m) — a few cm, just enough not to
 * begin exactly on the surface the bullet is in.
 *
 * It does NOT have to clear the body, and that is the whole point of
 * excluding the struck entity (see `BloodProbe`): the first cut held every
 * ground probe 0.45 m out to dodge the capsule, which laid every splat in a
 * RING around the wound with a clean hole where the blood actually fell. Seen
 * on hardware, it read as a donut. The exclusion is what lets spatter land
 * under its own wound.
 */
const PROBE_OFFSET = 0.06
const PROBE_DOWN = 3.5 // m of downward probe looking for a floor
const DEATH_PROBE_LIFT = 0.3 // m above the pelvis the pool probe starts

// --- Splats: what the world caught
const SPLAT_CAP = 768 // ring size; a long firefight keeps its floor
const SPLAT_LIFE = 240 // s a stain stays…
const SPLAT_FADE = 25 // …and the tail of that it spends fading
const SPLAT_LIFT = 0.01 // m along the normal, over HOLE_LIFT (0.008) so blood covers a hole, not vice versa
const DRY_START = 4 // s: fresh crimson until here…
const DRY_END = 40 // …dried brown by here — the read that a fight happened a while ago
const SPLAT_FRESH = 0x6e1410
const SPLAT_DRY = 0x33120a
const FLY_SPEED = 8 // m/s assumed for spatter crossing to the wall — sets that splat's delay
const WALL_RANGE = 4.5 // m behind the target a wall can still catch spatter
const WALL_SIZE: Range = [0.25, 0.5]
const WALL_ALPHA = 0.8
const SAT_COUNT = 2 // satellites around the wall blot — one blot alone reads as a sticker
const SAT_RADIUS: Range = [0.14, 0.34]
const SAT_SIZE: Range = [0.08, 0.18]
const SAT_ALPHA = 0.7
const GROUND_COUNT = 3 // landings that arrive with the spray…
const DRIP_COUNT = 2 // …then late drips: the wound keeps bleeding a beat
const DRIP_DELAY: Range = [0.7, 2]
// Spread out from directly beneath the wound. Starting near zero is what
// makes a splat pattern DENSE in the middle and thinner at the edges, the way
// a spill is; see PROBE_OFFSET for what holding it off the body cost.
const GROUND_R: Range = [0.05, 0.85]
const DRIP_R: Range = [0.05, 0.5]
const GROUND_SIZE: Range = [0.07, 0.16]
const GROUND_ALPHA = 0.75
const DRIP_ALPHA = 0.6

// --- Pools: what a corpse leaves
const POOL_CAP = 40 // concurrent pools; a massacre wraps the oldest
const POOL_LIFE = 480 // s — pools outlast splats: a body was HERE
const POOL_FADE = 60
const POOL_LIFT = 0.014 // ABOVE SPLAT_LIFT: a pool spreads over floor spatter, and coplanar decals z-fight
const POOL_GROW = 7 // s to full spread
const POOL_START = 0.18 // fraction of target size at the moment of death
const POOL_ALPHA = 0.9
const POOL_DRY_START = 8 // a pool stays wet longer than a spatter
const POOL_DRY_END = 90
const POOL_SIZE: Range = [0.7, 1.2] // m across — body-sized, not a puddle and not a lake

/** Aimed-but-unlanded splats held at once. Reached only by a massacre, and
 *  then the oldest IOU is dropped rather than the frame's budget. */
const PENDING_CAP = 256

/**
 * Alpha below which a fragment is DISCARDED rather than blended (ADR 0041).
 * The drops are billboards with no normal attribute, so without this their
 * empty corners overwrite the AO normal buffer and GTAO paints a dark block
 * the size of each quad.
 */
const ALPHA_CUTOFF = 0.02

// --- The splat atlas: cells 0..6 are spatter, cell 7 is the rounder pool mass.
const ATLAS_COLS = 4
const ATLAS_ROWS = 2
const ATLAS_CELL = 64
const SPATTER_CELLS = 7
const POOL_CELL = SPATTER_CELLS

/** Cell index → uv origin: the one convention generation and lookup share. */
export function cellOrigin(i: number): [number, number] {
  return [(i % ATLAS_COLS) / ATLAS_COLS, Math.floor(i / ATLAS_COLS) / ATLAS_ROWS]
}

/** Seconds to fall `h` metres from rest — what schedules a floor splat to
 *  land WITH the spray rather than before or after it. */
export function fallTime(h: number): number {
  return Math.sqrt((2 * Math.max(0, h)) / DROP_GRAV)
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)

let atlasCached: THREE.DataTexture | null = null

/**
 * The splatter atlas — irregular blob-and-satellite silhouettes rasterised as
 * distance fields. A `DataTexture` for puff.ts's reason: RGB stays white on
 * every texel including the transparent ones, so bilinear never pulls a dark
 * rim, and it builds with no DOM. Alpha only; the colour is the material's,
 * which is where drying can move it.
 *
 * No mipmaps, also puff.ts's trade: box-filtering flattens a soft shape into a
 * uniform block, and here it would additionally bleed neighbouring cells into
 * each other.
 */
export function splatTexture(): THREE.DataTexture {
  if (atlasCached) return atlasCached
  const W = ATLAS_COLS * ATLAS_CELL
  const H = ATLAS_ROWS * ATLAS_CELL
  const data = new Uint8Array(W * H * 4)
  const EDGE_PX = 1.8 // soft edge width — liquid, not a sticker
  for (let cell = 0; cell < ATLAS_COLS * ATLAS_ROWS; cell++) {
    // SEEDED (the engine's own PRNG, no second copy here) so the same splats
    // ship every session — a change on screen is then a change you made.
    const rng = makeRng(0xb10d + cell * 7919)
    const cx = (cell % ATLAS_COLS) * ATLAS_CELL
    const cy = Math.floor(cell / ATLAS_COLS) * ATLAS_CELL
    const R = ATLAS_CELL / 2 - 3 // the margin is what keeps cells off their borders under bilinear
    const blobs: Array<[number, number, number]> = []
    if (cell === POOL_CELL) {
      // A spill, not a disc: lobes pushed far enough off-centre to break the
      // silhouette, plus a few outliers. The first cut clustered five big
      // blobs within 0.16R and rendered as a flat red ellipse with a hard
      // edge — a sticker, seen on hardware.
      for (let i = 0; i < 7; i++) {
        const a = rng() * Math.PI * 2
        const d = rng() * 0.42 * R
        blobs.push([Math.cos(a) * d, Math.sin(a) * d, Math.min((0.3 + rng() * 0.3) * R, R - d)])
      }
      for (let i = 0; i < 5; i++) {
        const a = rng() * Math.PI * 2
        const d = (0.6 + rng() * 0.3) * R
        blobs.push([Math.cos(a) * d, Math.sin(a) * d, Math.min((0.05 + rng() * 0.09) * R, R - d)])
      }
    } else {
      const core = 4 + Math.floor(rng() * 4)
      for (let i = 0; i < core; i++) {
        const a = rng() * Math.PI * 2
        const d = rng() * 0.3 * R
        blobs.push([Math.cos(a) * d, Math.sin(a) * d, Math.min((0.14 + rng() * 0.2) * R, R - d)])
      }
      const sats = 8 + Math.floor(rng() * 8)
      for (let i = 0; i < sats; i++) {
        const a = rng() * Math.PI * 2
        const d = (0.45 + rng() * 0.48) * R
        blobs.push([Math.cos(a) * d, Math.sin(a) * d, Math.min((0.025 + rng() * 0.06) * R, R - d)])
      }
    }
    for (let y = 0; y < ATLAS_CELL; y++) {
      for (let x = 0; x < ATLAS_CELL; x++) {
        const px = x + 0.5 - ATLAS_CELL / 2
        const py = y + 0.5 - ATLAS_CELL / 2
        let a = 0
        for (const [bx, by, br] of blobs) {
          a = Math.max(a, clamp01((br - Math.hypot(px - bx, py - by)) / EDGE_PX))
        }
        const i = ((cy + y) * W + cx + x) * 4
        data[i] = 255
        data[i + 1] = 255
        data[i + 2] = 255
        data[i + 3] = Math.round(a * 255)
      }
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType)
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.needsUpdate = true
  atlasCached = tex
  return atlasCached
}

/**
 * The world probe blood is handed (createApp wraps `world.raycast`): null for
 * a miss AND for anything that moves. The caller enforces the still-surfaces
 * rule so this file never learns what a body is.
 *
 * `exclude` is the entity the blood came OUT of, and it is load-bearing rather
 * than an optimisation. Every probe here starts at or near the wound, which is
 * on that body's own surface — and a ragdolling corpse's doll parts are made
 * SOLID for three seconds after death (`body/src/doll.ts`, corpse tier 2), so
 * they are ray-visible. Without the exclusion a centre-mass hit probes its own
 * capsule, the wrapper refuses the answer as "not a still surface", and the
 * splat that should have landed silently never does.
 */
export type BloodProbe = (
  origin: V3,
  dir: V3,
  maxDist: number,
  exclude?: number,
) => { point: V3; normal: V3 } | null

/** A splat that has been aimed but not yet landed — see `schedule`. */
interface PendingSplat {
  at: number // the `time` it lands at
  pos: V3
  normal: V3
  size: number
  alpha: number
}

interface DecalLayer {
  mesh: THREE.InstancedMesh
  aCell: THREE.InstancedBufferAttribute // cellU, cellV, birth, life
  aAlpha: THREE.InstancedBufferAttribute
  head: number
  lift: number
  gen: Int32Array // bumped per lay, so a grower can tell its slot was reused
}

interface PoolGrower {
  slot: number
  gen: number
  t: number // s since laid
  target: number
  pos: THREE.Vector3
  quat: THREE.Quaternion
}

const AXIS_Z = new THREE.Vector3(0, 0, 1)

export class BloodFX {
  private time = 0
  /** ONE clock for all three graphs: sharing the node means one write per
   *  frame and no way for the layers to disagree about what time it is. */
  private uTime = uniform(0)

  // Airborne ring
  private aSpawn: THREE.InstancedBufferAttribute
  private aVel: THREE.InstancedBufferAttribute
  private aA: THREE.InstancedBufferAttribute // birth, life, size, grow
  private aB: THREE.InstancedBufferAttribute // alpha, grav, tone
  private dropHead = 0

  private splats: DecalLayer
  private pools: DecalLayer
  private growers: PoolGrower[] = []
  private pending: PendingSplat[] = []

  // Scratch. `wound`/`death` are event paths, but the no-allocation-in-a-
  // recurring-path discipline is the renderer's everywhere.
  private m = new THREE.Matrix4()
  private pos = new THREE.Vector3()
  private quat = new THREE.Quaternion()
  private roll = new THREE.Quaternion()
  private scale = new THREE.Vector3()
  private vN = new THREE.Vector3()
  private vT1 = new THREE.Vector3()
  private vT2 = new THREE.Vector3()

  constructor(
    scene: THREE.Scene,
    private probe: BloodProbe | null = null,
  ) {
    const geo = new THREE.InstancedBufferGeometry()
    // prettier-ignore
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      -0.5, -0.5, 0,   0.5, -0.5, 0,   0.5, 0.5, 0,   -0.5, 0.5, 0,
    ]), 3))
    // prettier-ignore
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([
      0, 0,   1, 0,   1, 1,   0, 1,
    ]), 2))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    this.aSpawn = new THREE.InstancedBufferAttribute(new Float32Array(DROP_CAP * 3), 3)
    this.aVel = new THREE.InstancedBufferAttribute(new Float32Array(DROP_CAP * 3), 3)
    this.aA = new THREE.InstancedBufferAttribute(new Float32Array(DROP_CAP * 4), 4)
    this.aB = new THREE.InstancedBufferAttribute(new Float32Array(DROP_CAP * 3), 3)
    for (const a of [this.aSpawn, this.aVel, this.aA, this.aB]) a.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aSpawn', this.aSpawn)
    geo.setAttribute('aVel', this.aVel)
    geo.setAttribute('aA', this.aA)
    geo.setAttribute('aB', this.aB)
    // Fixed at what was allocated: asking for more instances than the buffers
    // hold does not clamp on WebGPU, it rejects the draw and blacks the frame
    // (dust.view.ts's DUST_MOOD_MAX has the measurement). Dead drops are
    // scaled to zero instead.
    geo.instanceCount = DROP_CAP

    const aA = attribute<'vec4'>('aA', 'vec4')
    const aB = attribute<'vec3'>('aB', 'vec3')
    const t = this.uTime.sub(aA.x).max(0)
    const k = t.div(aA.y.max(1e-3)).min(1)
    const alive = oneMinus(step(aA.y, t)) // a zeroed slot has life 0, so it is born dead
    const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false })
    mat.alphaTest = ALPHA_CUTOFF // ADR 0041
    mat.positionNode = attribute<'vec3'>('aSpawn', 'vec3')
      .add(attribute<'vec3'>('aVel', 'vec3').mul(t))
      .sub(vec3(0, 1, 0).mul(aB.y.mul(0.5).mul(t.mul(t))))
    mat.scaleNode = aA.z.mul(k.mul(aA.w).add(1)).mul(alive)
    mat.colorNode = mix(uniform(new THREE.Color(DROP_FRESH)), uniform(new THREE.Color(DROP_DARK)), aB.z)
    mat.opacityNode = radialAlpha(DROP_FALLOFF)
      .mul(aB.x)
      .mul(smoothstep(0, 0.12, k)) // quick in…
      .mul(oneMinus(smoothstep(0.55, 1, k))) // …fade the back half
      .mul(softParticleFade(DROP_SOFT_M))
    const drops = new THREE.Mesh(geo, mat)
    drops.name = 'blood-drops'
    drops.frustumCulled = false // the spawn data lives in attributes; object bounds say nothing true
    drops.matrixAutoUpdate = false
    scene.add(drops)

    this.splats = this.makeLayer(scene, 'blood-splats', SPLAT_CAP, SPLAT_LIFT, DRY_START, DRY_END, SPLAT_FADE)
    this.pools = this.makeLayer(scene, 'blood-pools', POOL_CAP, POOL_LIFT, POOL_DRY_START, POOL_DRY_END, POOL_FADE)
  }

  /** A decal layer: same shader, its own capacity, lift and drying clock. */
  private makeLayer(
    scene: THREE.Scene,
    name: string,
    cap: number,
    lift: number,
    dryStart: number,
    dryEnd: number,
    fade: number,
  ): DecalLayer {
    const geo = new THREE.PlaneGeometry(1, 1) // faces +Z; +Z is aimed along the surface normal
    const aCell = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4)
    aCell.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aCell', aCell)
    const aAlpha = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1)
    aAlpha.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aAlpha', aAlpha)
    const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
    mat.alphaTest = ALPHA_CUTOFF
    const cell = attribute<'vec4'>('aCell', 'vec4')
    const age = this.uTime.sub(cell.z).max(0)
    // ONE definition of expired, read by both stages: 1 while the decal lives,
    // exactly 0 past its life (and 0 for a zeroed slot, which has life 0 and
    // so is born expired).
    const alive = oneMinus(step(cell.w, age))
    // Drying AND expiry live here, which is what makes a laid decal free: the
    // CPU never touches a splat again. (A pool is the one exception, and only
    // while it spreads — `frame` re-composes its matrix for POOL_GROW seconds.)
    //
    // Expiry has to reach the VERTEX stage too, because the draw is always the
    // whole ring: `instanceCount` is the cap, a slot is never compacted out,
    // and an alpha of zero is a value a fragment ARRIVES AT — the quad is
    // rasterized and the atlas sampled first. Collapsing the instance to a
    // point instead makes a stale splat cost four vertices and no fragments;
    // a live one multiplies by 1 and is untouched.
    mat.positionNode = positionLocal.mul(alive)
    mat.colorNode = mix(vec3(...colorToLinear(SPLAT_FRESH)), vec3(...colorToLinear(SPLAT_DRY)), smoothstep(dryStart, dryEnd, age))
    mat.opacityNode = texture(splatTexture(), uv().mul(vec2(1 / ATLAS_COLS, 1 / ATLAS_ROWS)).add(cell.xy)).a
      .mul(attribute<'float'>('aAlpha', 'float'))
      .mul(cell.w.sub(age).div(fade).saturate())
      // The same gate in the fragment stage. With the quad collapsed these
      // fragments never run; it stays so the alpha and the position cannot
      // come to disagree about what expired means.
      .mul(alive)
    const mesh = new THREE.InstancedMesh(geo, mat, cap)
    mesh.name = name
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.m.compose(new THREE.Vector3(0, -1000, 0), new THREE.Quaternion(), new THREE.Vector3(0, 0, 0))
    for (let i = 0; i < cap; i++) mesh.setMatrixAt(i, this.m)
    mesh.instanceMatrix.needsUpdate = true
    scene.add(mesh)
    return { mesh, aCell, aAlpha, head: 0, lift, gen: new Int32Array(cap) }
  }

  private rand([a, b]: Range): number {
    return a + Math.random() * (b - a)
  }

  private spawnDrop(
    px: number, py: number, pz: number,
    vx: number, vy: number, vz: number,
    life: number, size: number, grow: number, alpha: number, grav: number,
  ): void {
    const i = this.dropHead
    this.dropHead = (this.dropHead + 1) % DROP_CAP
    const s = this.aSpawn.array as Float32Array
    s[i * 3] = px; s[i * 3 + 1] = py; s[i * 3 + 2] = pz
    const v = this.aVel.array as Float32Array
    v[i * 3] = vx; v[i * 3 + 1] = vy; v[i * 3 + 2] = vz
    const a = this.aA.array as Float32Array
    a[i * 4] = this.time; a[i * 4 + 1] = life; a[i * 4 + 2] = size; a[i * 4 + 3] = grow
    const b = this.aB.array as Float32Array
    b[i * 3] = alpha; b[i * 3 + 1] = grav; b[i * 3 + 2] = Math.random()
  }

  /**
   * Lay one decal now, oriented to `normal` with a random roll so a burst does
   * not tile (the BulletHoles recipe). Returns its slot; `outPos`/`outQuat`
   * take the placement for a caller that has to move it later.
   */
  private lay(
    layer: DecalLayer,
    pos: V3,
    normal: V3,
    size: number,
    alpha: number,
    cellIdx: number,
    life: number,
    outPos?: THREE.Vector3,
    outQuat?: THREE.Quaternion,
  ): number {
    const i = layer.head
    layer.head = (layer.head + 1) % layer.gen.length
    layer.gen[i]++
    const n = this.vN.set(normal[0], normal[1], normal[2])
    if (n.lengthSq() < 1e-8) n.set(0, 1, 0)
    else n.normalize()
    this.quat.setFromUnitVectors(AXIS_Z, n)
    this.roll.setFromAxisAngle(n, Math.random() * Math.PI * 2)
    this.quat.premultiply(this.roll)
    this.pos.set(pos[0] + n.x * layer.lift, pos[1] + n.y * layer.lift, pos[2] + n.z * layer.lift)
    this.scale.set(size, size, 1)
    this.m.compose(this.pos, this.quat, this.scale)
    layer.mesh.setMatrixAt(i, this.m)
    layer.mesh.instanceMatrix.needsUpdate = true
    const [cu, cv] = cellOrigin(cellIdx)
    const c = layer.aCell.array as Float32Array
    c[i * 4] = cu; c[i * 4 + 1] = cv; c[i * 4 + 2] = this.time; c[i * 4 + 3] = life
    ;(layer.aAlpha.array as Float32Array)[i] = alpha
    layer.aCell.needsUpdate = true
    layer.aAlpha.needsUpdate = true
    outPos?.copy(this.pos)
    outQuat?.copy(this.quat)
    return i
  }

  /**
   * Aim a splat that has not landed yet — `frame` lays it when its flight time
   * is up. Overflow drops the LEAST URGENT pending splat rather than the
   * oldest queued one: the queue is in insertion order, not due order, so
   * `shift()` would have thrown away the spatter about to land and kept a
   * two-second drip.
   */
  private schedule(delay: number, pos: V3, normal: V3, size: number, alpha: number): void {
    const at = this.time + delay
    if (this.pending.length >= PENDING_CAP) {
      let worst = 0
      for (let i = 1; i < this.pending.length; i++) if (this.pending[i].at > this.pending[worst].at) worst = i
      if (this.pending[worst].at <= at) return // everything queued lands sooner; this one is the one to drop
      this.pending.splice(worst, 1)
    }
    this.pending.push({ at, pos, normal, size, alpha })
  }

  /**
   * A bullet found flesh at `point`, travelling along unit `dir`. `target` is
   * the entity struck, excluded from every probe (see `BloodProbe`). `scale`
   * is the wound's weight — a future `ShotSpec` seam; every gun passes 1.
   */
  wound(point: V3, dir: V3, target?: number, scale = 1): void {
    let dx = dir[0], dy = dir[1], dz = dir[2]
    const dl = Math.hypot(dx, dy, dz)
    if (dl < 1e-6) { dx = 0; dy = 0; dz = -1 } else { dx /= dl; dy /= dl; dz /= dl }
    // An orthonormal basis about the shot line, for the exit cone.
    const t1 = this.vT1.set(dx, dy, dz)
    t1.cross(Math.abs(dy) < 0.99 ? this.vT2.set(0, 1, 0) : this.vT2.set(1, 0, 0)).normalize()
    const t2 = this.vT2.set(dx, dy, dz).cross(t1).normalize()
    const [px, py, pz] = point

    for (let i = 0; i < Math.round(ENTRY_COUNT * scale); i++) {
      const sp = this.rand(ENTRY_SPEED)
      this.spawnDrop(
        px, py, pz,
        -dx * sp + (Math.random() - 0.5) * ENTRY_JITTER,
        -dy * sp + (Math.random() - 0.5) * ENTRY_JITTER + DROP_RISE, // DROP_RISE carries the upward bias, not a skewed jitter
        -dz * sp + (Math.random() - 0.5) * ENTRY_JITTER,
        this.rand(DROP_LIFE), this.rand(DROP_SIZE), DROP_GROW, DROP_ALPHA, DROP_GRAV,
      )
    }
    for (let i = 0; i < Math.round(EXIT_COUNT * scale); i++) {
      const sp = this.rand(EXIT_SPEED)
      const c1 = (Math.random() - 0.5) * EXIT_SPREAD
      const c2 = (Math.random() - 0.5) * EXIT_SPREAD
      this.spawnDrop(
        px, py, pz,
        (dx + t1.x * c1 + t2.x * c2) * sp,
        (dy + t1.y * c1 + t2.y * c2) * sp + DROP_RISE,
        (dz + t1.z * c1 + t2.z * c2) * sp,
        this.rand(DROP_LIFE), this.rand(DROP_SIZE), DROP_GROW, DROP_ALPHA, DROP_GRAV,
      )
    }
    for (let i = 0; i < MIST_COUNT; i++) {
      this.spawnDrop(
        px + (Math.random() - 0.5) * 0.12, py + (Math.random() - 0.5) * 0.12, pz + (Math.random() - 0.5) * 0.12,
        dx * 0.7 + (Math.random() - 0.5) * 0.3, 0.25 + (Math.random() - 0.5) * 0.2, dz * 0.7 + (Math.random() - 0.5) * 0.3,
        this.rand(MIST_LIFE), this.rand(MIST_SIZE), MIST_GROW, MIST_ALPHA, MIST_GRAV,
      )
    }
    // One upload per wound: spawnDrop writes the arrays, this ships them.
    this.aSpawn.needsUpdate = true
    this.aVel.needsUpdate = true
    this.aA.needsUpdate = true
    this.aB.needsUpdate = true

    if (!this.probe) return
    this.aimWall(px, py, pz, dx, dy, dz, target, scale)
    this.aimGround(px, py, pz, Math.atan2(dz, dx), target, scale)
  }

  /** The wall behind the target, if one is close enough to catch the spray. */
  private aimWall(px: number, py: number, pz: number, dx: number, dy: number, dz: number, target: number | undefined, scale: number): void {
    const wall = this.probe?.(
      [px + dx * PROBE_OFFSET, py + dy * PROBE_OFFSET, pz + dz * PROBE_OFFSET],
      [dx, dy, dz],
      WALL_RANGE,
      target,
    )
    if (!wall) return
    const wp = wall.point
    const delay = Math.hypot(wp[0] - px, wp[1] - py, wp[2] - pz) / FLY_SPEED
    this.schedule(delay, wp, wall.normal, this.rand(WALL_SIZE) * scale, WALL_ALPHA)
    // Satellites, scattered in the wall's OWN plane so they lie on it.
    const n = this.vN.set(wall.normal[0], wall.normal[1], wall.normal[2]).normalize()
    const flat = Math.abs(n.y) > 0.99 // a floor/ceiling needs a different seed axis than a wall
    const s1 = this.vT1.set(flat ? 1 : 0, flat ? 0 : 1, 0).cross(n).normalize()
    const s2 = this.vT2.crossVectors(n, s1)
    for (let i = 0; i < SAT_COUNT; i++) {
      const a = Math.random() * Math.PI * 2
      const r = this.rand(SAT_RADIUS)
      const ca = Math.cos(a) * r
      const sa = Math.sin(a) * r
      this.schedule(
        delay + this.rand([0.02, 0.08]),
        [wp[0] + s1.x * ca + s2.x * sa, wp[1] + s1.y * ca + s2.y * sa, wp[2] + s1.z * ca + s2.z * sa],
        wall.normal,
        this.rand(SAT_SIZE) * scale,
        SAT_ALPHA,
      )
    }
  }

  /** The floor: landings that arrive with the spray, then the late drips. */
  private aimGround(px: number, py: number, pz: number, shotAngle: number, target: number | undefined, scale: number): void {
    for (let i = 0; i < GROUND_COUNT + DRIP_COUNT; i++) {
      const late = i >= GROUND_COUNT
      // Immediate landings fan out along the shot; drips fall anywhere close.
      const a = late ? Math.random() * Math.PI * 2 : shotAngle + (Math.random() - 0.5) * 2.4
      const r = this.rand(late ? DRIP_R : GROUND_R)
      const floor = this.probe?.([px + Math.cos(a) * r, py, pz + Math.sin(a) * r], [0, -1, 0], PROBE_DOWN, target)
      if (!floor) continue
      const delay = fallTime(py - floor.point[1]) + (late ? this.rand(DRIP_DELAY) : this.rand([0, 0.15]))
      this.schedule(delay, floor.point, floor.normal, this.rand(GROUND_SIZE) * scale, late ? DRIP_ALPHA : GROUND_ALPHA)
    }
  }

  /**
   * A body settled dead at `at` — a pool under it, spreading from there.
   * `corpse` is that body's entity id and MUST be excluded: a ragdoll's doll
   * parts are solid for three seconds after death, and `at` is the pelvis, so
   * a probe that can see the corpse hits the pelvis box every time.
   */
  death(at: V3, corpse?: number): void {
    const floor = this.probe?.([at[0], at[1] + DEATH_PROBE_LIFT, at[2]], [0, -1, 0], PROBE_DOWN, corpse)
    if (!floor) return // mid-air, or over a mover: a pool would float
    const g: PoolGrower = {
      slot: 0,
      gen: 0,
      t: 0,
      target: this.rand(POOL_SIZE),
      pos: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
    }
    g.slot = this.lay(this.pools, floor.point, floor.normal, g.target * POOL_START, POOL_ALPHA, POOL_CELL, POOL_LIFE, g.pos, g.quat)
    g.gen = this.pools.gen[g.slot]
    this.growers.push(g)
  }

  frame(dt: number): void {
    this.time += dt
    this.uTime.value = this.time
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i]
      if (this.time < p.at) continue
      this.pending.splice(i, 1)
      this.lay(this.splats, p.pos, p.normal, p.size, p.alpha, Math.floor(Math.random() * SPATTER_CELLS), SPLAT_LIFE)
    }
    // Pools spread ease-out: fast first blood, settling to their edge.
    for (let i = this.growers.length - 1; i >= 0; i--) {
      const g = this.growers[i]
      if (this.pools.gen[g.slot] !== g.gen) { this.growers.splice(i, 1); continue } // the ring re-laid our slot
      g.t += dt
      const p = Math.min(1, g.t / POOL_GROW)
      const size = g.target * (POOL_START + (1 - POOL_START) * (1 - (1 - p) * (1 - p)))
      this.scale.set(size, size, 1)
      this.m.compose(g.pos, g.quat, this.scale)
      this.pools.mesh.setMatrixAt(g.slot, this.m)
      this.pools.mesh.instanceMatrix.needsUpdate = true
      if (p >= 1) this.growers.splice(i, 1)
    }
  }
}
