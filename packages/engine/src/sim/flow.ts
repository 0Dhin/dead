import type { Q4, V3 } from '../math'
import { qRotate } from '../math'
import { geomHalfExtents, heightfieldAt, type PrimGeom } from '../entity/def'

/**
 * THE FLOW FIELD (docs/horde.md phase 4, ADR 0013) — one shared "which way to
 * the players" answer, derived at runtime from the world's own static
 * colliders, so a crowd can route around buildings on ground nobody
 * hand-annotated. The proc-gen enabler: there is no baked navmesh anywhere,
 * only geometry, and the raster rebuilds from whatever geometry exists.
 *
 * Three layers, all integer, all deterministic (D1-D7: no trig, no rng, no
 * clock; iteration in fixed array order):
 *
 *  · **the raster** — a sparse grid of 1 m cells in 16×16 sectors. A cell is
 *    BLOCKED if a fixed, non-sensor collider's projected footprint covers it
 *    across the walker's height band (0.35-2.0 m: a kerb does not block, a
 *    wall does, and the ground itself — whose top is AT the band's floor —
 *    does not). Rebuilt lazily when the entity set changes.
 *  · **the field** — multi-goal breadth-first distances from the goal cells,
 *    expanded under a hard CELLS-PER-TICK budget so a rebuild can never
 *    spike a tick, double-buffered so readers keep a complete (slightly
 *    stale) field while the next one grows.
 *  · **the read** — `dirAt(x, z)`: the 8-neighbour descent direction, or
 *    null off-field. One array lookup per asking creature per think.
 *
 * SCALE NOTE, recorded for the proc-gen future: this is Emerson's flow-field
 * -tiles design with the portal graph left out, which is the right cut while
 * a world is a few hundred metres across (the whole field is ~60k cells and
 * a full rebuild spreads over ~10 ticks at the default budget). A world of
 * kilometres wants the portal layer on top — sectors already exist here as
 * the storage unit precisely so that layer has something to grow from.
 *
 * GROUND HEIGHT (ADR 0094): the raster stopped being planar when the world
 * did. A heightfield among the obstacles is the GROUND rather than a wall:
 * every cell samples it once at creation (its centre height, kept per
 * sector), a cell steeper than `FLOW_MAX_GRADE` across any edge is blocked
 * — a shambler writes horizontal velocity and cannot climb a scarp — and a
 * prim's walker band is measured from the cell's own ground rather than
 * from y = 0, so a boulder on a hill still blocks. With no heightfield every
 * height is 0 and the raster is byte-identical to the planar one.
 */

export const FLOW_CELL = 1 // m — a walker is ~0.64 m wide; 1 m resolves doorways
export const FLOW_SECTOR = 16 // cells per sector side
/** Walker height band, relative to the walkable plane: what must be CLEAR
 *  for a cell to be walkable. Floor above kerbs/thresholds, ceiling under
 *  what a shambler could never duck. */
export const FLOW_Y_MIN = 0.35
export const FLOW_Y_MAX = 2.0
/** m — cells further than this from every goal are not expanded. Bounds the
 *  field's memory and work to the band the horde actually lives in. */
export const FLOW_RANGE = 150
/** Field cells expanded per tick — the spike-proofing. 6000 finishes a full
 *  ~60k-cell rebuild in ~10 ticks (166 ms), far faster than anything the
 *  field steers can walk, at a measured cost well under a millisecond. */
export const FLOW_BUDGET = 6000
/** Ticks between rebuild kicks. Goals are players; 30 ticks of staleness is
 *  half a second of player movement, invisible under a 150 m field. */
export const FLOW_PERIOD = 30
/** Rise per metre across a cell edge above which the cell is not walkable.
 *  0.7 is ~35°: a capsule driven by a horizontal velocity write climbs that
 *  (the slope's normal still has more up than sideways in it) and stalls
 *  visibly past 40°. The terrain recipe keeps the horde's approach band
 *  well under this; the gate is for the rim and for whatever a stamp makes. */
export const FLOW_MAX_GRADE = 0.7
/**
 * m of water over a cell's ground above which a walker will not go (ADR
 * 0105). Chest-deep on the canonical body: a horde wades the shallows and
 * routes AROUND a pool's middle, which is what makes a pool a moat rather than
 * a puddle. The pawn's own swim threshold sits near it on purpose — a body
 * that can still touch bottom is a body the field may send there.
 */
export const FLOW_MAX_WADE = 1.2

const UNREACHED = 0xffff

interface Sector {
  blocked: Uint8Array // 1 = a static collider fills the walker band here, or the ground is too steep
  height: Float32Array // the ground under each cell's centre (0 on a planar world)
  dist: Uint16Array // current field (read side)
  next: Uint16Array // field under construction (write side)
}

type Heightfield = Extract<PrimGeom, { kind: 'heightfield' }>

const skey = (sx: number, sz: number): number => (sx << 16) ^ (sz & 0xffff)

/** One static collider's contribution to the raster: its footprint cells. */
export interface FlowObstacle {
  pos: V3
  rot: Q4
  geom: PrimGeom
  /** A liquid volume (ADR 0105): not a wall but a depth — it blocks a cell
   *  only where its top stands more than `FLOW_MAX_WADE` over the ground. */
  liquid?: boolean
}

export class FlowField {
  private sectors = new Map<number, Sector>()
  /** Reused BFS frontier (cell coords, x/z interleaved) — grows, never shrinks. */
  private frontier: Int32Array = new Int32Array(4096)
  private frontierLen = 0
  private frontierHead = 0
  private building = false
  private rasterRev = -1
  private goals: Array<[number, number]> = []
  private sinceKick = 0
  /** The world's ground, if it has one — the first heightfield among the
   *  obstacles, in world space. */
  private ground: { pos: V3; geom: Heightfield } | null = null

  private sector(sx: number, sz: number, make: boolean): Sector | undefined {
    const k = skey(sx, sz)
    let s = this.sectors.get(k)
    if (!s && make) {
      const n = FLOW_SECTOR * FLOW_SECTOR
      s = {
        blocked: new Uint8Array(n),
        height: new Float32Array(n),
        dist: new Uint16Array(n).fill(UNREACHED),
        next: new Uint16Array(n).fill(UNREACHED),
      }
      this.fillGround(s, sx, sz)
      this.sectors.set(k, s)
    }
    return s
  }

  /** The ground's height at a world (x, z); 0 with no heightfield. */
  private groundY(x: number, z: number): number {
    const g = this.ground
    if (!g) return 0
    return g.pos[1] + heightfieldAt(g.geom, x - g.pos[0], z - g.pos[2])
  }

  /** Sample the ground into a sector: centre heights, and the slope gate.
   *  Runs at creation and on every re-raster, so a sector that existed before
   *  the ground arrived catches up. */
  private fillGround(s: Sector, sx: number, sz: number): void {
    for (let lz = 0; lz < FLOW_SECTOR; lz++) {
      for (let lx = 0; lx < FLOW_SECTOR; lx++) {
        const i = lz * FLOW_SECTOR + lx
        const x0 = (sx * FLOW_SECTOR + lx) * FLOW_CELL
        const z0 = (sz * FLOW_SECTOR + lz) * FLOW_CELL
        s.height[i] = this.groundY(x0 + FLOW_CELL / 2, z0 + FLOW_CELL / 2)
        if (!this.ground) continue
        const h00 = this.groundY(x0, z0)
        const h10 = this.groundY(x0 + FLOW_CELL, z0)
        const h01 = this.groundY(x0, z0 + FLOW_CELL)
        const h11 = this.groundY(x0 + FLOW_CELL, z0 + FLOW_CELL)
        const limit = FLOW_MAX_GRADE * FLOW_CELL
        if (
          Math.abs(h10 - h00) > limit ||
          Math.abs(h01 - h00) > limit ||
          Math.abs(h11 - h10) > limit ||
          Math.abs(h11 - h01) > limit
        ) {
          s.blocked[i] = 1
        }
      }
    }
  }


  private cellIndex(cx: number, cz: number): { s: Sector | undefined; i: number; sx: number; sz: number } {
    const sx = Math.floor(cx / FLOW_SECTOR)
    const sz = Math.floor(cz / FLOW_SECTOR)
    const lx = cx - sx * FLOW_SECTOR
    const lz = cz - sz * FLOW_SECTOR
    return { s: this.sector(sx, sz, false), i: lz * FLOW_SECTOR + lx, sx, sz }
  }

  /**
   * Re-rasterize from the world's static colliders. Called by the world when
   * the entity set changed (the same revision the def index keys on) — a
   * building spawned or demolished re-stamps its own cells and nothing else
   * would need to, but a full re-raster at entity-change frequency is cheap
   * (structural ops are rare) and immune to partial-update bugs.
   */
  raster(obstacles: Iterable<FlowObstacle>, rev: number): void {
    if (rev === this.rasterRev) return
    this.rasterRev = rev
    // The ground first, so every stamp below measures its band from it.
    this.ground = null
    for (const ob of obstacles) {
      if (ob.geom.kind === 'heightfield') {
        this.ground = { pos: ob.pos, geom: ob.geom }
        break
      }
    }
    for (const [k, s] of this.sectors) {
      s.blocked.fill(0)
      this.fillGround(s, k >> 16, (k & 0xffff) >= 0x8000 ? (k & 0xffff) - 0x10000 : k & 0xffff)
    }
    for (const ob of obstacles) {
      if (ob.geom.kind === 'heightfield') continue // the ground is what is walked ON
      if (ob.liquid) {
        this.rasterLiquid(ob)
        continue
      }
      // Project the prim's 8 corners to XZ (exact for any yaw, conservative
      // for arbitrary tilt) and take the world-Y span from the same corners,
      // so a tilted wall still blocks and the ground slab — whose TOP is at
      // the band's floor — still does not.
      const he = geomHalfExtents(ob.geom)
      let minX = Infinity
      let maxX = -Infinity
      let minZ = Infinity
      let maxZ = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      for (let c = 0; c < 8; c++) {
        const corner: V3 = [
          (c & 1 ? 1 : -1) * he[0],
          (c & 2 ? 1 : -1) * he[1],
          (c & 4 ? 1 : -1) * he[2],
        ]
        const w = qRotate(ob.rot, corner)
        const x = ob.pos[0] + w[0]
        const y = ob.pos[1] + w[1]
        const z = ob.pos[2] + w[2]
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
        if (z < minZ) minZ = z
        if (z > maxZ) maxZ = z
      }
      const cx0 = Math.floor(minX / FLOW_CELL)
      const cx1 = Math.floor(maxX / FLOW_CELL)
      const cz0 = Math.floor(minZ / FLOW_CELL)
      const cz1 = Math.floor(maxZ / FLOW_CELL)
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const sx = Math.floor(cx / FLOW_SECTOR)
          const sz = Math.floor(cz / FLOW_SECTOR)
          const s = this.sector(sx, sz, true)!
          const i = (cz - sz * FLOW_SECTOR) * FLOW_SECTOR + (cx - sx * FLOW_SECTOR)
          // The walker band, measured from THIS cell's ground.
          const gy = s.height[i]!
          if (maxY < gy + FLOW_Y_MIN || minY > gy + FLOW_Y_MAX) continue
          s.blocked[i] = 1
        }
      }
    }
    // Geometry changed under the field — start over from the goals.
    this.kick()
  }

  /**
   * A liquid volume's cells: those inside its footprint (a box's rectangle or
   * a cylinder's disc, axis-aligned — `PartDef.liquid`) whose ground lies
   * more than `FLOW_MAX_WADE` under its top. Shallows stay open, so a walker
   * still splashes through the edge of a pool on the way to you.
   */
  private rasterLiquid(ob: FlowObstacle): void {
    const he = geomHalfExtents(ob.geom)
    const round = ob.geom.kind === 'cylinder' || ob.geom.kind === 'sphere'
    const top = ob.pos[1] + he[1]
    const cx0 = Math.floor((ob.pos[0] - he[0]) / FLOW_CELL)
    const cx1 = Math.floor((ob.pos[0] + he[0]) / FLOW_CELL)
    const cz0 = Math.floor((ob.pos[2] - he[2]) / FLOW_CELL)
    const cz1 = Math.floor((ob.pos[2] + he[2]) / FLOW_CELL)
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        if (round) {
          const dx = (cx + 0.5) * FLOW_CELL - ob.pos[0]
          const dz = (cz + 0.5) * FLOW_CELL - ob.pos[2]
          if (dx * dx + dz * dz > he[0] * he[0]) continue
        }
        const sx = Math.floor(cx / FLOW_SECTOR)
        const sz = Math.floor(cz / FLOW_SECTOR)
        const s = this.sector(sx, sz, true)!
        const i = (cz - sz * FLOW_SECTOR) * FLOW_SECTOR + (cx - sx * FLOW_SECTOR)
        if (top - s.height[i]! > FLOW_MAX_WADE) s.blocked[i] = 1
      }
    }
  }

  setGoals(goals: ReadonlyArray<V3>): void {
    this.goals = goals.map((g) => [Math.floor(g[0] / FLOW_CELL), Math.floor(g[2] / FLOW_CELL)])
  }

  /** Begin a fresh expansion into the write buffer. */
  private kick(): void {
    if (this.goals.length === 0) return
    for (const s of this.sectors.values()) s.next.fill(UNREACHED)
    this.frontierLen = 0
    this.frontierHead = 0
    for (const [cx, cz] of this.goals) {
      const sx = Math.floor(cx / FLOW_SECTOR)
      const sz = Math.floor(cz / FLOW_SECTOR)
      const s = this.sector(sx, sz, true)!
      const i = (cz - sz * FLOW_SECTOR) * FLOW_SECTOR + (cx - sx * FLOW_SECTOR)
      if (s.blocked[i]) continue
      if (s.next[i] === 0) continue // duplicate goal cell
      s.next[i] = 0
      this.push(cx, cz)
    }
    this.building = true
  }

  private push(cx: number, cz: number): void {
    if (this.frontierLen + 2 > this.frontier.length) {
      const bigger = new Int32Array(this.frontier.length * 2)
      bigger.set(this.frontier)
      this.frontier = bigger
    }
    this.frontier[this.frontierLen++] = cx
    this.frontier[this.frontierLen++] = cz
  }

  /**
   * One tick of work: kick a rebuild on the period, then expand at most
   * FLOW_BUDGET cells. When the frontier drains, the finished field SWAPS in
   * atomically — readers never see a half-built one.
   */
  tick(): void {
    if (this.goals.length > 0 && !this.building && ++this.sinceKick >= FLOW_PERIOD) {
      this.sinceKick = 0
      this.kick()
    }
    if (!this.building) return
    const range = Math.floor(FLOW_RANGE / FLOW_CELL)
    let spent = 0
    while (this.frontierHead < this.frontierLen && spent < FLOW_BUDGET) {
      const cx = this.frontier[this.frontierHead++]!
      const cz = this.frontier[this.frontierHead++]!
      const here = this.cellIndex(cx, cz)
      const d = here.s!.next[here.i]!
      if (d >= range) continue
      // 4-neighbour expansion in a FIXED order — replicas must grow the field
      // identically, and the order is part of the field's value.
      for (let n = 0; n < 4; n++) {
        const nx = cx + (n === 0 ? 1 : n === 1 ? -1 : 0)
        const nz = cz + (n === 2 ? 1 : n === 3 ? -1 : 0)
        const sx = Math.floor(nx / FLOW_SECTOR)
        const sz = Math.floor(nz / FLOW_SECTOR)
        const s = this.sector(sx, sz, true)!
        const i = (nz - sz * FLOW_SECTOR) * FLOW_SECTOR + (nx - sx * FLOW_SECTOR)
        if (s.blocked[i] || s.next[i] !== UNREACHED) continue
        s.next[i] = d + 1
        this.push(nx, nz)
        spent++
      }
    }
    if (this.frontierHead >= this.frontierLen) {
      // Done: swap read/write. The old read buffer becomes the next scratch.
      for (const s of this.sectors.values()) {
        const t = s.dist
        s.dist = s.next
        s.next = t
      }
      this.building = false
      this.frontierLen = 0
      this.frontierHead = 0
    }
  }

  private distAt(cx: number, cz: number): number {
    const { s, i } = this.cellIndex(cx, cz)
    if (!s) return UNREACHED
    return s.dist[i]!
  }

  /**
   * The descent direction at a position — normalized XZ toward the best of
   * the 8 neighbours — or null where the field has no answer (off-field,
   * unreachable, or not built yet). Callers fall back to their own line.
   */
  dirAt(x: number, z: number): [number, number] | null {
    const cx = Math.floor(x / FLOW_CELL)
    const cz = Math.floor(z / FLOW_CELL)
    const here = this.distAt(cx, cz)
    if (here === UNREACHED) return null
    let best = here
    let bx = 0
    let bz = 0
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue
        // A diagonal is only usable if both cardinal cells beside it are
        // open, or the "shortcut" cuts a wall corner the capsule cannot.
        if (dx !== 0 && dz !== 0) {
          const a = this.cellIndex(cx + dx, cz)
          const b = this.cellIndex(cx, cz + dz)
          if (!a.s || a.s.blocked[a.i] || !b.s || b.s.blocked[b.i]) continue
        }
        const d = this.distAt(cx + dx, cz + dz)
        if (d < best) {
          best = d
          bx = dx
          bz = dz
        }
      }
    }
    if (best >= here) return null // at (or as good as) the goal already
    const len = Math.sqrt(bx * bx + bz * bz)
    return [bx / len, bz / len]
  }

  /** True if a walker at this position has a route to some goal. */
  reachable(x: number, z: number): boolean {
    return this.distAt(Math.floor(x / FLOW_CELL), Math.floor(z / FLOW_CELL)) !== UNREACHED
  }
}
