import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { defs } from '../manifest.sim'
import deagleView from '../../content/weapons/deagle/view'

/**
 * THE COMBAT PISTOL, and whether the model agrees with the gun.
 *
 * A GLB skin is a visual fit over a sim box, and the two frames agree about
 * NOTHING by default: the model is authored barrel-along-+X, the sim box is
 * muzzle--Z. The fit that reconciles them was solved rather than eyeballed,
 * and this is what keeps it solved — the failure it exists for is a drawn
 * barrel that does not end where the bullets leave, which no test of the sim
 * and no test of the asset would catch alone.
 *
 * It reads the SHIPPED asset, not a fixture. A model swapped for one with a
 * different origin, a different clip name, or the reload put back is exactly
 * the change that should fail here.
 */

const glb = (): { json: Record<string, unknown> } => {
  const path = fileURLToPath(new URL('../../content/weapons/deagle/combatPistol.glb', import.meta.url))
  const b = readFileSync(path)
  expect(b.subarray(0, 4).toString('utf8'), 'not a GLB').toBe('glTF')
  const jsonLen = b.readUInt32LE(12)
  return { json: JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8')) }
}

type Node = { name?: string; translation?: number[]; children?: number[] }

/**
 * A named node's position in the model's own space, composed down the tree.
 * Translation-only, which is all this rig's chain uses above the muzzle.
 *
 * **From the SCENE ROOTS, and only from there.** Starting the walk at any
 * node that happens to have children finds `Gun_Muzzle` under
 * `Gun_Main_Bone` without the two ancestor offsets above it — an answer that
 * is wrong by 8 cm and looks entirely plausible.
 */
const nodePos = (nodes: Node[], roots: number[], name: string): THREE.Vector3 => {
  const walk = (i: number, acc: THREE.Vector3): THREE.Vector3 | null => {
    const n = nodes[i]
    const here = acc.clone().add(new THREE.Vector3(...(n.translation ?? [0, 0, 0])))
    if (n.name === name) return here
    for (const c of n.children ?? []) {
      const hit = walk(c, here)
      if (hit) return hit
    }
    return null
  }
  for (const r of roots) {
    const hit = walk(r, new THREE.Vector3())
    if (hit) return hit
  }
  throw new Error(`no node '${name}' under the scene roots`)
}

describe('the combat pistol', () => {
  it('ships EmoteShoot and does NOT ship the reload', () => {
    // The reload clip is stripped from the asset rather than merely left
    // unreferenced — the gun's reload is the pawn's business, not the model's.
    const { json } = glb()
    const names = (json.animations as { name: string }[]).map((a) => a.name)
    expect(names).toEqual(['EmoteShoot'])
  })

  it('names a clip the asset actually has, on the edge the bang uses', () => {
    const clips = deagleView.model!.clips!
    const { json } = glb()
    const have = new Set((json.animations as { name: string }[]).map((a) => a.name))
    for (const c of clips) expect(have.has(c.name), `no clip '${c.name}'`).toBe(true)
    // ACTION_FIRE is 1 — the same action the fire sound plays on, so the slide
    // and the bang are one edge on every replica rather than two clocks.
    // Array form since the two pistol branches merged (ModelSkin.clips).
    expect(clips.map((c) => c.onAction)).toEqual([1])
    expect(deagleView.audio!.fire.onAction, 'the slide and the bang drifted apart').toBe(1)
  })

  it('draws the barrel ending where the bullets leave', () => {
    // THE assertion. `MUZZLE` is where entity.ts starts every shot ray, tracer
    // and muzzle flash; `Gun_Muzzle` is the barrel tip in the model. The fit
    // has to carry one onto the other.
    const { json } = glb()
    // Widened to the declared shape: the view's literal has no `scale` today
    // (the model is already life-size at 1), and reading it through the spec
    // keeps this arithmetic right if one is ever added.
    const model = deagleView.model as import('@schizo/client/def').ModelSkin
    const roots = (json.scenes as { nodes: number[] }[])[0].nodes
    const muzzleGlb = nodePos(json.nodes as Node[], roots, 'Gun_Muzzle')

    const fitted = muzzleGlb
      .clone()
      .multiplyScalar(model.scale ?? 1)
      .applyQuaternion(new THREE.Quaternion(...(model.rot ?? [0, 0, 0, 1])))
      .add(new THREE.Vector3(...(model.offset ?? [0, 0, 0])))

    const want = new THREE.Vector3(...defs.deagle.wieldable!.muzzle!)
    expect(fitted.distanceTo(want), `drawn muzzle ${fitted.toArray()} vs shots from ${want.toArray()}`)
      .toBeLessThan(0.01)
  })

  it('keeps the prim build, because three other things need it', () => {
    // The bones are the load-time fallback, the gun's only headless SHAPE
    // (first-person.test.ts and pistol-hold.test.ts measure them), and the
    // carrier for the rig placement a GLB weapon rides. models.ts hides them
    // at bind; deleting them is what breaks all three at once.
    expect(Object.keys(deagleView.rig!.bones).length).toBeGreaterThan(10)
    expect(deagleView.rig!.hideParts, 'the sim box must still stop drawing').toContain('body')
    // …and the model must NOT also claim the hide, or its unbind reveals it.
    expect(deagleView.model!.hideParts).toEqual([])
  })
})
