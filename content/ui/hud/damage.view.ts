/**
 * Damage feedback — the ONE place red appears in this interface.
 *
 * The rule from `tokens.ts` is that red belongs to threat and nothing else.
 * This is threat: an edge wash that spikes on a hit and rests at a floor that
 * rises as health drains, plus a directional tick around the reticle saying
 * where it came from.
 *
 * The wash is a UNIFORM on the composite rather than a painted panel, and that
 * is the difference between free and expensive. A full-frame radial gradient
 * rasterised onto a canvas would be a megapixel of smooth interpolation on
 * every frame of a 0.45 s decay; as a uniform it is one multiply, and the node
 * graph is still built exactly once (ADR 0011).
 *
 * The world's post stack keeps its own vignette BLACK and carries no red,
 * because a full-screen effect cannot express direction. The division of
 * labour survives the HUD moving into the scene: the frame says what it feels
 * like, the HUD says what happened and from where.
 */

import * as THREE from 'three'
import type { UiSurface } from '@schizo/ui'
import { CONTOUR, THREAT } from '../tokens.view'

/** Seconds for a hit spike to fall back to the health floor. */
const SPIKE_DECAY = 0.45
/** How far above the floor one hit pushes the wash. */
const SPIKE = 0.3
/**
 * The wash never fully closes the frame — past this the picture stops being
 * playable, and a HUD that blinds you at 10 hp is punishing the state it is
 * supposed to warn about.
 *
 * **0.55 was measured live and was far too much.** At zero health it put ~95%
 * pure red over everything outside a small central hole: the world was gone,
 * not framed. The number reads as reasonable on its own and is not — it is the
 * product of the floor, the spike and the falloff below, and only the picture
 * shows you that. 0.3 was still heavy enough to dominate a menu; the SPIKE is
 * what should be noticed, and the resting floor should be a whisper.
 */
const FLOOR_MAX = 0.22
/** Seconds the direction tick stays up. Longer than the spike: the spike is a
 *  feeling, the tick is information, and information needs reading time. */
const TICK_HOLD = 0.6

export class DamageWash {
  /** Body-local octant of the last hit, 0 = ahead, clockwise. */
  private octant = 0
  private tickLeft = 0
  private spikeLeft = 0
  private floor = 0
  private applied = -1

  constructor(private readonly surface: UiSurface) {
    surface.tintColor.value = new THREE.Color(THREAT)
  }

  /** One hit landed. */
  hit(octant: number): void {
    this.octant = octant
    this.spikeLeft = SPIKE_DECAY
    this.tickLeft = TICK_HOLD
  }

  /** Health drives the resting floor — the world closes in as you weaken and
   *  opens back up as you regenerate, which is a state the pawn genuinely has
   *  (it heals), so a rubber band says more than a latch would. */
  setHealth(hp: number, max: number): void {
    this.floor = max > 0 ? Math.min(FLOOR_MAX, Math.pow(Math.max(0, 1 - hp / max), 1.6)) : 0
  }

  clear(): void {
    this.floor = 0
    this.spikeLeft = 0
    this.tickLeft = 0
  }

  update(dt: number, enabled: boolean): void {
    this.spikeLeft = Math.max(0, this.spikeLeft - dt)
    this.tickLeft = Math.max(0, this.tickLeft - dt)
    const spike = SPIKE * (this.spikeLeft / SPIKE_DECAY)
    const want = enabled ? Math.min(1, this.floor + spike) : 0
    // Written only on a real change: a uniform write is cheap but it is not
    // free, and this runs every frame of every session.
    if (Math.abs(want - this.applied) > 0.002) {
      this.applied = want
      this.surface.tint.value = want
    }
  }

  /** Direction tick state for the crosshair panel, or null when it has faded. */
  get tick(): { octant: number; alpha: number } | null {
    if (this.tickLeft <= 0) return null
    return { octant: this.octant, alpha: this.tickLeft / TICK_HOLD }
  }
}

/** The bar itself: width, thickness, and how far out it sits from the dot. */
const TICK_W = 32
const TICK_H = 3
const TICK_Y = -46
/** One pixel proud on every side, matching the reticle's CONTOUR_PAD. */
const TICK_PAD = 1

/**
 * The directional tick: a short bar at the hit's bearing, drawn around the
 * reticle. Body-local octant 0 is ahead and it runs clockwise, which matches
 * screen space because the pawn faces the camera look.
 */
export function paintHitTick(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  tick: { octant: number; alpha: number },
): void {
  const cx = w / 2
  const cy = h / 2
  const angle = (tick.octant * Math.PI) / 4
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(angle)
  ctx.globalAlpha = tick.alpha
  // Contoured like every centre mark (ADR 0071): threat red disappears into a
  // muzzle flash exactly as readily as bone white does. Derived from the same
  // three numbers so the pair cannot drift apart. This tick is deliberately
  // OUTSIDE the reticle's contour pass — a different painter, over the top.
  ctx.fillStyle = CONTOUR
  ctx.fillRect(-TICK_W / 2 - TICK_PAD, TICK_Y - TICK_PAD, TICK_W + TICK_PAD * 2, TICK_H + TICK_PAD * 2)
  ctx.fillStyle = THREAT
  ctx.fillRect(-TICK_W / 2, TICK_Y, TICK_W, TICK_H)
  ctx.restore()
  ctx.globalAlpha = 1
}
