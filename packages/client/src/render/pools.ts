import * as THREE from 'three'
import { geomHalfExtents, type BodyRec, type PartDef, type PrimGeom, type Q4, type V3 } from '@schizo/engine'
import { makeCelMaterial } from './cel'

/**
 * Automatic instanced rendering: one InstancedMesh per prim shape, dense
 * slot packing (swap-with-last on remove), per-instance color. Content and
 * netcode never touch three.js — bodies appear here because the sim said so.
 */

const geomKey = (g: PrimGeom): string => {
  switch (g.kind) {
    case 'box': return 'box'
    case 'sphere': return 'sphere'
    case 'cylinder': return 'cyl'
    case 'cone': return 'cone'
    // QUANTIZED to the centimetre, and that is a leak fix rather than tidiness.
    // The Director morphs every zombie by an irrational stride of its spawn
    // counter, so raw floats here gave every body ever spawned its own key —
    // its own InstancedMesh, 512-instance buffers and geometry, never freed
    // (`pools` has no delete), ~100 KB CPU+VRAM per kill for the session. A
    // centimetre bucket shares one pool across the whole morph range; the
    // silhouette error against the first body's geometry is under 5 mm.
    case 'capsule': return `cap:${g.r.toFixed(2)}:${g.hh.toFixed(2)}`
    // An outline is its own shape: one pool per distinct profile, keyed by
    // its points. A weapon's twenty parts are twenty small pools, which is
    // twenty draw calls per distinct weapon in the world — the same bill a
    // capsule already pays per size, and cheap against a horde of boxes.
    case 'profile': return `prof:${g.axis}:${g.depth}:${g.pts.map((p) => `${p[0]},${p[1]}`).join(';')}`
    // A hull is drawn as its BOUND — a box scaled to it. Every hull in the
    // world wears a skin built from the same points (ADR 0120), so the prim
    // shows for the frame before the skin binds and never again; a pool per
    // distinct cloud would be a 512-slot InstancedMesh per rock archetype
    // for one frame's fallback.
    case 'convex': return 'box'
    // Never pooled: `add` returns before asking. The terrain is drawn by the
    // world's own view (ADR 0094), the way a GLB skin replaces a prim.
    case 'heightfield': return 'heightfield'
  }
}

/**
 * An outline extruded to its depth, at true size (the instance scale is 1 —
 * see `scaleFor`), oriented so the profile plane is the one its axis names.
 * `ExtrudeGeometry` builds in x/y and extrudes along +z; the outline's `[u, v]`
 * lands as `(x=u, y=v)` and the mesh is then turned onto the part's axes and
 * centred on its depth.
 */
const makeProfileGeometry = (g: Extract<PrimGeom, { kind: 'profile' }>): THREE.BufferGeometry => {
  const shape = new THREE.Shape()
  g.pts.forEach(([u, v], i) => (i === 0 ? shape.moveTo(u, v) : shape.lineTo(u, v)))
  shape.closePath()
  const geo = new THREE.ExtrudeGeometry(shape, { depth: g.depth, bevelEnabled: false, curveSegments: 4 })
  geo.translate(0, 0, -g.depth / 2)
  // Side profile: the outline is (z, y) and the thickness runs along x — turn
  // the built (x, y, z) so that x → z, z → x. Top profile: (x, z) with the
  // thickness along y. Front profile: already (x, y) across z.
  if (g.axis === 'x') geo.rotateY(-Math.PI / 2)
  else if (g.axis === 'y') geo.rotateX(Math.PI / 2)
  geo.computeVertexNormals()
  return geo
}

/** A pool's `aFade` buffer, every slot SOLID. 1 is the identity: `cel.ts`'s
 *  threshold is strictly below 1, so a full buffer discards nothing and a
 *  world with nothing fading in it draws what it always drew. */
const makeFadeAttribute = (capacity: number): THREE.InstancedBufferAttribute => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(1), 1)
  a.setUsage(THREE.DynamicDrawUsage)
  return a
}

const makeGeometry = (g: PrimGeom): THREE.BufferGeometry => {
  switch (g.kind) {
    case 'box': return new THREE.BoxGeometry(1, 1, 1)
    case 'sphere': return new THREE.SphereGeometry(0.5, 24, 16)
    case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, 1, 24)
    case 'cone': return new THREE.ConeGeometry(0.5, 1, 24)
    case 'capsule': return new THREE.CapsuleGeometry(g.r, g.hh * 2, 6, 16)
    case 'profile': return makeProfileGeometry(g)
    case 'convex': return new THREE.BoxGeometry(1, 1, 1)
    case 'heightfield': throw new Error('a heightfield is not a pooled prim')
  }
}

/** An entity's axis-aligned footprint from the union of its parts — the place
 *  palette's ghost `size` and `lift` (rest height = origin above the lowest
 *  point). One source for both built-in defs and save-as-prefab items.
 *  (geomRot on a part isn't accounted for — axis-aligned is close enough for
 *  a placement ghost, and matches what the old hardcoded sizes assumed.) */
export const entityBounds = (parts: Record<string, PartDef>): { size: V3; lift: number } => {
  const min: V3 = [Infinity, Infinity, Infinity]
  const max: V3 = [-Infinity, -Infinity, -Infinity]
  for (const part of Object.values(parts)) {
    const he = geomHalfExtents(part.geometry)
    const pos = part.pos ?? [0, 0, 0]
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], pos[i] - he[i])
      max[i] = Math.max(max[i], pos[i] + he[i])
    }
  }
  return { size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]], lift: -min[1] }
}

const sQ = new THREE.Quaternion()
/**
 * THE interpolation convention for rendering a body: prev→curr lerp plus the
 * decaying error offset; slerp for rotation with the error applied in WORLD
 * space. Shared by the instanced pools and the rig (root-follow, carried
 * objects) so a change to the smoothing can never make them disagree.
 */
export function sampleBodyPose(rec: BodyRec, alpha: number, outPos: THREE.Vector3, outQuat: THREE.Quaternion): void {
  outPos.set(
    rec.prevPos[0] + (rec.currPos[0] - rec.prevPos[0]) * alpha + rec.errPos[0],
    rec.prevPos[1] + (rec.currPos[1] - rec.prevPos[1]) * alpha + rec.errPos[1],
    rec.prevPos[2] + (rec.currPos[2] - rec.prevPos[2]) * alpha + rec.errPos[2],
  )
  outQuat.set(rec.prevRot[0], rec.prevRot[1], rec.prevRot[2], rec.prevRot[3])
  sQ.set(rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3])
  outQuat.slerp(sQ, alpha)
  sQ.set(rec.errRot[0], rec.errRot[1], rec.errRot[2], rec.errRot[3])
  outQuat.premultiply(sQ)
}

const scaleFor = (g: PrimGeom, out: THREE.Vector3): void => {
  switch (g.kind) {
    case 'box': out.set(g.he[0] * 2, g.he[1] * 2, g.he[2] * 2); break
    case 'sphere': out.set(g.r * 2, g.r * 2, g.r * 2); break
    case 'cylinder': out.set(g.r * 2, g.hh * 2, g.r * 2); break
    case 'cone': out.set(g.r * 2, g.hh * 2, g.r * 2); break
    case 'capsule': out.set(1, 1, 1); break
    case 'profile': out.set(1, 1, 1); break // built at true size, like the capsule
    case 'convex': out.set(g.he[0] * 2, g.he[1] * 2, g.he[2] * 2); break
    case 'heightfield': out.set(1, 1, 1); break
  }
}

/** Where an instance lives, plus the one latch a virtual (rig-bone) slot
 *  carries: whether its zero-scale hidden write has already landed. */
interface SlotLoc {
  pool: Pool
  slot: number
  vHidden?: boolean
}

interface Pool {
  mesh: THREE.InstancedMesh
  used: number
  bodyIds: number[]
  /**
   * Per-instance dissolve in 0..1 — `aFade` on the pool's geometry, read by
   * `cel.ts`'s `alphaTestNode` (which is where the argument for a dither
   * rather than real transparency lives).
   *
   * It is its OWN attribute rather than a fourth channel on the instance
   * colour, because the two have different lifetimes: colour is written once
   * at `acquireSlot` and again only when something recolours, while a fade
   * changes every frame for the second it runs. Sharing a buffer would
   * re-upload every body's colour to fade one corpse.
   *
   * `dirtyFade` keeps that upload off the frames where nothing is fading,
   * which is nearly all of them — the same reason `dirty` exists for the
   * matrices.
   */
  fade: THREE.InstancedBufferAttribute
  dirtyFade: boolean
  /** Slots belonging to hidden bodies. When EVERY used slot is hidden the
   *  mesh goes `visible = false` — a biped's 14 sim parts are permanently
   *  rig-hidden, so the ~200 morph-varied capsule pools they land in leave
   *  the main AND shadow passes entirely instead of drawing zero-scale. */
  hidden: number
  /** A matrix changed since the last upload. `instanceMatrix.needsUpdate`
   *  used to be set for EVERY pool EVERY frame, which re-uploads the whole
   *  buffer whether anything moved or not — the bone pool genuinely changes
   *  each frame, but a hidden-capsule pool never does. */
  dirty: boolean
  /** Buffer capacity. `mesh.count` is the DRAW count — frame() shrinks it to
   *  `used` every frame — so it must never be read back as capacity: doing
   *  so made every post-frame acquire look full and trigger a spurious
   *  grow() (GL buffer dispose + realloc + re-upload). That was a hidden
   *  per-spawn rebuild in the game and, in the studio (which re-acquires
   *  every bone per scrub reset), a GL churn storm that faulted the driver
   *  into a context-lost loop. */
  capacity: number
}

const START_CAPACITY = 512

/** A per-def material override (schizo ADR 0016): `key` names the def, `make`
 *  builds the material once — see ViewDef.material. */
export interface CustomPoolMaterial {
  key: string
  make: () => THREE.Material
}

/**
 * Native `Math.random`, captured at module load — before `@schizo/stage`
 * replaces the global with a seeded PRNG so goldens scrub deterministically.
 * Building a cel material consumes a uuid off `Math.random`; doing that on
 * the seeded stream after a reset shifts the cosmetic-jitter sequence and
 * moves six golden tests. The studio's cylinder-pipeline repair has to
 * restore the native RNG around the extra material, then put the seed back.
 */
const nativeRandom = Math.random

export class PrimPools {
  private pools = new Map<string, Pool>()
  private slotOf = new Map<number, SlotLoc>()
  private material = makeCelMaterial()
  /** Materials this class built after construction, so dispose can free them. */
  private extraMats: THREE.Material[] = []
  /** Bodies rendered at zero scale (e.g. your own pawn in first person). */
  private readonly hiddenBodies = new Set<number>()
  /** Hidden bodies whose zero-scale write has LANDED — after that, frame()
   *  skips them entirely: a hidden body's visual is constant whatever its
   *  physics does, so ~2,800 zero writes per frame at horde 200 were buying
   *  nothing. Cleared on unhide so the real pose is rewritten. */
  private readonly hiddenWritten = new Set<number>()

  hide(bodyId: number): void {
    if (this.hiddenBodies.has(bodyId)) return
    this.hiddenBodies.add(bodyId)
    this.hiddenWritten.delete(bodyId)
    const loc = this.slotOf.get(bodyId)
    if (loc) loc.pool.hidden++
  }

  unhide(bodyId: number): void {
    if (!this.hiddenBodies.delete(bodyId)) return
    this.hiddenWritten.delete(bodyId)
    const loc = this.slotOf.get(bodyId)
    // Only a body that still HAS a slot has a pose to restore. The rig
    // unhides on drop, after `removeId` has already taken the slot, and that
    // ordering was re-adding every despawned id to `restore` for the session.
    if (!loc) return
    this.restore.add(bodyId)
    loc.pool.hidden--
    loc.pool.dirty = true // the real pose must land again
  }

  isHidden(bodyId: number): boolean {
    return this.hiddenBodies.has(bodyId)
  }
  /** Virtual (non-body) instances — rig bones. Negative id namespace. */
  private nextVirtualId = -1
  private virtualGeom = new Map<number, PrimGeom>()

  // scratch
  private tPos = new THREE.Vector3()
  private tQuatA = new THREE.Quaternion()
  private tQuatG = new THREE.Quaternion()
  private tQuatE = new THREE.Quaternion()
  private tQuatI = new THREE.Quaternion()
  private tScale = new THREE.Vector3()
  private tMat = new THREE.Matrix4()
  private tMat2 = new THREE.Matrix4() // world-space squash premultiply
  private tColor = new THREE.Color()

  constructor(private scene: THREE.Scene) {}

  drawCalls(): number {
    return this.pools.size
  }

  /** Per-def custom materials (schizo ADR 0016): built once per key, shared by all
   *  that def's instances; the pool key grows a material prefix so custom
   *  defs never mix into the stock cel pools. */
  private customMats = new Map<string, THREE.Material>()
  private customMaterial(c: CustomPoolMaterial): THREE.Material {
    let mat = this.customMats.get(c.key)
    if (!mat) {
      mat = c.make()
      this.customMats.set(c.key, mat)
    }
    return mat
  }

  /** Shared slot bookkeeping for real bodies and virtual instances alike. */
  private acquireSlot(
    geom: PrimGeom,
    id: number,
    color: number,
    custom?: CustomPoolMaterial,
  ): SlotLoc {
    const key = custom ? `${custom.key}|${geomKey(geom)}` : geomKey(geom)
    let pool = this.pools.get(key)
    if (!pool) {
      pool = this.makePool(geom, START_CAPACITY, custom ? this.customMaterial(custom) : this.material)
      this.pools.set(key, pool)
    }
    if (pool.used >= pool.capacity) this.grow(key, pool)
    const slot = pool.used++
    pool.bodyIds[slot] = id
    this.slotOf.set(id, { pool, slot })
    pool.mesh.setColorAt(slot, this.tColor.setHex(color))
    if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true
    // Slots are recycled, so a new body must not inherit the fade of whatever
    // dissolved out of this one — which is exactly how it would arrive: a
    // corpse fades to 0, despawns, and frees the slot at 0.
    if (pool.fade.array[slot] !== 1) {
      pool.fade.array[slot] = 1
      pool.dirtyFade = true
    }
    return { pool, slot }
  }

  add(rec: BodyRec, custom?: CustomPoolMaterial): void {
    if (rec.geom.kind === 'heightfield') return // drawn by the world's terrain view, not a pool
    if (rec.liquid) return // a liquid volume (ADR 0105): the world's water view draws the surface
    const { pool, slot } = this.acquireSlot(rec.geom, rec.id, rec.color, custom)
    if (this.hiddenBodies.has(rec.id)) pool.hidden++
    this.writeMatrix(pool, slot, rec, 1)
    pool.dirty = true
  }

  remove(rec: BodyRec): void {
    this.removeId(rec.id)
  }

  private removeId(id: number): void {
    this.rotOverrides.delete(id) // recycled ids must not inherit a spin
    this.scaleOverrides.delete(id) // …nor a squash
    this.hiddenWritten.delete(id)
    this.restore.delete(id)
    const loc = this.slotOf.get(id)
    if (!loc) return
    if (this.hiddenBodies.has(id)) loc.pool.hidden--
    const { pool, slot } = loc
    const last = pool.used - 1
    if (slot !== last) {
      const movedId = pool.bodyIds[last]
      pool.mesh.getMatrixAt(last, this.tMat)
      pool.mesh.setMatrixAt(slot, this.tMat)
      if (pool.mesh.instanceColor) {
        pool.mesh.getColorAt(last, this.tColor)
        pool.mesh.setColorAt(slot, this.tColor)
        pool.mesh.instanceColor.needsUpdate = true
      }
      // …and its fade, or the body that moved down into this slot is drawn
      // with the dissolve of the one that left.
      pool.fade.array[slot] = pool.fade.array[last]
      pool.dirtyFade = true
      pool.bodyIds[slot] = movedId
      this.slotOf.set(movedId, { pool, slot })
    }
    pool.used--
    pool.dirty = true
    this.slotOf.delete(id)
  }

  /**
   * Virtual instances: pool slots not backed by a physics body — rig bones.
   * The caller owns the transform (setVirtual per frame); frame() leaves
   * them alone but still flushes the shared instanceMatrix.
   *
   * `custom` is the def's material factory, the same one its PARTS get
   * (schizo ADR 0016) and keyed the same, so a def that declares one draws its
   * bones and its parts out of ONE pool rather than two. Bones could not take
   * one until ADR 0124: a static skin was always the stock cel material, which
   * meant a thing whose whole silhouette is bones — the particle axe, whose
   * body is 208 of them — had no way to glow at all. Absent, nothing changes:
   * the slot lands in the stock pool exactly as before, so no existing rig
   * moves a pixel.
   */
  acquireVirtual(geom: PrimGeom, color: number, custom?: CustomPoolMaterial): number {
    const vid = this.nextVirtualId--
    const { pool, slot } = this.acquireSlot(geom, vid, color, custom)
    this.virtualGeom.set(vid, geom)
    this.tMat.makeScale(0, 0, 0)
    pool.mesh.setMatrixAt(slot, this.tMat)
    return vid
  }

  setVirtual(vid: number, pos: V3, rot: Q4, hidden = false, squashY = 1): void {
    this.tPos.set(pos[0], pos[1], pos[2])
    this.tQuatA.set(rot[0], rot[1], rot[2], rot[3])
    this.writeVirtual(vid, hidden, squashY)
  }

  /** `setVirtual`, by reference — for the rig's write-out, which hands over
   *  27 bones per posed body per frame: the array form cost two throwaway
   *  arrays per bone, thousands of allocations a frame at horde scale, for
   *  values read once and dropped. Same math, byte-identical write. */
  setVirtualFrom(
    vid: number,
    pos: { x: number; y: number; z: number },
    rot: { x: number; y: number; z: number; w: number },
    hidden = false,
    squashY = 1,
  ): void {
    this.tPos.set(pos.x, pos.y, pos.z)
    this.tQuatA.set(rot.x, rot.y, rot.z, rot.w)
    this.writeVirtual(vid, hidden, squashY)
  }

  private writeVirtual(vid: number, hidden: boolean, squashY: number): void {
    const loc = this.slotOf.get(vid)
    const geom = this.virtualGeom.get(vid)
    if (!loc || !geom) return
    if (hidden) {
      // A hidden bone's matrix is a constant zero: written once, then latched
      // (`SlotLoc.vHidden`) until the first visible write. Every dressed body
      // — hero and crowd skins alike — hides all of its prim bones on every
      // posed frame, so this was ~27 matrix writes per skinned body per frame
      // that changed no bits. Same shape as `hiddenWritten` for sim bodies.
      if (loc.vHidden === true) return
      loc.vHidden = true
      loc.pool.dirty = true
      this.tMat.makeScale(0, 0, 0)
      loc.pool.mesh.setMatrixAt(loc.slot, this.tMat)
      return
    }
    loc.vHidden = false
    loc.pool.dirty = true
    scaleFor(geom, this.tScale)
    this.tScale.y *= squashY // blinks and squash-and-stretch accents
    this.tMat.compose(this.tPos, this.tQuatA, this.tScale)
    loc.pool.mesh.setMatrixAt(loc.slot, this.tMat)
  }

  releaseVirtual(vid: number): void {
    this.removeId(vid)
    this.virtualGeom.delete(vid)
  }

  /** Reverse-lookup for picking: the body/virtual id sitting in a pool mesh
   *  slot (raycast hits give mesh + instanceId). Null for foreign meshes. */
  idAt(mesh: THREE.Object3D, slot: number): number | null {
    for (const pool of this.pools.values()) {
      if (pool.mesh === mesh) return slot < pool.used ? pool.bodyIds[slot] : null
    }
    return null
  }

  /**
   * Dissolve one instance: 1 solid, 0 gone. Takes a body id OR a virtual id
   * (a rig bone), because both live in `slotOf` — which matters, since a
   * character is DRAWN as bones and its sim parts are rig-hidden, so fading
   * the parts of a zombie would fade nothing anybody can see.
   */
  setFade(id: number, fade: number): void {
    const loc = this.slotOf.get(id)
    if (!loc) return
    const f = fade < 0 ? 0 : fade > 1 ? 1 : fade
    if (loc.pool.fade.array[loc.slot] === f) return
    loc.pool.fade.array[loc.slot] = f
    loc.pool.dirtyFade = true
  }

  /** The instance matrix an id (body or rig bone) currently holds, into
   *  `out`; false if it has no slot. A read-back for tests and the studio —
   *  nothing in the frame path uses it. */
  matrixOf(id: number, out: THREE.Matrix4): boolean {
    const loc = this.slotOf.get(id)
    if (!loc) return false
    loc.pool.mesh.getMatrixAt(loc.slot, out)
    return true
  }

  /** What `setFade` last wrote for an instance (1 if it has no slot) — so a
   *  caller that fades a group can skip re-writing what is already right. */
  fadeOf(id: number): number {
    const loc = this.slotOf.get(id)
    return loc ? (loc.pool.fade.array[loc.slot] as number) : 1
  }

  setColor(bodyId: number, color: number): void {
    const loc = this.slotOf.get(bodyId)
    if (!loc) return
    loc.pool.mesh.setColorAt(loc.slot, this.tColor.setHex(color))
    if (loc.pool.mesh.instanceColor) loc.pool.mesh.instanceColor.needsUpdate = true
  }

  /** Fixed bodies whose hide was lifted and whose real pose must be written
   *  once more — the one write a fixed body ever needs after its first. */
  private readonly restore = new Set<number>()

  /** Write interpolated transforms (+decaying error offsets) for dynamic bodies. */
  frame(alpha: number, bodies: Iterable<BodyRec>, dt = 0): void {
    for (const rec of bodies) {
      // A fixed body never moves, so its matrix is written at `add` and
      // skipped here — EXCEPT for the two writes hiding needs: the zero-scale
      // write when a skin replaces it (a grown tree over a `tree` def's
      // prims), and the real pose again when the skin goes. Skipping those
      // left every fixed prim standing inside the model that replaced it.
      if (rec.fixed) {
        const pendingHide = this.hiddenBodies.has(rec.id) && !this.hiddenWritten.has(rec.id)
        if (!pendingHide && !this.restore.delete(rec.id)) continue
      }
      const loc = this.slotOf.get(rec.id)
      if (!loc) continue
      if (dt > 0) this.decayError(rec, dt)
      // Still-body skip (BodyRec.still): a body whose transform hasn't moved
      // in a tick has prev == curr, so its composed matrix is alpha-invariant
      // — once one write has landed (stillWritten) and the error bank is
      // exactly empty, the slot already holds these bits. A horde's parked
      // doll parts are thousands of such bodies per frame. Render overrides
      // (spin/squash) and the hidden set animate ON still bodies, so any of
      // those disqualifies.
      // A HIDDEN body's visual is constant — zero scale — whatever its
      // physics does, so once the zero write has landed there is nothing to
      // do, ever, until an unhide clears the latch. This replaces ~2,800
      // per-frame zero writes at horde 200 (14 rig-hidden sim parts per
      // biped, immune to every other skip because motion disqualified them).
      if (this.hiddenBodies.has(rec.id)) {
        if (this.hiddenWritten.has(rec.id)) continue
        this.writeMatrix(loc.pool, loc.slot, rec, alpha)
        this.hiddenWritten.add(rec.id)
        loc.pool.dirty = true
        rec.stillWritten = false // the zero write is not the real pose
        continue
      }
      if (
        rec.still > 0 && rec.stillWritten &&
        rec.errPos[0] === 0 && rec.errPos[1] === 0 && rec.errPos[2] === 0 && rec.errRot[3] === 1 &&
        !this.rotOverrides.has(rec.id) && !this.scaleOverrides.has(rec.id)
      ) continue
      this.writeMatrix(loc.pool, loc.slot, rec, alpha)
      loc.pool.dirty = true
      rec.stillWritten = rec.still > 0
    }
    for (const pool of this.pools.values()) {
      // Upload only what changed: needsUpdate re-sends the WHOLE instance
      // buffer, and a pool of parked hidden capsules never changes. The bone
      // pool changes every frame and pays as before.
      if (pool.dirty) {
        pool.mesh.instanceMatrix.needsUpdate = true
        pool.dirty = false
      }
      // Same discipline for the dissolve, and it matters more here than for
      // the matrices: nothing fades on the overwhelming majority of frames, so
      // an unconditional needsUpdate would re-upload a float per instance per
      // pool per frame to describe a world where everything is solid.
      if (pool.dirtyFade) {
        pool.fade.needsUpdate = true
        pool.dirtyFade = false
      }
      // A pool whose every slot is hidden (or empty) leaves the render
      // entirely — visible=false skips the main pass AND every shadow pass,
      // which for ~200 near-empty morph-varied capsule pools is ~200 draws
      // per pass that stop existing.
      pool.mesh.visible = pool.used > pool.hidden
      // hide unused tail
      ;(pool.mesh as unknown as { count: number }).count = pool.used
      // Raycasts (studio picking, anything scene-space) pre-test the mesh's
      // boundingSphere, which three computes LAZILY and then caches forever.
      // The first raycast can land while a pool is still empty (radius −1 =
      // empty sphere → every later pick misses everything), and even a
      // healthy cache goes stale the moment bodies move. Instances change
      // every frame — drop the cache so each raycast recomputes (a union
      // over `count` spheres: cheap). Same class of bug as the count-as-
      // capacity one: a hidden three cache disagreeing with the draw hack.
      pool.mesh.boundingSphere = null
    }
  }

  /**
   * Error smoothing (Fiedler): authoritative corrections land in the physics
   * state instantly, but the visual difference is banked in errPos/errRot and
   * bled off exponentially — fast when large, slow when small — so remote
   * corrections never pop and velocity changes never kink visibly.
   */
  private decayError(rec: BodyRec, dt: number): void {
    const e = rec.errPos
    const len = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2])
    if (len < 0.0005 && Math.abs(1 - Math.abs(rec.errRot[3])) < 1e-6) {
      e[0] = e[1] = e[2] = 0
      rec.errRot[0] = rec.errRot[1] = rec.errRot[2] = 0
      rec.errRot[3] = 1
      return
    }
    const ratePerFrame = len > 1 ? 0.82 : 0.93
    const f = Math.pow(ratePerFrame, dt * 60)
    e[0] *= f
    e[1] *= f
    e[2] *= f
    this.tQuatE.set(rec.errRot[0], rec.errRot[1], rec.errRot[2], rec.errRot[3])
    this.tQuatI.identity()
    this.tQuatE.slerp(this.tQuatI, 1 - f)
    rec.errRot[0] = this.tQuatE.x
    rec.errRot[1] = this.tQuatE.y
    rec.errRot[2] = this.tQuatE.z
    rec.errRot[3] = this.tQuatE.w
  }

  /** Render-only extra LOCAL rotation (body frame, applied before geomRot) —
   *  derived spinners like the steering wheel (EntityDef.spin). Pass null to
   *  clear. The map is consulted inside writeMatrix because pools.frame
   *  rewrites every instance matrix each frame — a post-pass would be undone. */
  overrideRot(bodyId: number, q: [number, number, number, number] | null): void {
    if (q) this.rotOverrides.set(bodyId, q)
    else this.rotOverrides.delete(bodyId)
  }

  /** The current spin/steer render override for a body, if any — the GLB
   *  model skins compose the SAME extra rotation so a skinned part can
   *  never disagree with its prim twin. */
  renderRotOf(bodyId: number): [number, number, number, number] | null {
    return this.rotOverrides.get(bodyId) ?? null
  }
  private rotOverrides = new Map<number, [number, number, number, number]>()

  /** Render-only extra WORLD-axis scale about the body's own centre (a tyre
   *  squashing under load) — applied AFTER the pose compose, so it stays in
   *  world axes and never spins with a rolling wheel (a body-local scale would
   *  wobble). Pass null to clear. Consulted inside writeMatrix, same reason as
   *  overrideRot. `[sx,sy,sz]` are world-axis factors (sy<1 flattens vertically,
   *  sx=sz>1 bulges). */
  overrideScale(bodyId: number, s: [number, number, number] | null): void {
    if (s) this.scaleOverrides.set(bodyId, s)
    else this.scaleOverrides.delete(bodyId)
  }
  private scaleOverrides = new Map<number, [number, number, number]>()

  private writeMatrix(pool: Pool, slot: number, rec: BodyRec, alpha: number): void {
    if (this.hiddenBodies.has(rec.id)) {
      this.tMat.makeScale(0, 0, 0)
      pool.mesh.setMatrixAt(slot, this.tMat)
      return
    }
    sampleBodyPose(rec, alpha, this.tPos, this.tQuatE)
    const ov = this.rotOverrides.get(rec.id)
    if (ov) this.tQuatE.multiply(this.tQuatG.set(ov[0], ov[1], ov[2], ov[3]))
    this.tQuatE.multiply(this.tQuatG.set(rec.geomRot[0], rec.geomRot[1], rec.geomRot[2], rec.geomRot[3]))
    scaleFor(rec.geom, this.tScale)
    this.tMat.compose(this.tPos, this.tQuatE, this.tScale)
    const sc = this.scaleOverrides.get(rec.id)
    if (sc) {
      // World-axis scale about the body's world centre (this.tPos): the map
      // A(p) = S·p + (c − S·c) premultiplies the pose, so it scales in world
      // axes without touching the rotation — a rolling wheel flattens straight
      // down instead of wobbling with its spin.
      this.tMat2.makeScale(sc[0], sc[1], sc[2])
      this.tMat2.setPosition(this.tPos.x * (1 - sc[0]), this.tPos.y * (1 - sc[1]), this.tPos.z * (1 - sc[2]))
      this.tMat.premultiply(this.tMat2)
    }
    pool.mesh.setMatrixAt(slot, this.tMat)
  }

  private makePool(geom: PrimGeom, capacity: number, material: THREE.Material = this.material): Pool {
    const mesh = new THREE.InstancedMesh(makeGeometry(geom), material, capacity)
    mesh.matrixAutoUpdate = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    // EVERY pool gets `aFade`, unconditionally, and that is not defensive: the
    // stock cel material reads the attribute in its opacity node, so a pool
    // whose geometry lacked it would fail to compile rather than draw solid.
    const fade = makeFadeAttribute(capacity)
    mesh.geometry.setAttribute('aFade', fade)
    this.scene.add(mesh)
    return { mesh, used: 0, bodyIds: [], capacity, hidden: 0, dirty: true, fade, dirtyFade: false }
  }

  private grow(key: string, pool: Pool): void {
    pool.capacity *= 2
    // The pool's OWN material (may be a per-def custom), never the stock one.
    const bigger = new THREE.InstancedMesh(pool.mesh.geometry, pool.mesh.material, pool.capacity)
    bigger.matrixAutoUpdate = false
    bigger.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    bigger.castShadow = true
    bigger.receiveShadow = true
    bigger.frustumCulled = false
    const fade = makeFadeAttribute(pool.capacity)
    for (let i = 0; i < pool.used; i++) {
      pool.mesh.getMatrixAt(i, this.tMat)
      bigger.setMatrixAt(i, this.tMat)
      pool.mesh.getColorAt(i, this.tColor)
      bigger.setColorAt(i, this.tColor)
      fade.array[i] = pool.fade.array[i]
    }
    // The geometry OBJECT is shared with the mesh being replaced, so the
    // attribute is swapped on it rather than added to a new one.
    bigger.geometry.setAttribute('aFade', fade)
    pool.fade = fade
    pool.dirtyFade = true
    this.scene.remove(pool.mesh)
    pool.mesh.dispose()
    this.scene.add(bigger)
    pool.mesh = bigger
    // slotOf entries hold the pool object, not the mesh — nothing to rewire.
  }

  /**
   * Take every pool mesh back out of the scene and free its GL buffers.
   *
   * These meshes are `frustumCulled = false` and live for the lifetime of the
   * scene, which is right for an app with one world and wrong for anything
   * that builds a second one: the studio switches scenario by disposing a
   * stage and booting another, and without this the old stage's geometry
   * stayed in the scene FROZEN at its last frame, on top of the new one. It
   * read as a rendering bug in the thing being looked at — a giant stray
   * capsule and a character in pieces — which is a particularly bad failure
   * mode for a tool whose entire job is to be believed about what it draws.
   */
  dispose(): void {
    for (const pool of this.pools.values()) {
      this.scene.remove(pool.mesh)
      pool.mesh.dispose()
    }
    this.pools.clear()
    this.slotOf.clear()
    this.hiddenBodies.clear()
    this.hiddenWritten.clear()
    this.restore.clear()
    this.virtualGeom.clear()
    this.rotOverrides.clear()
    this.scaleOverrides.clear()
    for (const m of this.extraMats) m.dispose()
    this.extraMats = []
  }

  /**
   * A world was thrown away. Body ids restart, and a hide left standing in
   * `hiddenBodies` would zero-scale a NEW body that happens to reuse the id —
   * the axe-haft-after-seek class of bug, one layer down.
   */
  forgetWorld(): void {
    this.hiddenBodies.clear()
    this.hiddenWritten.clear()
    this.restore.clear()
  }

  /**
   * Recompile the cylinder pool's pipeline.
   *
   * After a reset-and-replay the axe haft (four cylinder prims) stops drawing
   * in the main pass while its instance matrices stay correct and the shadow
   * pass still draws it. Assigning a freshly-built `makeCelMaterial()` after
   * the replay is the one fix that has been shown to work; a fresh geometry
   * does not, and `material.needsUpdate` does not. Three's WebGPU backend
   * keys the compiled pipeline on a uuid that the seeded `Math.random` can
   * collide across resets (docs/melee.md).
   *
   * Native RNG around the extra material so the seeded stream the goldens
   * (and the studio's own blink/idle jitter) ride is untouched.
   */
  repairCelPipelines(): void {
    const was = Math.random
    Math.random = nativeRandom
    try {
      for (const [key, pool] of this.pools) {
        if (key !== 'cyl' && !key.endsWith('|cyl')) continue
        const mat = makeCelMaterial()
        this.extraMats.push(mat)
        pool.mesh.material = mat
      }
    } finally {
      Math.random = was
    }
  }
}
