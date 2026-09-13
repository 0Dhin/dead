import { describe, expect, it } from 'vitest'
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { installSchoolRoomLighting, makeRoomLightMask } from '../../content/scenery/school-map/room-lighting.view'

describe('School indoor lighting', () => {
  it('lights rooms and both corridors on all floors while keeping the courtyard outside the mask', () => {
    const atlas = makeRoomLightMask(), data = atlas.image.data!
    const sample = (x: number, z: number, level: number) => {
      const px = Math.floor((x + 34) / 104 * 256) + (level % 2) * 256
      const pz = Math.floor((z + 50) / 64 * 256) + Math.floor(level / 2) * 256
      return data[(pz * 512 + px) * 4]
    }
    for (const level of [0, 1, 2]) {
      expect(sample(4, 3, level)).toBe(255)
      expect(sample(4, -2.5, level)).toBe(255)
      expect(sample(-19.5, -14, level)).toBe(255)
      expect(sample(4, -34, level)).toBe(255)
      expect(sample(4, -15, level)).toBe(0)
      expect(sample(4, 10, level)).toBe(0)
    }
    atlas.dispose()
  })
  it('preserves textured materials and installs real indirect lighting despite the old GLB marker', () => {
    const root = new Group(), material = new MeshStandardMaterial({ color: '#dddcd3', roughness: .94 })
    material.userData.schoolRoomBounce = true
    const a = new Mesh(new BoxGeometry(), material), b = a.clone()
    root.add(a, b)
    expect(installSchoolRoomLighting(root)).toBe(1)
    expect(a.material).toBe(b.material)
    expect(a.material.color.equals(material.color)).toBe(true)
    expect(a.material.roughness).toBe(.94)
    expect(a.material.emissive.getHex()).toBe(0)
    const cloned = a.material.clone()
    expect(cloned.userData.schoolRoomBounceWebGPU).toBe(true)
    expect(cloned.type).toBe('MeshStandardNodeMaterial')
  })
})
