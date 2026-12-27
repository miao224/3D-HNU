/** After streets.mjs, restore the original broad entrance at 机械院 and stitch
 * four stone flights to their rendered forecourts. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Matrix4, Vector3 } from 'three'
import { assets, decode } from './inspect.mjs'
import { repack } from './repack.mjs'

const visual = 'campus/chunk_core_plaza.glb', collision = 'campus/chunk_core_plaza_collider.glb'
const { scene } = await decode(visual)
const { scene: physics } = await decode(collision)
const masonry = scene.getObjectByName('B_Masonry').geometry
const profile = scene.getObjectByName('B_Profiles_stoneBox')
const entrance = physics.getObjectByName('S_Entrances').geometry
const positions = [...entrance.attributes.position.array]
const point = (g, i) => new Vector3().fromBufferAttribute(g.attributes.position, i)

// Keep untouched batches intact. Fail loudly if an
// upstream survey changes a cut, or this pass runs twice on the same files.
function cut(g, expected, remove) {
  const ids = g.index.array, keep = []
  for (let i = 0; i < ids.length; i += 3) {
    const a = ids[i], b = ids[i+1], c = ids[i+2]
    if (!remove(point(g, a), point(g, b), point(g, c))) keep.push(a, b, c)
  }
  assert.equal((ids.length - keep.length) / 3, expected)
  return keep
}
function indices(g, ids) {
  return { indices: new g.index.array.constructor(ids) }
}
const inStair = p => p.x > 302.45 && p.x < 306.91 && p.z > 144.79 && p.z < 149.26
  && p.y >= -5.5 && p.y < -3.77
const synthetic = (a,b,c) => [a,b,c].every(inStair)
const onSlab = p => p.x > 302.1 && p.x < 308.14 && p.z > 140.88 && p.z < 152.52 && p.y === -3.783203125
const stone = cut(masonry, 44+15, (a,b,c) => synthetic(a,b,c) || [a,b,c].every(onSlab))
const paint = scene.getObjectByName('B_Pigment').geometry
const stripes = cut(paint, 20, synthetic)
const surfaces = cut(entrance, 2, synthetic)
const originalCount = surfaces.length
const skirts = physics.getObjectByName('B_Col_Entrances').geometry
const walls = physics.getObjectByName('B_Col_District').geometry
const crossing = p => p.x > 301.35 && p.x < 301.46 && p.z > 141.16 && p.z < 152.27

// Close the entire cut in the original terrace. Use its four intact
// corners so the apron and the top riser share an identical front edge.
const corners = [[302.1172,140.9297],[302.2070,152.5098],[308.1309,152.4648],[308.0410,140.8828]]
const rim = corners.map(([x,z]) => {
  const i = masonry.index.array.find(i => {
    const v = point(masonry,i)
    return onSlab(v) && Math.abs(v.x-x)<.001 && Math.abs(v.z-z)<.001
  })
  assert(i !== undefined)
  return i
})
stone.push(rim[0],rim[1],rim[2],rim[0],rim[2],rim[3])

const vertices = new Map()
function vertex(p) {
  const key = p.toArray().join('/')
  if (!vertices.has(key)) {
    vertices.set(key, positions.length / 3)
    positions.push(...p.toArray())
  }
  return vertices.get(key)
}
function quad(a,b,c,d) {
  surfaces.push(...[a,b,c,a,c,d].map(vertex))
}

// The sloping, triangular plaza finish belongs to the architectural batch,
// 22 cm above S_Terrain. Its outline includes cuts around the park path.
const trim = []
for (let i=0; i<stone.length; i+=3) {
  const face = stone.slice(i,i+3).map(j => point(masonry,j))
  if (face.every(p => p.x>=292.25 && p.x<=323.25 && p.z>=141 && p.z<=180)
    && face.every(p => Math.abs(p.y - (-4.857 - .01774*(p.x-292.25) - .0053*(p.z-141))) < .006)
    && (face.some(p => p.z<=156.17 && p.x<=302.41) || face.some(p => p.z>167 && p.x>=323))) {
    surfaces.push(...face.map(vertex))
  }
  if (face.every(p => p.x>284 && p.x<292 && p.z>111 && p.z<125 && p.y< -4.5 && p.y> -4.8)
    && face.some(p => p.x>290)) surfaces.push(...face.map(vertex))
  if (face.every(p => p.y === face[0].y) && face.some(p => p.distanceTo(face[0]) > 4)) trim.push(...face)
}

// Each original tread has a 779 mm deep stone core and a projecting
// 45 mm nosing, sometimes flattened into B_Masonry by the batcher.
const blocks = []
for (let i=0; i<profile.count; i++) {
  const m = new Matrix4()
  profile.getMatrixAt(i,m)
  m.premultiply(profile.matrixWorld)
  const size = new Vector3().setFromMatrixScale(m)
  const top = [-.5,.5].flatMap(x => [-.5,.5].map(z => new Vector3(x,.5,z).applyMatrix4(m)))
  if (Math.abs(size.y-.045)<.003) trim.push(...top)
  blocks.push({ top, size, center:new Vector3().setFromMatrixPosition(m) })
}
const level = (p,y) => new Vector3(p.x,y,p.z)
function flight(x,z,dx,dz,count,terrace) {
  const run = new Vector3(dx,0,dz), across = new Vector3(-dz,0,dx)
  const near = blocks.filter(b => Math.abs(b.center.x-x)<4 && Math.abs(b.center.z-z)<3)
  const steps = near.filter(b => Math.abs(b.size.y-.779)<.003 && b.size.x>4 && b.size.z<.4)
    .sort((a,b) => a.center.y-b.center.y)
  assert.equal(steps.length,count)
  const slab = near.find(b => Math.abs(b.size.y-2.721)<.003 && b.size.x>4)
  const landing = terrace ?? slab.top
  const sort = (a,b) => a.dot(across)-b.dot(across)
  const ordered = landing.slice().sort((a,b) => a.dot(run)-b.dot(run))
  const front = ordered.slice(0,2).sort(sort), back = ordered.slice(2).sort(sort)
  const edges = steps.map(({top,size,center}) => {
    const axis = top[0].clone().sub(top[1]).normalize()
    if (axis.dot(run)<0) axis.negate()
    const lips = trim.filter(p => Math.abs(p.y-top[0].y)<.005 &&
      Math.abs(p.clone().sub(center).dot(across)) < size.x/2+.06 &&
      Math.abs(p.clone().sub(center).dot(axis) + size.z/2)<.04)
    assert(lips.length>=4, JSON.stringify({lips,top,size,center}))
    return [-1,1].map(sign => {
      const end = lips.filter(p => (p.clone().sub(center).dot(across))*sign>0)
        .sort((a,b) => a.dot(run)-b.dot(run))[0]
      return level(end,top[0].y)
    })
  })
  // One continuous stair shell. No hidden cross walls between solid treads.
  const bottom = edges[0][0].y-.78
  edges.push(front,back)
  for (let i=0; i<edges.length-1; i++) {
    const [a,b] = edges[i], [d,c] = edges[i+1].map(p => level(p,a.y))
    const lower = i ? edges[i-1][0].y : bottom
    quad(a,b,c,d)
    quad(a,level(a,lower),level(b,lower),b)
    quad(a,d,level(d,bottom),level(a,bottom))
    quad(c,b,level(b,bottom),level(c,bottom))
  }
  const [a,b] = back
  quad(a,b,level(b,bottom),level(a,bottom))
  quad(...[edges[0][1],edges[0][0],a,b].map(p => level(p,bottom)))
}

flight(300,147,1,0,13,rim.map(i => point(masonry,i)))
flight(291.5,118,1,0,3)
flight(258,163,-1,0,10)
flight(326,172,0,1,4)

// Bevel the 22 cm vertical lip where players leave the street. Use the
// same four points for rendering and collision, including the crossfall.
const bevel = [[291.3,141],[291.3,152.4],[292.25,152.4],[292.25,141]].map(([x,z]) =>
  new Vector3(x, (x<292 ? -5.061 : -4.857) - .0053*(z-141), z))
quad(...bevel)
const offset = masonry.attributes.position.count
stone.push(offset,offset+1,offset+2,offset,offset+2,offset+3)

// Meshopt's index predictor depends on sequential vertex allocation. Drop
// unused vertices left by the aperture to avoid inflating the entire batch.
function finish(g, ids, extra = [], tile = 4.25) {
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

function exposedWalks(root) {
  const g = root.getObjectByName('S_Walks').geometry
  const { color, position } = g.attributes
  const ids = g.index.array
  const script = fileURLToPath(new URL('./street_surface.py', import.meta.url))
  const input = JSON.stringify({
    walks: Array.from(ids,i => point(g,i).toArray()),
    steps: surfaces.slice(originalCount).map(i => positions.slice(i*3,i*3+3)),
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

// The wall section previously stopped at the stair. Preserve the actual
// portico piers and glazing on either side of the 3.6 m clear doorway.
const sides = cut(skirts,4,synthetic)
const frame = [...skirts.attributes.position.array]
function panel(x,z,u,v) {
  const i = frame.length/3
  frame.push(x,-3.89,z, u,-3.89,v, u,.17,v, x,.17,z)
  sides.push(i,i+1,i+2,i,i+2,i+3)
}
for (const [x,z,u,v] of [[303.70,143.46,304.63,144.29],[303.78,149.23,304.66,149.93]]) {
  panel(x,z,u,z)
  panel(u,z,u,v)
  panel(u,v,x,v)
  panel(x,v,x,z)
}
panel(307.45,140.9,307.47,144.8)
panel(307.51,149.21,307.54,152.5)

const colliders = {
  S_Entrances: { ...indices(entrance, surfaces), POSITION:new Float32Array(positions) },
  B_Col_Entrances: { ...indices(skirts, sides), POSITION:new Float32Array(frame) },
  B_Col_District: indices(walls, cut(walls,4,(a,b,c) => [a,b,c].every(crossing))),
}
// The south landing reaches x=330.6. Clip the last strip on the far side
// of the x=330 chunk seam with exactly the same world-space triangles.
const east = 'campus/chunk_peach_lake_east.glb'
const eastWalks = exposedWalks((await decode(east)).scene)
repack(new URL(visual,assets), {
  B_Masonry: finish(masonry, stone, bevel.map(p => ({p,color:[122,128,129,255]}))),
  B_Pigment: finish(paint, stripes),
  S_Walks: exposedWalks(scene),
})
repack(new URL(east,assets), { S_Walks: eastWalks })
repack(new URL(collision,assets),colliders)
