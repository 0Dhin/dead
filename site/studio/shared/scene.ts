import * as THREE from 'three'
import type { EntityDef } from '@schizo/engine'
import { Registry } from '@schizo/engine'
import { defaultEnvironment, makeView } from '@schizo/client'
import type { Views } from '@schizo/client/def'
import { entities as fixtureEntities } from '../../../packages/engine/test/fixtures'
import { views as fixtureViews } from '../../../packages/engine/test/fixtures/views'
import { defs as liveDefs } from '../../manifest.sim'
import { views as liveViews } from '../../manifest.client'

/**
 * The content pack every editor stages, and the renderer it draws into.
 *
 * **The studio stages SHIPPED content**, over a floor of fixtures. That order
 * is the whole point of the tool and it was half-wrong until 2026-08-16: the
 * pack registered `packages/engine/test/fixtures` and nothing else, so the
 * only weapon any scenario names — `deagle` — was not a registered def, and
 * the Gear scenario staged a pawn miming at thin air. The rifle, its
 * seventeen-prim skin and its shoulder mount could not be looked at here AT
 * ALL, which is exactly the blindness this tool exists to end (ADR 0024's
 * geometry was authored off headless numbers for that reason).
 *
 * Fixtures stay as the FLOOR because three scenarios need scaffolding content
 * has no equivalent for — the `ragdoll` dummy, the `windmill`, the `seesaw`.
 * Everything a shipping folder also defines wins: the live crate, the live
 * truck, both guns, the pawn. Where the two disagree, what the game draws is
 * the thing worth looking at.
 *
 * The scenarios spawn the pawn as `player`; content calls it `pawn`. That
 * rename is the one piece of glue here.
 */
export const studioPack = (): { registry: Registry; views: Views } => {
  const registry = new Registry()
  const merged: Record<string, EntityDef> = { ...fixtureEntities, ...liveDefs, player: liveDefs.pawn }
  for (const [name, def] of Object.entries(merged)) registry.register(name, def)
  return {
    registry,
    views: { ...fixtureViews, ...liveViews, player: liveViews.pawn },
  }
}

/**
 * The longest wall-clock step a rendered frame may claim, in seconds.
 *
 * A backgrounded tab returns with a multi-second gap; without the clamp the
 * tool leaps forward by however long you were reading something else, which in
 * the anim editor means replaying hundreds of sim ticks in one frame. 0.1 s is
 * six ticks at 60 Hz — long enough to absorb an ordinary hitch, short enough
 * that a resumed tab visibly pauses rather than jumping.
 *
 * Here because both tools' frame loops need it and both had it typed as a bare
 * `0.1`. Two copies of a number nobody had named is exactly what the
 * single-source rule is about (docs/conventions.md).
 */
export const MAX_DT = 0.1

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

  // `canvas` is not `private`: it is only ever used to hang these listeners,
  // so a field would be an unread property (and is, under noUnusedLocals).
  constructor(canvas: HTMLCanvasElement, private camera: THREE.Camera) {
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

  /**
   * First-person: park the camera AT `eye` looking along `dir`, exactly as the
   * game does below its zoom threshold (`camera.ts`).
   *
   * A studio camera is an orbit because the job is looking AT a character. It
   * needs this too, because a first-person weapon is the one pose an orbit
   * cannot show you at all — the whole question is what the thing looks like
   * from inside the head, and the answer turned out to be "the rifle's stock
   * crosses the near plane" (docs/weapon-hold.md). Set `fp` and feed it.
   */
  fp = false
  readonly eye = new THREE.Vector3()
  readonly dir = new THREE.Vector3(0, 0, -1)

  place(): void {
    if (this.fp) {
      this.camera.position.copy(this.eye)
      this.camera.lookAt(this.eye.x + this.dir.x, this.eye.y + this.dir.y, this.eye.z + this.dir.z)
      return
    }
    const cp = Math.cos(this.pitch)
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * cp * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * cp * this.dist,
    )
    this.camera.lookAt(this.target)
  }
}
