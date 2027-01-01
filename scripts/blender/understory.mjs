// Re-run from the repository root after replacing campus meshes or trees.
// Place tufts only on broad, nearly level grass around an existing tree.
// The collision mesh alone misses the raised beds and some walkways.
import { readFile, writeFile } from 'node:fs/promises'
import { Color, Matrix4, Vector3 } from 'three'
import { assets, decode } from './inspect.mjs'

const { trees, chunks } = JSON.parse(await readFile(new URL('campus/manifest.json', assets)))
const turf = new Color(), matrix = new Matrix4()
const key = (x,z) => x * 65536 + z
const grid = new Map()
const points = trees.map(({ position: [x,y,z] }) => {
  const patch = [{ x, y, z }]
  for (const radius of [.42, .86, 1.25]) {
    for (let j = 0; j < 16; j++) {
      const angle = j * Math.PI / 8 + radius
      patch.push({ x: x + radius*Math.cos(angle), y, z: z + radius*Math.sin(angle) })
    }
  }
  for (const p of patch) {
    const id = key(Math.floor(p.x / 4), Math.floor(p.z / 4))
    if (!grid.has(id)) grid.set(id, [])
    grid.get(id).push(p)
  }
  return patch
})
function face(a,b,c,grass) {
  const u = b.x-a.x, v = b.z-a.z, s = c.x-a.x, t = c.z-a.z
  const det = u*t-v*s
  if (Math.abs(det) < .0001) return
  const x1 = Math.floor(Math.max(a.x,b.x,c.x)/4), z1 = Math.floor(Math.max(a.z,b.z,c.z)/4)
  for (let x = Math.floor(Math.min(a.x,b.x,c.x)/4); x <= x1; x++) {
    for (let z = Math.floor(Math.min(a.z,b.z,c.z)/4); z <= z1; z++) {
      const samples = grid.get(key(x,z))
      if (!samples) continue
      for (const p of samples) {
        const i = ((p.x-a.x)*t - (p.z-a.z)*s) / det
        const j = ((p.z-a.z)*u - (p.x-a.x)*v) / det
        if (i < 0 || j < 0 || i+j > 1) continue
        const y = a.y + (b.y-a.y)*i + (c.y-a.y)*j
        if (Math.abs(y-p.y) > .6 || p.top > y) continue
        p.top = y
        p.grass = grass
      }
    }
  }
}
const a = new Vector3(), b = new Vector3(), c = new Vector3()
for (const chunk of chunks) {
  const { meshes } = await decode(chunk.url.slice('assets/'.length))
  for (const o of meshes) {
    if (!/^S_|^B_(Pigment|Masonry|Tile|Profiles_(box|stoneBox))$/.test(o.name)) continue
    const { position, color } = o.geometry.attributes
    const ids = o.geometry.index.array
    for (let i=0; i<(o.count ?? 1); i++) {
      if (o.isInstancedMesh) {
        o.getMatrixAt(i, matrix)
        matrix.premultiply(o.matrixWorld)
      } else matrix.copy(o.matrixWorld)
      const green = o.instanceColor && turf.fromBufferAttribute(o.instanceColor,i).getHex() === 0x81b862
      for (let j=0; j<ids.length; j+=3) {
        a.fromBufferAttribute(position, ids[j]).applyMatrix4(matrix)
        b.fromBufferAttribute(position, ids[j+1]).applyMatrix4(matrix)
        c.fromBufferAttribute(position, ids[j+2]).applyMatrix4(matrix)
        const grass = o.name === 'S_Terrain' || green ||
          (color && turf.fromBufferAttribute(color,ids[j]).getHex() === 0x81b862)
        face(a,b,c,!!grass)
      }
    }
  }
}
const beds = {}
for (const [i, patch] of points.entries()) {
  const { x, top, z } = patch[0]
  // Fit the local grade, then reject steps, road edges and steep banks.
  if (!patch.every(p => p.grass)) continue
  const slope = axis => patch.reduce((s,p) => s + (p[axis]-patch[0][axis])*(p.top-top),0) /
    patch.reduce((s,p) => s + (p[axis]-patch[0][axis])**2,0)
  const dx = slope('x'), dz = slope('z')
  if (Math.hypot(dx,dz) < .23 &&
      patch.every(p => Math.abs(p.top - top - (p.x-x)*dx - (p.z-z)*dz) < .018)) {
    beds[trees[i].id] = [x,top,z,dx,dz].map(n => +n.toFixed(3))
  }
}
console.log('Grass patches', Object.keys(beds).length)
await writeFile(new URL('../../src/world/understory.json', import.meta.url), JSON.stringify(beds).replaceAll('],','],\n')+'\n')
