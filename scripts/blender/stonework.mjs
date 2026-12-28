import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Vector3 } from 'three'

const point = (g, i) => new Vector3().fromBufferAttribute(g.attributes.position, i)
function indices(g, ids) {
  return { indices: new g.index.array.constructor(ids) }
}

// Meshopt's index predictor depends on sequential vertex allocation. Drop
// unused vertices left by the aperture to avoid inflating the entire batch.
export function finish(g, ids, extra = [], tile = 4.25) {
  const original = [...new Set(ids)].sort((a,b) => a-b)
  const remap = new Map(original.map((j,i) => [j,i]))
  const fields = indices(g,ids.map(j => remap.get(j)))
  for (const [name, key] of [['position','POSITION'],['color','COLOR_0'],['uv','TEXCOORD_0']]) {
    const attr = g.attributes[name]
    if (!attr) continue
    const { array, itemSize } = attr
    const values = new array.constructor(original.length*itemSize)
    original.forEach((j,i) => {
      if (j>=attr.count) {
        const { p, color } = extra[j-attr.count]
        values.set(name==='position' ? p.toArray() : name==='color' ? color : [p.x/tile,p.z/tile],i*itemSize)
      } else {
        for (let k=0; k<itemSize; k++) values[i*itemSize+k] = array[j*itemSize+k]
      }
    })
    fields[key] = values
  }
  return fields
}

export function exposedWalks(root, steps) {
  const g = root.getObjectByName('S_Walks').geometry
  const { color, position } = g.attributes
  const ids = g.index.array
  const script = fileURLToPath(new URL('./street_surface.py', import.meta.url))
  const input = JSON.stringify({
    walks: Array.from(ids,i => point(g,i).toArray()),
    steps,
  })
  const changes = JSON.parse(execFileSync('python', [script,'--trim'], { input, maxBuffer:16<<20 }))
  const keep = [], extra = []
  for (let i=0; i<ids.length; i+=3) {
    const rest = changes[i/3]
    if (!rest) keep.push(ids[i],ids[i+1],ids[i+2])
    else for (const v of rest) {
      keep.push(position.count + extra.length)
      extra.push({ p:new Vector3(...v), color:color.array.slice(ids[i]*4,ids[i]*4+4) })
    }
  }
  return finish(g,keep,extra,4)
}
