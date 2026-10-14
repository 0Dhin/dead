import * as THREE from 'three'
import { IndirectStorageBufferAttribute, StorageTexture } from 'three/webgpu'
import {
  Fn,
  If,
  atomicAdd,
  atomicAnd,
  atomicMin,
  bool,
  float,
  fract,
  instanceIndex,
  int,
  ivec2,
  storage,
  texture,
  textureStore,
  uint,
  uniform,
  vec2,
  vec4,
} from 'three/tsl'
import type { ComputeNode, Node } from 'three/webgpu'
import { asFloat } from './tsl.view'

/**
 * THE LATTICE (ADR 0098, extracted in ADR 0101) — the GPU-driven camera-relative
 * field that both the plants and the insects are placed on.
 *
 * One ring is a W×W window of cells folded around the camera in INDEX space:
 * cell `(ix, iz)` owns one thing, everything about it is a hash of the
 * ABSOLUTE cell it stands in, and walking east does not move the field, only
 * the window over it.
 *
 * Per frame, per ring, three compute passes:
 *
 *   ARM      zero the indirect draw's `instanceCount`
 *   SCATTER  one thread per cell: is it in the ring, is it in the camera's
 *            cone, does the caller want it — and if so `atomicAdd` a slot,
 *            write the cell into a record texture
 *   CAP      clamp the count to what the record texture can hold
 *
 * and the draw is a `drawIndexedIndirect` whose count the CPU never learns.
 * The vertex shader reads its own cell back out of the record and rebuilds
 * whatever it is from there.
 *
 * ── The window follows the reach ──
 *
 * `w` used to be baked into the shader, which meant the Grass row's `reach`
 * shrank the field and not the work: every thread the widest row needs was
 * still launched, and more of them were rejected. `w` is a uniform now and the
 * dispatch is sized from it (`windowFor`, `Ring.setWindow`), so `Sparse` walks
 * 38% of the cells rather than all of them. Nothing about the FIELD changes —
 * a thing is a hash of its absolute cell index, so a narrower window is a
 * smaller view of the same meadow.
 *
 * ── Why this is a module and not a copy ──
 *
 * It was written inside `grass.view.ts` for the grass and it is not about
 * grass at all: it is about placing MANY SMALL THINGS cheaply, and the second
 * caller (the insects) needed every line of it — the same fold, the same
 * atomics, the same record, the same cone. What differs between a fern and a
 * dragonfly is the gate and the shader, which are exactly the two things a
 * caller passes in.
 *
 * The CONE is shared too, and that matters more than the compaction: it is
 * four corner rays and an `acos` on the CPU each frame, and two fields
 * computing it separately could disagree by a frame and cull each other's
 * edges differently.
 */

/** The indirect draw's five u32s — WebGPU's own `drawIndexedIndirect`
 *  arguments, `[indexCount, instanceCount, firstIndex, baseVertex,
 *  firstInstance]`. */
const DRAW_ARGS = 5
const ARG_INDEX_COUNT = 0
const ARG_INSTANCE_COUNT = 1

/**
 * THE CONE CULL — a field is drawn for ONE camera, so it may be culled to one.
 *
 * Legal only because nothing on this lattice casts a shadow: there is no
 * second pass that needs what this one throws away, and both callers assert
 * `castShadow === false` in their own tests.
 *
 * The test is a cone in the horizontal plane rather than a real frustum,
 * because the number that matters is cheap: the widest azimuth any of the
 * camera's four corner rays reaches. Corners rather than the horizontal field
 * of view, because a PITCHED camera spreads wider on the ground than its own
 * fov suggests — the cone's intersection with the ground plane is not the
 * cone.
 *
 * `CULL_MARGIN` covers what the approximation and a plant's own bend do not.
 * `CULL_KEEP` keeps everything very near the camera, where a root's azimuth is
 * unstable and the saving is nil. A camera looking straight down has no
 * meaningful azimuth at all and turns the test off rather than guessing.
 */
const CULL_MARGIN = 0.35
const CULL_KEEP = 4
/** Below this the camera's forward has no azimuth worth testing. */
const CULL_FLAT = 0.15
/** Hoisted: `for (const s of [-1, 1])` built two arrays a frame. */
const SIGNS = [-1, 1] as const

export interface Cull {
  /** The camera, for the compute — which has no `cameraPosition` of its own,
   *  and must agree with the draw to the metre or things pop at the rim. */
  readonly cam: ReturnType<typeof uniform<'vec3', THREE.Vector3>>
  readonly fwd: ReturnType<typeof uniform<'vec2', THREE.Vector2>>
  readonly cos: ReturnType<typeof uniform<'float', number>>
  /** A multiplier on every ring's out-distance — the Grass row's reach. */
  readonly reach: ReturnType<typeof uniform<'float', number>>
  /** Once per frame, before any field's computes. */
  drive(camera: THREE.PerspectiveCamera): void
}

export function makeCull(): Cull {
  const cam = uniform(new THREE.Vector3())
  const fwd = uniform(new THREE.Vector2(0, 1))
  const cos = uniform(-1)
  const reach = uniform(1)
  const f = new THREE.Vector3()
  const corner = new THREE.Vector3()
  return {
    cam,
    fwd,
    cos,
    reach,
    drive(camera): void {
      cam.value.copy(camera.position)
      camera.getWorldDirection(f)
      if (Math.hypot(f.x, f.z) < CULL_FLAT) {
        cos.value = -1
        return
      }
      fwd.value.set(f.x, f.z).normalize()
      const ty = Math.tan((camera.fov * Math.PI) / 360)
      const tx = ty * camera.aspect
      let spread = 0
      for (let a = 0; a < 2; a++) {
        for (let b = 0; b < 2; b++) {
          corner.set(SIGNS[a]! * tx, SIGNS[b]! * ty, -1).applyQuaternion(camera.quaternion)
          if (Math.hypot(corner.x, corner.z) < CULL_FLAT) {
            cos.value = -1
            return
          }
          const dot = (corner.x * fwd.value.x + corner.z * fwd.value.y) / Math.hypot(corner.x, corner.z)
          spread = Math.max(spread, Math.acos(Math.min(1, Math.max(-1, dot))))
        }
      }
      cos.value = Math.cos(Math.min(Math.PI, spread + CULL_MARGIN))
    },
  }
}

/** The hash every field jitters its cells with. ONE definition, because the
 *  compute's cheap pre-test and the shader's own rebuild have to agree about
 *  where a cell's thing stands to the float. */
export const hash2 = (p: Node<'vec2'>) => fract(p.dot(vec2(127.1, 311.7)).sin().mul(43758.5453))

/** Where a ring puts its cells, and how many it can draw. */
export interface RingShape {
  /** Cells per side of the window, metres per cell. `w × spacing` must exceed
   *  twice `out1` or the field fades against the window's square edge. */
  w: number
  spacing: number
  /** Coming up over `[in0, in1]` m from the camera, gone over `[out0, out1]`. */
  in0: number
  in1: number
  out0: number
  out1: number
  /** The record texture's size, in instances. Past this `atomicMin` clamps,
   *  which is safe and silently drops the outermost. */
  cap: [number, number]
}

/**
 * What a cell knows about itself — handed to the caller's gate in the compute
 * and carried on the `Ring` for the draw, so both rebuild the same thing.
 */
export interface RingArgs {
  /** `floor(camera / spacing)`, driven by `driveCells` so the compute and the
   *  draw index the same lattice. */
  readonly camCell: ReturnType<typeof uniform<'vec2', THREE.Vector2>>
  /** The LOCAL cell this instance owns, read back out of the record. */
  readonly lx: Node<'float'>
  readonly lz: Node<'float'>
  /** Half the window in cells, a uniform because the Grass row's reach now
   *  sizes it (`setWindow`). `camCell + local − halfW` is the ABSOLUTE cell
   *  everything is hashed from, so a narrower window is a smaller view of the
   *  same field — and the compute and the draw must agree on it to the cell. */
  readonly halfW: Node<'float'>
  /** This ring's multiplier on its out-distances. `cull.reach` itself on
   *  WebGPU; on WebGL it is pulled in further whenever the window had to be
   *  narrowed under {@link WEBGL_MAX_W}, so the fade still lands inside the
   *  window instead of against its square edge. */
  readonly reach: Node<'float'>
}

/**
 * THE WEBGL PATH (ADR 0128). WebGL2 has no atomics, no storage textures and no
 * indirect draw, so there is no compaction: the draw is every cell of the
 * window, each instance derives its OWN cell from `instanceIndex`, and the
 * caller collapses the ones that fail `inView` or its own `alive` to a point
 * (zero-area triangles — the rasteriser drops them, no fragment is shaded).
 *
 * That makes the vertex stage pay for rejected cells, so the window is capped:
 * at most `WEBGL_MAX_W²` instances per ring. A ring wider than that draws a
 * smaller window and pulls its fade in to match (`reach`).
 */
export const WEBGL_MAX_W = 150
/** Metres of window left beyond the fade's end, so the square edge never shows. */
const WEBGL_EDGE = 1

export interface Ring extends RingArgs {
  /** Metres per cell — carried so `driveCells` needs no parallel table of
   *  shapes to index in step with the rings. */
  readonly spacing: number
  /** How many instances the record can hold. */
  readonly capacity: number
  readonly arm: ComputeNode
  readonly scatter: ComputeNode
  readonly cap: ComputeNode
  /** True when this ring draws through the WebGL path: no computes to
   *  dispatch, and the caller must collapse instances that fail
   *  `inView.and(alive)`. */
  readonly webgl: boolean
  /** The ring + cone test, for the WebGL path's vertex shader. Constant true
   *  on WebGPU, where the scatter already applied it. */
  readonly inView: Node<'bool'>
  /**
   * Narrow the window to `w` cells a side: `w²` threads dispatched, `w²`
   * cells walked. Tier-time, never per frame — see `windowFor`.
   */
  setWindow(w: number): void
}

/**
 * The window a reach needs, in cells. `Sparse` (0.62) used to launch every
 * thread the widest row needs and reject more of them; sizing the window to
 * the reach finally reduces threads LAUNCHED. Always EVEN and clamped to the
 * declared `w`: an odd window shifts every absolute index by half a cell and
 * re-rolls the whole meadow on a menu click.
 */
export function windowFor(w: number, reach: number): number {
  const r = Math.max(0, Math.min(1, reach))
  return Math.max(2, Math.min(w, 2 * Math.round((w * r) / 2)))
}

/**
 * Build one ring's machinery over a geometry the caller has already made.
 *
 * `alive` is asked only for cells that already passed the ring and the cone,
 * so it may be as expensive as it likes — that is where the land map, the
 * noise fields and the density masks go, and roughly seventy per cent of
 * threads never reach it.
 */
export function makeRing(
  shape: RingShape,
  geo: THREE.InstancedBufferGeometry,
  cull: Cull,
  alive: (a: RingArgs) => Node<'bool'>,
  webgl = false,
): Ring {
  const camCell = uniform(new THREE.Vector2())
  /** The live window, in cells. `shape.w` is its widest — the value the ring
   *  was authored for at reach 1 — and `setWindow` only ever narrows it. */
  const uW = uniform(shape.w, 'int')
  const halfW = asFloat(float(uW).mul(0.5))
  if (webgl) return makeGlRing(shape, geo, cull, camCell, uW, halfW)
  const [cw, ch] = shape.cap
  const capacity = cw * ch
  const indexCount = geo.getIndex()!.count
  const rec = recordTexture(cw, ch)
  const recNode = texture(rec)

  // The indirect draw's arguments, on the GPU. `instanceCount` starts at zero
  // so a frame that has not run the compute yet draws nothing rather than
  // garbage.
  const args = new Uint32Array(DRAW_ARGS)
  args[ARG_INDEX_COUNT] = indexCount
  const indirect = new IndirectStorageBufferAttribute(args, 1)
  const ind = storage(indirect, 'uint', DRAW_ARGS).toAtomic()

  // The count is the indirect buffer's, not this — but three still wants a
  // number here, and a zero would take the object out of the render list
  // before the buffer was ever read.
  geo.instanceCount = capacity
  geo.setIndirect(indirect)

  /**
   * ARM: zero the count, one thread. The other four arguments are written once
   * into `args` above and never touched again.
   *
   * AND-WITH-ZERO RATHER THAN `atomicStore`, and that is a workaround rather
   * than a flourish: r185 emits every `AtomicFunctionNode` as an expression
   * (`let x = atomicStore(&p, 0u)`), and WGSL's `atomicStore` is the one atomic
   * builtin that returns nothing — so the shader will not compile. `atomicAnd`
   * returns the old value, compiles, and `x & 0` is `0`. Revisit when three
   * emits void atomics as statements; `grass.test.ts` pins the shape so the day
   * it changes is a failing test rather than a silent one.
   */
  const arm = Fn(() => {
    atomicAnd(ind.element(ARG_INSTANCE_COUNT), uint(0)).toStack()
  })().compute(1) as unknown as ComputeNode

  // SCATTER: one thread per cell. The two cheap tests gate everything
  // expensive, so most threads cost a length and a dot.
  const scatter = Fn(() => {
    const idx = int(instanceIndex)
    // The window is a uniform now, so the bound is one too. The dispatch is
    // already sized to it (`setWindow`); this is the guard for the tail of the
    // last workgroup, which `w²` need not fill exactly.
    If(idx.lessThan(uW.mul(uW)), () => {
      const lx = float(idx.mod(uW))
      const lz = float(idx.div(uW))
      const ix = camCell.x.add(lx).sub(halfW)
      const iz = camCell.y.add(lz).sub(halfW)
      const r1 = hash2(vec2(ix, iz))
      const r2 = hash2(vec2(ix, iz).add(vec2(7.3, 1.1)))
      const latticeXZ = vec2(ix.add(r1).mul(shape.spacing), iz.add(r2).mul(shape.spacing))
      const to = latticeXZ.sub(cull.cam.xz)
      const d = to.length()
      const inRing = d.greaterThan(shape.in0 - 1e-3).and(d.lessThan(float(shape.out1).mul(cull.reach)))
      const facing = to.div(d.max(1e-4)).dot(cull.fwd)
      const seen = facing.greaterThan(cull.cos).or(d.lessThan(CULL_KEEP))
      If(inRing.and(seen), () => {
        If(alive({ camCell, lx: asFloat(lx), lz: asFloat(lz), halfW, reach: cull.reach }), () => {
          const slot = atomicAdd(ind.element(ARG_INSTANCE_COUNT), uint(1))
          If(slot.lessThan(uint(capacity)), () => {
            const s = int(slot)
            textureStore(rec, ivec2(s.mod(cw), s.div(cw)), vec4(lx, lz, 0, 1)).toStack()
          })
        })
      })
    })
  })().compute(shape.w * shape.w) as unknown as ComputeNode

  // CAP: the atomic counted every survivor, including any past the record
  // texture's last texel. Clamp, or the draw would read slots nothing wrote.
  const cap = Fn(() => {
    atomicMin(ind.element(ARG_INSTANCE_COUNT), uint(capacity)).toStack()
  })().compute(1) as unknown as ComputeNode

  const slot = int(instanceIndex)
  const texel = recNode.load(ivec2(slot.mod(cw), slot.div(cw)))
  return {
    camCell,
    lx: asFloat(texel.r),
    lz: asFloat(texel.g),
    halfW,
    reach: cull.reach,
    webgl: false,
    inView: bool(true),
    spacing: shape.spacing,
    capacity,
    arm,
    scatter,
    cap,
    setWindow(w: number): void {
      const n = Math.max(2, Math.min(shape.w, Math.round(w)))
      if (n === uW.value) return
      uW.value = n
      // The dispatch itself. `ComputeNode.count` is read by the backend on
      // every dispatch and re-derives the workgroup count when it changes
      // (`WebGPUBackend.compute`), and three's own bounds uniform follows it —
      // so this is a live number, not a rebuild.
      scatter.count = n * n
    },
  }
}

/**
 * The WebGL ring (see {@link WEBGL_MAX_W}): every cell of the window drawn,
 * each instance its own cell, nothing dispatched. The ring + cone test is the
 * scatter's, verbatim, so a cell the WebGPU path would keep is kept here.
 */
function makeGlRing(
  shape: RingShape,
  geo: THREE.InstancedBufferGeometry,
  cull: Cull,
  camCell: RingArgs['camCell'],
  uW: ReturnType<typeof uniform<'int', number>>,
  halfW: Node<'float'>,
): Ring {
  const uScale = uniform(1)
  const reach = asFloat(cull.reach.mul(uScale))
  const idx = int(instanceIndex)
  const lx = asFloat(float(idx.mod(uW)))
  const lz = asFloat(float(idx.div(uW)))
  const ix = camCell.x.add(lx).sub(halfW)
  const iz = camCell.y.add(lz).sub(halfW)
  const r1 = hash2(vec2(ix, iz))
  const r2 = hash2(vec2(ix, iz).add(vec2(7.3, 1.1)))
  const latticeXZ = vec2(ix.add(r1).mul(shape.spacing), iz.add(r2).mul(shape.spacing))
  const to = latticeXZ.sub(cull.cam.xz)
  const d = to.length()
  const inRing = d.greaterThan(shape.in0 - 1e-3).and(d.lessThan(float(shape.out1).mul(reach)))
  const facing = to.div(d.max(1e-4)).dot(cull.fwd)
  const seen = facing.greaterThan(cull.cos).or(d.lessThan(CULL_KEEP))
  const set = (w: number): void => {
    const want = Math.max(2, Math.min(shape.w, Math.round(w)))
    const n = Math.min(want, 2 * Math.floor(WEBGL_MAX_W / 2))
    uW.value = n
    geo.instanceCount = n * n
    // `want / shape.w` is the reach the caller asked this window for. When the
    // cap bit, the fade comes in to finish WEBGL_EDGE short of the window.
    const asked = (want / shape.w) * shape.out1
    const fits = (n * shape.spacing) / 2 - WEBGL_EDGE
    uScale.value = n < want && asked > 0 ? Math.max(0.05, Math.min(1, fits / asked)) : 1
  }
  set(shape.w)
  const none = Fn(() => {})().compute(1) as unknown as ComputeNode
  return {
    camCell,
    lx,
    lz,
    halfW,
    reach,
    spacing: shape.spacing,
    capacity: WEBGL_MAX_W * WEBGL_MAX_W,
    arm: none,
    scatter: none,
    cap: none,
    webgl: true,
    inView: inRing.and(seen),
    setWindow: set,
  }
}

/** `floor(camera / spacing)` for every ring, once a frame. */
export function driveCells(rings: readonly Ring[], cam: THREE.Vector3): void {
  for (let i = 0; i < rings.length; i++) {
    const r = rings[i]!
    r.camCell.value.set(Math.floor(cam.x / r.spacing), Math.floor(cam.z / r.spacing))
  }
}

/**
 * The record a survivor leaves for the vertex shader: its LOCAL cell in the
 * window, which is all the shader needs to rebuild it — and the only thing
 * that fits a half float, since an absolute cell at the map's edge is over
 * 2048 and stops being exact. RG of an RGBA16F, loaded never sampled.
 */
function recordTexture(w: number, h: number): StorageTexture {
  const t = new StorageTexture(w, h)
  t.type = THREE.HalfFloatType
  t.format = THREE.RGBAFormat
  t.generateMipmaps = false
  // A Texture's default is to flip on upload; a storage texture is written by
  // coordinate and read by coordinate, and those must agree.
  t.flipY = false
  t.minFilter = THREE.NearestFilter
  t.magFilter = THREE.NearestFilter
  t.wrapS = THREE.ClampToEdgeWrapping
  t.wrapT = THREE.ClampToEdgeWrapping
  return t
}
