import { Color, InstancedMesh, Matrix4, MeshStandardMaterial, Vector3 } from 'three'
import type { Object3D } from 'three'
import { Model } from '../core/Model'

// Select long level castings, not the small pieces of plant, pipework,
// lettering or parapet rails that share these prototypes. Their local X/Z
// can be swapped. Keep both long edges: either can be the outside face.
const stone = new Set([0xe0e0d6,0xcbc7be,0x89857e,0xd0bea4,0xe0d4be,0x969384,0x8c8d8a,
  0xa7a092,0xc7c4bd,0xc0a887,0x9d9e91,0x9e9989,0xc8cacd,0xded9ce,0xdbd0ba,0xb1ad9e,
  0x93948b,0xc5ae92,0xf0ede3,0xd5d5c6,0x968b7d,0x9e9f94,0x792e2a,0x8f3d35,0x5a322e])

export function addCornices(root: Object3D) {
  if (!/^Campus\/(core_plaza|south_engineering|peach_lake_east|yuelu_academy)$/.test(root.name)) return
  const cells = new Map<string, number[]>(), v=new Vector3(), c=new Color()
  const seen = new Set<string>()
  for (const name of ['B_Profiles_box','B_Profiles_stoneBox']) {
    const mesh = root.getObjectByName(name)
    if (!(mesh instanceof InstancedMesh) || !mesh.instanceColor) continue
    const a = mesh.instanceMatrix.array
    for (let i=0;i<mesh.count;i++) {
      const k=16*i, h=a[k+5]
      if(h<.073 || h>.47 || Math.abs(a[k+1])+Math.abs(a[k+9])>.002) continue
      const sx=v.fromArray(a,k).length(), sz=v.fromArray(a,k+8).length()
      const w=Math.max(sx,sz), d=Math.min(sx,sz)
      if (w<2.89 || w>83 || d<.165 || d>1.18) continue
      const rgb=c.fromBufferAttribute(mesh.instanceColor,i).getHex()
      if (!stone.has(rgb)) continue
      const x=a[k+12], y=a[k+13], z=a[k+14], j=sx>sz ? k : k+8
      const key=[x,y,z,w].map(t=>Math.round(t*100)).join('/')
      if (seen.has(key)) continue
      seen.add(key)
      const bin=Math.floor(x/69)+'/'+Math.floor(z/69)
      let list=cells.get(bin)
      if(!list) cells.set(bin,list=[])
      list.push(x,y,z,a[j],a[j+2],d,h,rgb)
    }
  }
  if (!cells.size) return
  const part=new Model()
  // Folded lip and shadow groove. Sidelines are fractions of the host slab,
  // set below the walking surface and clear of its mitred ends.
  for(const s of [-1,1]) {
    part.box(0xfffcf4,[0,.288,s*.526],[.994,.256,.119])
    part.box(0x96918b,[0,.059,s*.514],[.992,.189,.064])
    part.box(0xdfd8c9,[0,-.174,s*.509],[.986,.177,.066])
  }
  const shape=part.build('Ledges')
  shape.material.dispose()
  const mat=new MeshStandardMaterial({vertexColors:true,roughness:.72})
  const matrix=new Matrix4()
  for(const [name,values] of cells) {
    const batch=new InstancedMesh(shape.geometry,mat,values.length/8)
    batch.name='Joinery/ledge/'+name
    for(let i=0;i<values.length;i+=8) {
      const [x,y,z,u,v,d,h,rgb]=values.slice(i,i+8)
      const k=d/Math.hypot(u,v)
      matrix.set(u,0,-v*k,x, 0,h,0,y, v,0,u*k,z, 0,0,0,1)
      batch.setMatrixAt(i/8,matrix)
      batch.setColorAt(i/8,c.setHex(rgb))
    }
    root.add(batch)
  }
}
