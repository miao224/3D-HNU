import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, MeshLambertMaterial } from 'three'
import type { Group } from 'three'
import { Model } from '../core/Model'

// The five 160 mm risers have four exposed sides. The 1.63 m corner
// blocks interrupt every course, so stop the returns at their inner edges.
export function squareStonework() {
  const m=new Model()
  const stone=[0xafa899,0xaaa397,0xbcb4a6,0xbab5a9,0xbdb3a0]
  // One side only. LandmarkDetails turns this prototype through four quadrants.
  {
    const block=(col:number,x:number,y:number,z:number,w:number,h:number,d:number)=>{
      m.box(col,[x,y,z],[w,h,d])
    }
    for (let row=0; row<5; row++) {
      const z=6.17+.345*row, top=.801-.16*row
      for (let i=0; i<14; i++) {
        const x=(i-6.5)*.869
        block(stone[(row+3*i)%5],x,top-.081,z+.011,.858,.144,.037)
        block(0x645b53,x,top-.044,z+.031,.859,.023,.013)
        block(0xd4cbbb,x,top-.017,z+.03,.862,.032,.051)
        block(0x878478,x,top+.003,z-.051,.851,.007,.019)
      }
    }
    // Revetment, drip cuts, two stepped plinth mouldings and recessed
    // perimeter panels below the existing inscription. Do not cover text.
    for (const [y,z,w] of [[.897,3.072,6.14],[1.262,1.929,3.85],[1.86,1.838,3.67],[2.041,1.712,3.413],[4.914,1.712,3.416]]) {
      block(0x72675c,0,y-.044,z,w,.043,.047)
      block(0xcbbfa9,0,y,z,w+.044,.05,.093)
    }
    for (let i=0;i<6;i++) {
      const x=(i-2.5)*.604
      block(stone[(i)%5],x,1.563,1.846,.591,.408,.046)
      block(0x948776,x,1.563,1.872,.496,.297,.019)
      block(0xbeb29c,x,1.563,1.883,.454,.261,.016)
    }
    for (const end of [-1,1]) {
      const x=end*6.91
      for(let j=0;j<3;j++) for (let i=0;i<2;i++) {
        block(stone[(i+j)%5],x+(i-.5)*.799,.18+j*.241,7.737,.784,.226,.048)
      }
      block(0x6e685d,x,.095,7.756,1.62,.114,.073)
      block(0x7b7163,x,.791,7.746,1.626,.062,.081)
      block(0xc9bcaa,x,.846,7.746,1.64,.052,.121)
    }
  }
  return m
}

// Reuse the planted centres and colour families of the DigitalHNU beds.
// Small three-dimensional corollas over low, folded leaves. No sprites.
export function flowerBeds(root:Group) {
  const src=root.getObjectByName('F_Shoots_topiary')
  if (!(src instanceof InstancedMesh) || !src.instanceColor) return
  const tint=new Color(), mat=new Matrix4(), rgb:number[]=[], xyz:number[]=[], faces:number[]=[]
  function petal(a:number, h:number, w:number, reach:number, rise:number, color:number) {
    const start=xyz.length/3, c=Math.cos(a), s=Math.sin(a)
    for (const [u,v,lift,light] of [[0,0,0,.51],[.6,1,.32,.85],[.6,-1,.32,.97],[1,.58,1,1.25],[1,-.58,1,1.12]]) {
      xyz.push(c*u*reach-s*v*w,h+rise*lift,s*u*reach+c*v*w)
      tint.setHex(color).multiplyScalar(light)
      rgb.push(tint.r,tint.g,tint.b)
    }
    faces.push(start,start+1,start+2,start+2,start+1,start+3,start+2,start+3,start+4)
  }
  for (let i=0;i<6;i++) petal(i*1.0472,.149,.028,.072,.021,0xffe6c9)
  for (let i=0;i<5;i++) petal(i*2.4,.011+i*.022,.038,.145,.059,0x51c650)
  for (let i=0;i<3;i++) petal(i*2.094,0,.008,.008,.165,0x519646)
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute(xyz,3))
  geometry.setAttribute('color',new Float32BufferAttribute(rgb,3))
  geometry.setIndex(faces)
  geometry.computeVertexNormals()
  const material=new MeshLambertMaterial({vertexColors:true,side:DoubleSide})
  const ids:number[]=[]
  for(let i=0;i<src.count;i++) {
    const a=src.instanceMatrix.array,k=i*16
    if (Math.abs(a[k+12])<26 && Math.abs(a[k+14])<19 && a[k+13]>.25 && a[k+13]<.64) ids.push(i)
  }
  if (!ids.length) { geometry.dispose(); material.dispose(); return }
  const batch=new InstancedMesh(geometry,material,ids.length)
  batch.name='Bedding/flowers'
  for (const [j,i] of ids.entries()) {
    src.getMatrixAt(i,mat)
    const [x,y,z]=mat.elements.slice(12,15)
    const seed=Math.sin(i*13.71)
    mat.makeRotationY(i*1.18).multiplyScalar(.86+seed*.23)
    mat.elements[15]=1
    mat.setPosition(x,y+.015,z)
    batch.setMatrixAt(j,mat)
    tint.fromBufferAttribute(src.instanceColor,i)
    const green=tint.g>tint.r
    batch.setColorAt(j,tint.setHex(green ? 0xffda6c : seed>.33 ? 0xff9787 : 0xf97489))
  }
  root.add(batch)
}

export function lakePavilion(root: Group) {
  const m=new Model()
  const wood=0x713d2f, shade=0x412620, brass=0xba915a
  // Column centres and the underside of the timber beams are taken from
  // B_Timber. The brackets sit inside the existing roof footprint.
  for (const x of [-1.754,1.754]) for (const z of [-1.754,1.754]) {
    for (const [h,w,d,col] of [[.12,.36,.24,0x968c7e],[.262,.319,.052,0xbfb19d],
      [.304,.278,.036,shade],[.342,.271,.027,brass],[2.174,.265,.056,shade],
      [2.23,.3,.067,wood],[2.274,.315,.026,brass],[2.312,.348,.047,shade]]) {
      m.box(col,[x,h,z],[w,d,w])
    }
    for(const horizontal of [true,false]) {
      const u=horizontal ? -Math.sign(x) : 0, v=horizontal ? 0 : -Math.sign(z)
      for(let i=0;i<4;i++){
        const run=.14+i*.105
        m.box(i===2?0x90543a:wood,[x+u*run,2.338+i*.069,z+v*run],
          [u ? .38 : .149,.076,v ? .38 : .149])
      }
      m.rod(0x804837,[x,1.88,z],[x+u*.77,2.53,z+v*.77],.055)
      m.rod(brass,[x+u*.39,2.22,z+v*.39],[x+u*.39,2.56,z+v*.39],.026)
    }
  }
  for (let side=0;side<4;side++) {
    const a=side*Math.PI/2, c=Math.cos(a), s=Math.sin(a)
    const strip=(x:number,y:number,z:number,w:number,h:number,d:number,col:number)=>{
      m.box(col,[x*c+z*s,y,z*c-x*s],[w,h,d],[0,a,0])
    }
    strip(0,2.483,1.756,3.23,.09,.152,wood)
    strip(0,2.422,1.756,3.23,.028,.118,brass)
    strip(0,2.596,1.884,3.72,.031,.064,brass)
    strip(0,2.696,2.188,4.47,.088,.114,shade)
    for (let i=-8;i<=8;i++) {
      strip(.243*i,2.638,2.028,.126,.093,.595,wood)
      strip(.243*i,2.636,2.333,.099,.065,.022,0xb57b4d)
    }
  }
  const part=m.build('D_Peach_Joinery')
  part.position.set(732.8,-14.83,-49.14)
  part.material.dispose()
  const mesh = new Mesh(part.geometry,
    new MeshStandardMaterial({vertexColors:true,roughness:.58}))
  mesh.name=part.name
  mesh.position.copy(part.position)
  root.add(mesh)
}
