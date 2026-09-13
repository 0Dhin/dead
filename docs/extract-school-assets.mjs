// One-time lossless extraction: node docs/extract-school-assets.mjs source.glb
// Keeps texture bytes, accessor data, node transforms and material properties.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
const source = process.argv[2]
if (!source) throw new Error('Pass the source School GLB path')
const bytes = fs.readFileSync(source)
const jsonLength = bytes.readUInt32LE(12)
const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString())
const binary = bytes.subarray(28 + jsonLength)
const out = path.resolve('site/public/school')
fs.mkdirSync(out, { recursive: true })
const oldViews = gltf.bufferViews
const imageViews = new Set(gltf.images.map(image => image.bufferView).filter(i => i !== undefined))
for (const image of gltf.images) {
  if (image.bufferView === undefined) continue
  const view = oldViews[image.bufferView]
  const data = binary.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)
  const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[image.mimeType]
  if (!extension) throw new Error('Unsupported image mime type: ' + image.mimeType)
  image.uri = createHash('sha256').update(data).digest('hex').slice(0, 20) + '.' + extension
  fs.writeFileSync(path.join(out, image.uri), data)
  delete image.bufferView
}
const remap = new Map(), views = [], buffers = []
let offset = 0, chunks = []
function flush() {
  if (!chunks.length) return
  const mesh = Buffer.concat(chunks)
  const uri = createHash('sha256').update(mesh).digest('hex').slice(0, 20) + '.bin'
  fs.writeFileSync(path.join(out, uri), mesh)
  buffers.push({ uri, byteLength: mesh.length }); chunks = []; offset = 0
}
oldViews.forEach((view, index) => {
  if (imageViews.has(index)) return
  if (offset + view.byteLength + 4 > 16 * 1024 * 1024) flush()
  const pad = (4 - offset % 4) % 4
  if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad }
  remap.set(index, views.length)
  views.push({ ...view, buffer: buffers.length, byteOffset: offset })
  chunks.push(binary.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength))
  offset += view.byteLength
})
function remapViews(value) {
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    if (key === 'bufferView' && typeof child === 'number') {
      if (!remap.has(child)) throw new Error('Unexpected image buffer reference')
      value[key] = remap.get(child)
    } else remapViews(child)
  }
}
remapViews(gltf)
gltf.bufferViews = views
flush()
gltf.buffers = buffers
fs.writeFileSync(path.join(out, 'school.gltf'), JSON.stringify(gltf))
const files = fs.readdirSync(out).map(name => ({ name, bytes: fs.statSync(path.join(out, name)).size }))
if (files.some(file => file.bytes >= 25 * 1024 * 1024)) throw new Error('An extracted resource exceeds the host asset limit')
console.log(JSON.stringify({ files: files.length, totalBytes: files.reduce((n, f) => n + f.bytes, 0), largest: files.sort((a,b)=>b.bytes-a.bytes).slice(0, 3) }, null, 2))
