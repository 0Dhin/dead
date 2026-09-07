import * as THREE from 'three'
import { geomHalfExtents, type PrimGeom, type SimWorld } from '@schizo/engine'
import { sampleBodyPose } from './pools'

/**
 * ?physdebug — a cyan wireframe over every live body, drawn at the SAME
 * interpolated pose (`sampleBodyPose`) and scale the instanced pools draw,
 * so "is the VRM/clip mesh off the body?" is answerable by eye instead of
 * guessed. Off by default; a `.hermes/plans/2026-08-18_170347` plan.
 *
 * ponytail: one LineSegments per body (500 bodies was measured fine for a
 * debug overlay), no instancing, no joints — merge or add when a real session
 * needs them.
 *
 * `ghosted` was on that list too, and the studio's model bench is the session
 * that needed it: the standing doll's 13 parts are ALL ghosted, so with them
 * skipped there was no tool anywhere in the repo that could draw the thing the
 * ragdoll is actually made of. It stays OFF by default — the game's
 * `?physdebug` asks "what can I hit", and there the ghosts are clutter.
 */

const WIRE_MATERIAL = new THREE.LineBasicMaterial({ color: 0x66ffcc })

/** Wire geometry cache key — capsules are sized per r:hh like the pools. */
const geomKeyOf = (g: PrimGeom): string =>
  g.kind === 'capsule' ? `cap:${g.r}:${g.hh}` : g.kind === 'profile' || g.kind === 'convex' ? `${g.kind}:${geomHalfExtents(g).join(',')}` : g.kind

const wireEdges = (cache: Map<string, THREE.BufferGeometry>, g: PrimGeom): THREE.BufferGeometry => {
  const key = geomKeyOf(g)
  let edges = cache.get(key)
  if (!edges) {
    let base: THREE.BufferGeometry
    switch (g.kind) {
      case 'box': base = new THREE.BoxGeometry(1, 1, 1); break
      case 'sphere': base = new THREE.SphereGeometry(0.5, 12, 8); break
      case 'cylinder': base = new THREE.CylinderGeometry(0.5, 0.5, 1, 12); break
      case 'cone': base = new THREE.ConeGeometry(0.5, 1, 12); break
      case 'capsule': base = new THREE.CapsuleGeometry(g.r, g.hh * 2, 4, 8); break
      case 'profile':
      case 'convex': {
        // A profile's collision proxy is a box (world.ts); a hull's bound is
        // the honest wire short of drawing the hull itself.
        const he = geomHalfExtents(g)
        base = new THREE.BoxGeometry(he[0] * 2, he[1] * 2, he[2] * 2)
        break
      }
      case 'heightfield': base = new THREE.BufferGeometry(); break // skipped in frame(); never drawn
    }
    edges = new THREE.EdgesGeometry(base!)
    cache.set(key, edges)
  }
  return edges
}

/** Same sizing the pools' `scaleFor` applies to their unit geometries. */
const scaleForWire = (g: PrimGeom, out: THREE.Vector3): void => {
  switch (g.kind) {
    case 'box': out.set(g.he[0] * 2, g.he[1] * 2, g.he[2] * 2); break
    case 'sphere': out.set(g.r * 2, g.r * 2, g.r * 2); break
    case 'cylinder': out.set(g.r * 2, g.hh * 2, g.r * 2); break
    case 'cone': out.set(g.r * 2, g.hh * 2, g.r * 2); break
    case 'capsule': out.set(1, 1, 1); break
    case 'profile': out.set(1, 1, 1); break
    case 'convex': out.set(1, 1, 1); break
    case 'heightfield': out.set(1, 1, 1); break
  }
}

export class PhysDebug {
  enabled = false
  /**
   * Draw ghosted bodies too — the standing doll.
   *
   * Off by default: `?physdebug` in the game asks "what is TANGIBLE", and a
   * doll ghost is by definition not. A model bench asks the opposite question,
   * so it turns this on.
   */
  showGhosted = false
  private group = new THREE.Group()
  private wires = new Map<number, THREE.LineSegments>()
  private cache = new Map<string, THREE.BufferGeometry>()
  private tQuat = new THREE.Quaternion()
  /** What `showGhosted` was on the last drawn frame, so a live toggle can
   *  drop the wires that no longer belong. */
  private shown = false

  constructor(scene: THREE.Scene) {
    this.group.name = 'physdebug'
    this.group.visible = false
    scene.add(this.group)
  }

  /** Call every frame next to `pools.frame`; free while disabled. */
  frame(world: SimWorld, alpha: number): void {
    if (!this.enabled) {
      this.group.visible = false
      return
    }
    // A body that stops matching the filter must lose its wire, not keep a
    // stale one — `showGhosted` can be toggled live.
    if (this.shown !== this.showGhosted) {
      this.shown = this.showGhosted
      for (const [id, wire] of this.wires) {
        this.group.remove(wire)
        this.wires.delete(id)
      }
    }
    this.group.visible = true
    for (const [id, rec] of world.bodies) {
      if (rec.ghosted && !this.showGhosted) continue // tangibles are the question, unless asked
      if (rec.geom.kind === 'heightfield') continue // the terrain IS its collider; the drawn mesh is the wire
      let wire = this.wires.get(id)
      if (!wire) {
        wire = new THREE.LineSegments(wireEdges(this.cache, rec.geom), WIRE_MATERIAL)
        wire.frustumCulled = false
        this.group.add(wire)
        this.wires.set(id, wire)
      }
      sampleBodyPose(rec, alpha, wire.position, wire.quaternion)
      // geomRot turns the shape inside the body frame — the pools compose it
      // after the pose too, so a rotated prim's wire sits on its mesh.
      wire.quaternion.multiply(this.tQuat.set(...rec.geomRot))
      scaleForWire(rec.geom, wire.scale)
    }
    for (const [id, wire] of this.wires) {
      if (!world.bodies.has(id)) {
        this.group.remove(wire)
        this.wires.delete(id)
      }
    }
  }

  /** Take the wires out of the SCENE and free the shared edge geometries.
   *  The game keeps one of these for its lifetime; a tool that rebuilds its
   *  world per subject would otherwise leave a wireframe of the last one
   *  hanging over the next. */
  dispose(): void {
    for (const wire of this.wires.values()) this.group.remove(wire)
    this.wires.clear()
    for (const geo of this.cache.values()) geo.dispose()
    this.cache.clear()
    this.group.removeFromParent()
  }
}
