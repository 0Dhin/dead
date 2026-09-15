// Lossless school geometry compression; images remain unchanged external files.
// Usage: node docs/compress-school-assets.mjs source.gltf output.gltf encoder.mjs
// The encoder is Meshoptimizer's official meshopt_encoder.js (build-time only).
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

const [sourceArg, outputArg, encoderArg] = process.argv.slice(2)
assert(sourceArg && outputArg && encoderArg, 'Supply source.gltf, output.gltf and the official encoder module')
const source = path.resolve(sourceArg), output = path.resolve(outputArg)
assert(source !== output, 'Preserve a separate original snapshot')
const { MeshoptEncoder } = await import(pathToFileURL(path.resolve(encoderArg)).href)
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready])
const g = JSON.parse(fs.readFileSync(source))
assert(!g.extensionsUsed?.includes('EXT_meshopt_compression'), 'Already compressed')
const bins = g.buffers.map(b => fs.readFileSync(path.resolve(path.dirname(source), b.uri)))
const indexViews = new Set(g.meshes.flatMap(m => m.primitives.map(p => p.indices)).filter(i => i !== undefined).map(i => g.accessors[i].bufferView))
const sizes = {5120:1,5121:1,5122:2,5123:2,5125:4,5126:4}
const dimensions = {SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16}
const groups = [[]], lengths = [0]
let fallbackSize = 0, compressedViews = 0
function append(bytes) {
  let buffer = groups.length - 1
  if (lengths[buffer] && lengths[buffer] + bytes.length > 16 * 1024 * 1024) {
    buffer++; groups.push([]); lengths.push(0)
  }
  const byteOffset = lengths[buffer]
  groups[buffer].push(bytes); lengths[buffer] += bytes.length
  const pad = (4 - lengths[buffer] % 4) % 4
  if (pad) { groups[buffer].push(Buffer.alloc(pad)); lengths[buffer] += pad }
  return {buffer, byteOffset}
}
for (const [i, view] of g.bufferViews.entries()) {
  const original = bins[view.buffer].subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)
  const accessors = g.accessors.filter(a => a.bufferView === i)
  const a = accessors[0], mode = indexViews.has(i) ? 'INDICES' : 'ATTRIBUTES'
  const stride = a && (mode === 'INDICES' ? sizes[a.componentType] : view.byteStride || sizes[a.componentType] * dimensions[a.type])
  const count = original.length / stride
  let encoded
  if (a && !a.sparse && Number.isInteger(count) && stride > 0 && stride <= 256 && (mode === 'INDICES' ? [2,4].includes(stride) : stride % 4 === 0)) {
    const candidate = MeshoptEncoder.encodeGltfBuffer(original, count, stride, mode)
    const decoded = new Uint8Array(original.length)
    MeshoptDecoder.decodeGltfBuffer(decoded, count, stride, candidate, mode)
    assert(Buffer.from(decoded).equals(original), 'Byte mismatch in view ' + i)
    if (candidate.length + 64 < original.length) encoded = Buffer.from(candidate)
  }
  if (encoded) {
    const storage = append(encoded)
    view.buffer = -1; view.byteOffset = fallbackSize
    fallbackSize = (fallbackSize + original.length + 3) & ~3
    view.extensions = {...view.extensions, EXT_meshopt_compression:{...storage, byteLength:encoded.length, byteStride:stride, count, mode, filter:'NONE'}}
    compressedViews++
  } else Object.assign(view, append(original))
}
const fallback = groups.length
for (const view of g.bufferViews) if (view.buffer === -1) view.buffer = fallback
fs.mkdirSync(path.dirname(output), {recursive:true})
g.buffers = groups.map(chunks => {
  const bytes = Buffer.concat(chunks)
  const uri = createHash('sha256').update(bytes).digest('hex').slice(0,20) + '.bin'
  fs.writeFileSync(path.join(path.dirname(output), uri), bytes)
  return {uri, byteLength:bytes.length}
})
g.buffers.push({byteLength:fallbackSize, extensions:{EXT_meshopt_compression:{fallback:true}}})
g.extensionsUsed = [...new Set([...(g.extensionsUsed ?? []), 'EXT_meshopt_compression'])]
g.extensionsRequired = [...new Set([...(g.extensionsRequired ?? []), 'EXT_meshopt_compression'])]
fs.writeFileSync(output, JSON.stringify(g))
console.log(JSON.stringify({compressedViews, beforeBytes:bins.reduce((s,b)=>s+b.length,0), afterBytes:lengths.reduce((s,n)=>s+n,0), byteExact:true}))
