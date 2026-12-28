/** Final pass of forecourts.mjs. Restore the original nine broad treads
 * of H_library_总馆_石阶与前庭, including the cut down the middle. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Matrix4, Vector3 } from 'three'
import { assets, decode } from './inspect.mjs'
import { plantedFixtures } from './planters.mjs'
import { repack } from './repack.mjs'
import { finish, exposedWalks } from './stonework.mjs'

const visual = 'campus/chunk_core_plaza.glb', collision = 'campus/chunk_core_plaza_collider.glb'
const { scene } = await decode(visual)
const { scene: physics } = await decode(collision)
const yaw = .06083752, origin = new Vector3(46, 0, -57.758), up = new Vector3(0,1,0)
const local = p => p.clone().sub(origin).applyAxisAngle(up,-yaw)
const world = (x,y,z) => new Vector3(x,y,z).applyAxisAngle(up,yaw).add(origin)
const level = (p,y) => new Vector3(p.x,y,p.z)
const point = (g,i) => new Vector3().fromBufferAttribute(g.attributes.position,i)

function cut(root,name,remove) {
  const g = root.getObjectByName(name).geometry, ids = g.index.array
  const keep = [], extra = []
  for (let i=0; i<ids.length; i+=3) {
    const a = ids[i], b = ids[i+1], c = ids[i+2]
    const p = point(g,a)
    if (!remove || p.x<24 || p.x>70 || p.z< -71 || p.z> -44 ||
        !remove([local(p),local(point(g,b)),local(point(g,c))],g.attributes.color?.array[a*4])) keep.push(a,b,c)
  }
  const removed = (ids.length-keep.length)/3
  if (remove) console.log(name, 'removed', removed)
  function quad([a,b,c,d], color) {
    const offset = g.attributes.position.count+extra.length
    for (const p of [a,b,c,d]) extra.push({p,color})
    keep.push(offset,offset+1,offset+2,offset,offset+2,offset+3)
  }
  return { quad, removed, patch: () => finish(g,keep,extra) }
}

// Remove the synthetic 4.4 m flight, its yellow strips and the remaining
// cut stonework. Keep the independent portico, threshold mat and lintel.
const apron = p => Math.abs(p.x)<2.21 && p.z>=-12.21 && p.z<8.41 && p.y>=0 && p.y<1.72
const steps = p => p.x> -8.29 && p.x<11.48 && p.z>6.94 && p.z<10.82 && p.y>.18 && p.y<1.72
const terrace = p => p.x> -7.82 && p.x<11.01 && p.z> -1.42 && p.z<7 && p.y>.14 && p.y<1.72
const stone = cut(scene,'B_Masonry',(face,r) =>
  ((r===112 || r===163) && face.every(apron)) || (r===143 && (face.every(steps) || face.every(terrace))))
const paint = cut(scene,'B_Pigment',(face,r) =>
  (r===237 && face.every(apron)) || (r===101 && face.every(steps)))
const entry = cut(physics,'S_Entrances',face => face.every(apron))
const skirt = cut(physics,'B_Col_Entrances',face => face.every(p => apron(p) && Math.abs(p.x)>2.19))
assert.equal(stone.removed,243)
assert.equal(paint.removed,196)
assert.equal(entry.removed,4)
assert.equal(skirt.removed,8)
// Retire the coarse facade ribbons across the stair and its planter wings.
// The actual beds and portico piers now have their own solid volumes.
const walls = cut(physics,'B_Col_Library',face => face.every(p =>
  p.x> -17.1 && p.x<20.25 && p.z>5.8 && p.z<11.8 && p.y<2.01))
assert.equal(walls.removed,26)

const cover = []
function surface(points, color) {
  entry.quad(points)
  if (color) stone.quad(points,color)
  for (const i of [0,1,2,0,2,3]) cover.push(points[i].toArray())
}
const granite = [143,133,113,255], riser = [101,92,79,255]
const left = -8.278, right = 11.469
const edge = (z,y) => [world(left,y,z),world(right,y,z)]
// The bottom two projecting caps survived the aperture as complete instances.
// Use their exact leading edges, including the small yaw difference.
const profiles = scene.getObjectByName('B_Profiles_stoneBox'), caps = []
for (let i=0; i<profiles.count; i++) {
  const m = new Matrix4()
  profiles.getMatrixAt(i,m)
  m.premultiply(profiles.matrixWorld)
  const p = local(new Vector3().setFromMatrixPosition(m))
  if (Math.abs(p.x-1.596)>.01 || p.z<10 || p.z>10.7 || p.y>.55) continue
  const top = [-.5,.5].flatMap(x => [-.5,.5].map(z => new Vector3(x,.5,z).applyMatrix4(m)))
  caps.push(top.sort((a,b) => local(b).z-local(a).z).slice(0,2).sort((a,b) => local(a).x-local(b).x))
}
assert.equal(caps.length,2)
caps.sort((a,b) => b[0].y-a[0].y)
const fronts = [[7.428,1.71],[7.854,1.537],[8.282,1.369],[8.708,1.201],
  [9.136,1.033],[9.562,.865],[9.99,.697]].map(([z,y]) => edge(z,y)).concat(caps)
let back = edge(-.07,1.71)
for (const [i,front] of fronts.entries()) {
  const [a,b] = back, [d,c] = front, next = fronts[i+1]?.[0].y ?? .01
  surface([a,d,c,b], i<7 ? granite : undefined)
  // Instanced cap faces already cover the first 47 mm of the last risers.
  const lip = i<7 ? d.y : d.y-.046
  entry.quad([d,level(d,next),level(c,next),c])
  stone.quad([level(d,lip),level(d,next),level(c,next),level(c,lip)],riser)
  for (const [u,v] of [[a,d],[c,b]]) {
    entry.quad([u,level(u,.01),level(v,.01),v])
    stone.quad([level(u,lip),level(u,.01),level(v,.01),level(v,lip)],riser)
  }
  back = front.map(p => level(p,next))
}
// Keep the unstreamed vestibule just under the streamed wood finish.
surface([world(-2.2,1.71,-12.2),world(-2.2,1.71,-.07),world(2.2,1.71,-.07),world(2.2,1.71,-12.2)])
stone.quad([world(-2.2,1.70,-12.2),world(-2.2,1.70,-.07),world(2.2,1.70,-.07),world(2.2,1.70,-12.2)],granite)

// The tiled plaza crosses the old sidewalk with a changing crossfall.
// Retain the break lines of the surveyed 2.26 x 2.14 m grid. Tile seams
// are 8 mm above these faces. The west edge meets the higher walk.
let previous
for (const [z,heights] of [
  [10.74,[.217,.217,.217,.217,.217,.217]],
  [12.88,[.229,.211,.178,.162,.131,.070]],
  [15.02,[.207,.178,.123,.090,.029,-.090]],
  [21.44,[.113,.100,.074,.037,-.016,-.125]],
  [27.86,[.043,.039,.031,-.010,-.059,-.156]],
]) {
  const row = [-11.964,-5.184,6.116,8.376,10.636,15.156].map((x,i) => world(x,heights[i],z))
  if (previous) for (let j=1; j<row.length; j++) {
    surface([previous[j-1],row[j-1],row[j],previous[j]])
  }
  previous = row
}

// Source 2902 retained horizontal hedge tops but lost their vertical
// faces. Weld by position before cancelling internal triangulation edges.
function closeBeds() {
  const g = scene.getObjectByName('F_Planting').geometry
  const ids = [...g.index.array], edges = new Map(), extra = []
  for (let i=0; i<ids.length; i+=3) {
    const r = g.attributes.color.array[ids[i]*4]
    if (r!==15 && r!==25) continue
    const face = ids.slice(i,i+3).map(j => point(g,j))
    for (let j=0; j<3; j++) {
      const a = face[j], b = face[(j+1)%3]
      const key = [a.toArray().join(),b.toArray().join()].sort().join('/')
      if (edges.has(key)) edges.delete(key)
      else edges.set(key,{a,b,r})
    }
  }
  for (const {a,b,r} of edges.values()) {
    // Red perimeter, recessed green turf, and a higher sinuous hedge
    // on the rear beds. Inner skirts stop inside the layer beneath them.
    const bottom = a.y>.5 ? .35 : a.y>.4 ? .38 : -.16
    const color = r===15 ? [15,9,10,255] : [25,53,6,255]
    const j = g.attributes.position.count+extra.length
    for (const p of [b,a,level(a,bottom),level(b,bottom)]) extra.push({p,color})
    ids.push(j,j+1,j+2,j,j+2,j+3)
  }
  return finish(g,ids,extra)
}

const campus = { core_plaza:{scene} }
const masonry = { core_plaza:stone }
for (const chunk of ['peach_lake_east','south_engineering']) {
  campus[chunk] = await decode('campus/chunk_'+chunk+'.glb')
  masonry[chunk] = cut(campus[chunk].scene,'B_Masonry')
}
const fixtures = JSON.parse(readFileSync(new URL('campus/fixture-solids.json',assets)))
plantedFixtures(campus,fixtures,(chunk,pos,[w,h,d],yaw,drop) => {
  const corners = [[-1,-1],[-1,1],[1,1],[1,-1]].map(([x,z]) =>
    new Vector3(x*w/2,-h/2,z*d/2).applyAxisAngle(up,yaw).add(new Vector3(...pos)))
  for (let i=0; i<4; i++) {
    const a = corners[i], b = corners[(i+1)%4]
    masonry[chunk].quad([b,a,level(a,a.y-drop),level(b,b.y-drop)],riser)
  }
})
for (const chunk of ['peach_lake_east','south_engineering']) {
  repack(new URL('campus/chunk_'+chunk+'.glb',assets),{B_Masonry:masonry[chunk].patch()})
}
repack(new URL(visual,assets), {
  F_Planting: closeBeds(),
  B_Masonry: stone.patch(), B_Pigment: paint.patch(), S_Walks: exposedWalks(scene,cover),
})
repack(new URL(collision,assets), {
  S_Entrances: entry.patch(), B_Col_Entrances: skirt.patch(), B_Col_Library: walls.patch(),
})
