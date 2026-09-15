// Independently verify the written artifact with the game's Three.js decoder.
// node docs/verify-school-compression.mjs before.gltf after.gltf
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
await MeshoptDecoder.ready
const files = process.argv.slice(2).map(f => path.resolve(f))
assert(files.length === 2, 'Supply before.gltf and after.gltf')
const maps = files.map(f => JSON.parse(fs.readFileSync(f)))
const buffers = maps.map((g,i) => g.buffers.map(b => b.uri ? fs.readFileSync(path.join(path.dirname(files[i]),b.uri)) : null))
const bytes = (i,v) => buffers[i][v.buffer].subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)
const start = performance.now()
for (const [i, view] of maps[0].bufferViews.entries()) {
  const v = maps[1].bufferViews[i], e = v.extensions?.EXT_meshopt_compression
  let result
  if (e) {
    result = new Uint8Array(e.count * e.byteStride)
    MeshoptDecoder.decodeGltfBuffer(result,e.count,e.byteStride,bytes(1,e),e.mode,e.filter)
  } else result = bytes(1,v)
  assert(Buffer.from(result).equals(bytes(0,view)), 'Changed geometry buffer ' + i)
}
for (const key of ['nodes','meshes','accessors','materials','textures','images','samplers','scenes','scene']) assert.deepEqual(maps[0][key],maps[1][key],key)
for (const image of maps[0].images) {
  if (!image.uri) continue
  const a = fs.readFileSync(path.join(path.dirname(files[0]),image.uri))
  const b = fs.readFileSync(path.join(path.dirname(files[1]),image.uri))
  assert(a.equals(b), 'Changed image ' + image.uri)
}
console.log(JSON.stringify({verifiedViews:maps[0].bufferViews.length,verifiedImages:maps[0].images.length,decodeAndCompareMs:Math.round(performance.now()-start),unchanged:true}))
