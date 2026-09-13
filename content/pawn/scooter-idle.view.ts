import type { PoseClipCtx } from '@schizo/client/def'
import { applyClipToRig, type Angles } from '../clips/rig.view'
import { CLIPS } from '../clips/sample'

/** Same live, arms-down clip during grip release and the first idle afterward. */
export function relaxedScooterArms(t: Angles, c: PoseClipCtx): void {
  for (const side of ['L', 'R']) for (const bone of ['arm', 'foreArm', 'hand', 'index', 'fingers', 'thumb']) {
    t[bone + side] = { x: 0, y: 0, z: 0 }
  }
  const idle = CLIPS.idleLoop!
  applyClipToRig(t, idle, ((c.idleT * .7) / idle.duration) % 1, .6, { legW: 0, spineW: 0, headW: 0 })
}

/** Render-only posture choice. An action returns control to the normal gait. */
export function makeScooterIdle() {
  const riders = new Map<number, number>()
  return {
    seated(c: PoseClipCtx): void {
      // Bound abandoned IDs; a restarted rig's idle clock also invalidates it.
      if (riders.size >= 128 && !riders.has(c.id)) riders.delete(riders.keys().next().value!)
      riders.set(c.id, c.idleT)
    },
    resting(c: PoseClipCtx): boolean {
      const last = riders.get(c.id)
      if (last === undefined) return false
      if (c.idleT < last || c.mode !== 'ground' || c.speed > .15 || c.crouch > .05 || c.wield > .05 || c.stagger > .05 || c.state !== 0) {
        riders.delete(c.id)
        return false
      }
      riders.set(c.id, c.idleT)
      return true
    },
  }
}
