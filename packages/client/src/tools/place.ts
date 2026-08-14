import * as THREE from 'three'
import { qAxisAngle, resolveFactory, type EntityDef, type PartDef, type SimWorld, type SpawnParams, type V3 } from '@schizo/engine'
import type { Views } from '../def'
import { entityBounds } from '../render/pools'
import type { Tool, ToolActions } from './tool'

export interface PaletteItem {
  def: string
  label: string
  /** Ghost footprint (w,h,d) and vertical offset of the entity origin. */
  size: V3
  lift: number
  params?: SpawnParams
  /** Paint jobs (colors arrays) the T key cycles; spawn params carry the pick. */
  variants?: number[][]
}

/** The palette is DERIVED from the registries: every def whose VIEW opts in
 *  via `paletteHints` becomes a placeable item, its ghost footprint
 *  auto-computed from the SIM parts unless the hints override it (the
 *  sim/view join, by name — schizo ADR 0001). Adding/removing a placeable item
 *  is thus a content-only change — nothing lists items by hand. */
export const buildPalette = (defs: Record<string, EntityDef>, views: Views): PaletteItem[] => {
  const out: PaletteItem[] = []
  for (const [name, def] of Object.entries(defs)) {
    const h = views[name]?.paletteHints
    if (!h) continue
    const b = entityBounds(resolveFactory(def.parts, h.params ?? {}))
    out.push({ def: name, label: h.label ?? name, size: h.size ?? b.size, lift: h.lift ?? b.lift, params: h.params, variants: h.variants })
  }
  return out
}

const SNAP = 0.25

/**
 * Place tool: wheel cycles the registry-derived palette, R rotates the ghost
 * 45°, T cycles paint variants, LMB spawns at the surface-snapped ghost.
 */
export class PlaceTool implements Tool {
  readonly id = 'place'
  readonly label = 'place'

  private palette: PaletteItem[]
  private paletteIdx = 0
  private variantIdx = 0
  private placeYaw = 0
  private ghost: THREE.Mesh

  constructor(scene: THREE.Scene, defs: Record<string, EntityDef>, views: Views) {
    this.palette = buildPalette(defs, views)
    this.ghost = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0x7dff9a, transparent: true, opacity: 0.3, depthWrite: false }),
    )
    this.ghost.visible = false
    scene.add(this.ghost)
  }

  /** Add a runtime (prefab op) def to the palette — defs that arrive on the
   *  op lane are placeable everywhere even though no stock tool creates them. */
  addPrefab(name: string, parts: Record<string, PartDef>): void {
    if (this.palette.some((p) => p.def === name)) return
    const { size, lift } = entityBounds(parts)
    this.palette.push({ def: name, label: name, size, lift })
  }

  status(): string | null {
    if (this.palette.length === 0) return 'palette empty — no view opts in via paletteHints'
    return `${this.palette[this.paletteIdx].label} (wheel: cycle · R: rotate · LMB: place)`
  }

  onDeselect(): void {
    this.ghost.visible = false
  }

  onKey(code: string): boolean {
    if (code === 'KeyR') {
      this.placeYaw = (this.placeYaw + Math.PI / 4) % (Math.PI * 2)
      return true
    }
    // T cycles the selected item's paint variants (no-op for plain items).
    if (code === 'KeyT') {
      const v = this.palette[this.paletteIdx]?.variants
      if (v && v.length > 0) this.variantIdx = (this.variantIdx + 1) % v.length
      return true
    }
    return false
  }

  onWheel(dir: number): boolean {
    if (this.palette.length === 0) return false
    this.paletteIdx = (this.paletteIdx + dir + this.palette.length) % this.palette.length
    this.variantIdx = 0 // paint picks are per-item
    return true
  }

  private snapPos(hitPoint: V3, normal: V3, item: PaletteItem): V3 {
    // Push away from the surface by the item's extent along the dominant
    // normal axis (lift = entity origin height above its lowest point).
    const s =
      Math.abs(normal[0]) * (item.size[0] / 2) +
      Math.abs(normal[1]) * item.lift +
      Math.abs(normal[2]) * (item.size[2] / 2)
    const p: V3 = [
      hitPoint[0] + normal[0] * s,
      hitPoint[1] + normal[1] * s,
      hitPoint[2] + normal[2] * s,
    ]
    // Grid-snap horizontally; vertical position comes from the surface.
    return [Math.round(p[0] / SNAP) * SNAP, p[1], Math.round(p[2] / SNAP) * SNAP]
  }

  frame(world: SimWorld, origin: V3, dir: V3, playerId: number): void {
    const item = this.palette[this.paletteIdx]
    if (!item) {
      this.ghost.visible = false
      return
    }
    const hit = world.raycast(origin, dir, 40, playerId)
    if (!hit) {
      this.ghost.visible = false
      return
    }
    const pos = this.snapPos(hit.point, hit.normal, item)
    this.ghost.visible = true
    this.ghost.position.set(pos[0], pos[1], pos[2])
    this.ghost.scale.set(item.size[0], item.size[1], item.size[2])
    this.ghost.setRotationFromAxisAngle(new THREE.Vector3(0, 1, 0), this.placeYaw)
    // Ghost tints to the picked paint job (last slot = the body color by
    // convention); plain items keep the neutral place-green.
    const variant = item.variants?.[this.variantIdx]
    ;(this.ghost.material as THREE.MeshBasicMaterial).color.setHex(
      variant ? variant[variant.length - 1] : 0x7dff9a,
    )
  }

  onClick(world: SimWorld, origin: V3, dir: V3, playerId: number, actions: ToolActions): void {
    const item = this.palette[this.paletteIdx]
    if (!item) return
    const hit = world.raycast(origin, dir, 40, playerId)
    if (!hit) return
    const variant = item.variants?.[this.variantIdx]
    const params = variant ? { ...item.params, colors: variant } : item.params
    actions.spawn(item.def, this.snapPos(hit.point, hit.normal, item), qAxisAngle([0, 1, 0], this.placeYaw), params)
  }

  dispose(): void {
    this.ghost.removeFromParent()
    this.ghost.geometry.dispose()
    ;(this.ghost.material as THREE.Material).dispose()
  }
}
