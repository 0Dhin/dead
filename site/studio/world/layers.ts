import * as THREE from 'three'
import { PREVIEW } from '../shared/palette'
import { closedShells, type Placement } from '../../../content/world/layout'
import { R_IN, sandboxField } from '../../../content/modes/sandbox'
import { populatedReach } from '../../../content/world/world'
import { HORDE_POP } from '../../../content/creatures/kit'
import { stampDistance, waterLevelAt, type TerrainRecipe, type TerrainStamp } from '../../../content/terrain/kit'

/**
 * THE OVERLAYS — everything that is true about this map and invisible.
 *
 * Every one of these facts was already computable before this tool existed,
 * and not one of them could be drawn on the same screen as another. That is
 * the gap the world tool closes: `?flowdebug` painted the nav raster in the
 * running game with a pawn in the way, `?physdebug` painted colliders, the
 * director's exclusion boxes were four numbers in a source file, and the
 * modes' spawn geometry was arithmetic in a comment.
 *
 * The flow raster and the colliders come from the framework's own
 * `FlowDebug` / `PhysDebug` — reused, not reimplemented, so what the editor
 * shows is what the game shows. What is built here is the two that had no
 * drawing at all:
 *
 *  · **the closed shells** — the boxes no body may spawn inside, now derived
 *    from the placements themselves (`content/world/layout.ts`). Drawing them
 *    is what makes the derivation checkable by eye: a box that is not around a
 *    building is a bug you can SEE, where three hand-typed copies of it were a
 *    bug nothing could see at all.
 *  · **the seed geometry** — where a mode puts bodies. Sandbox's is now every
 *    BODY, not a ring: `sandboxField` is the same pure function the mode
 *    spawns from, so what is drawn is the field rather than a picture of the
 *    arithmetic somebody believed the field used (ADR 0102). Survival still
 *    draws the ring the Director picks inside, because that is genuinely all
 *    its geometry is.
 *
 * Ink tiers throughout, and `--threat` is not used: none of these mean
 * something is WRONG, they mean something is TRUE. The one place chroma would
 * be right here is a shell box that has drifted off its building, and that is
 * a question `site/test/layout.test.ts` answers with a number rather than a
 * colour.
 */

/** Metres above the ground the flat overlays are drawn at, so they win the
 *  depth test against the 512 m slab without z-fighting it. */
const LIFT = 0.03

/** Segments in a drawn circle. 96 is smooth at a 60 m radius on a 4K panel
 *  and costs nothing — these are line loops, not geometry. */
const CIRCLE_SEGMENTS = 96

/**
 * NOTHING IN THIS FILE RE-TYPES A NUMBER THE SIM OWNS.
 *
 * `R_IN` and `sandboxField` are imported from `sandbox.ts`, the reach from
 * `world.ts` and the Director's band from `creatures/kit.ts` — each had to be
 * exported to make that possible, which is a deliberate call and the same one
 * `CURATED_COUNT` already carries in that file: a dev tool that re-typed the
 * radius would be drawing a picture of a NUMBER rather than of the field, and
 * it would go on drawing it after the tuning moved.
 *
 * Drawing the CALL rather than the constants is the stronger form of the same
 * rule, and it is what caught this file out: the annulus it drew was correct
 * arithmetic for a field that no longer existed.
 *
 * That is the whole thesis of the change this tool arrived with. Copying the
 * warehouse's box into three files is what made moving a building unsafe; a
 * fourth copy here, in the thing built to make it safe, would be worse than
 * the ones it replaced.
 */

export interface Layers {
  readonly group: THREE.Group
  /** Rebuild the shell boxes from a (possibly edited) working layout. Cheap —
   *  called on every commit, and there are two of them. */
  shells(layout: readonly Placement[]): void
  showShells: boolean
  showSeed: boolean
  /** Which mode's seed geometry to draw. */
  seedMode: 'survival' | 'sandbox'
  /** Body count — sandbox places exactly this many, so it changes the picture. */
  seedCount: number
  /**
   * The terrain's stamps (ADR 0094): each one's edge on the ground, and its
   * skirt a tier fainter; the selected one at full ink. `heightAt` is the
   * WORKING recipe's own sampler, so an outline hugs the ground it makes.
   */
  stamps(recipe: TerrainRecipe, selected: number, heightAt: (x: number, z: number) => number): void
  showStamps: boolean
  dispose(): void
}

const lineMat = (color: number): THREE.LineBasicMaterial =>
  new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 })

/** A closed polyline. `THREE.Line` with the first point repeated: the WebGPU
 *  renderer refuses `LineLoop` outright ("not supported"), which the seed
 *  rings never showed because they default off. */
function loop(pts: THREE.Vector3[], color: number): THREE.Line {
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints([...pts, pts[0]!]), lineMat(color))
}

/** A horizontal ring at y = LIFT. */
function circle(radius: number, color: number): THREE.Line {
  const pts: THREE.Vector3[] = []
  for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
    const a = (i / CIRCLE_SEGMENTS) * Math.PI * 2
    pts.push(new THREE.Vector3(Math.cos(a) * radius, LIFT, Math.sin(a) * radius))
  }
  return loop(pts, color)
}

/**
 * An open-topped box: the four verticals and the ground rectangle.
 *
 * Not a full wireframe cube. A closed shell's exclusion is a GROUND rule — it
 * is about x and z, and its height is whatever the building is — so drawing a
 * lid invents a ceiling the rule does not have, and at a plan angle the lid is
 * the only part you see.
 */
function shellBox(x0: number, x1: number, z0: number, z1: number, h: number): THREE.LineSegments {
  const corners: Array<[number, number]> = [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ]
  const pts: number[] = []
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i]!
    const [bx, bz] = corners[(i + 1) % 4]!
    // the ground rectangle
    pts.push(ax, LIFT, az, bx, LIFT, bz)
    // …and a post at each corner, so the box reads as a volume from a low
    // angle without becoming a cage from a high one.
    pts.push(ax, LIFT, az, ax, h, az)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  return new THREE.LineSegments(geo, lineMat(PREVIEW.secondary))
}

/**
 * A cross on the ground per body, sized by how much trouble it is: plain
 * shamblers smallest, runners a size up, the two that soak a magazine biggest.
 *
 * NOT `THREE.Points`, which was the obvious spelling and drew nothing you
 * could see: WebGPU's `point-list` topology has no point size, so a
 * `PointsMaterial` renders as one pixel per body whatever `size` says. The
 * same class of surprise as the `LineLoop` refusal this file already carries.
 * `LineSegments` is what the shell boxes are drawn with and is proven here.
 *
 * Arms in METRES, so a cross is a body's own footprint up close and still
 * ~6 px across at a 450 m plan view — which is the read this overlay is for.
 */
function bodyCrosses(xs: number[], color: number, arm: number): THREE.LineSegments {
  const pts: number[] = []
  for (let i = 0; i < xs.length; i += 3) {
    const x = xs[i]!
    const y = xs[i + 1]!
    const z = xs[i + 2]!
    pts.push(x - arm, y, z, x + arm, y, z, x, y, z - arm, x, y, z + arm)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  return new THREE.LineSegments(geo, lineMat(color))
}

/** Half-widths in metres, by how hard the thing is to kill. */
const BODY_ARM = { common: 0.9, runner: 1.3, elite: 2.4 }

/** How tall a drawn shell box stands. Not measured from the building — the
 *  rule has no height — just tall enough to read as a volume. */
const SHELL_H = 6

/** m above the ground a stamp outline is drawn — clear of the terrain's
 *  triangles on a slope, low enough to read as ON it. */
const STAMP_LIFT = 0.12

/** A stamp's edge (`grow` = 0) or its skirt (`grow` = skirt), as points on
 *  the ground. A box's skirt is the rounded box the SDF fades over. */
function stampRing(s: TerrainStamp, grow: number, heightAt: (x: number, z: number) => number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = []
  const N = CIRCLE_SEGMENTS
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2
    const c = Math.cos(a)
    const sn = Math.sin(a)
    let x: number
    let z: number
    if (s.kind === 'pool' && (s.wobble ?? 0) > 0) {
      // A wobbled pool's edge is where its warped distance field crosses
      // `grow`: found by bisection along the ray, between the centre and the
      // bounding radius, so the outline is the shore the ground was dug to.
      const bound = (s.shape === 'disc' ? (s.r ?? 0) : Math.max(s.hx ?? 0, s.hz ?? 0)) * (1 + (s.wobble ?? 0)) + grow + 2
      let lo = 0
      let hi = bound
      for (let k = 0; k < 18; k++) {
        const mid = (lo + hi) / 2
        if (stampDistance(s, s.x + c * mid, s.z + sn * mid) < grow) lo = mid
        else hi = mid
      }
      x = s.x + c * lo
      z = s.z + sn * lo
    } else if (s.shape === 'disc') {
      const r = (s.r ?? 0) + grow
      x = s.x + c * r
      z = s.z + sn * r
    } else {
      // The rounded box: the box's own edge pushed out by `grow` along the
      // nearest-point normal — a square with quarter-circle corners.
      const hx = s.hx ?? 0
      const hz = s.hz ?? 0
      const px = c * (hx + grow)
      const pz = sn * (hz + grow)
      const qx = Math.min(Math.max(px, -hx), hx)
      const qz = Math.min(Math.max(pz, -hz), hz)
      let dx = px - qx
      let dz = pz - qz
      const len = Math.sqrt(dx * dx + dz * dz)
      if (len > 1e-6 && grow > 0) {
        dx = (dx / len) * grow
        dz = (dz / len) * grow
      } else {
        dx = 0
        dz = 0
      }
      x = s.x + qx + dx
      z = s.z + qz + dz
    }
    pts.push(new THREE.Vector3(x, heightAt(x, z) + STAMP_LIFT, z))
  }
  return pts
}

export function layers(): Layers {
  const group = new THREE.Group()
  const shellGroup = new THREE.Group()
  const seedGroup = new THREE.Group()
  const stampGroup = new THREE.Group()
  group.add(shellGroup, seedGroup, stampGroup)
  let showStamps = true

  let showShells = true
  let showSeed = false
  let mode: 'survival' | 'sandbox' = 'survival'
  let count = 100
  /** The last layout drawn, so toggling the layer redraws it rather than
   *  requiring the caller to hand it over again. `showSeed` already rebuilt
   *  from its own setter; `showShells` did not, so flipping it left the caller
   *  obliged to call `shells()` too — an API where setting a property is only
   *  half of setting it. */
  let lastLayout: readonly Placement[] = []
  /** The working terrain, captured on every `stamps()` commit — the sandbox
   *  field is a function of the ground, so the overlay cannot draw it without
   *  one. Null until the first commit, which is also the first frame. */
  let lastRecipe: TerrainRecipe | null = null
  let lastHeightAt: (x: number, z: number) => number = () => 0

  const clear = (g: THREE.Group): void => {
    for (const child of [...g.children]) {
      g.remove(child)
      const any = child as THREE.Line
      any.geometry?.dispose()
      ;(any.material as THREE.Material | undefined)?.dispose()
    }
  }

  const rebuildSeed = (): void => {
    clear(seedGroup)
    if (!showSeed) return
    if (mode === 'sandbox') {
      // EVERY BODY THE MODE WOULD PLACE, from the mode's own function. It
      // needs what the mode is handed — the shells, the ground and the reach —
      // and gets them from the WORKING recipe and the WORKING layout, so
      // dragging a building or moving a stamp re-scatters the field under the
      // cursor. That is the whole reason to draw it here rather than compute a
      // radius: this field has opinions about the terrain, and until now the
      // only way to see one was to boot the game.
      seedGroup.add(circle(R_IN, PREVIEW.tertiary))
      if (lastRecipe === null) return
      const reach = populatedReach(lastRecipe)
      seedGroup.add(circle(reach, PREVIEW.tertiary))
      const heightAt = lastHeightAt
      const common: number[] = []
      const runner: number[] = []
      const elite: number[] = []
      const recipe = lastRecipe
      for (const b of sandboxField(count, closedShells(lastLayout), heightAt, reach, (x, z) => waterLevelAt(recipe, x, z))) {
        const into = b.def === 'zombie' ? common : b.def === 'zombie-tiny' ? runner : elite
        into.push(b.x, heightAt(b.x, b.z) + LIFT, b.z)
      }
      // Ink tiers, not chroma — a tank is not WRONG, it is just harder, and
      // the header's rule about `--threat` holds. Size carries the emphasis
      // and the tier keeps three kinds legible at once.
      if (common.length > 0) seedGroup.add(bodyCrosses(common, PREVIEW.tertiary, BODY_ARM.common))
      if (runner.length > 0) seedGroup.add(bodyCrosses(runner, PREVIEW.secondary, BODY_ARM.runner))
      if (elite.length > 0) seedGroup.add(bodyCrosses(elite, PREVIEW.primary, BODY_ARM.elite))
    } else {
      // Survival places nothing at boot: every body arrives from the
      // Director's wave queue, inside a band around a PLAYER. With no pawn on
      // the bench the band is drawn about the origin, which is where the
      // spawn circle is — an approximation, and the readout says so.
      seedGroup.add(circle(HORDE_POP.spawnMin, PREVIEW.tertiary))
      seedGroup.add(circle(HORDE_POP.spawnMax, PREVIEW.secondary))
    }
  }

  const api: Layers = {
    group,
    shells(layout) {
      lastLayout = layout
      clear(shellGroup)
      if (!showShells) return
      // Through `closedShells`, which is the ONE place `pos + offset` is
      // computed — the whole point of the table. The comment here used to
      // claim that while the loop below it did the arithmetic itself, which
      // would have made this overlay a fourth copy of the fact it was built to
      // make visible. The WORKING layout is passed in, so the boxes follow an
      // unsaved drag: the moment a reader most needs to see them.
      for (const [x0, x1, z0, z1] of closedShells(layout)) {
        shellGroup.add(shellBox(x0, x1, z0, z1, SHELL_H))
      }
    },
    get showShells() {
      return showShells
    },
    set showShells(v: boolean) {
      showShells = v
      api.shells(lastLayout)
    },
    get showSeed() {
      return showSeed
    },
    set showSeed(v: boolean) {
      showSeed = v
      rebuildSeed()
    },
    get seedMode() {
      return mode
    },
    set seedMode(v) {
      mode = v
      rebuildSeed()
    },
    get seedCount() {
      return count
    },
    set seedCount(v: number) {
      count = v
      rebuildSeed()
    },
    stamps(recipe, selected, heightAt) {
      // The seed field reads both of these, and a terrain edit moves it — so
      // capture first and redraw it, whether or not the stamps themselves are
      // being shown.
      const moved = recipe !== lastRecipe
      lastRecipe = recipe
      lastHeightAt = heightAt
      if (moved || showSeed) rebuildSeed()
      clear(stampGroup)
      if (!showStamps) return
      for (const [i, s] of recipe.stamps.entries()) {
        const ink = i === selected ? PREVIEW.primary : PREVIEW.secondary
        stampGroup.add(loop(stampRing(s, 0, heightAt), ink))
        if (s.skirt > 0) stampGroup.add(loop(stampRing(s, s.skirt, heightAt), PREVIEW.tertiary))
      }
    },
    get showStamps() {
      return showStamps
    },
    set showStamps(v: boolean) {
      showStamps = v
      if (!v) clear(stampGroup)
    },
    dispose() {
      clear(shellGroup)
      clear(seedGroup)
      clear(stampGroup)
      group.removeFromParent()
    },
  }
  return api
}
