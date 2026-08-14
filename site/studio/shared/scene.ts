import * as THREE from 'three'
import { Registry } from '@schizo/engine'
import { defaultEnvironment, makeView } from '@schizo/client'
import { DEFAULT_PAWN_TUNING, pawnEntity, pawnView } from '@schizo/body'
import { STOCK_MOVES } from '@schizo/client/moves'
import { entities } from '../../../packages/engine/test/fixtures'
import { views as fixtureViews } from '../../../packages/engine/test/fixtures/views'

/**
 * The content pack every editor stages, and the renderer it draws into.
 *
 * The studio drives the SHIPPED pawn, not the frozen golden fixture — the
 * whole point of looking is to see what the game will actually draw. The
 * fixture props (ground, crates, walls, the truck) come along because the
 * scenarios need geometry to vault off.
 */
export const studioPack = (): { registry: Registry; views: typeof fixtureViews } => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(entities)) {
    registry.register(name, name === 'player' ? pawnEntity(DEFAULT_PAWN_TUNING, { wield: true }) : def)
  }
  const pawn = pawnView()
  // The studio stages what content ships, moves included (ADR 0005).
  return {
    registry,
    views: { ...fixtureViews, player: { ...pawn, rig: { ...pawn.rig!, moves: STOCK_MOVES } } },
  }
}

export const bootView = async (): Promise<Awaited<ReturnType<typeof makeView>>> => {
  const view = await makeView()
  defaultEnvironment(view)
  view.camera.position.set(3.4, 1.9, 3.4)
  return view
}

/**
 * A studio camera has one job the game camera cannot do: stay where you put
 * it while the subject thrashes around.
 */
export class Orbit {
  yaw = 0.7
  pitch = 0.32
  dist = 5.2
  readonly target = new THREE.Vector3(0, 0.9, 0)
  follow = true
  private dragging = false

  constructor(private canvas: HTMLCanvasElement, private camera: THREE.Camera) {
    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true
      canvas.setPointerCapture(e.pointerId)
    })
    canvas.addEventListener('pointerup', (e) => {
      this.dragging = false
      canvas.releasePointerCapture(e.pointerId)
    })
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return
      this.yaw -= e.movementX * 0.006
      this.pitch = Math.max(-1.2, Math.min(1.35, this.pitch - e.movementY * 0.005))
    })
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault()
      this.dist = Math.max(1.2, Math.min(24, this.dist * (1 + Math.sign(e.deltaY) * 0.12)))
    }, { passive: false })
  }

  /** Ease toward a world point — only when following. */
  lookAt(x: number, y: number, z: number): void {
    if (this.follow) this.target.lerp(new THREE.Vector3(x, y, z), 0.08)
  }

  place(): void {
    const cp = Math.cos(this.pitch)
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * cp * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * cp * this.dist,
    )
    this.camera.lookAt(this.target)
  }
}
