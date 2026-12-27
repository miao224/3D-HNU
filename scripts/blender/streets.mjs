/** Final Meshopt pass. Preserve all non-pavement streams byte for byte. */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { reserveRooms } from './fit-rooms.mjs'
import { assets, CHUNK_IDS, readCampus, readColliders } from './inspect.mjs'

const globalRoot = process.platform === 'win32' ? join(process.env.APPDATA, 'npm/node_modules')
  : execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim()
const encoder = [resolve('node_modules'), globalRoot, join(globalRoot, '@gltf-transform/cli/node_modules')]
  .map(root => join(root, 'meshoptimizer/meshopt_encoder.js')).find(file => existsSync(file))
const { MeshoptEncoder } = await import(pathToFileURL(encoder).href)
await MeshoptEncoder.ready
const campus = await readCampus(), collisions = await readColliders()

function project(id) {
  const ground = [], paint = {}
  for (const { name, geometry } of collisions[id].meshes) {
    if (!/^(S_|B_Col_Denggao)/.test(name) || name === 'S_BridgeGarden') continue
    const p = geometry.attributes.position.array
    for (const i of geometry.index.array) ground.push(p[i*3], p[i*3+1], p[i*3+2])
  }
  for (const { name, geometry } of campus[id].meshes) {
    if (!/^S_(Roads|Walks)$/.test(name)) continue
    const { position, color } = geometry.attributes
    const colors = new Uint32Array(color.array.buffer, color.array.byteOffset, color.count)
    const groups = paint[name] = {}
    for (const i of geometry.index.array) (groups[colors[i]] ??= []).push(position.getX(i), position.getZ(i))
  }
  const script = fileURLToPath(new URL('./street_surface.py', import.meta.url))
  const result = JSON.parse(execFileSync('python', [script], { input: JSON.stringify({ ground, paint }), maxBuffer: 64 << 20 }))
  // Apply the same doorway cutouts on grass as on the packed collision
  // terrain. Runtime interior masking alone left grass across the south ramp.
  const { geometry } = campus[id].meshes.find(m => m.name === 'S_Terrain')
  const { position, color } = geometry.attributes
  const rgba = new Uint32Array(color.array.buffer, color.array.byteOffset, color.count)
  const groups = Object.groupBy(geometry.index.array, i => rgba[i])
  for (const [key, indices] of Object.entries(groups)) {
    const cut = reserveRooms(id, 'S_Terrain', position.array, indices)
    const p = cut?.POSITION ?? position.array
    const out = (result.S_Terrain ??= {})[key] = []
    for (const i of cut?.indices ?? indices) out.push(p[i*3], p[i*3+1], p[i*3+2])
  }
  return result
}

function streams(patches, tile) {
  const positions = [], colors = [], uv = [], indices = [], lookup = new Map()
  for (const [color, points] of Object.entries(patches)) {
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i], y = Math.round(points[i+1]*10000)/10000, z = points[i+2]
      const key = [x,y,z,color].join('/')
      if (!lookup.has(key)) {
        lookup.set(key, colors.length)
        positions.push(x,y,z)
        colors.push(Number(color))
        uv.push(Math.round(x*1024/tile)/1024, Math.round(z*1024/tile)/1024)
      }
      indices.push(lookup.get(key))
    }
  }
  return { POSITION: new Float32Array(positions), COLOR_0: new Uint32Array(colors),
    TEXCOORD_0: new Float32Array(uv), indices: colors.length < 65535 ? new Uint16Array(indices) : new Uint32Array(indices) }
}

function repack(id, patches) {
  const url = new URL('campus/chunk_' + id + '.glb', assets)
  const file = readFileSync(url), end = 20 + file.readUInt32LE(12)
  const json = JSON.parse(file.subarray(20, end)), bin = file.subarray(end+8)
  const replacements = new Map()
  for (const mesh of json.meshes) {
    if (!patches[mesh.name]) continue
    const primitive = mesh.primitives[0]
    const fields = streams(patches[mesh.name], mesh.name === 'S_Terrain' ? 9 : mesh.name === 'S_Roads' ? 5.6 : 4)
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
  console.log(id, file.length, '->', header.readUInt32LE(8))
}

for (const id of CHUNK_IDS) repack(id, project(id))
