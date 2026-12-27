/** Replace selected Meshopt streams, retaining all other compressed data verbatim. */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const globalRoot = process.platform === 'win32' ? join(process.env.APPDATA, 'npm/node_modules')
  : execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim()
const encoder = [resolve('node_modules'), globalRoot, join(globalRoot, '@gltf-transform/cli/node_modules')]
  .map(root => join(root, 'meshoptimizer/meshopt_encoder.js')).find(file => existsSync(file))
const { MeshoptEncoder } = await import(pathToFileURL(encoder).href)
await MeshoptEncoder.ready

export function repack(url, patches) {
  const file = readFileSync(url), end = 20 + file.readUInt32LE(12)
  const json = JSON.parse(file.subarray(20, end)), bin = file.subarray(end+8)
  const replacements = new Map()
  for (const mesh of json.meshes) {
    if (!patches[mesh.name]) continue
    const primitive = mesh.primitives[0]
    const fields = patches[mesh.name]
    for (const [key, values] of Object.entries(fields)) {
      const elements = key === 'indices'
      const a = json.accessors[elements ? primitive.indices : primitive.attributes[key]]
      const v = json.bufferViews[a.bufferView], e = v.extensions.EXT_meshopt_compression
      if (elements) {
        a.componentType = values.BYTES_PER_ELEMENT === 2 ? 5123 : 5125
        e.byteStride = values.BYTES_PER_ELEMENT
      }
      e.count = a.count = values.byteLength / e.byteStride
      if (key === 'POSITION') {
        a.min.fill(Infinity)
        a.max.fill(-Infinity)
        values.forEach((x,i) => {
          a.min[i%3] = Math.min(a.min[i%3], x)
          a.max[i%3] = Math.max(a.max[i%3], x)
        })
      }
      delete e.filter
      v.byteLength = values.byteLength
      replacements.set(v, MeshoptEncoder.encodeGltfBuffer(new Uint8Array(values.buffer), e.count, e.byteStride, e.mode))
    }
  }
  const chunks = []
  let offset = 0, decoded = 0
  for (const v of json.bufferViews) {
    const e = v.extensions?.EXT_meshopt_compression, src = e ?? v
    const data = replacements.get(v) ?? bin.subarray(src.byteOffset, src.byteOffset+src.byteLength)
    const padding = (-data.length) & 3
    chunks.push(data, Buffer.alloc(padding))
    src.byteOffset = offset
    src.byteLength = data.length
    offset += data.length + padding
    if (e) {
      v.byteOffset = decoded
      decoded += (v.byteLength+3) & ~3
    }
  }
  json.buffers[0].byteLength = offset
  json.buffers[1].byteLength = decoded
  const body = Buffer.from(JSON.stringify(json)), pad = Buffer.alloc((-body.length)&3, 32)
  const header = file.subarray(0,20), binary = file.subarray(end,end+8)
  header.writeUInt32LE(28+body.length+pad.length+offset,8)
  header.writeUInt32LE(body.length+pad.length,12)
  binary.writeUInt32LE(offset,0)
  writeFileSync(url,Buffer.concat([header,body,pad,binary,...chunks]))
  console.log(url.pathname, file.length, '->', header.readUInt32LE(8))
}
