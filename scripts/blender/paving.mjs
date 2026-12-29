// Bake from the shipped DigitalHNU meshes with Node >=22.2. No Blender,
// external textures, runtime raycasts or new collision surfaces.
import { readFileSync, writeFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'
import { Color, Matrix4, Vector3 } from 'three'
import { assets, decode } from './inspect.mjs'

function chunk(type, data) {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length)
  out.write(type, 4)
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4)
  return out
}
function save(name,w,h,draw) {
  const raw = Buffer.alloc((w*3+1)*h), header = Buffer.alloc(13)
  header.writeUInt32BE(w)
  header.writeUInt32BE(h,4)
  header[8] = 8
  header[9] = 2
  for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
    const rgb = draw(x,y)
    for (let j=0; j<3; j++) raw[(w*3+1)*y+1+x*3+j] = Math.min(255,Math.max(0,Math.round(rgb[j])))
  }
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'), chunk('IHDR',header),
    chunk('IDAT', deflateSync(raw,{level:9})), chunk('IEND',Buffer.alloc(0))])
  const file = new URL('../../src/world/'+name+'.png', import.meta.url)
  if (process.argv.includes('--write')) writeFileSync(file,png)
  else if (!readFileSync(file).equals(png)) throw Error('Stale '+name)
  console.log(name,w,h,png.length)
}

// Seamless, independent channels for slow weathering, stone grain and chips.
let seed = 9123824
const rand = () => (seed = (Math.imul(seed,1664525)+1013904223)>>>0) / 4294967296
function noise(n) {
  const samples = Float32Array.from({length:n*n},()=>rand()-.5)
  const value = (x,y) => samples[(y%n)*n+x%n]
  const fade = t => t*t*(3-2*t)
  return (u,v) => {
    const x = Math.floor(u*n), y = Math.floor(v*n), a = fade(u*n-x), b = fade(v*n-y)
    return (1-b)*((1-a)*value(x,y)+a*value(x+1,y)) + b*((1-a)*value(x,y+1)+a*value(x+1,y+1))
  }
}
const bands = [5,13,29,62,120,240].map(noise)
save('stone-grain',512,512,(x,y)=>{
  const [a,b,c,d,e,f] = bands.map(fn=>fn(x/512,y/512))
  const chip = Math.abs(e+.38*f) > .36 ? (e>0?94:-112) : 0
  return [129+127*a+85*b+61*c+44*d, 130+50*c+62*d+94*e+102*f+85*(rand()-.5), 120+chip+47*f+50*(rand()-.5)]
})

// 75 cm per output texel, four subpixels per axis. R = local grade,
// G = low obstacles and risers, B = filtered walk coverage. The latter
// stays continuous across triangle boundaries and around curved paths.
const W=2048, H=1280, N=4, w=W*N, h=H*N, scale=N/.75
const ground = new Float32Array(w*h).fill(-100)
const surface = new Float32Array(w*h).fill(-100)
const walk = new Uint8Array(w*h), solid = new Uint8Array(w*h)
const matrix = new Matrix4(), a = new Vector3(), b = new Vector3(), c = new Vector3(), color = new Color()
function stamp(k,y,base,tag) {
  if (base) ground[k] = Math.max(ground[k],y)
  if (ground[k] < -80 || y > ground[k]+2.2 || y < ground[k]-.1) return
  if (!base && tag < 0) {
    const step = Math.max(0,y-ground[k]-.05)
    solid[k] = Math.max(solid[k],Math.min(255,step*365))
  } else if (y >= surface[k]) {
    surface[k] = y
    walk[k] = tag
  }
}
function face(base,tag) {
  const bx=b.x-a.x, bz=b.z-a.z, cx=c.x-a.x, cz=c.z-a.z, det=bx*cz-bz*cx
  // Project thin near-vertical returns too. Ignore high eaves and roofs.
  if (!base && tag<0 && Math.abs(det)<.1 && Math.max(a.y,b.y,c.y)-Math.min(a.y,b.y,c.y)>.38) {
    const n=Math.ceil(Math.max(Math.abs(bx),Math.abs(bz),Math.abs(cx),Math.abs(cz)))
    const low=Math.min(a.y,b.y,c.y), high=Math.max(a.y,b.y,c.y)
    const end=bx*bx+bz*bz>cx*cx+cz*cz?b:c
    for(let i=0;i<=n;i++){
      const t=i/Math.max(1,n), x=Math.round(a.x+(end.x-a.x)*t), z=Math.round(a.z+(end.z-a.z)*t)
      if(x<0||z<0||x>=w||z>=h)continue
      const k=z*w+x
      if(low < ground[k]+.6 && high > ground[k]+.32)solid[k]=255
    }
  }
  if(Math.abs(det)<.00001)return
  const x0=Math.max(0,Math.ceil(Math.min(a.x,b.x,c.x))), x1=Math.min(w-1,Math.floor(Math.max(a.x,b.x,c.x)))
  const z0=Math.max(0,Math.ceil(Math.min(a.z,b.z,c.z))), z1=Math.min(h-1,Math.floor(Math.max(a.z,b.z,c.z)))
  for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
    const u=((x-a.x)*cz-(z-a.z)*cx)/det, v=((z-a.z)*bx-(x-a.x)*bz)/det
    if(u<0||v<0||u+v>1)continue
    stamp(z*w+x,a.y+u*(b.y-a.y)+v*(c.y-a.y),base,tag)
  }
}
function raster(o,base) {
  const {index,attributes:{position:p,color:col}}=o.geometry
  const point=(v,j)=>{
    v.fromBufferAttribute(p,j).applyMatrix4(matrix)
    v.x=(v.x+480)*scale-.5
    v.z=(v.z+480)*scale-.5
  }
  for(let i=0;i<(o.count??1);i++){
    if(o.isInstancedMesh){
      o.getMatrixAt(i,matrix)
      matrix.premultiply(o.matrixWorld)
      if(matrix.getMaxScaleOnAxis()<.18)continue
    }else matrix.copy(o.matrixWorld)
    for(let j=0;j<index.count;j+=3){
      const id=index.array[j]
      point(a,id);point(b,index.array[j+1]);point(c,index.array[j+2])
      const rgb=o.instanceColor ? color.fromBufferAttribute(o.instanceColor,i).getHex()
        : col ? color.fromBufferAttribute(col,id).getHex() : 0
      const path=o.name==='S_Walks'||rgb===0xb8bcbd||rgb===0xaaaaa6
      face(base,path ? 1 : base||rgb===0x81b862 ? 0 : -1)
    }
  }
}
const manifest=JSON.parse(readFileSync(new URL('campus/manifest.json',assets)))
const scenes=await Promise.all(manifest.chunks.map(c=>decode(c.url.slice('assets/'.length))))
for(const {meshes} of scenes)for(const o of meshes)if(/^S_(Roads|Walks|Terrain)$/.test(o.name))raster(o,true)
for(const {meshes} of scenes)for(const o of meshes)if(/^B_(Masonry|Pigment|Brick|Profiles_(stoneBox|box))$/.test(o.name))raster(o,false)

const grade=new Float32Array(W*H).fill(-100), cover=new Float32Array(W*H), occ=new Float32Array(W*H)
for(let z=0;z<H;z++)for(let x=0;x<W;x++){
  const k=z*W+x
  let sum=0,count=0,obstacle=0
  for(let j=0;j<N;j++)for(let i=0;i<N;i++){
    const s=(z*N+j)*w+x*N+i
    if(ground[s]<-80)continue
    sum+=ground[s]; count++
    cover[k]+=walk[s]/(N*N)
    obstacle+=solid[s]/(N*N)
  }
  if(count)grade[k]=sum/count
  occ[k]=Math.min(1,obstacle/160)
}
save('paving-field',W,H,(x,z)=>{
  const k=z*W+x
  let shadow=0, y=grade[k], weight=0
  for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){
    const s=k+j*W+i
    if(!(grade[s]>-80))continue
    if(y===-100)y=grade[s]
    const d=Math.hypot(i,j), f=Math.exp(-d*1.38)
    shadow+=Math.max(occ[s],Math.min(1,Math.max(0,(grade[s]-y-.085*d)*2)))*f
    weight+=f
  }
  const shade = weight ? Math.min(1,shadow*1.35/weight) : 0
  return [(y+24)*4,17*Math.round(15*shade),255*cover[k]]
})

// Peach Lake only. Red follows the exported rocks around the banks and
// islands. Green follows the planks through the bends. Half-metre pixels.
const lake = scenes[manifest.chunks.findIndex(c => c.id === 'peach_lake_east')]
const shore = lake.meshes.find(o => o.name === 'B_Profiles_shore')
if (shore?.count !== 1138) throw Error('Review Peach Lake waterline')
const planks = JSON.parse(readFileSync(new URL('survey/bridgePlanks.json',import.meta.url)))
const wLake = 560, hLake = 960
const bank = new Float32Array(wLake*hLake).fill(10)
const bridge = new Float32Array(wLake*hLake).fill(4)
function disc(layer,x,z,r) {
  const u = (x-680)*2-.5, v = (z+450)*2-.5
  for(let j=Math.ceil(v-2*r);j<=v+2*r;j++) for(let i=Math.ceil(u-2*r);i<=u+2*r;i++){
    if(i<0 || j<0 || i>=wLake || j>=hLake)continue
    const k=j*wLake+i
    layer[k]=Math.min(layer[k],.5*Math.hypot(i-u,j-v))
  }
}
for (let i=0; i<shore.count; i++) {
  shore.getMatrixAt(i,matrix)
  a.setFromMatrixPosition(matrix.premultiply(shore.matrixWorld))
  disc(bank,a.x,a.z,10)
}
for (const [x,,z] of planks) disc(bridge,x,z,4)
save('peach-shore',wLake,hLake,(x,z)=>{
  const i=z*wLake+x
  return [25.5*bank[i],63.75*bridge[i],0]
})
