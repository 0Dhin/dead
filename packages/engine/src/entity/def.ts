import type { Q4, V3 } from '../math'
import { DEFAULT_MORPH, normalizeMorph, type BodyMorph, type PartialMorph } from '../body'
import type { Ctx, ExternalBodyRef, HitEvent, WielderCtx } from './ctx'

// ---------------------------------------------------------------------------
// Geometry — prim descriptors. `PrimGeom` is the geometry slot: a future
// 'mesh' variant (cooked glb asset ref) plugs in here without touching any
// other system.
// ---------------------------------------------------------------------------

export type PrimGeom =
  | { kind: 'box'; he: V3 }
  | { kind: 'sphere'; r: number }
  /** br: rounded edge (collision only) — a rolling cylinder with sharp rims
   *  makes flickery line contacts that read as vibration; wheels want br. */
  | { kind: 'cylinder'; hh: number; r: number; br?: number }
  | { kind: 'capsule'; hh: number; r: number }
  | { kind: 'cone'; hh: number; r: number }
  /**
   * THE GROUND (ADR 0094): a grid of heights spanning `sx` × `sz` metres,
   * centred on the part, `nx` samples along x and `nz` along z. Storage is
   * Rapier's — COLUMN-major, `heights[j * nz + i]` for column j (x) and row
   * i (z) — so the array is handed to the collider untouched. Always fixed;
   * never on the wire (both replicas build it from the same seeded recipe);
   * the render side draws it from this same array, so what you see is what
   * you stand on. `minY`/`maxY` are cached bounds for the broad-phase helpers.
   */
  | { kind: 'heightfield'; nx: number; nz: number; heights: Float32Array; sx: number; sz: number; minY: number; maxY: number }
  /**
   * A 2-D OUTLINE EXTRUDED to a thickness — the prim a drawn part is built
   * from when a box lies about its silhouette (ADR 0113): a gun's slide with
   * its chamfered nose, a raked grip, a curved magazine, a trigger guard.
   * `pts` is the closed outline in the part's local plane, `depth` the
   * extrusion along the axis normal to it, both centred on the part. The
   * plane is named by the axis it is extruded ALONG: `'x'` is a side profile
   * (outline in y/z — the natural plane for a weapon, whose muzzle is −z),
   * `'y'` a top profile (x/z) and `'z'` a front one (x/y). Render only: the
   * sim boxes it by its bounds (`geomHalfExtents`), which is the collision
   * proxy every drawn part rides anyway.
   */
  | { kind: 'profile'; pts: ReadonlyArray<readonly [number, number]>; axis: 'x' | 'y' | 'z'; depth: number }
  /**
   * A CONVEX HULL over `points` (flat xyz, in the part's frame) — ADR 0120.
   * For a shape a primitive lies about and a body has to STAND on: a cragged
   * rock, whose one sphere put its top half a metre above the stone. Rapier
   * computes the hull from the points, deterministically, so the points must
   * come from the sim domain — the rock's are generated from its seed with
   * IEEE-exact ops (`content/scenery/rock/shape.ts`), and the view draws the
   * same points, which is what makes the collider the thing you see. `he` is
   * the points' bound, cached for the broad-phase helpers.
   */
  | { kind: 'convex'; points: Float32Array; he: V3 }

export const box = (w: number, h: number, d: number): PrimGeom => ({
  kind: 'box',
  he: [w / 2, h / 2, d / 2],
})
export const sphere = (r: number): PrimGeom => ({ kind: 'sphere', r })
/** A convex hull over a point cloud (see `PrimGeom`). Three or more points;
 *  fewer, or a degenerate cloud, collide as their bounding box. */
export const convex = (points: Float32Array): PrimGeom => {
  let x = 0
  let y = 0
  let z = 0
  for (let i = 0; i + 2 < points.length; i += 3) {
    const ax = Math.abs(points[i]!)
    const ay = Math.abs(points[i + 1]!)
    const az = Math.abs(points[i + 2]!)
    if (ax > x) x = ax
    if (ay > y) y = ay
    if (az > z) z = az
  }
  return { kind: 'convex', points, he: [Math.max(1e-3, x), Math.max(1e-3, y), Math.max(1e-3, z)] }
}
/**
 * An extruded outline (see `PrimGeom`). Points are `[u, v]` in the profile
 * plane: for `axis 'x'` (a side view) they are `[z, y]` — muzzle-ward
 * NEGATIVE z first, height second — so an outline reads left-to-right the way
 * a blueprint's side elevation does. Wound either way; the mesh is two-sided
 * on its caps by construction.
 */
export const profile = (pts: ReadonlyArray<readonly [number, number]>, depth: number, axis: 'x' | 'y' | 'z' = 'x'): PrimGeom => ({
  kind: 'profile', pts, axis, depth,
})
export const cylinder = (height: number, r: number, edgeRadius?: number): PrimGeom => ({
  kind: 'cylinder',
  hh: height / 2,
  r,
  ...(edgeRadius ? { br: edgeRadius } : {}),
})
export const capsule = (height: number, r: number): PrimGeom => ({
  kind: 'capsule',
  hh: Math.max(0, height / 2 - r),
  r,
})
export const cone = (height: number, r: number): PrimGeom => ({
  kind: 'cone',
  hh: height / 2,
  r,
})

/** A heightfield prim over an existing sample grid — see the `PrimGeom`
 *  variant for the layout contract. Bounds are scanned once here. */
export const heightfield = (nx: number, nz: number, heights: Float32Array, sx: number, sz: number): PrimGeom => {
  let minY = Infinity
  let maxY = -Infinity
  for (let k = 0; k < heights.length; k++) {
    const h = heights[k]!
    if (h < minY) minY = h
    if (h > maxY) maxY = h
  }
  return { kind: 'heightfield', nx, nz, heights, sx, sz, minY, maxY }
}

/**
 * The ground height of a heightfield at a LOCAL (x, z) — the same triangle
 * Rapier collides against, so a body placed on this value rests on the
 * collider rather than a bilinear approximation of it. Rapier splits each
 * cell on the (x0, z1)–(x1, z0) diagonal (parry's default, no zigzag);
 * `engine/test/heightfield.test.ts` pins that against a real raycast.
 * Outside the grid the edge is held, so a query can never read past the array.
 */
export const heightfieldAt = (g: Extract<PrimGeom, { kind: 'heightfield' }>, lx: number, lz: number): number => {
  const cx = g.nx - 1
  const cz = g.nz - 1
  let u = (lx / g.sx + 0.5) * cx
  let v = (lz / g.sz + 0.5) * cz
  if (u < 0) u = 0
  else if (u > cx) u = cx
  if (v < 0) v = 0
  else if (v > cz) v = cz
  let j = Math.floor(u)
  let i = Math.floor(v)
  if (j >= cx) j = cx - 1
  if (i >= cz) i = cz - 1
  const fx = u - j
  const fz = v - i
  const h = g.heights
  const nz = g.nz
  const y00 = h[j * nz + i]!
  const y10 = h[j * nz + i + 1]! // (x0, z1)
  const y01 = h[(j + 1) * nz + i]! // (x1, z0)
  const y11 = h[(j + 1) * nz + i + 1]!
  if (fx + fz <= 1) return y00 + (y01 - y00) * fx + (y10 - y00) * fz
  return y11 + (y10 - y11) * (1 - fx) + (y01 - y11) * (1 - fz)
}

/**
 * The heightfield as triangles — the ONE triangulation the collider, the
 * sampler above and the drawn mesh all share (ADR 0094). Built lazily and
 * cached per geometry object, so a re-spawn (snapshot import, a studio edit)
 * pays for it once.
 *
 * A TRIMESH rather than Rapier's own heightfield shape, and not by choice:
 * the pinned deterministic build (0.19.3) panics inside
 * `rawshape_heightfield` on any input (`RuntimeError: unreachable`, probed
 * with 2×2 through 17×17 grids, with and without flags), where the trimesh
 * path is sound. The grid stays the sim's description because it is what a
 * height query samples in O(1); the triangles are derived from it here.
 */
export const heightfieldMesh = (
  g: Extract<PrimGeom, { kind: 'heightfield' }>,
): { vertices: Float32Array; indices: Uint32Array } => {
  const cached = meshCache.get(g)
  if (cached) return cached
  const { nx, nz, heights, sx, sz } = g
  const vertices = new Float32Array(nx * nz * 3)
  for (let j = 0; j < nx; j++) {
    const x = (j / (nx - 1) - 0.5) * sx
    for (let i = 0; i < nz; i++) {
      const k = (j * nz + i) * 3
      vertices[k] = x
      vertices[k + 1] = heights[j * nz + i]!
      vertices[k + 2] = (i / (nz - 1) - 0.5) * sz
    }
  }
  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6)
  let t = 0
  for (let j = 0; j < nx - 1; j++) {
    for (let i = 0; i < nz - 1; i++) {
      const v00 = j * nz + i
      const v10 = v00 + 1 // (x0, z1)
      const v01 = v00 + nz // (x1, z0)
      const v11 = v01 + 1
      // Split on the (x0,z1)–(x1,z0) diagonal, matching `heightfieldAt`.
      // Wound so the face normal points +y (counter-clockwise seen from above).
      indices[t++] = v00; indices[t++] = v10; indices[t++] = v01
      indices[t++] = v10; indices[t++] = v11; indices[t++] = v01
    }
  }
  const out = { vertices, indices }
  meshCache.set(g, out)
  return out
}
const meshCache = new WeakMap<object, { vertices: Float32Array; indices: Uint32Array }>()

/** Conservative bounding radius of a prim (largest half-extent). */
export const geomBoundRadius = (g: PrimGeom): number => {
  switch (g.kind) {
    case 'box': return Math.max(g.he[0], g.he[1], g.he[2])
    case 'sphere': return g.r
    case 'cylinder': return Math.max(g.r, g.hh)
    case 'capsule': return g.hh + g.r
    case 'cone': return Math.max(g.r, g.hh)
    case 'profile': {
      const he = geomHalfExtents(g)
      return Math.max(he[0], he[1], he[2])
    }
    case 'convex': return Math.max(g.he[0], g.he[1], g.he[2])
    case 'heightfield': {
      // The far corner of the slab, at whichever height reaches further from the origin.
      const y = Math.max(Math.abs(g.minY), Math.abs(g.maxY))
      return Math.sqrt((g.sx * g.sx + g.sz * g.sz) / 4 + y * y)
    }
  }
}

/**
 * Half extents of a prim along its local axes (a capsule includes its caps).
 *
 * Lives here rather than in the renderer because `PrimGeom` does, and because
 * the sim wants it too: the peer index's range test is per-axis, not one
 * bounding sphere, since a body model is ~2.7x taller than it is wide and a
 * sphere would let a crowd force reach somebody a metre overhead. Shapes are
 * axis-aligned in their own frame — a rotated collider is approximated by its
 * unrotated extents, which is why this is a broad-phase helper only.
 */
export const geomHalfExtents = (g: PrimGeom): V3 => {
  switch (g.kind) {
    case 'box': return [g.he[0], g.he[1], g.he[2]]
    case 'sphere': return [g.r, g.r, g.r]
    case 'cylinder': return [g.r, g.hh, g.r]
    case 'capsule': return [g.r, g.hh + g.r, g.r]
    case 'cone': return [g.r, g.hh, g.r]
    case 'profile': {
      // The outline's own bounds in its plane, the depth across it. Not
      // necessarily centred — an outline is authored where its part is —
      // so this is the larger half-reach either side of the origin, which
      // keeps the promise of a bound.
      let u = 0
      let v = 0
      for (const [pu, pv] of g.pts) {
        if (Math.abs(pu) > u) u = Math.abs(pu)
        if (Math.abs(pv) > v) v = Math.abs(pv)
      }
      const d = g.depth / 2
      return g.axis === 'x' ? [d, v, u] : g.axis === 'y' ? [u, d, v] : [u, v, d]
    }
    case 'convex': return [g.he[0], g.he[1], g.he[2]]
    // Not centred on the origin in y (the surface is wherever the heights
    // say), so this is the broad-phase over-estimate the helper promises,
    // never a placement — the flow raster special-cases the kind before
    // it reads this.
    case 'heightfield': return [g.sx / 2, Math.max(Math.abs(g.minY), Math.abs(g.maxY)), g.sz / 2]
  }
}

/**
 * Where a carried prop of a given bound radius rides, in the carrier's yaw
 * frame. SINGLE SOURCE for the sim (pawn carry spring) and the renderer
 * (carry detection + arm IK) — pure arithmetic, deterministic. Pushed out
 * far enough that the prop clears the pawn capsule (r 0.32) instead of the
 * spring fighting the contact solver.
 *
 * DEFAULT-HUMANOID tuning: the clamp band and offsets are fit to the stock
 * pawn's capsule/reach, not derived from carrier dims. A non-humanoid carrier
 * wanting an exact anchor supplies its own rather than reusing these
 * constants.
 */
export const carryAnchorFor = (boundR: number): V3 => [
  0,
  0.08,
  -Math.min(0.78, Math.max(0.52, 0.36 + boundR)),
]

// ---------------------------------------------------------------------------
// Parts, joints, seats
// ---------------------------------------------------------------------------

export type ColorSlot = { slot: number }
export const slot = (i: number): ColorSlot => ({ slot: i })

export interface PartDef {
  geometry: PrimGeom
  /** Local offset/rotation relative to the entity origin. */
  pos?: V3
  rot?: Q4
  /**
   * Rotation of the SHAPE within the body frame (collider + render only).
   * Keeps part body frames axis-aligned so joint axes stay sane — e.g. a
   * wheel is an X-axis cylinder via geomRot, not via body rotation.
   */
  geomRot?: Q4
  density?: number
  friction?: number
  /**
   * How this collider's friction combines with the other's at a contact
   * (Rapier picks the higher-precedence rule of the pair: max > multiply >
   * min > average; default average). Averaging means a low `friction` alone
   * can't make a surface slippery — the OTHER side's μ still bleeds in.
   * `'min'` + `friction: 0` is the real "frictionless against everything"
   * (the pawn capsule: wall contact must never hold a jumper up).
   */
  frictionCombine?: 'average' | 'min' | 'multiply' | 'max'
  restitution?: number
  /**
   * Visual surface material of this part ('tarmac', 'concrete', 'dirt',
   * 'sand', 'water', …) — a free-form world vocabulary the engine never
   * interprets. Def-static like `color`: carried onto the body, surfaced on
   * a raycast hit (RaycastHit.surface), read ONLY render-side to key a
   * vehicle's tire marks + dust to what it's driving on (schizo ADR 0021). Never
   * hashed, never on the wire — both replicas load the same def.
   */
  surface?: string
  color?: number | ColorSlot
  /** Static body — never moves, never syncs. */
  fixed?: boolean
  /** No solid collision (still raycastable). Used by ghost pawns. */
  sensor?: boolean
  /**
   * THE WATER (ADR 0105): this part is a LIQUID VOLUME rather than a thing —
   * a box or a vertical cylinder whose TOP is the surface. Implies `sensor`
   * (bodies pass into it; author it `fixed`), and the engine reads it three
   * ways: `ctx.waterAt` answers its top, every dynamic body inside it is
   * buoyant and dragged by the step, and the flow raster blocks it where it
   * is deeper than a walker wades. Rays skip it with sensors unless asked
   * for it (`liquids: true` — a shot wants the surface, a foot probe never
   * does). Axis-aligned: `rot` is not read. The prim pools never draw one;
   * the world's own view draws the surface.
   */
  liquid?: boolean
  gravityScale?: number
  linearDamping?: number
  angularDamping?: number
  /** Extra mass on top of collider mass (sensors need it). */
  extraMass?: number
  /** Never tumble (pawns). */
  lockRotations?: boolean
  /** Never translate from FORCES (script placement still moves it) — the
   *  mirror of lockRotations, for script-pinned roots whose joints must
   *  never drag them (the standing doll's pelvis: without it, joint
   *  position-correction splits by mass and the heavy hanging chain pulls
   *  the root centimetres off its pin every step). */
  lockTranslations?: boolean
  ccd?: boolean
  /**
   * Collision groups: `group` = 16 membership bits, `collidesWith` = 16
   * filter bits (interaction requires each side's membership ∩ the other's
   * filter). Omit both → Rapier's default (collide with everything). The
   * spawn-time baseline; scripts flip at runtime via
   * `BodyCap.setCollisionGroups` (regime switches), re-deriving every tick.
   *
   * Re-deriving is not optional hygiene, and the reason is the opposite of
   * what this comment used to claim: runtime groups DO ride the Rapier
   * snapshot (verified — `importState` reads `sensor`/`ghosted` back off the
   * live collider precisely because they survive). So an import can hand a
   * replica a regime its own script state disagrees with, and only a per-tick
   * derive corrects it. A script that sets groups on an edge and remembers
   * them ships a body stuck in the wrong regime after any resync.
   *
   * `collidesWith: 0` fully GHOSTS the body: no contacts, and raycasts skip
   * it too (a ray is an interaction — Rapier's own ray-group semantics). The
   * upright standing doll rides this (schizo ADR 0026 R2): its parts track the rig
   * without eating shots or probes meant for the capsule. Contrast `sensor`,
   * which stays raycastable.
   */
  group?: number
  collidesWith?: number
}

export type AxisLike = 'x' | 'y' | 'z' | V3
export const axisV3 = (a: AxisLike): V3 =>
  a === 'x' ? [1, 0, 0] : a === 'y' ? [0, 1, 0] : a === 'z' ? [0, 0, 1] : a

/**
 * Contacts between jointed parts default OFF: assembly parts routinely
 * overlap (wheels in wells, welded faces), and contact impulses fighting the
 * joint every tick is exactly the "parts bounce out of place and snap back"
 * instability. Set `contacts: true` only if two jointed parts must also
 * physically collide.
 */
interface JointCommon {
  a: string
  b: string
  anchorA: V3
  anchorB: V3
  contacts?: boolean
}

export type JointDef =
  | ({ kind: 'fixed' } & JointCommon)
  | ({
      kind: 'revolute'
      axis: AxisLike
      limits?: [number, number]
    } & JointCommon)
  | ({
      kind: 'prismatic'
      axis: AxisLike
      limits?: [number, number]
    } & JointCommon)
  | ({
      kind: 'spherical'
      /**
       * Per-axis angular limits (rad) about the joint's local x/y/z — the
       * anatomical cone, approximated axis-wise (raw `jointSetLimits`; the
       * typed wrapper has no spherical limits). The muscle's safety net:
       * however low tone drops, a shoulder stays a shoulder.
       */
      limits?: { x?: [number, number]; y?: [number, number]; z?: [number, number] }
    } & JointCommon)

export const fixedJoint = (a: string, b: string, anchorA: V3, anchorB: V3): JointDef => ({
  kind: 'fixed', a, b, anchorA, anchorB,
})
export const revolute = (
  a: string,
  b: string,
  o: { anchorA: V3; anchorB: V3; axis: AxisLike; limits?: [number, number] },
): JointDef => ({ kind: 'revolute', a, b, ...o })
export const prismatic = (
  a: string,
  b: string,
  o: { anchorA: V3; anchorB: V3; axis: AxisLike; limits?: [number, number] },
): JointDef => ({ kind: 'prismatic', a, b, ...o })
export const spherical = (
  a: string,
  b: string,
  anchorA: V3,
  anchorB: V3,
  limits?: { x?: [number, number]; y?: [number, number]; z?: [number, number] },
): JointDef => ({ kind: 'spherical', a, b, anchorA, anchorB, limits })

/**
 * Which sitting pose the rig applies while a character occupies this seat —
 * an OPEN string tag the client's posture registry interprets (the engine
 * holds no posture knowledge; a bad tag just falls back to the default sit).
 * Render-only (derived state — the rig reads it off the already-replicated
 * SeatDef; the sim's seat pin never touches it, so no stream and no hash).
 * A new posture is purely client-side now: a pose table + a `POSTURE_POSES`
 * entry (and its `PostureName`) in the client's rig/tuning.ts. Stock values:
 * 'chair' (default), 'ledge'.
 */
export type SeatPosture = string

/**
 * The conventional seat name a client possesses to DIRECTLY control an entity
 * that defines no SeatDef of its own (the pawn). The engine treats a possess of
 * any non-SeatDef name as this direct-control grip, so the value is a
 * convention — it only has to stay consistent across an entity's possess/
 * release. Real driver seats (a vehicle, the ragdoll) are named SeatDefs with
 * `drives: true` instead — resolve those with `driveSeatOf`.
 */
export const PILOT_SEAT = 'pilot'

/** The name of a def's driver seat (its `drives: true` SeatDef), or throw if it
 *  has none. Lets a caller possess an entity's driver seat without baking the
 *  seat's content name (e.g. the ragdoll's 'meat'). */
export function driveSeatOf(def: EntityDef): string {
  for (const [name, s] of Object.entries(def.seats ?? {})) if (s.drives) return name
  throw new Error('driveSeatOf: def defines no seat with drives:true')
}

export interface SeatDef {
  part: string
  mount: V3
  /**
   * Size-adaptive seating. `mount` pins the rider's
   * capsule CENTRE; a taller rider would then sink its hips below the seat and
   * push its head through the roof. Set `riderHalf` to the capsule half-height
   * `mount` was tuned for (a default pawn = 0.875): the seat then shifts along
   * its up-axis by (actualHalf − riderHalf), so the rider's BOTTOM (hips/feet)
   * stays put on the seat and only its height varies upward — a short rider
   * sits low, a tall rider sits tall, both with their seat on the cushion.
   * Omit → `mount` pins the centre regardless of size (legacy, size-agnostic).
   */
  riderHalf?: number
  /** Where the vacating rider is PLANTED on unseat, in the seat part's local
   *  frame (like `mount`) — author it clear of the vehicle's body, or the
   *  rider un-ghosts buried inside it. Applied inside the possess-vacate op
   *  on every replica; the rider inherits the seat part's velocity. Omit →
   *  the rider stays at the mount (fine for open seats: a ledge, a saddle). */
  exit?: V3
  /**
   * This seat routes its occupant's input to the entity and takes the
   * unbreakable possession/authority grip (the driver). At most one seat
   * per entity should drive; the rest are passengers who just ride.
   */
  drives?: boolean
  /**
   * Sitting posture the rig poses the rider in — 'chair' (upright truck
   * driver, default) or 'ledge' (butt on the surface, legs out). Pure
   * render tag.
   */
  posture?: SeatPosture
  /** Render hint: don't draw the rider's rig while seated here (ragdolls). */
  hideRider?: boolean
  /**
   * Impulse (N·s) that THROWS THE RIDER OUT of this seat — a seat with no
   * seatbelt, which is most of them once anything can reach the occupant.
   *
   * Omit and nothing ejects: a hit lands, the rider takes it, and the seat
   * keeps them. That is right for a closed cab and wrong for an open chair,
   * and the engine cannot tell the two apart — a truck's driver is behind a
   * door and a wheelchair's rider is out in the weather, and the only thing
   * that knows which is the def that drew them.
   *
   * Sized like the pawn's own `STAGGER_IMPULSE` shelf, in the same units: a
   * shove-class hit, not a bullet-class one. What happens on the crossing is
   * the body's business (@schizo/body tumbles the doll out); this is the seat
   * declaring how much it takes.
   */
  ejectImpulse?: number
  /**
   * The hub despawns this entity right after this seat is vacated —
   * transient mounts like ragdolls. (Server-side, ordered; a held entity's
   * script must NOT self-despawn: script ops don't replicate off-holder.)
   */
  despawnOnExit?: boolean
}

// ---------------------------------------------------------------------------
// Rigs (prim-bone skeletons), palette hints, lamps, spin, and wheel truing
// are RENDER data and live on the ViewDef (@schizo/client/def), registered
// client-side under the same entity name. The sim never sees them. What
// remains below are the replicated ANIM INTENT lanes — sim-set, render-read.
// ---------------------------------------------------------------------------

/**
 * Replicated animation intent (ctx.setAnim / ctx.triggerAnim). Most animation
 * derives from the body stream; the three things below are invisible in the
 * physics and ride the render-only state lane instead — never hashed, never in
 * ops, never read by sim logic (docs/decisions/0001):
 *
 *   - `AnimState` — the mutually-exclusive BASE POSE the character is in
 *     (normal locomotion, hanging, mantling, …). The rig derives ground/air/
 *     idle/gait/hover itself from velocity; this only NAMES the stances the
 *     physics can't reveal. One small enum instead of one bit per stance, so
 *     new locomotion states (prone, swim, roll, …) cost nothing on the wire.
 *   - `AnimFlags` — orthogonal MODIFIER bits that combine with any state
 *     (crouch, wielding, aiming). Bit tests: `flags & AnimFlags.CROUCH`.
 *   - `AnimAction` — a fire-and-forget ONE-SHOT (wave, melee, reload). The
 *     authority bumps a per-entity sequence when it fires one (ctx.triggerAnim)
 *     and each replica plays it on its own local clock. Drop-tolerant: a lost
 *     packet at worst skips an emote, never desyncs.
 *
 * `aimPitch` (quantized to a byte) rides alongside on the same lane.
 */

/**
 * Mutually-exclusive base pose. `NORMAL` means the rig reads locomotion
 * (ground/air/idle/gait/hover) straight off the body stream; every other value
 * is an input-chosen stance the physics can't show. Add a value here — not a
 * flag bit — for a new whole-body locomotion state; the rig switches on it.
 *
 * This enum is the HUMANOID CONTRACT (ADR 0008): the shared vocabulary of the
 * humanoid pawn (`@schizo/body`, which SETS these) and the humanoid rig
 * (`@schizo/client` render/rig, which READS them to pose). A zombie is a
 * humanoid — same states, different tuning/model. A NON-humanoid creature (the
 * playground dog) never touches this enum: it drives a `pose: 'custom'` rig and
 * reads replicated state directly. So the vocabulary is deliberately fixed, not
 * per-def extensible — one u8 on the wire, shared by exactly the two humanoid
 * layers that ship together.
 */
export const AnimState = {
  NORMAL: 0,
  /** Hanging from a ledge (rig: hands hook the lip, legs dangle). */
  HANG: 1,
  /** Mantling up over a ledge (rig: press down on the lip, tuck a knee). */
  MANTLE: 2,
  /** Speed-vaulting OVER a low obstacle (rig: hand plant, side tuck). */
  VAULT: 3,
  /** Running ALONG a wall (rig: banked into the face, inner hand bracing;
   *  which side the wall is on rides AnimFlags.WALLRUN_L). */
  WALLRUN: 4,
  /**
   * Fully PHYSICAL (schizo ADR 0027): the standing doll owns the whole body — a
   * crash tumble, a corpse. The rig blends every tracked bone to the doll's
   * streamed parts at full weight (pelvis included: the root rotation IS
   * the tumble) and the capsule is a ghosted camera/net anchor riding the
   * pelvis. Replaces the old crash-double entity swap — one body, one
   * identity, zero ops.
   */
  RAGDOLL: 5,
  /**
   * Flying under the body's own power (rig: the hover stance, from the frame
   * the toggle lands).
   *
   * An INTENT, because the physics cannot show it: a driven ascent and a jump
   * are the same upward velocity, and the renderer used to infer a hover from
   * "airborne with |vy| below 1.5 for 0.45 s". That inference is right about a
   * body already floating and wrong about every entry into one — for those
   * 0.45 s a body taking off drew the JUMP air pose, arms 31° behind it and its
   * legs split by the stride leap, which is what "the hover entrance looks bad"
   * was. The physics test stays as the fallback for anything that floats
   * without declaring it.
   *
   * FREE ON THE WIRE: `state` is a u8 carrying values 0–5, so a sixth costs no
   * format change and no PROTOCOL_VERSION bump (`net/state.ts` bumps for a new
   * FIELD, not a new value). An older client decodes it as an unknown state and
   * poses NORMAL — anim is derived on every replica and never hashed, so the
   * worst case is a plainer pose, never a desync.
   */
  FLY: 6,
  /**
   * FALLING WITHOUT HAVING LEAPT — a jetpack cutting out, a foot off a ledge,
   * a body dropped into the world (rig: the dive, legs trailing).
   *
   * The distinction `AnimState.FLY` made one state over, and for the same
   * reason: the physics cannot show it. A jump and a fall are the same
   * downward velocity, so the renderer's only airborne pose was the JUMP's —
   * which SPLITS THE LEGS ALONG TRAVEL, because a running leap genuinely does
   * (`content/pawn/pose-clips.view.ts` documents the stride leap and defends
   * it). Right for a leap; wrong for every descent that never pushed off, and
   * badly wrong sideways, where a strafing fall read as a mid-air vault.
   *
   * A whole-body pose, so a STATE rather than an `AnimFlags` bit — and the
   * flags are full anyway (8 of 8; a ninth costs a wire-format change and a
   * PROTOCOL_VERSION bump). This costs neither: `state` is a u8 carrying 0–6,
   * so a seventh value is free exactly as FLY's sixth was, and an older client
   * decodes it as unknown and poses NORMAL — a plainer pose, never a desync.
   */
  FALL: 7,
  /**
   * WINDING UP a jump — the few grounded ticks between the press and the
   * liftoff (ADR 0083), where the body gathers for the push-off.
   *
   * Exists because the alternative was drawing the gather AIRBORNE: with
   * velocity applied on the press, the anticipation crouch played after the
   * body had left the ground — a jump that visibly crouches in mid-air, which
   * reads as pumping the legs the wrong way round. The pose needs to know the
   * body is still on the ground ON PURPOSE, and the physics cannot say so.
   *
   * Same free-slot argument as FALL: `state` is a u8, an older client decodes
   * it as unknown and poses NORMAL — a plainer takeoff, never a desync.
   */
  WIND: 8,
  /**
   * SWIMMING (ADR 0105): the body held at a pool's surface by the pawn's own
   * spring, arms and legs working. A whole-body pose the physics cannot show
   * — a swimmer and a hovering flier are the same slow velocity — so a STATE,
   * on the same free-slot argument as FALL: the u8 has room, an older client
   * poses NORMAL, nothing desyncs.
   */
  SWIM: 9,
  /**
   * RUNNING STRAIGHT UP a wall (ADR 0109): a sprint jump that meets a tall
   * face head-on converts its speed into a climb of a few strides, feet on
   * the face and hands reaching up it. It ends in a ledge catch, a kick
   * backwards, a peel as the speed runs out, or — steered along the face —
   * the sideways WALLRUN, which the rig rolls into from this state's pitch.
   * The same free-slot argument as SWIM: the u8 has room, an older client
   * poses NORMAL, nothing desyncs.
   */
  WALLCLIMB: 10,
} as const

/**
 * Orthogonal modifier bits — combine freely with any `AnimState`. One byte on
 * the wire; 8 used, 0 free — the next modifier costs a wire-format change
 * (widen the field in net/state.ts's table + a PROTOCOL_VERSION bump).
 * A modifier is for a stance you can be in WHILE doing anything else
 * (crouch, aim); a whole-body pose is an `AnimState`.
 */
export const AnimFlags = {
  CROUCH: 1 << 0,
  /** A weapon rides the owner's hand (rig: reach the lead arm to it). */
  WIELD: 1 << 1,
  /** Aim stance: the wielded weapon is extended along the look ray. */
  AIM: 1 << 2,
  /** Auto step-up over a low obstacle: the rig stays GROUNDED (foot-plant IK
   *  steps onto it) instead of reading the brief rise as a jump. */
  STEP: 1 << 3,
  /** Stow IN FLIGHT: the weapon is traveling to its gear slot (the hub's
   *  gear op hasn't landed yet) — the rig must NOT reach for it as a carried
   *  prop during the beat. Once worn, `EntityInst.gear` takes over the
   *  exclusion; this flag never marks the steady stowed state. */
  HOLSTER: 1 << 4,
  /** Wall-run face is on the LEFT (unset = right): mirrors the rig's bank/
   *  brace and the camera's roll. Only read while AnimState.WALLRUN. */
  WALLRUN_L: 1 << 5,
  /** Physically STAGGERING (schizo ADR 0026 R3): the standing doll's stagger
   *  window is open. Replicated intent like every bit here; the sim never
   *  reads it.
   *
   *  It no longer drives the doll blend — that was its original job, back
   *  when the rig had to infer a stumble's duration because it could not see
   *  the muscle tone; since ADR 0006 the tone itself is replicated and the
   *  blend reads it. What is left is the plain signal "this body is
   *  stumbling", which is the ONLY way a non-holder replica can know: script
   *  state does not replicate, so without this bit a remote pawn's stumble is
   *  invisible to content. Nothing in the kit consumes it today; it is kept
   *  because it is a tested capability at zero marginal cost (a spare bit in
   *  a byte already on the wire) and a game wanting stumble audio or UI has
   *  no other source. */
  STAGGER: 1 << 6,
  /** This body is DEAD — a corpse, not a knockdown (ADR 0040). The level
   *  signal a REPLICA needs to run render-side death consequences (the
   *  corpse dissolve) off its own clock: script state never rides the state
   *  lane, so a hub-driven creature's `health` is frozen at its spawn value
   *  on every client, and RAGDOLL alone cannot tell a corpse from a body
   *  flattened by a truck that is about to get up. Level, not a one-shot
   *  action, so a late joiner or a re-entering interest filter still reads
   *  it. Set by the dying script every corpse tick, like STAGGER. */
  DEAD: 1 << 7,
  // Bit 8 is the pawn's flashlight latch (`ANIM_LIGHT` in `@schizo/body`),
  // declared there because it is that character's own vocabulary.
  /**
   * HANGING, and the stick is pushing past the END of the ledge on that side
   * (ADR 0112): the sim refused the shimmy because the lip ran out, and the
   * rig has the outer hand feel along the wall for a hold that is not there.
   * Only read while `AnimState.HANG`. Intent the physics cannot show — a
   * refused step moves nothing — and the one thing on this byte a replica
   * could not otherwise derive from the streamed body.
   */
  HANG_REACH_L: 1 << 9,
  HANG_REACH_R: 1 << 10,
} as const

/**
 * Fire-and-forget one-shot animation (ctx.triggerAnim). `NONE` is idle; every
 * other value maps to a render-side action pose (see the client rig's action
 * registry). One byte — grows freely; add emotes and combat actions here.
 */
export const AnimAction = {
  NONE: 0,
  /** Friendly wave — the reference emote. */
  WAVE: 1,
  /**
   * Directional hit reaction — a CONTIGUOUS 24-id block:
   * `FLINCH_BASE + zone*8 + octant` (use `flinchAction`/`decodeFlinch`).
   * zone 0 = head, 1 = chest, 2 = legs; octant = the body-local direction
   * the hit CAME FROM, 0 = dead ahead, counting clockwise (2 = from the
   * right, 4 = from behind, 6 = from the left). Direction+zone ride the
   * one-shot lane inside the id — zero new wire fields. Ids 8..31 are the
   * block; add future actions from 32 up.
   */
  FLINCH_BASE: 8,
} as const

export const FLINCH_ZONES = 3
export const FLINCH_OCTANTS = 8

/** Pack a flinch reaction into its AnimAction id. */
export const flinchAction = (zone: number, octant: number): number =>
  AnimAction.FLINCH_BASE + zone * FLINCH_OCTANTS + octant

/** Decode an id from the flinch block; null for every other action. */
export const decodeFlinch = (action: number): { zone: number; octant: number } | null => {
  const rel = action - AnimAction.FLINCH_BASE
  if (rel < 0 || rel >= FLINCH_ZONES * FLINCH_OCTANTS) return null
  return { zone: (rel / FLINCH_OCTANTS) | 0, octant: rel % FLINCH_OCTANTS }
}

// ---------------------------------------------------------------------------
// Entity definition — data + outcome-focused handlers. Handlers run ONLY on
// the authority client; everything they cause replicates generically.
// ---------------------------------------------------------------------------

export type SpawnParams = Record<string, unknown>

/** Read one numeric spawn param with a default — the reader every
 *  param-driven def factory needs (params are untyped on the wire). */
export const num = (params: SpawnParams, key: string, dflt: number): number =>
  typeof params[key] === 'number' ? (params[key] as number) : dflt

/**
 * Read the `morph` spawn param as a complete, clamped `BodyMorph` (ADR 0007) —
 * the reader for `parts`/`joints` factories that build a sized body.
 *
 * Returns the shared `DEFAULT_MORPH` when absent, so the overwhelmingly common
 * unsized entity allocates nothing and the identity short-circuits downstream
 * can compare by reference. Params arrive untyped over JSON, which is also why
 * the clamp in `normalizeMorph` is not optional: this is the boundary where a
 * hand-written spawn op becomes physics.
 */
export const morphOf = (params: SpawnParams): BodyMorph =>
  params.morph === undefined ? DEFAULT_MORPH : normalizeMorph(params.morph as PartialMorph)

/**
 * Marks an entity as a hand-held weapon. Pure data — the sim never reads it;
 * the wielder's script pins the weapon body, the rig reaches the arm to it,
 * and the muzzle anchors shot rays/effects (all in the part's body frame).
 */
/** A hand's finger curl on a grip — see `WieldSpec.hand`. */
export interface GripPose {
  index?: number
  fingers?: number
  thumb?: number
}

export interface WieldSpec {
  /** Muzzle point — shot rays and flash effects start here. */
  muzzle: V3
  /** Grip point the wielder's palm centers on (default: body center). */
  grip?: V3
  /**
   * Grip socket orientation: hand frame → body frame. The wielder's palm
   * CONFORMS to this (the rig snaps the hand's world rotation to
   * weaponRot ∘ gripRot, wrist-clamped), so the hold reads gripped, not
   * hovered. Hand frame: -y fingertips, -z palm normal, +x thumb (right).
   */
  gripRot?: Q4
  /**
   * Support-hand grip: the OFF hand cups the weapon here (point + orientation,
   * body frame) — the rig reaches the free arm to it as the aim raises, so the
   * weapon reads two-handed. Same conform as the primary grip. Absent = the
   * weapon is one-handed (no support arm).
   */
  support?: V3
  supportRot?: Q4
  /**
   * How each hand's FINGERS close on this weapon (ADR 0113), radians of curl
   * for the index, the three-finger block and the thumb. A pistol grip, a
   * rifle's grip and a forend are three different hands; before this every
   * gun's two hands were the rig's one stock pose. Absent = that stock pose.
   */
  hand?: GripPose
  supportHand?: GripPose
  /**
   * How much the support hand stays on the weapon AT REST (0..1 blend; the
   * aim raise always brings it to full). Unset/0 = the classic one-hand
   * carry with the off arm free (a pistol); 1 = both hands ride the weapon
   * through carry, walk, and sprint (a rifle's ready carry — the two-hand
   * pose its holdAnchor already describes, which the rig used to contradict
   * by swinging the left arm free until the aim came up).
   */
  supportRest?: number
  /**
   * Rest-carry pose in the wielder's yaw frame — where the item rides when not
   * actively used. SINGLE SOURCE for the item's own `onUse` pin and the pawn's
   * movement-state pin (hang/mantle), so it lives here as data rather than a
   * constant duplicated on each side. Defaults: body center, no tilt.
   */
  holdAnchor?: V3
  /** Rest-carry x-tilt (muzzle-down for a pistol). */
  holdTilt?: number
  /** Stowed (holstered) pose in the yaw frame — tucked at the hip/thigh, close
   *  to the body (distinct from the ready carry, which rides out front). */
  holsterAnchor?: V3
  holsterTilt?: number
  /**
   * Which bit of THIS weapon's `animFlags` means "a reload is running".
   *
   * The rig needs to know, and until this existed it asked the holder's SCRIPT
   * STATE (`weaponStateOf(gun).reload`), which never rides the wire: a
   * teammate's reload was audible and invisible, and their weapon stayed
   * mounted on the shoulder through the whole magazine swap. The level flag it
   * should have been asking is already streamed (ADR 0031) — what was missing
   * was any way for a framework file to know WHICH bit, since an action and
   * flag namespace is per-def by design.
   *
   * So the weapon names it. Pure data, one number, and it is the same fact the
   * item's own derive path already reads out of `WielderCtx.itemFlags`.
   * Absent = the rig falls back to the holder-only script read.
   */
  reloadFlag?: number
  /**
   * …and the bit that means "point-shooting" — the trigger down with the aim
   * UP, so the weapon has come off its carry to a waist-level point along the
   * look.
   *
   * Same shape and same reason as `reloadFlag`. The raise itself is the
   * weapon's own business and it already worked; what did not exist was any
   * BODY behind it. A shooter firing from the hip leans into the weapon and
   * drops the head over it, and the renderer could not know it was happening —
   * the hip weight is script state on the holder, and the aim flag, which is
   * what the stance overlay keys on, is precisely NOT set.
   */
  pointFlag?: number
  /**
   * Which value on THIS weapon's action one-shot lane means "a shot left the
   * barrel" (its own `ACTION_FIRE`).
   *
   * Same shape and same reason as `reloadFlag`: the fact is already streamed
   * (every gun announces its shot with `ctx.triggerAnim`), but a framework
   * file cannot know which per-def id it is. Until the weapon named it, the
   * rig's recoil read the holder's script `shotTick` — which never rides the
   * wire, so a teammate's gun did not kick — and the remote-shot scanner had
   * to treat EVERY seq bump as a shot, so a teammate's reload drew a tracer.
   * Absent = both fall back to those holder-only / unfiltered reads.
   */
  fireAction?: number
  /**
   * …and the bit that means "this weapon is mid-SWING" — the melee window
   * ([ADR 0074](../../../../docs/decisions/0074-a-swing-is-a-window-the-body-fills.md)).
   *
   * The fourth member of a family this file has now built three times
   * (`reloadFlag`, `pointFlag`, `fireAction`), and it exists for the same
   * reason all three do: the fact is already streamed — the weapon's script
   * sets it on its own `animFlags` — but a framework file cannot know which
   * per-def bit carries it.
   *
   * What makes a swing DIFFERENT from the three above is that the body is the
   * whole point. A gun's pose is decoration: the shot is aim-true, so the drawn
   * weapon may diverge and only the muzzle has to be honest. A melee weapon's
   * arc IS its hitbox, so the body has to be dressed to agree with it or the
   * player watches a hit land somewhere the blade visibly is not. This bit is
   * what lets content dress it (`PoseClipCtx.swing`/`swingT`).
   *
   * Absent = no swing window, and every path stays byte-identical — which is
   * what keeps every gun in the kit, and the goldens, exactly where they were.
   */
  swingFlag?: number
  /**
   * …and which OTHER bits of this weapon's `animFlags` its holder's pose policy
   * may see (`PoseClipCtx.stance`, masked and un-shifted).
   *
   * This existed once as `swingKindMask` — "which of three swings is running" —
   * and was REMOVED when the axe came down to a single strike and nothing read
   * it any more. It is back because two things now do, and between them they
   * are more than the name it had: a weapon can be GUARDING (a state the body
   * has to stand in, not a window it passes through) and a swing can be the
   * downward one rather than the opener. One channel, both facts.
   *
   * A MASK the weapon opts into rather than the whole word, so a weapon's
   * private flag namespace stays private: it publishes exactly the bits it
   * means its holder to pose from, and content on both ends compares against
   * the same constants. Absent = nothing published, and `stance` is 0.
   */
  stanceMask?: number
  /**
   * How much of the body's recoil absorb THIS weapon asks for (default 1).
   *
   * The rig's envelope was measured off an authored pistol shot, so 1 IS a
   * heavy pistol. A carbine round moves a braced shooter less than a .50AE
   * does, and — more to the point — a full-auto weapon re-triggers the envelope
   * every six ticks, which at a pistol's amplitude would hold the arms folded
   * at full absorb for as long as the trigger is down.
   */
  recoilAbsorb?: number
  /**
   * The elbow this weapon wants, WITHOUT seating — `WieldMount.leadSwivel`'s
   * twin for a weapon whose pose falls out of the sim pin alone.
   *
   * The mount's version multiplies by the seat weight, which is exactly right
   * for a gun that comes up to the shoulder and exactly useless for a weapon
   * that never seats: an axe declares no `mount` on purpose (the pin owns the
   * pose), and so had no way to ask for an elbow at all. The lead arm's pole
   * vector was then whatever `roll = asin(x/d)` happened to produce, which is
   * fine hanging at rest and is not fine with the arm raised.
   *
   * Added for the studio's pose editor, which needs a handle to DRAG — but it
   * is a real authoring knob, not a tool artifact: what the editor emits is a
   * number that belongs here.
   *
   * Sign is `solveTwoBone`'s: positive swings the elbow the way the shoulder's
   * own +Y turns. Absent or 0 is byte-identical to before it existed, which is
   * what keeps the goldens still.
   */
  leadSwivel?: number
  /** How this weapon SEATS on a body when the aim comes up (see WieldMount).
   *  Absent = the pose falls out of the sim pin alone, as it always did. */
  mount?: WieldMount
  /** …and where it goes when the camera is INSIDE the head (see WieldViewmodel). */
  viewmodel?: WieldViewmodel
}

/**
 * The FIRST-PERSON placement — the weapon in CAMERA space, not on the body.
 *
 * A third-person hold is authored against the shoulders and it is the wrong
 * pose the moment the camera moves into the head: a rifle seated in its pocket
 * puts the stock AT the eye (measured 0.038 m, inside a 0.05 m near plane, the
 * weapon spanning 4.85 half-widths of screen), and a pistol pushed out under
 * the shooting eye lands dead on the crosshair and covers what you are aiming
 * at. Both are the mount working exactly as designed, for a camera it was not
 * designed for.
 *
 * So first person gets its own placement (ADR 0025), which is what every
 * shooter does. Axes are the camera's: +x right, +y up, −z forward, metres from
 * the eye. Absent, first person keeps drawing the third-person pose.
 */
export interface WieldViewmodel {
  /** At the ready — carried, not aimed. */
  pos: V3
  /** …and while aiming. Defaults to `pos` (a weapon that does not move). */
  aimPos?: V3
  /** Orientation in camera space; default is camera-aligned (muzzle forward). */
  rot?: Q4
  aimRot?: Q4
  /**
   * Draw only the FIRING hand in first person.
   *
   * Two hands on one grip is a modelling problem before it is a pose problem:
   * this kit's hands are boxes, and boxes at the same place cannot interlock —
   * they intersect. At two metres that reads as "hands together"; at the 0.4 m
   * a viewmodel sits at, the pistol's two sockets are 4.5 cm apart and the pair
   * became an unreadable knot of overlapping wedges with the grip lost inside
   * it. The rifle's are 16 cm apart and read fine, which is the whole rule:
   * this is for weapons whose hands are too close to draw as two.
   *
   * A one-handed pistol in first person is also just a look shooters ship, so
   * the honest fix and the cheap one agree. THIRD person is untouched — the
   * weapon is still held with both hands, and still measured that way.
   */
  hideSupport?: boolean
}

/**
 * The shouldered-aim MOUNT: the stance a weapon asks its wielder for, and the
 * one contact point it seats against.
 *
 * Everything else about a wielded weapon is authored in the wielder's YAW frame
 * — a constant offset from the capsule centre — which is correct for a hip
 * carry and wrong for anything held against the body. The yaw frame cannot see
 * the drawn skeleton, so a shoulder pocket authored there misses the actual
 * shoulder by however much the torso is bobbing, leaning, blading or folded;
 * measured on this kit's rifle, that was the buttplate 11 cm inside the chest
 * standing and swinging out through the back crouch-walking (ADR 0024).
 *
 * So a mounted weapon names its seat in the wielder's CHEST frame, and the rig
 * places it there. Pure data, and pure RENDER: the sim pin still owns the
 * weapon's orientation, its ballistics and its replicated body. This only
 * decides where the thing touches.
 */
export interface WieldMount {
  /**
   * The SEAT, and it is optional because half the weapons in the world do not
   * have one: a rifle's buttplate goes in a shoulder pocket, and a pistol is
   * pushed out into empty air and touches nothing. Supply BOTH to be seated,
   * neither to declare only a stance (the blade, the cheek, the elbows and the
   * inertia below all apply either way — they are how the weapon is HELD, and
   * a pistol has opinions about all four).
   *
   * `butt` is the weapon-local point that touches, in the weapon frame like
   * `grip`/`muzzle`; `pocket` is where it sits in the wielder's CHEST frame —
   * at the pec/deltoid junction, not out on the joint.
   */
  butt?: V3
  pocket?: V3
  /**
   * How much of the DRAWN body's displacement an UNSEATED weapon rides, 0..1.
   *
   * The other half of ADR 0024, and it took a measurement to notice. A seated
   * weapon names a `pocket` and the rig puts it on the drawn chest, which is
   * what makes a rifle sit still relative to the eye in every stance. A pistol
   * has no seat — "pushed out into empty air", the mount's own words — so it
   * stayed pinned where the sim put it, which is the RIGID CAPSULE.
   *
   * The capsule cannot bob, fold or lean. The EYE is on the drawn head, which
   * does all three. So every pose that moves the head relative to the capsule
   * moves the gun relative to the sight line, and it is not small: measured on
   * the shipped deagle, the aimed barrel sat 4.8 cm ABOVE the shooting eye
   * standing, 14.8 walking, and **23.6 crouch-walking** — a gun held above the
   * head of a character who is supposed to be looking down it.
   *
   * So the weapon takes this fraction of the offset between the drawn chest and
   * the chest's own REST position under the same root. The sim pin keeps
   * everything it was already right about — the look direction, the recoil, the
   * reload swing, the ballistics — and only the origin is corrected.
   *
   * Short of 1 on purpose, and this is the part `pistol-hold.test.ts` already
   * argued: a rifle is bolted to a shoulder and SHOULD bob with the body, while
   * a pistol is held out in front of a body bobbing underneath it. That is what
   * stabilising a weapon looks like, and 1 would take it away.
   */
  follow?: number
  /**
   * Torso blade (rad) the stance asks for while mounted, POSITIVE turning the
   * firing shoulder toward the target.
   *
   * Sign is the whole content of the field. A pistol pushes out square-ish and
   * a small positive blade opens the gun shoulder into it. A long gun is the
   * other way round and it is not a matter of taste: the off hand has to reach
   * a forend two-thirds of an arm out along a weapon that starts at the far
   * shoulder, and only leading with the SUPPORT shoulder brings that within
   * reach. Measured before this existed: the forend sat 1.30× the arm's length
   * away and the off hand floated 18 cm off the wood.
   */
  blade?: number
  /** Cheek weld: how far the head tips DOWN onto the comb at full aim (rad). */
  weldPitch?: number
  /**
   * …and how far it rolls onto it (rad, toward the firing side).
   *
   * Small. A real cheek weld is mostly roll and reads that way because you can
   * see a face meeting wood; on a blocky character you cannot, and the same
   * angle reads as a head lolling off its neck. Watched at 0.35 and cut to
   * 0.07 for exactly that (ADR 0024) — the DOWN is what says "aiming", the
   * roll is a garnish.
   */
  weldRoll?: number
  /**
   * Elbow swivel (rad) for the firing and support arms at full mount — the
   * pole vector, which is where a gun hold stops being a solve and starts
   * being a pose. See `solveTwoBone`'s own `swivel`.
   *
   * Sign is per-arm and physical: positive swings that elbow the way the
   * shoulder's own +Y turns, so the pair is normally opposite-signed — a
   * firing elbow out and down, a support elbow tucked under the weapon.
   * Leaving them off is the old behaviour, which is whatever
   * `roll = asin(x/d)` happened to produce.
   */
  leadSwivel?: number
  supportSwivel?: number
}

/**
 * A named attachment spot on a wearer (hip holster, back sling, head). Slots
 * are pure data: what fits (tags), and where the item rides in the wearer's
 * ROOT-BODY frame (the yaw frame for an upright pawn — body-center-relative,
 * so it tracks the crouch-collider center sink automatically). Which item
 * occupies which slot is `EntityInst.gear`, an op-replicated fact — the item's
 * world pose is then DERIVED on every replica (the ridesOwnerSeat trick), so a
 * worn item costs zero bandwidth at rest.
 */
export interface SlotDef {
  /** Fit tags this spot accepts ('pistol', 'longgun', 'pack', 'hat', …) —
   *  matched against AttachSpec.fits. Tags, not sizes: "a rifle doesn't fit a
   *  hip holster" is data, and new categories need no new enum. */
  accepts: string[]
  /** Anchor in the wearer's root-body frame. */
  anchor: V3
  /** Item orientation in the wearer frame (default: wearer-aligned). */
  rot?: Q4
  /** Anchor variant while the wearer's CROUCH flag is set — the crouch
   *  collider sinks the body center ~0.28m, so torso-relative spots (head,
   *  back) need to ride lower relative to the shrunken capsule. */
  anchorCrouched?: V3
  /**
   * RENDER-ONLY bone socket (sim ignores these, like a ViewDef rig): the rig
   * draws the worn item riding this bone of the wearer's skeleton — so a hat
   * turns with the head and a pack leans with the chest. The sim keeps
   * pinning the item's PHYSICS body to `anchor` in the rigid capsule frame
   * (replication/raycast truth); the visual rides the animated bone. Without
   * a socket the visual falls back to the physics pose.
   */
  bone?: string
  /** Socket origin in the bone's local frame (item origin lands here). */
  boneOffset?: V3
  /** Socket orientation in the bone frame; the item's attach.rot composes after. */
  boneRot?: Q4
  /**
   * Alternate RENDER socket while ANOTHER slot on the same wearer is occupied
   * — e.g. a slung rifle rides tight against the bare back, but straps to the
   * pack's side when one is worn. Same bone; boneRot here is SELF-CONTAINED
   * (it replaces both the default socket rot and the item's attach.rot).
   * Evaluated live per frame, so wear order doesn't matter.
   */
  whenWorn?: { slot: string; boneOffset: V3; boneRot?: Q4 }
}

/** What a gear item is, slot-wise: which slot tags it fits, and a fine-tune
 *  transform inside the slot. Presence on a def means "attachable". */
export interface AttachSpec {
  /** Slot tags this item fits ('pistol' → hips; 'longgun' → only the sling). */
  fits: string[]
  /** Nudge within the slot (item frame refinement, wearer frame). */
  offset?: V3
  rot?: Q4
}

type OrFactory<T> = T | ((params: SpawnParams) => T)

export interface EntityDef {
  parts: OrFactory<Record<string, PartDef>>
  joints?: OrFactory<Record<string, JointDef>>
  /**
   * Set false to skip contact generation between THIS instance's own parts.
   * Joints already disable contacts across their own edge, but a large
   * assembly (a vehicle) has unjointed sibling pairs — tyre↔hull, panel↔panel
   * — whose contacts fight the joint chain and destabilize the whole body
   * (schizo ADR 0013: the truck rested ON its own tyre penetration, not its springs).
   * With the flag, motion inside the entity is constrained by joints + limits
   * ALONE — a part that's meant to rest against a sibling needs a joint limit,
   * not a contact. Collisions vs the world and OTHER entities (even other
   * instances of this def) are untouched. Default: parts collide.
   */
  selfCollide?: boolean
  seats?: Record<string, SeatDef>
  /**
   * While this entity's OWNER occupies a seat somewhere, every replica pins
   * its parts to that seat mount (def-local part layout, mount transform).
   * Seating is an op-replicated fact, so a rider's position is DERIVED
   * state: the owner's stream necessarily lags the local view of the
   * vehicle by the playout delay, and trusting it drags the rider out of
   * the seat at speed. Owner-side the script still rides via ownerSeat()
   * (it also handles seated input, e.g. E-to-exit).
   */
  ridesOwnerSeat?: boolean
  /** Hand-held weapon data (see WieldSpec). Presence means "is a weapon". */
  wieldable?: WieldSpec
  /** Named attachment spots things can be worn/holstered on (see SlotDef). */
  slots?: Record<string, SlotDef>
  /** This entity can be worn/holstered in a matching slot (see AttachSpec). */
  attach?: AttachSpec
  /**
   * A capsule collider that folds to `fold` total height when the `flag`
   * AnimFlags bit is set, else `stand`. The HOLDER's own script owns its
   * collider (e.g. the pawn eases the crouch fold); NON-holder replicas DERIVE
   * it from the replicated flag each tick, so a remote crouched pawn's collider
   * tracks its sunk streamed pose instead of a stale full-height shape
   * penetrating the ground (which shoves the body up → jitter). Closes ADR
   * 0006's deferred remote-collider hole. Collider dims are not hashed.
   *
   * An OrFactory so `stand`/`fold` can derive from spawn params (the body
   * — the standing and folded heights. Resolved once at
   * spawn (EntityInst), so the derive path reads plain numbers.
   */
  foldCollider?: OrFactory<{ flag: number; stand: number; fold: number }>
  /**
   * This entity's capsule half-height AS A RIDER — the size-adaptive seat pin
   * shifts a seat's mount by (this − SeatDef.riderHalf) so a rider sits
   * on its bottom, not its centre. Supplying it here keeps the body model with
   * the rider: the engine's seat pin reads a plain number.
   * An OrFactory so it can derive from spawn params; resolved once
   * at spawn (EntityInst). Omit → no size shift (size-agnostic rider).
   */
  riderHalf?: OrFactory<number>
  /** Initial script state (deep-cloned per instance). */
  state?: OrFactory<Record<string, unknown>>
  /** Default palette used by color slots; spawn params.colors can override.
   *  Stays on the SIM def (unlike the view fields) because the engine itself
   *  resolves part colors at spawn (resolveColor: params → this → default). */
  colorSlots?: number[]
  /**
   * Tow coupling. LOOKS like draw data but is op-driving data — the client
   * reads these anchors to SUBMIT the auto-hitch joint op, which is why they
   * live on the sim def and not the ViewDef. `hitch` marks a tow SOURCE — a
   * point in the chassis body frame the app hooks a trailer onto (a truck's
   * rear tow ball); `hitchBall` marks a tow TARGET — the coupler-ball point a
   * source latches. The app's H action pairs the driven entity's `hitch` with
   * the nearest entity's `hitchBall` in range: presence IS the capability, so
   * a second tow vehicle or trailer needs zero app edits (schizo ADR 0010). The
   * joint it builds rides the op lane like any weld/hinge; these anchors
   * never touch the wire. `part` names the body the anchor lives in
   * (default: the def's first part — the hull root); set it when a vehicle's
   * root isn't its chassis, so the app never assumes a part name.
   */
  hitch?: { anchor: V3; part?: string }
  hitchBall?: { anchor: V3; part?: string }
  /**
   * Joints whose motor-held DOF must stay PUT on replicas that don't run this
   * entity's script (a possessed entity's script runs on the holder only; a
   * held-island neutral's runs on the holder too). Between state-stream snaps
   * the remote sim keeps stepping the bodies with NO motors — an unmotored
   * steer hub gets scrubbed to center within the 3-tick packet window and the
   * next snap yanks it back: the remote truck's front wheel visibly thrashed
   * ±19° in any turn (measured). For each listed joint, non-holder replicas
   * get a velocity-0 hold on the DOF every tick: the joint FREEZES between
   * packets and the stream's snaps own all its motion. List motor-driven
   * articulations (steering, swing panels) — never free-spinning axles
   * (wheels must keep rolling on their streamed angvel between snaps).
   * Caveat: the hold persists on the joint after authority releases (Rapier
   * motors can't be un-configured), so a def using this must have a script
   * that reconfigures these motors while NEUTRAL too — every vehicle's
   * drive/trailer script already does, running on all replicas when unheld.
   */
  remoteHoldJoints?: string[]
  /**
   * Stream-puppet the physical body on NON-HOLDER replicas whenever the
   * muscles that would hold it up are not running there. The doll's pose is
   * script-driven (muscles chase targets each tick), and the script runs
   * only where the entity's authority lives — on every other replica a
   * downed body just lies limp between snapshots while the stream says it
   * is RISING, so each packet yanked it ~1 m and gravity re-collapsed it: a
   * whole get-up of sawtooth (measured live). Opted in, deriveRemoteState
   * is the SOLE writer for every part on non-holder replicas: it PLAYS the
   * stream prev→curr as interpolation each tick (held at the newest sample,
   * playback-slope velocities, teleport segments snapping), at every tone —
   * a walking pawn's feet were the full-tone counterexample, banking 0.7 m
   * twenty times a second between packets. Parts go kinematic while
   * animState is RAGDOLL. The pawn machinery sets this; the engine obeys.
   */
  streamPuppet?: boolean | {
    /** Collision groups the puppeted parts (beyond the first) wear while the
     *  entity is RAGDOLLED — the crash regime the holder's script would have
     *  applied, which no script applies here. With them, a corpse is SOLID
     *  on every replica exactly as it is on the hub (walking over it feels
     *  the same everywhere); without them the replica walks through a body
     *  the hub collides with, and the two disagree by the deflection. */
    ragdollGroup: number
    ragdollFilter: number
  }
  /**
   * Index of the first part that is a DRAWN POSE rather than an object — the
   * tail a replica reconstructs for itself. Declaring it lets the state lane
   * stop sending those parts while nothing can read them (ADR 0032).
   *
   * The engine stays ignorant of what the tail IS. It only knows the three
   * conditions under which a replica is provably not reading it, all of them
   * lanes every entity already replicates: tone is full (the renderer's blend
   * against the streamed pose does not run at all — see the TONE_EPS skip in
   * render/rig.ts), animState is not RAGDOLL (a corpse is an object, and must
   * be the same object everywhere — see streamPuppet above), and the STAGGER
   * flag is clear (that regime solidifies the tail).
   *
   * Honoured only when the world opts in via `SimConfig.trimPose`; the
   * declaration alone changes nothing.
   */
  poseTail?: number
  /**
   * A cooperative crowd body: entities declaring this keep each other apart
   * through their own SCRIPTS (a bounded, deterministic separation force via
   * ctx.nearby) instead of solver contact. The engine only carries the
   * marker (BodyCap.repelsPeers) — it never applies a force. The reason is
   * netcode, not feel alone: solver contact between a locally-PREDICTED
   * body and a remotely-STREAMED one resolves differently on every replica
   * (the streamed pose is a playout interval stale), and the ejection Δv
   * forked the stagger/crash regimes replica-vs-hub on 69 % of contact
   * ticks (the bump probe) — a force that is a smooth function of position
   * mispredicts by centimetres instead and heals like everything else. The
   * declaring machinery is expected to also exclude its bodies from
   * solver-colliding with each other.
   */
  repelPeers?: boolean
  onTick?: (ctx: Ctx) => void
  /**
   * Interacting HOLDS: `ctx.interact` takes authority over this entity for
   * the interacting client before running `onInteract` — the useWielded rule
   * applied to E. Opt in when the interaction mutates script state or leaves
   * the script reading another client's streamed entities (follow/command
   * behaviors): `onInteract` runs on ONE replica, so a neutral script forks
   * on either — script state never rides the wire, and remote poses arrive
   * jitter-buffered differently per replica. Held, the interactor becomes the
   * single writer and the result STREAMS. Not needed when the handler only
   * requests hub-sequenced flows (seats/gear) or nudges physics (contact
   * already takes). See docs/decisions/ancestors/schizo-0010-take-on-interact.md
   * — an ANCESTOR's 0010, not this repo's (which is creature LOD). The bare
   * number was a trap: it resolved to a real file about something else.
   */
  takeOnInteract?: boolean
  /**
   * The hub claims this entity (holder 0) at spawn and runs its script
   * server-side, streaming poses + anim intent to every client — the lane
   * for autonomous NPCs that must READ PLAYERS without being interacted
   * with (aggro, patrol, seek): a neutral script forks on jitter-buffered
   * pawn reads, and nobody else holds it. Costs its stream (like any held
   * entity); saves/welcomes are faithful for free (the hub IS the state
   * source), and holder 0 never leaves. Its script may ctx.spawn — the
   * hub routes held-script spawns through the sequencer. schizo ADR 0013.
   */
  hubDriven?: boolean
  onInteract?: (ctx: Ctx, by: ExternalBodyRef) => void
  /**
   * A sequenced hit landed on this entity (the hit op — combat ledger).
   * Defining it OPTS IN: shooters route their hits here via `ctx.requestHit`
   * instead of raw impulses. Runs exactly where `onTick` runs — the authority
   * holder, or every replica when neutral (the op applies at one tick
   * boundary everywhere, so a neutral reaction stays deterministic). Apply
   * your own knockback from `hit.impulse` — the engine never touches physics
   * for a hit. Damage/death/flinch policy is entirely the entity's.
   */
  onHit?: (ctx: Ctx, hit: HitEvent) => void
  onPossess?: (ctx: Ctx, client: number, seat: string) => void
  /**
   * A wielded item's behavior, driven each tick by its wielder via
   * `ctx.useWielded` (the tool equivalent of a seat). Runs on the wielder's
   * client; pin the item's body, read the wielder frame, act. See WielderCtx.
   */
  onUse?: (ctx: Ctx, w: WielderCtx) => void
  /**
   * Derive where a wielded item rides, as a pure function of the wielder's
   * REPLICATED state (transform, aim flag/pitch) — the same "derive, don't
   * stream" trick as seated riders (ridesOwnerSeat). Returns the item's world
   * pose; the engine pins it on every NON-holder replica so the item isn't
   * physics-simulated between stream packets (which sags under gravity and
   * fights the pin → jitter). The holder still pins via onUse. Recoil/draw are
   * the holder's own flourish and aren't derived. The passed WielderCtx carries
   * bodyPos/yaw/look/crouched/aim (input fields are neutral here).
   */
  onDerivePlacement?: (ctx: Ctx, w: WielderCtx) => { pos: V3; rot: Q4 }
}

export function defineEntity<T extends EntityDef>(def: T): T {
  return def
}

/**
 * JSON-safe runtime definition — the save-as-prefab payload. Pure structure:
 * plain parts + joints, colors baked to numbers, no scripts/seats/factories.
 * Registered at op application via Registry.registerRuntime, so player
 * builds become spawnable defs with zero new netcode.
 */
export interface PrefabData {
  parts: Record<string, PartDef>
  joints?: Record<string, JointDef>
}

export const resolveFactory = <T>(f: OrFactory<T>, params: SpawnParams): T =>
  typeof f === 'function' ? (f as (p: SpawnParams) => T)(params) : f
