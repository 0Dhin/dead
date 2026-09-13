import { DataTexture, Mesh, SkinnedMesh, MeshStandardMaterial, NearestFilter, NoColorSpace, RGBAFormat, type Material, type Object3D } from 'three'
import { IrradianceNode, MeshStandardNodeMaterial } from 'three/webgpu'
import { floor, mod, normalWorld, positionWorld, step, texture, uniform, vec2, vec3 } from 'three/tsl'
import { ROOM_LIGHT_BOXES } from './room-light-data.view'

// A small, shared per-floor mask restores the original School's soft room
// bounce in WebGPU. It adds no lights, shadow maps or extra render passes.
export const schoolBounceStrength = uniform(.38)
const SIZE = 512, CELL = SIZE / 2, MIN_X = -34, MIN_Z = -50, SPAN_X = 104, SPAN_Z = 64
export function makeRoomLightMask() {
  const data = new Uint8Array(SIZE * SIZE * 4)
  for (const { level, bounds: b } of ROOM_LIGHT_BOXES) {
    if (level < 0 || level > 2) continue
    const x0 = Math.max(0, Math.ceil((b[0] - MIN_X) / SPAN_X * CELL - .5))
    const x1 = Math.min(CELL - 1, Math.floor((b[3] - MIN_X) / SPAN_X * CELL - .5))
    const z0 = Math.max(0, Math.ceil((b[2] - MIN_Z) / SPAN_Z * CELL - .5))
    const z1 = Math.min(CELL - 1, Math.floor((b[5] - MIN_Z) / SPAN_Z * CELL - .5))
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const i = ((z + Math.floor(level / 2) * CELL) * SIZE + x + (level % 2) * CELL) * 4
      data[i] = data[i + 3] = 255
    }
  }
  const atlas = new DataTexture(data, SIZE, SIZE, RGBAFormat)
  atlas.name = 'School indoor bounce mask'
  atlas.colorSpace = NoColorSpace; atlas.magFilter = atlas.minFilter = NearestFilter
  atlas.generateMipmaps = false; atlas.needsUpdate = true
  return atlas
}
const atlas = makeRoomLightMask()
// Sample the side the surface faces: roof tops and outer walls stay outdoors.
const p = positionWorld.sub(vec3(4, 0, -8)).add(normalWorld.mul(.27))
const level = floor(p.y.div(3.6))
const uv = p.xz.sub(vec2(MIN_X, MIN_Z)).div(vec2(SPAN_X, SPAN_Z))
const inBounds = step(0, level).mul(step(level, 2)).mul(step(0, uv.x)).mul(step(uv.x, 1)).mul(step(0, uv.y)).mul(step(uv.y, 1))
const mask = texture(atlas, uv.add(vec2(mod(level, 2), floor(level.div(2)))).mul(.5)).r.mul(inBounds)
const irradiance = new IrradianceNode(vec3(1, .93, .82).mul(schoolBounceStrength).mul(Math.PI).mul(mask))

class SchoolRoomMaterial extends MeshStandardNodeMaterial {
  override setupLightMap() { return irradiance }
}

export function installSchoolRoomLighting(root: Object3D) {
  const converted = new Map<Material, Material>()
  const convert = (source: Material): Material => {
    if (!(source instanceof MeshStandardMaterial) || source.transparent || source.emissiveMap || source.lightMap ||
        source.emissive.r + source.emissive.g + source.emissive.b > .001 || /light|lamp|glass|mirror|screen/i.test(source.name)) return source
    let result = converted.get(source)
    if (!result) {
      result = new SchoolRoomMaterial().copy(source)
      // The GLB kept an old onBeforeCompile marker, but could not serialize
      // that shader. Install this node implementation regardless of the marker.
      result.userData.schoolRoomBounceWebGPU = true
      converted.set(source, result)
    }
    return result
  }
  root.traverse(object => {
    if (!(object instanceof Mesh) || object instanceof SkinnedMesh) return
    object.material = Array.isArray(object.material) ? object.material.map(convert) : convert(object.material)
  })
  return converted.size
}
