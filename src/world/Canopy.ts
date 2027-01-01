import {
  Box3, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, MeshLambertMaterial, Vector3,
} from 'three'
import type { Texture } from 'three'

// The exported prototypes have disconnected trunk/branch segments and convex
// leaf masses. Classify whole components, not individual vertices at a height
// threshold. Keep each trunk and its original attachment points.
export function canopy(geo: BufferGeometry, count: number, species: string, bark: Color) {
  const pos = geo.getAttribute('position'), color = geo.getAttribute('color')
  const index = geo.index!
  const adj = Array.from({ length: count }, () => [] as number[])
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i+1), c = index.getX(i+2)
    if (Math.max(a,b,c) >= count) continue // appended willow ribbons
    adj[a].push(b,c)
    adj[b].push(c,a)
    adj[c].push(a,b)
  }
  const uv = new Float32BufferAttribute(new Float32Array(pos.count * 2), 2)
  const lobes=new Map<number,Vector3>()
  const leaf = new Set<number>(), visited = new Set<number>()
  const p = new Vector3(), size = new Vector3(), center = new Vector3()
  const tint = new Color()
  let seed = count
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let i = 0; i < count; i++) {
    if (visited.has(i)) continue
    const group = new Set([i]), bounds = new Box3()
    for (const j of group) {
      visited.add(j)
      bounds.expandByPoint(p.fromBufferAttribute(pos, j))
      for (const k of adj[j]) group.add(k)
    }
    bounds.getSize(size)
    bounds.getCenter(center)
    const lobe=center.clone()
    const wood = Math.max(size.x, size.z) < 1.5
    const angle = rand() * Math.PI * 2, warm = rand()
    for (const j of group) {
      p.fromBufferAttribute(pos, j).sub(center)
      if (wood) {
        const h = p.y / Math.max(.01, size.y) + .5
        uv.setXY(j, .25 + .07 * Math.atan2(p.x, p.z), .96 - .42 * h)
        tint.copy(bark).multiplyScalar(1.5 + h * .7)
      } else {
        leaf.add(j)
        lobes.set(j,lobe)
        p.normalize()
        uv.setXY(j, .25 + .22 * (p.x*Math.sin(angle) + p.z*Math.cos(angle)), .25 - .22 * p.y)
        tint.fromBufferAttribute(color, j).multiplyScalar(1.64 + .34 * p.y + .25 * warm)
        tint.r *= .96 + .43 * warm
        tint.b *= 1.1 - .29 * warm
      }
      color.setXYZ(j, tint.r, tint.g, tint.b)
    }
  }
  for (let i = count; i < pos.count; i++) {
    const step = i-count
    uv.setXY(i, .04 + (Math.floor(step/14)%8)*.05 + (step%2)*.04, .04 + .07*Math.floor(step%14/2))
    tint.fromBufferAttribute(color, i).multiplyScalar(1.55)
    color.setXYZ(i, tint.r, tint.g, tint.b)
  }
  geo.setAttribute('uv', uv)

  // Project small, irregular sprays beyond the existing crown. Each species
  // shares a single static mesh. Only the nearby instance list changes.
  const xyz: number[] = [], rgb: number[] = [], st: number[] = [], normals: number[] = [], faces: number[] = []
  const n = new Vector3(), right = new Vector3(), up = new Vector3(), tmp = new Vector3()
  const willow = species === 'willow', fan = species === 'ginkgo'
  const normal = geo.getAttribute('normal')
  for (let i = 0; i < index.count; i += 3) {
    const ids = [index.getX(i), index.getX(i+1), index.getX(i+2)]
    if (!ids.every(j => leaf.has(j))) continue
    for (let sprig = 0; sprig < 4; sprig++) {
      center.setScalar(0)
      n.setScalar(0)
      tint.setScalar(0)
      let sum = 0
      for (const j of ids) {
        const w = .05 + rand() ** 2
        sum += w
        center.addScaledVector(tmp.fromBufferAttribute(pos, j), w)
        n.addScaledVector(tmp.fromBufferAttribute(normal, j), w)
        tint.r += color.getX(j)*w
        tint.g += color.getY(j)*w
        tint.b += color.getZ(j)*w
      }
      n.normalize()
      if(n.dot(tmp.copy(center).divideScalar(sum).sub(lobes.get(ids[0])!))<0) n.negate()
      center.divideScalar(sum).addScaledVector(n, .106 + .198*rand())
      tint.multiplyScalar((.54 + rand() * .28) / sum)
      right.set(n.z, 0, -n.x)
      if (right.lengthSq() < .001) right.set(1,0,0)
      right.normalize()
      up.crossVectors(n, right).lerp(n, .33*rand()).normalize()
      if (willow) up.set(.13*n.x,1,.13*n.z)
      else right.applyAxisAngle(n, rand() - .5)
      const scale = .44 + rand() * .42
      right.multiplyScalar(scale * (willow ? .67 : fan ? 1.03 : .94))
      up.multiplyScalar(scale * (willow ? (n.y > 0 ? .66 : 1.45) : fan ? .74 : .93))
      const start = xyz.length / 3
      for (const [x,y] of [[-1,-1],[1,-1],[1,1],[-1,1]]) {
        p.copy(center).addScaledVector(right,x).addScaledVector(up,y)
        xyz.push(p.x,p.y,p.z)
        normals.push(n.x,n.y,n.z)
        const k = 1 + y*.24
        rgb.push(tint.r*k,tint.g*k,tint.b*k)
        st.push(.75+.244*x,.25-.244*y)
      }
      faces.push(start,start+1,start+2,start,start+2,start+3)
    }
  }
  // Round the very sparse icosahedra, varying radius in three dimensions.
  // The solid core casts shadows; the leaves at its edge share its slot.
  const baseXYZ = Array.from(pos.array), baseRGB = Array.from(color.array)
  const baseUV = Array.from(uv.array), baseIDs: number[] = []
  const mids = new Map<string, number>()
  const centerAt = (i: number) => lobes.get(i)!
  function midpoint(a: number, b: number) {
    const key = Math.min(a,b)+'/'+Math.max(a,b)
    const prev = mids.get(key)
    if (prev !== undefined) return prev
    const id = baseXYZ.length/3, c = centerAt(a)
    const point = new Vector3().fromBufferAttribute(pos,a).lerp(p.fromBufferAttribute(pos,b),.5)
    point.sub(c).multiplyScalar(1.015 + .167*rand()).add(c)
    baseXYZ.push(...point.toArray())
    const k = .41+.19*rand()
    for (let j=0;j<3;j++) baseRGB.push((color.array[3*a+j]+color.array[3*b+j])*k)
    for (let j=0;j<2;j++) baseUV.push((uv.array[2*a+j]+uv.array[2*b+j])*.5)
    mids.set(key,id)
    return id
  }
  for (let i=0;i<index.count;i+=3) {
    const a=index.getX(i), b=index.getX(i+1), c=index.getX(i+2)
    if (!leaf.has(a)) { baseIDs.push(a,b,c); continue }
    const d=midpoint(a,b), e=midpoint(b,c), f=midpoint(c,a)
    baseIDs.push(a,d,f, b,e,d, c,f,e, d,e,f)
  }
  for(const i of leaf) {
    const c=centerAt(i)
    p.fromBufferAttribute(pos,i).sub(c).multiplyScalar(.72+.19*rand()).add(c)
    p.toArray(baseXYZ,3*i)
  }
  function shoot(a:Vector3,b:Vector3,r:number) {
    const axis=b.clone().sub(a).normalize()
    const normal=new Vector3(-axis.z,0,axis.x)
    if (normal.lengthSq()<.001) normal.set(1,0,0)
    normal.normalize()
    const start=xyz.length/3
    for (let j=0; j<6; j++) {
      const outward=normal.clone().applyAxisAngle(axis,j*Math.PI*.4)
      for(const end of [0,1]) {
        p.copy(end ? b : a).addScaledVector(outward,r*(end ? .47 : 1))
        xyz.push(...p.toArray())
        normals.push(...outward.toArray())
        rgb.push(bark.r*1.72,bark.g*1.59,bark.b*1.52)
        st.push(.06+.076*j,.95-end*.39)
      }
      const k=start+2*j
      if(j<5) faces.push(k,k+2,k+1,k+1,k+2,k+3)
    }
  }
  for(const c of new Set(lobes.values())) {
    const angle=Math.atan2(c.z,c.x), y=species==='willow' ? 2.28 : 2.64
    const shoulder=new Vector3(.46*c.x,y+.46,.46*c.z)
    shoot(new Vector3(0,y-.28,0),shoulder,.121)
    for (let j=-1; j<=1;j++) {
      const fork=angle+j*.9, reach=j===0 ? 1.42 : 1.13
      const tip=new Vector3(c.x+Math.cos(fork)*reach,Math.max(y+.94,c.y-.68+rand()*.52),c.z+Math.sin(fork)*reach)
      const elbow=shoulder.clone().lerp(tip,.56)
      elbow.y-=.21
      shoot(shoulder,elbow,.076)
      shoot(elbow,tip,.048)
      shoot(elbow,tip.clone().add(new Vector3(-.45*Math.sin(fork),.42,.45*Math.cos(fork))),.028)
    }
  }
  geo.setAttribute('position',new Float32BufferAttribute(baseXYZ,3))
  geo.setAttribute('color',new Float32BufferAttribute(baseRGB,3))
  geo.setAttribute('uv',new Float32BufferAttribute(baseUV,2))
  geo.deleteAttribute('normal')
  geo.setIndex(baseIDs)
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  const detail = new BufferGeometry()
  detail.setIndex(faces)
  for (const [attr, data] of Object.entries({position:xyz,color:rgb,uv:st,normal:normals})) {
    detail.setAttribute(attr, new Float32BufferAttribute(data, attr === 'uv' ? 2 : 3))
  }
  return detail
}

export function leafMaterial(map: Texture, range: { value: number }) {
  const m = new MeshLambertMaterial({
    map, vertexColors: true, side: DoubleSide, alphaTest: .36,
  })
  m.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      // Stagger the silhouettes by tree. All attachments share the same matrix.
      float bearing = instanceMatrix[3].x*.83+instanceMatrix[3].z*1.23;
      if(uv.x>.5) transformed.xz += .087*vec2(sin(position.z*3.+bearing),cos(position.x*2.1+bearing));
    `)
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n normal *= faceDirection;')
    shader.uniforms.leafRange = range
    shader.fragmentShader = 'uniform float leafRange;\n' + shader.fragmentShader.replace(
      '#include <alphatest_fragment>', `
        diffuseColor.a *= 1. - smoothstep(leafRange - 38., leafRange - 12., length(vViewPosition));
        #include <alphatest_fragment>
      `)
  }
  return m
}
