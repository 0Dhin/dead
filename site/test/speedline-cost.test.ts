import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { SpeedLines } from '../../packages/client/src/render/speedlines'
import type { Views } from '../../packages/client/src/def'
import { humanoidStrokes } from '../../content/fx/speedlines.view'

/**
 * WHAT THE MARKS COST (ADR 0115).
 *
 * The ADR's cost argument is structural — one draw call, a fixed buffer, a
 * stamp that writes sixteen vertices and never touches them again — and a
 * structural argument is worth exactly as much as the property it rests on.
 * That property is the RANGE GATE: the work is bounded by how many bodies are
 * close enough to draw, not by how many exist. This test is that property,
 * asserted rather than asserted-in-a-comment.
 *
 * The wall clock is printed for a human and bounded only loosely. A timing
 * assertion tight enough to be interesting is an assertion that fails on
 * somebody else's laptop; this one exists to catch a hundredfold regression,
 * not a tenth of a millisecond.
 */

const SPEC = humanoidStrokes()

/** `n` bodies in a line, 2 m apart from the origin. */
function line(n: number) {
  const entities = new Map<number, unknown>()
  const bodies = new Map<number, { prevPos: number[]; currPos: number[] }>()
  for (let i = 0; i < n; i++) {
    entities.set(i, { id: i, defName: 'pawn', partIds: new Map([['hull', 1000 + i]]), animState: 0, animFlags: 0 })
    bodies.set(1000 + i, { prevPos: [i * 2, 0, 0], currPos: [i * 2, 0, 0] })
  }
  return { entities, bodies }
}

/** Sprint every body for `frames` and report what it cost. */
function sprint(n: number, frames = 400): { ms: number; laid: number } {
  const scene = new THREE.Scene()
  const sl = new SpeedLines(scene, { pawn: { speedLines: SPEC } } as unknown as Views)
  // A drawn bone, the shape the rig answers in — swinging, so the limb family
  // is live too rather than gated off.
  sl.bones = (id, bone, out) => {
    out.set(id * 2 + (bone === 'handL' ? -0.3 : 0.3), 1.4, 0)
    return true
  }
  const w = line(n)
  const cam = new THREE.Vector3(0, 2, 6)
  for (let f = 0; f < 60; f++) sl.frame(w as never, 1 / 60, 1, cam, 632) // warm
  const before = sl.laid
  const t0 = performance.now()
  for (let f = 0; f < frames; f++) {
    const z = (f * 11) / 60 // SPRINT_SPEED
    for (const b of w.bodies.values()) {
      b.prevPos[2] = z
      b.currPos[2] = z
    }
    sl.frame(w as never, 1 / 60, 1, cam, 632)
  }
  return { ms: (performance.now() - t0) / frames, laid: sl.laid - before }
}

describe('the marks cost what the ADR says', () => {
  it('is bounded by the RANGE gate, not by the population', () => {
    const few = sprint(40)
    const many = sprint(200)
    console.log(
      `  40 bodies: ${few.ms.toFixed(3)} ms/frame, ${few.laid} strokes\n` +
        ` 200 bodies: ${many.ms.toFixed(3)} ms/frame, ${many.laid} strokes`,
    )
    // Five times the population draws the SAME marks, because `range` (45 m)
    // decides who draws and the extra 160 bodies are all past it. This is the
    // whole cost argument: a horde does not multiply the effect.
    expect(many.laid, 'the drawn set is the same').toBe(few.laid)
    expect(few.laid, 'and it is not zero — the bodies really are drawing').toBeGreaterThan(100)
  })

  it('stays far under a frame even with a crowd', () => {
    const { ms } = sprint(200)
    // Measured at ~0.06 ms on the machine this was written on, against a 6 ms
    // frame. Two orders of magnitude of headroom in the bound, deliberately.
    expect(ms, 'a hundredfold regression, not a tuning check').toBeLessThan(5)
  })

  /** Out of range a body still CAPTURES — deliberately, so its ring has no
   *  hole when it comes back — but it must not draw, and it must not queue
   *  punctuation it will never spend. */
  it('captures a distant body without drawing or hoarding', () => {
    const scene = new THREE.Scene()
    const sl = new SpeedLines(scene, { pawn: { speedLines: SPEC } } as unknown as Views)
    const w = line(1)
    const far = new THREE.Vector3(0, 2, 4000)
    for (let f = 0; f < 200; f++) {
      const z = (f * 11) / 60
      w.bodies.get(1000)!.prevPos[2] = z
      w.bodies.get(1000)!.currPos[2] = z
      sl.frame(w as never, 1 / 60, 1, far, 632)
    }
    expect(sl.tracked, 'still tracked, still capturing').toBe(1)
    expect(sl.laid, 'and drawing nothing').toBe(0)
  })
})
