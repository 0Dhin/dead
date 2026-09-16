/** Reuse identical exported materials before GLTFLoader creates render resources.
 * Keep the original table/indices valid for extensions; only redirect primitive
 * references. Names and extras participate, so lighting semantics are preserved. */
export function shareSchoolMaterials(json: {
  materials?: unknown[]
  meshes?: { primitives: { material?: number }[] }[]
}) {
  const first = new Map<string, number>()
  const canonical = (json.materials ?? []).map((material, index) => {
    const key = JSON.stringify(material)
    const existing = first.get(key)
    if (existing !== undefined) return existing
    first.set(key, index)
    return index
  })
  for (const mesh of json.meshes ?? []) for (const primitive of mesh.primitives) {
    if (primitive.material !== undefined && canonical[primitive.material] !== undefined) {
      primitive.material = canonical[primitive.material]
    }
  }
  return canonical.length - first.size
}
