import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Registry } from '@schizo/engine'
import type { PoseClipCtx } from '@schizo/client/def'
import { buildStage, SCENARIOS, type Stage } from '../../packages/stage/src/index'
import { pawnPoseClip } from '../../content/pawn/pose-clips.view'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * THE BODY BEHIND A GUN (ADR 0113) — three things a hold owed that a
 * measurement could pin.
 *
 * The NECK: a clip-only bone. The walk clip writes it, nothing procedural
 * does, and when the clips stood down at the aim it froze at the walk's last
 * angle for the length of the hold — 6.7°, the eye 2 cm off the rifle's
 * sight line. The rig gives it a rest target every frame now.
 *
 * The HANDS: every gun's two hands were the rig's one stock pose. A rifle's
 * support hand wraps a magwell; a pistol's cups the other hand.
 *
 * The DRAW: the body turns to the holster and glances at the gun as it comes
 * up, on the rig's own wield ease — and does nothing once it is up.
 */

const stageOf = async (name: string): Promise<Stage> => {
  const sc = SCENARIOS.find((s) => s.name === name)
  expect(sc, `scenario "${name}" exists`).toBeDefined()
  const registry = new Registry()
  for (const [n, def] of Object.entries(defs)) registry.register(n, def)
  registry.register('player', defs.pawn)
  return buildStage(sc!, new THREE.Scene(), { registry, views: { ...views, player: views.pawn } })
}

const anglesAt = async (name: string, ticks: number[]): Promise<Map<number, Record<string, { x: number; y: number; z: number }>>> => {
  const stage = await stageOf(name)
  const out = new Map<number, Record<string, { x: number; y: number; z: number }>>()
  const last = Math.max(...ticks)
  for (let t = 0; t <= last; t++) {
    stage.stepOne(t)
    if (!ticks.includes(t)) continue
    const inst = (stage.rig as unknown as { instances: Map<number, { angles: Record<string, { x: number; y: number; z: number }> }> }).instances.get(stage.pawnId)!
    const snap: Record<string, { x: number; y: number; z: number }> = {}
    for (const [k, v] of Object.entries(inst.angles)) snap[k] = { ...v }
    out.set(t, snap)
  }
  stage.dispose()
  return out
}

describe('the neck has an owner every frame', () => {
  it('comes home when the walk clip stands down for the aim', async () => {
    // `rifle hold`: a carry walk (t 160–230), then the aim. The walk clip
    // writes the neck; the aim writes nothing to it. At t 300 the aim has
    // been up for 70 ticks and the neck must be back at rest, not holding
    // the stride's last frame.
    const a = await anglesAt('rifle hold', [200, 300])
    const walk = a.get(200)!.neck
    const aim = a.get(300)!.neck
    expect(walk, 'the walk clip did not reach the neck').toBeDefined()
    expect(aim, 'the neck was never written at the aim').toBeDefined()
    const deg = (v: { x: number; y: number; z: number }): number => Math.hypot(v.x, v.y, v.z) * 57.3
    expect(deg(aim), `the neck held ${deg(aim).toFixed(1)}° into the hold`).toBeLessThan(1.5)
  }, 120_000)
})

describe('each gun poses its own hands', () => {
  it('wraps the rifle\'s magwell and cups the pistol', async () => {
    const rifle = await anglesAt('rifle hold', [300])
    const pistol = await anglesAt('deagle hold', [300])
    const rf = rifle.get(300)!
    const pf = pistol.get(300)!
    // The rifle's support hand closes all four fingers and the thumb round
    // the well; the pistol's support hand is a shallower cup with the thumb
    // laid forward. Measured as the angles the hold actually drew.
    expect(rf.fingersL.x, 'the rifle support hand is not wrapped').toBeGreaterThan(pf.fingersL.x + 0.2)
    expect(rf.thumbL.x, 'the rifle support thumb is not closed').toBeGreaterThan(pf.thumbL.x + 0.4)
    expect(rf.indexL.x, 'the rifle support index is not wrapped').toBeGreaterThan(pf.indexL.x + 0.2)
    // …and the firing hands agree with each other: both are a pistol grip.
    expect(Math.abs(rf.fingersR.x - pf.fingersR.x)).toBeLessThan(0.1)
  }, 180_000)
})

describe('the draw beat', () => {
  const ctx = (o: Partial<PoseClipCtx> = {}): PoseClipCtx => ({
    phase: 1.0, idleT: 0, runFrac: 0, speed: 0, fwdFrac: 1, latFrac: 0, crouch: 0, stagger: 0, wield: 0, aim: 0, mount: 0, point: 0, groundDist: 1,
    reload: 0, reloadT: 99, swing: 0, swingT: 99, melee: 0, stance: 0,
    mode: 'ground', vy: 0, accel: 0, accelY: 0, landT: 99, landSev: 0, id: 3, posture: null, turn: 0, lead: 0,
    state: 0, prevState: 0, stateT: 99, flags: 0, prevFlags: 0, skidT: 99, skidSev: 0, skidDir: 0, pivotT: 99, pivotSev: 0, pivotDir: 0, ...o,
  })
  const pose = (o: Partial<PoseClipCtx>): Record<string, Partial<{ x: number; y: number; z: number }>> => {
    const t: Record<string, Partial<{ x: number; y: number; z: number }>> = {}
    pawnPoseClip.apply(t, ctx(o))
    return t
  }
  it('turns to the holster and glances at the gun mid-draw, and not once it is up', () => {
    const still = pose({ wield: 0 })
    const mid = pose({ wield: 0.5 })
    const up = pose({ wield: 1 })
    // −y turns right (the holster side); −x on the head tips it down.
    expect(mid.head!.y!, 'the head does not glance to the holster').toBeLessThan((still.head?.y ?? 0) - 0.15)
    expect(mid.head!.x!, 'the head does not glance down at the gun').toBeLessThan((still.head?.x ?? 0) - 0.15)
    expect(mid.chest!.y!, 'the chest does not turn').toBeLessThan((still.chest?.y ?? 0) - 0.05)
    expect(Math.abs((up.head?.y ?? 0) - (still.head?.y ?? 0)), 'the beat lingers with the gun up').toBeLessThan(0.02)
  })
})
