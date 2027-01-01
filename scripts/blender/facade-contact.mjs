// Offline projected ambient obscurance. Run with Node >=22.2 after a facade export.
// Input is the shipped DigitalHNU geometry. This intentionally excludes runtime
// interiors, characters, fixtures and the sun. R = occlusion, G = front depth, B = overhead shelter.
import { readFileSync, writeFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'
import { Matrix4, Vector3 } from 'three'
import { assets, decode } from './inspect.mjs'

const manifest = JSON.parse(readFileSync(new URL('campus/manifest.json', assets)))
const width = 1920, height = 1344
const pixels = Buffer.alloc((width * 3 + 1) * height)

function triangle(z, width, h, a, b, c) {
  const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x)))
  const x1 = Math.min(width - 1, Math.floor(Math.max(a.x, b.x, c.x)))
  const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y)))
  const y1 = Math.min(h - 1, Math.floor(Math.max(a.y, b.y, c.y)))
  if (x0 > x1 || y0 > y1) return
  const bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y
  const det = bx * cy - by * cx
  if (Math.abs(det) < 1e-6) return
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const u = ((x - a.x) * cy - (y - a.y) * cx) / det
    const v = ((y - a.y) * bx - (x - a.x) * by) / det
    if (u < 0 || v < 0 || u + v > 1) continue
    const d = a.z + (b.z - a.z) * u + (c.z - a.z) * v
    const i = y * width + x
    if (d > -20 && d < 12 && d > z[i]) z[i] = d
  }
}

// Original two tiles retain 12 pixels/metre. Pack 18 smaller elevations
// at 8 pixels/metre beside them, using actual front planes from the GLBs.
const sites = []
let currentChunk, meshes
async function bake(zone, left, top, width, h, ppm) {
  if (currentChunk !== zone.chunkId) {
    currentChunk = zone.chunkId
    meshes = (await decode('campus/chunk_' + currentChunk + '.glb')).meshes
  }
  const origin = new Vector3(...zone.entrancePosition)
  const [s, , c] = zone.portal.normal
  sites.push({id:zone.id, position:origin.toArray(), axis:[s,c], tile:[left,top,width,h], ppm})
  const z = new Float32Array(h * width).fill(-100)
  const matrix = new Matrix4(), a = new Vector3(), b = new Vector3(), d = new Vector3()
  for (const mesh of meshes) {
    if (!mesh.name.startsWith('B_')) continue
    const { attributes: { position }, index } = mesh.geometry
    const project = (v, j) => {
      v.fromBufferAttribute(position, index.array[j]).applyMatrix4(matrix).sub(origin)
      const depth = v.x * s + v.z * c
      v.set((width / (2 * ppm) + v.x * c - v.z * s) * ppm - .5, (4 + v.y - depth * .16) * ppm - .5, depth)
    }
    for (let n = 0; n < (mesh.isInstancedMesh ? mesh.count : 1); n++) {
      if (mesh.isInstancedMesh) {
        mesh.getMatrixAt(n, matrix)
        matrix.premultiply(mesh.matrixWorld)
        if (a.setFromMatrixPosition(matrix).distanceTo(origin) > 70 + matrix.getMaxScaleOnAxis() * 2) continue
      } else matrix.copy(mesh.matrixWorld)
      for (let j = 0; j < index.count; j += 3) {
        project(a, j); project(b, j + 1); project(d, j + 2)
        triangle(z, width, h, a, b, d)
      }
    }
  }
  // A short, sky-weighted horizon search in the elevation depth buffer.
  // Reject unrelated buildings, bias the contact and soften the distance falloff.
  const rays = Array.from({ length: 16 }, (_, i) => {
    const angle = i * Math.PI / 8
    const taps = [1, 2, 3, 5, 8, 12, 19, 28, 40].map(r => ({
      dx: Math.round(Math.cos(angle) * r), dy: Math.round(Math.sin(angle) * r), t: r / ppm,
    }))
    return { taps, weight: (1 + .53 * Math.sin(angle)) / 16 }
  })
  for (let y = 0; y < h; y++) for (let x = 0; x < width; x++) {
    const depth = z[y * width + x]
    if (depth === -100) continue
    let occlusion = 0, overhang = 0
    for (const { taps, weight } of rays) {
      let peak = 0
      for (const { dx, dy, t } of taps) {
        if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= h) continue
        const delta = z[(y + dy) * width + x + dx] - depth - .024
        if (delta <= 0 || delta > 8) continue
        const horizon = delta / Math.sqrt(delta * delta + t * t)
        peak = Math.max(peak, horizon / (1 + t * .88 + delta * .12))
      }
      occlusion += peak * weight
      if (weight > .077) overhang += peak * .2
    }
    const i = (y + top) * stride + 1 + (x + left) * 3
    pixels[i] = Math.round(255 * Math.min(1, occlusion))
    pixels[i + 1] = Math.round(255 * (depth + 20) / 32)
    pixels[i + 2] = Math.round(255 * Math.min(1, overhang))
  }
}

const stride = width * 3 + 1
// East-facing academy entrance and west-facing auditorium, from the
// existing game geometry. These do not define new doors or landmarks.
const facades = manifest.interiors.concat([
  {id:'yuelu_gate',chunkId:'yuelu_academy',entrancePosition:[-199.4,3.54,-88.5],portal:{normal:[1,0,0]}},
  {id:'grand_auditorium',chunkId:'yuelu_academy',entrancePosition:[-160.87,3.53,-64.75],portal:{normal:[-1,0,0]}},
])
let n = 0
for (const zone of facades.sort((a,b)=>a.chunkId.localeCompare(b.chunkId))) {
  if (zone.id === 'main_library') await bake(zone,0,0,768,576,12)
  else if (zone.id === 'dorm_14') await bake(zone,0,576,768,336,12)
  else {
    if (n >= 18) throw Error('Repack atlas before adding elevations')
    await bake(zone,768 + (n%3)*384,Math.floor(n/3)*224,384,224,8)
    n++
  }
}
const meta = new URL('../../src/world/facade-sites.json',import.meta.url)
const layout = JSON.stringify({width,height,sites},null,2)+'\n'
if (process.argv.includes('--write')) writeFileSync(meta,layout)
else if (readFileSync(meta,'utf8').replaceAll('\r\n','\n') !== layout) throw Error('Stale facade-sites.json')

// Lossless RGB8 data, no colour profile. Rows start at the bottom of each facade.
function chunk(type, data) {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length)
  out.write(type, 4)
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4)
  return out
}
const header = Buffer.alloc(13)
header.writeUInt32BE(width); header.writeUInt32BE(height, 4)
header[8] = 8; header[9] = 2
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
  chunk('IDAT', deflateSync(pixels, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
const file = new URL('../../src/world/facade-contact.png', import.meta.url)
if (process.argv.includes('--write')) writeFileSync(file, png)
else if (!readFileSync(file).equals(png)) throw Error('Rebake facade-contact.png with --write')
console.log(width, height, png.length)
