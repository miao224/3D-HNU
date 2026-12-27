/** Encode the indexed streams directly. No quantization after stitching. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join, dirname } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { CHUNK_IDS, assets } from './inspect.mjs'
import { reserveRooms } from './fit-rooms.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, 'cache', 'streams')
const output = process.argv.includes('--preview') ? root : fileURLToPath(new URL('campus/', assets))

async function encoder() {
  const global = process.platform === 'win32' ? join(process.env.APPDATA, 'npm', 'node_modules')
    : execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim()
  for (const base of [resolve(here, '../../node_modules'), global, join(global, '@gltf-transform/cli/node_modules')]) {
    const file = join(base, 'meshoptimizer/meshopt_encoder.js')
    if (!existsSync(file)) continue
    const { MeshoptEncoder } = await import(pathToFileURL(file).href)
    await MeshoptEncoder.ready
    return MeshoptEncoder
  }
  throw Error('Install the offline encoder with npm install -g meshoptimizer@1.2.0')
}

const meshopt = await encoder()
const streams = JSON.parse(readFileSync(join(root, 'streams.json'), 'utf8'))
const EXT = 'EXT_meshopt_compression'
const INSTANCE = 'EXT_mesh_gpu_instancing'
const WEBP = 'EXT_texture_webp'
const fields = {
  POSITION: [5126, 'VEC3', 12], NORMAL: [5126, 'VEC3', 12], TEXCOORD_0: [5126, 'VEC2', 8], COLOR_0: [5121, 'VEC4', 4],
  indices: [5125, 'SCALAR', 4], TRANSLATION: [5126, 'VEC3', 12], ROTATION: [5122, 'VEC4', 8],
  SCALE: [5126, 'VEC3', 12], _COLOR_0: [5121, 'VEC4', 4],
}

function glb(json, buffer) {
  let string = JSON.stringify(json)
  const padding = (4 - (Buffer.byteLength(string) % 4)) % 4
  string += ' '.repeat(padding)
  const header = Buffer.alloc(20)
  const length = Buffer.byteLength(string)
  header.write('glTF')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(28 + length + buffer.length, 8)
  header.writeUInt32LE(length, 12)
  header.write('JSON', 16)
  const bin = Buffer.alloc(8)
  bin.writeUInt32LE(buffer.length)
  bin.write('BIN', 4)
  return Buffer.concat([header, Buffer.from(string), bin, buffer])
}

function bounds(buffer) {
  const arr = new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < arr.length; i++) {
    const k = i % 3
    if (arr[i] < min[k]) min[k] = arr[i]
    if (arr[i] > max[k]) max[k] = arr[i]
  }
  assert([...max, ...min].every(Number.isFinite))
  return { min, max }
}

function chunk(id, collider) {
  const extensions = new Set([EXT])
  const data = []
  let pos = 0, decoded = 0
  const json = {
    asset: { version: '2.0', generator: 'DigitalHNU / HNU Walk V4' },
    scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], bufferViews: [], accessors: [],
  }
  const textures = new Map(), materials = new Map()

  function append(view) {
    const byteOffset = pos
    const length = view.byteLength ?? view.length
    const pad = (4 - length % 4) % 4
    pos += length + pad
    data.push(view, Buffer.alloc(pad))
    return { buffer: 0, byteOffset, byteLength: length }
  }

  function texture(name) {
    if (textures.has(name)) return textures.get(name)
    extensions.add(WEBP)
    json.samplers ??= [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }]
    const bytes = readFileSync(join(root, name + '.webp'))
    assert(bytes.byteLength > 0, name)
    const bufferView = json.bufferViews.push(append(bytes)) - 1
    const source = (json.images ??= []).push({ name, bufferView, mimeType: 'image/webp' }) - 1
    const index = (json.textures ??= []).push({ sampler: 0, extensions: { [WEBP]: { source } } }) - 1
    textures.set(name, { index })
    return { index }
  }

  function material(mat, textured) {
    if (materials.has(mat)) return materials.get(mat)
    const pbr = { metallicFactor: mat === 'metal' ? .68 : .02,
      roughnessFactor: mat === 'glass' ? .16 : mat === 'water' ? .28 : mat === 'metal' ? .37 : .88 }
    const def = { name: 'HNU_' + mat, pbrMetallicRoughness: pbr, doubleSided: true }
    if (textured) {
      pbr.baseColorTexture = texture(mat)
      pbr.metallicRoughnessTexture = texture(mat + '-orm')
    }
    if (mat === 'glass') {
      pbr.baseColorFactor = [1, 1, 1, .48]
      def.alphaMode = 'BLEND'
    }
    if (mat === 'lit') def.emissiveFactor = [.35, .18, .036]
    const index = (json.materials ??= []).push(def) - 1
    materials.set(mat, index)
    return index
  }

  function accessor(key, { count, file, data }) {
    let [componentType, type, byteStride] = fields[key]
    let raw = data ?? readFileSync(join(root, file))
    if (raw.length !== count * byteStride) {
      console.error('BAD', id, collider, key, count, byteStride, raw.length, file)
      throw Error('stream size mismatch')
    }
    const elements = key === 'indices'
    if (elements) {
      const array = new Uint32Array(raw.buffer, raw.byteOffset, count)
      if (array.every(v => v < 65535)) {
        byteStride = 2
        componentType = 5123
        raw = Buffer.from(new Uint16Array(array).buffer)
      }
    }
    const mode = elements ? 'TRIANGLES' : 'ATTRIBUTES'
    // Fixed exponent preserves the exact staged floats, including sub-mm
    // trim. Stitched surfaces stay in raw float32 (no chunk-local scaling).
    let source = raw, filter
    if (componentType === 5126) {
      const values = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
      const fixed = new Int32Array(values.length)
      const bits = key === 'SCALE' ? 11 : 10
      const factor = 1 << bits
      let fits = true
      for (let i = 0; i < values.length; i++) {
        const m = values[i] * factor
        if (m !== Math.trunc(m) || Math.abs(m) >= 0x800000) { fits = false; break }
        fixed[i] = (-bits << 24) | (m & 0xffffff)
      }
      if (fits) {
        source = new Uint8Array(fixed.buffer)
        filter = 'EXPONENTIAL'
      }
    }
    if (key === 'ROTATION') {
      const rawQuat = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2)
      const unit = Float32Array.from(rawQuat, v => v / 32767)
      source = meshopt.encodeFilterQuat(unit, count, 8, 15)
      filter = 'QUATERNION'
    }
    const packed = meshopt.encodeGltfBuffer(source, count, byteStride, mode)
    const descriptor = { ...append(packed), byteStride, count, mode, filter }
    const view = { buffer: 1, byteOffset: decoded, byteLength: raw.length, extensions: { [EXT]: descriptor } }
    if (elements) view.target = 34963
    else if (['POSITION', 'NORMAL', 'TEXCOORD_0', 'COLOR_0'].includes(key)) {
      view.target = 34962
      view.byteStride = byteStride
    }
    decoded += (raw.length + 3) & ~3
    const bufferView = json.bufferViews.push(view) - 1
    const attr = { bufferView, componentType, type, count }
    if (key === 'POSITION' || key === 'TRANSLATION') Object.assign(attr, bounds(raw))
    if (componentType === 5121 || componentType === 5122) attr.normalized = true
    return json.accessors.push(attr) - 1
  }

  let triangles = 0, instances = 0
  for (const row of streams) {
    if (row.chunk !== id || collider !== (row.kind === 'collision')) continue
    const { name, mat, kind } = row
    if (collider) {
      const typed = (key, Type) => {
        const data = readFileSync(join(root, row.fields[key].file))
        return new Type(data.buffer, data.byteOffset, row.fields[key].count * (key === 'POSITION' ? 3 : 1))
      }
      const clipped = reserveRooms(id, name, typed('POSITION', Float32Array), typed('indices', Uint32Array))
      if (clipped) {
        row.fields.POSITION = { count: clipped.POSITION.length / 3, data: Buffer.from(clipped.POSITION.buffer) }
        row.fields.indices = { count: clipped.indices.length, data: Buffer.from(clipped.indices.buffer) }
      }
    }
    const attributes = {}, trs = {}, sizes = {}
    const prim = { attributes }
    for (const [key, info] of Object.entries(row.fields)) {
      const before = pos
      const ref = accessor(key, info)
      sizes[key] = pos - before
      if (key === 'indices') prim.indices = ref
      else if (['TRANSLATION', 'SCALE', 'ROTATION', '_COLOR_0'].includes(key)) trs[key] = ref
      else attributes[key] = ref
    }
    const surface = mat === 'stoneBox' ? 'masonry' : kind === 'instances' ? 'trim' : mat
    if (!collider) prim.material = material(surface, 'TEXCOORD_0' in attributes)
    const mesh = json.meshes.push({ name, primitives: [prim] }) - 1
    const node = { name, mesh }
    if (kind === 'instances') {
      extensions.add(INSTANCE)
      node.extensions = { [INSTANCE]: { attributes: trs } }
      instances += row.fields.TRANSLATION.count
    }
    triangles += row.fields.indices.count / 3
    json.scenes[0].nodes.push(json.nodes.push(node) - 1)
    report.push({ id, kind, name, mat, ...sizes })
  }
  json.buffers = [{ byteLength: pos }, { byteLength: decoded, extensions: { [EXT]: { fallback: true } } }]
  json.extensionsRequired = json.extensionsUsed = [...extensions]
  const file = 'chunk_' + id + (collider ? '_collider' : '') + '.glb'
  const content = glb(json, Buffer.concat(data))
  writeFileSync(join(output, file), content)
  const stats = { file, bytes: content.byteLength, triangles, meshes: json.meshes.length, instances }
  console.log(stats)
  return stats
}

const report = []
const results = CHUNK_IDS.flatMap(id => [chunk(id, false), chunk(id, true)])
const total = results.reduce((sum, r) => sum + r.bytes, 0)
const walls = results.filter(r => r.file.includes('collider')).reduce((sum, r) => sum + r.triangles, 0)
const calls = results.filter(r => !r.file.includes('collider')).reduce((sum, r) => sum + r.meshes, 0)
console.log({ total, walls, calls })
writeFileSync(join(root, 'sizes.json'), JSON.stringify({ total, walls, calls, results, report }))
if (!process.argv.includes('--preview')) {
  assert(total <= 24_000_000)
  assert(walls <= 51_000)
  assert(calls <= 120)
}
