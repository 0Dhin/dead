// Blood (ADR 0070) — the invariants that don't show on a screenshot.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { BloodFX, cellOrigin, fallTime, splatTexture, type BloodProbe } from '../src/render/blood'
import type { V3 } from '@schizo/engine'

const meshByName = (scene: THREE.Scene, name: string): THREE.Mesh => {
  let found: THREE.Mesh | null = null
  scene.traverse((o) => {
    if (o.name === name) found = o as THREE.Mesh
  })
  expect(found, `${name} should be in the scene`).not.toBeNull()
  return found!
}

// Column-major mat4, so translation is elements 12..14 and the scale of a
// uniformly-scaled quad is the length of the first column (its DIAMETER —
// the source geometry is PlaneGeometry(1, 1)).
const instancePos = (mesh: THREE.InstancedMesh, i: number): [number, number, number] => {
  const e = mesh.instanceMatrix.array as Float32Array
  return [e[i * 16 + 12], e[i * 16 + 13], e[i * 16 + 14]]
}

const instanceScale = (mesh: THREE.InstancedMesh, i: number): number => {
  const e = mesh.instanceMatrix.array as Float32Array
  return Math.hypot(e[i * 16], e[i * 16 + 1], e[i * 16 + 2])
}

/** A probe that answers downward rays with a flat floor at y=0 and refuses
 *  everything else — the shape createApp's wrapper hands over. */
const floorProbe = (origin: V3, dir: V3): { point: V3; normal: V3 } | null => {
  if (dir[1] > -0.99) return null
  return { point: [origin[0], 0, origin[2]], normal: [0, 1, 0] }
}

/** Every geometry attribute a node graph reads. `traverse` walks the whole
 *  subtree, which is the only honest way to ask what a STAGE depends on —
 *  `site/test/water-tiers.test.ts` asks the same question the same way. */
const attributesIn = (root: unknown): Set<string> => {
  const names = new Set<string>()
  ;(root as { traverse: (f: (n: { _attributeName?: string }) => void) => void }).traverse((n) => {
    if (typeof n._attributeName === 'string') names.add(n._attributeName)
  })
  return names
}

describe('BloodFX materials', () => {
  it('every billboard and decal discards its empty fragments (ADR 0041)', () => {
    const scene = new THREE.Scene()
    new BloodFX(scene)
    for (const name of ['blood-drops', 'blood-splats', 'blood-pools']) {
      const m = meshByName(scene, name).material as THREE.Material
      expect(m.transparent, `${name} is transparent`).toBe(true)
      expect(m.alphaTest, `${name}: ADR 0041 — discard, not just blend`).toBeGreaterThan(0)
      expect(m.depthWrite, `${name} must not write depth`).toBe(false)
    }
  })

  /**
   * Expiry has to reach the VERTEX stage, not just the alpha.
   *
   * All three draws submit their whole ring every frame — `instanceCount` is
   * the cap and a slot is never compacted out — so a decal gated only in the
   * fragment graph still rasterizes its quad, samples the atlas and mixes the
   * drying colour for a stain that ran out four minutes ago, all of it thrown
   * away at the blend. 768 splats and 40 pools is a fixed per-frame bill for
   * nothing. The drops already did this right (`scaleNode … .mul(alive)`);
   * this pins all three.
   *
   * `aCell` is (cellU, cellV, birth, life) and `aA` is (birth, life, size,
   * grow): a vertex stage that reads them is one that can collapse a dead
   * slot to a point, and one that does not, cannot.
   */
  it('spends the life in the vertex stage, so a dead slot rasterizes nothing', () => {
    const scene = new THREE.Scene()
    new BloodFX(scene)
    for (const [name, node, life] of [
      ['blood-drops', 'scaleNode', 'aA'],
      ['blood-splats', 'positionNode', 'aCell'],
      ['blood-pools', 'positionNode', 'aCell'],
    ] as const) {
      const m = meshByName(scene, name).material as unknown as Record<string, unknown>
      expect(m[node], `${name} builds its own ${node}`).toBeTruthy()
      expect(
        attributesIn(m[node]),
        `${name}: an expired slot must collapse, not merely fade to alpha 0`,
      ).toContain(life)
    }
  })
})

describe('BloodFX wounds', () => {
  it('survives having no probe at all — spray only, no splats', () => {
    const scene = new THREE.Scene()
    const blood = new BloodFX(scene)
    blood.wound([0, 1.2, 0], [0, 0, -1])
    blood.frame(0.5)
    const splats = meshByName(scene, 'blood-splats') as THREE.InstancedMesh
    expect(instancePos(splats, 0)[1], 'no probe → nothing laid').toBe(-1000)
  })

  it('lands floor splats on the fall-time schedule, not instantly', () => {
    const scene = new THREE.Scene()
    const blood = new BloodFX(scene, floorProbe)
    blood.wound([0, 1.5, 0], [0, 0, -1])
    const splats = meshByName(scene, 'blood-splats') as THREE.InstancedMesh
    // The soonest landing waits for the fall from 1.5 m — nothing on frame one.
    blood.frame(0.016)
    expect(instancePos(splats, 0)[1], 'a splat must FLY before it lands').toBe(-1000)
    // Past every scheduled delay (late drips run to ~2.5 s), everything landed.
    blood.frame(3)
    const [, y] = instancePos(splats, 0)
    expect(y).toBeGreaterThan(-1) // off the parking spot…
    expect(y).toBeLessThan(0.05) // …and lying on the probed floor (+ lift)
  })

  it('lands its splats WHERE the probe answered, not just when', () => {
    const scene = new THREE.Scene()
    const blood = new BloodFX(scene, floorProbe)
    blood.wound([5, 1.5, -3], [0, 0, -1])
    blood.frame(3)
    const splats = meshByName(scene, 'blood-splats') as THREE.InstancedMesh
    // Every ground probe starts within ~0.85 m of the wound, and this floor
    // answers straight down — so a landing must sit under that same footprint.
    let landed = 0
    for (let i = 0; i < 8; i++) {
      const [x, y, z] = instancePos(splats, i)
      if (y === -1000) continue
      landed++
      expect(Math.hypot(x - 5, z - -3), 'a splat landed away from its own probe').toBeLessThan(1)
    }
    expect(landed, 'some splats landed').toBeGreaterThan(0)
  })

  /**
   * The bug this stands against: every probe starts on the struck body's own
   * surface, and a ragdolling corpse's doll parts are SOLID for three seconds
   * after death — so a probe that can see the target hits the target, the
   * wrapper refuses it as "not a still surface", and the splat silently never
   * lands. blood.ts's half of the contract is passing the id down; the refusal
   * itself lives in createApp's wrapper.
   */
  it('hands the struck entity to EVERY probe, so it cannot hit its own target', () => {
    const scene = new THREE.Scene()
    const seen: Array<number | undefined> = []
    const spy: BloodProbe = (o, d, _m, exclude) => {
      seen.push(exclude)
      return floorProbe(o, d)
    }
    const blood = new BloodFX(scene, spy)
    blood.wound([0, 1.2, 0], [0, 0, -1], 42)
    expect(seen.length, 'the wound probed at all').toBeGreaterThan(0)
    expect(seen.every((e) => e === 42), 'a probe went out without the exclusion').toBe(true)
    seen.length = 0
    blood.death([0, 0.4, 0], 7)
    expect(seen, 'the corpse must exclude itself or it probes its own pelvis').toEqual([7])
  })

  it('keeps spawning past the ring capacity, and keeps drawing', () => {
    const scene = new THREE.Scene()
    const blood = new BloodFX(scene, floorProbe)
    for (let i = 0; i < 60; i++) {
      blood.wound([i * 0.1, 1.2, 0], [0, 0, -1], 1)
      blood.frame(0.05)
    }
    blood.frame(4)
    const geo = meshByName(scene, 'blood-drops').geometry as THREE.InstancedBufferGeometry
    expect(geo.instanceCount, 'the drop ring wrapped rather than growing').toBe(geo.getAttribute('aSpawn').count)
    const splats = meshByName(scene, 'blood-splats') as THREE.InstancedMesh
    expect(instancePos(splats, 0)[1], '60 wounds left a floor').toBeGreaterThan(-1)
  })
})

describe('BloodFX capacity', () => {
  // The instanceCount trap (dust.view.ts's DUST_MOOD_MAX): asking for more
  // instances than the buffers hold does not clamp on WebGPU, it rejects the
  // draw and takes the whole frame with it — a black screen at a healthy fps.
  it('never asks for more instances than it allocated', () => {
    const scene = new THREE.Scene()
    new BloodFX(scene)
    const geo = meshByName(scene, 'blood-drops').geometry as THREE.InstancedBufferGeometry
    for (const name of ['aSpawn', 'aVel', 'aA', 'aB']) {
      expect(geo.getAttribute(name).count, `${name} is sized for every instance`).toBe(geo.instanceCount)
    }
    for (const name of ['blood-splats', 'blood-pools']) {
      const m = meshByName(scene, name) as THREE.InstancedMesh
      expect(m.geometry.getAttribute('aCell').count).toBe(m.count)
      expect(m.geometry.getAttribute('aAlpha').count).toBe(m.count)
    }
  })
})

describe('BloodFX pools', () => {
  it('a death lays a pool that GROWS to its spread over seconds', () => {
    const scene = new THREE.Scene()
    const blood = new BloodFX(scene, floorProbe)
    blood.death([2, 0.4, 3])
    const pools = meshByName(scene, 'blood-pools') as THREE.InstancedMesh
    blood.frame(0.1)
    const early = instanceScale(pools, 0)
    expect(early).toBeGreaterThan(0)
    blood.frame(3)
    const mid = instanceScale(pools, 0)
    expect(mid, 'still spreading at 3 s').toBeGreaterThan(early)
    blood.frame(10)
    const done = instanceScale(pools, 0)
    expect(done).toBeGreaterThanOrEqual(mid)
    expect(done, 'a pool is body-sized, not a puddle or a lake').toBeGreaterThan(0.5)
    expect(done).toBeLessThan(1.5)
  })

  it('sits ABOVE floor spatter — a pool spreads over it, and coplanar decals z-fight', () => {
    const scene = new THREE.Scene()
    const blood = new BloodFX(scene, floorProbe)
    blood.wound([0, 1.2, 0], [0, 0, -1])
    blood.frame(3) // land the wound's floor splats
    blood.death([0, 0.4, 0])
    blood.frame(0.1)
    const splatY = instancePos(meshByName(scene, 'blood-splats') as THREE.InstancedMesh, 0)[1]
    const poolY = instancePos(meshByName(scene, 'blood-pools') as THREE.InstancedMesh, 0)[1]
    expect(splatY, 'the splat landed on the probed floor').toBeGreaterThan(0)
    expect(poolY, 'the pool is lifted clear of it').toBeGreaterThan(splatY)
  })

  // Wrapping the pool ring re-lays a slot a grower still thinks it owns. The
  // `gen` counter is what makes the stale grower drop itself instead of
  // resizing the new corpse's pool for the rest of its spread.
  it('wraps its ring without a stale grower resizing the pool that replaced it', () => {
    const scene = new THREE.Scene()
    const blood = new BloodFX(scene, floorProbe)
    for (let i = 0; i < 45; i++) { // POOL_CAP is 40 — the last five wrap
      blood.death([i, 0.4, 0], i)
      blood.frame(0.1)
    }
    blood.frame(20) // let every survivor finish spreading
    const pools = meshByName(scene, 'blood-pools') as THREE.InstancedMesh
    for (let i = 0; i < pools.count; i++) {
      const s = instanceScale(pools, i)
      expect(s, `pool ${i} was left un-laid`).toBeGreaterThan(0)
      expect(s, `pool ${i} grew past any legal target`).toBeLessThanOrEqual(1.2 + 1e-6)
    }
  })

  it('a death over nothing still (mid-air, on a mover) lays no pool', () => {
    const scene = new THREE.Scene()
    const blood = new BloodFX(scene, () => null)
    blood.death([0, 5, 0])
    blood.frame(1)
    const pools = meshByName(scene, 'blood-pools') as THREE.InstancedMesh
    expect(instancePos(pools, 0)[1]).toBe(-1000)
  })
})

describe('the atlas and the helpers', () => {
  it('fallTime is the ballistic fall, zero at zero', () => {
    expect(fallTime(0)).toBe(0)
    expect(fallTime(-2), 'a wound below its floor cannot owe negative time').toBe(0)
    expect(fallTime(2)).toBeGreaterThan(fallTime(0.5))
  })

  it('cellOrigin maps 8 cells into the unit square without overlap', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 8; i++) {
      const [u, v] = cellOrigin(i)
      expect(u).toBeGreaterThanOrEqual(0)
      expect(u).toBeLessThan(1)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
      seen.add(`${u},${v}`)
    }
    expect(seen.size).toBe(8)
  })

  // Both puff.ts lessons, asserted the way puff-texture.test.ts asserts them.
  it('keeps RGB white where alpha is zero, and carries no mipmaps', () => {
    const tex = splatTexture()
    const { data } = tex.image as { data: Uint8Array }
    let checkedTransparent = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] !== 0) continue
      checkedTransparent++
      // A premultiplied canvas would have stored black here, and bilinear
      // would then pull a dark rim into every splat's soft edge.
      expect(data[i]).toBe(255)
      expect(data[i + 1]).toBe(255)
      expect(data[i + 2]).toBe(255)
    }
    expect(checkedTransparent, 'the atlas has transparent texels to check').toBeGreaterThan(0)
    expect(tex.generateMipmaps, 'mips would flatten the shape and bleed cells').toBe(false)
    expect(tex.minFilter).toBe(THREE.LinearFilter)
  })

  it('every atlas cell has a splat in it, and none touches its borders', () => {
    const tex = splatTexture()
    const { data, width, height } = tex.image as { data: Uint8Array; width: number; height: number }
    const CELL = 64
    for (let cy = 0; cy < height / CELL; cy++) {
      for (let cx = 0; cx < width / CELL; cx++) {
        let peak = 0
        let border = 0
        for (let y = 0; y < CELL; y++) {
          for (let x = 0; x < CELL; x++) {
            const a = data[((cy * CELL + y) * width + cx * CELL + x) * 4 + 3]
            if (x === 0 || y === 0 || x === CELL - 1 || y === CELL - 1) border = Math.max(border, a)
            else peak = Math.max(peak, a)
          }
        }
        expect(peak, `cell ${cx},${cy} draws something`).toBeGreaterThan(200)
        // Bilinear at cell seams samples the neighbour — the margin keeps
        // that a read of nothing.
        expect(border, `cell ${cx},${cy} stays off its border`).toBe(0)
      }
    }
  })
})
