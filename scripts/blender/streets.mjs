/** Final Meshopt pass. Preserve all non-pavement streams byte for byte. */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { repack } from './repack.mjs'
import { reserveRooms } from './fit-rooms.mjs'
import { assets, CHUNK_IDS, readCampus, readColliders } from './inspect.mjs'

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

for (const id of CHUNK_IDS) {
  const patches = project(id)
  for (const name in patches) {
    patches[name] = streams(patches[name], name === 'S_Terrain' ? 9 : name === 'S_Roads' ? 5.6 : 4)
  }
  repack(new URL('campus/chunk_' + id + '.glb', assets), patches)
}
