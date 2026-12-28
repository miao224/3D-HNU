import {
  BoxGeometry, CanvasTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, Shape, ShapeGeometry, SphereGeometry, SRGBColorSpace, TorusGeometry, Vector3, type Object3D,
} from 'three'
import { disposeTree, Model, TAU } from '../gameplay/geometry'
import type { Vec3 } from '../types/world'

const plum = 0x4a207c, violet = 0x8d4bea, gold = 0xffc42b, ink = 0x201538
export interface MemeVisual {
  root: Group
  update(seconds: number): void
  dispose(): void
}

// Static parts share buffers and textures across all actors. Detach before
// disposing an avatar, since its ordinary teardown owns all attached meshes.
const pool = new Map<() => Group, { model: Group; users: number }>()
function lease(build: () => Group, parent?: Object3D, cleanup?: () => void): MemeVisual {
  let entry = pool.get(build)
  if (!entry) {
    entry = { model: build(), users: 0 }
    pool.set(build, entry)
  }
  entry.users++
  const root = entry.model.clone()
  parent?.add(root)
  let released = false
  return {
    root, update() {},
    dispose() {
      if (released) return
      released = true
      root.removeFromParent()
      cleanup?.()
      if (!--entry.users) {
        disposeTree(entry.model)
        pool.delete(build)
      }
    },
  }
}

function hood() {
  const root = new Group(), mask = new Model()
  root.name = 'miejianguo-hood'
  const skin = 0x9c7bd1, shadow = 0x70509f, crown = 0xd4a017
  const oval = (c: number, at: Vec3, size: Vec3, tilt = 0) =>
    mask.add(new SphereGeometry(1,24,16).scale(...size),c,at,[0,0,tilt])
  oval(skin,[0,.045,0],[.353,.354,.318])
  oval(0x8b6db8,[0,-.104,-.058],[.332,.194,.284])
  // A sweet potato king with a sprouting, lopsided crown.
  mask.add(new TorusGeometry(.132,.028,8,32),crown,[.068,.363,0],[Math.PI/2,0,-.15])
  for (let i=0;i<8;i++) {
    const a = i*TAU/8, x = Math.sin(a), z = Math.cos(a)
    const tip: Vec3 = [.068+x*.17,.434+.036*x+(i%2 ? .03 : 0),z*.17]
    mask.rod(crown,[.068+x*.129,.352,z*.129],tip,.027)
    oval(0xffde67,tip,[.031,.031,.031])
  }
  mask.rod(0x478342,[.063,.36,0],[.095,.532,0],.022)
  oval(0x65bc43,[.164,.53,0],[.126,.059,.051],.49)
  oval(0x9cda46,[.004,.503,0],[.111,.045,.05],-.46)
  for (const side of [-1,1]) {
    oval(0x8b6db8,[side*.308,.018,-.029],[.07,.103,.059])
    oval(shadow,[side*.336,.02,-.064],[.029,.059,.033])
    oval(0x362144,[side*.142,.062,-.29],[.116,.065,.042],side*.23)
    oval(0xfacc15,[side*.14,.062,-.313],[.081,.036,.027],side*.23)
    oval(ink,[side*.115,.066,-.338],[.013,.025,.008])
    oval(0x69418f,[side*.139,.133,-.284],[.157,.052,.052],side*.31)
    oval(0xba97ee,[side*.139,.152,-.277],[.143,.039,.053],side*.31)
    oval(skin,[side*.204,-.031,-.246],[.103,.068,.054],-side*.17)
    for (let j=0;j<3;j++) oval(shadow,[side*(.197+.028*j),-.031+.013*(j%2),-.302+.008*j],[.009,.008,.008])
  }
  oval(0xb392e4,[0,.006,-.318],[.075,.05,.059])
  oval(0x341d47,[0,-.078,-.325],[.136,.041,.026],-.09)
  for (const s of [-1,1]) mask.box(0xfff6de,[s*.033,-.078,-.351],[.058,.052,.021],[0,0,-.09])
  oval(0x8b6db8,[0,-.168,-.228],[.264,.124,.149])
  // A fan of sculpted furrows with a shared printed skin under the ribs.
  for (let i=-3;i<=3;i++) {
    const x = i*.062
    oval(skin,[x,-.194,-.357+.005*i*i],[.038,.084-.003*i*i,.035],x*.43)
  }
  for (let i=-2.5;i<=2.5;i++)
    oval(0x503470,[i*.062,-.189,-.372+.005*i*i],[.008,.066-.003*i*i,.009],i*.029)
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : undefined
  const pen = canvas?.getContext?.('2d')
  if (canvas && pen) {
    canvas.width = 256
    canvas.height = 80
    pen.fillStyle = '#8b6db8'
    pen.fillRect(0,0,256,80)
    for (let x=18;x<256;x+=36) {
      pen.fillStyle = '#62448c'
      pen.fillRect(x-4,6,8,61)
      pen.fillStyle = '#bca2e2'
      pen.fillRect(x+4,14,4,48)
    }
    const map = new CanvasTexture(canvas)
    map.colorSpace = SRGBColorSpace
    const skin = new PlaneGeometry(.361,.103,24,4)
    const pos = skin.getAttribute('position')
    for (let i=0;i<pos.count;i++) pos.setZ(i,-1.36*pos.getX(i)**2-2*pos.getY(i)**2)
    skin.computeVertexNormals()
    const patch = new Mesh(skin,new MeshStandardMaterial({map}))
    patch.position.set(0,-.186,-.367)
    patch.rotation.y = Math.PI
    patch.name = 'potato-skin'
    root.add(patch)
  }
  root.add(mask.build('ribbed-chin'))
  return root
}

/** Replace the covered face, hair and goggles while worn, retaining joint animation. */
export function attachHood(headBoneOrGroup: Object3D, isFatMascot = false) {
  const covered = headBoneOrGroup.children.filter(child => child.visible &&
    ['flight-goggles', 'eyes', 'face', 'ink', 'hairSwing'].includes(child.name))
  for (const child of covered) child.visible = false
  const visual = lease(hood,headBoneOrGroup,() => {
    for (const child of covered) child.visible = true
  })
  visual.root.position.set(0,isFatMascot ? .058 : .008,isFatMascot ? -.046 : -.009)
  if (isFatMascot) visual.root.scale.set(1.17,1.1,1.16)
  return visual
}

function rifle() {
  const root = new Group(), body = new Model()
  root.name = 'hechenguang-gun'
  body.box(ink,[0,0,0],[.174,.19,.528])
  body.box(0xfd7630,[0,.014,.033],[.18,.138,.367])
  body.box(plum,[0,-.142,-.126],[.093,.202,.11],[.31,0,0])
  body.box(gold,[0,-.15,.126],[.112,.194,.135],[-.25,0,0])
  body.rod(ink,[0,.017,.245],[0,.017,.751],.047)
  body.rod(gold,[0,.017,.639],[0,.017,.764],.068)
  body.rod(ink,[0,.017,.75],[0,.017,.771],.042)
  body.rod(plum,[0,.129,-.081],[0,.129,.262],.056)
  body.rod(0xff2852,[0,.129,.263],[0,.129,.297],.04)
  body.box(ink,[0,-.014,-.383],[.147,.116,.242])
  body.box(plum,[0,-.041,-.48],[.152,.204,.066])
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : undefined
  const p = canvas?.getContext?.('2d')
  if (canvas && p) {
    canvas.width = 256
    canvas.height = 96
    p.fillStyle = '#21152c'
    p.fillRect(0,0,256,96)
    p.fillStyle = '#ffe640'
    p.beginPath()
    p.moveTo(14,34)
    for (const [x,y] of [[164,34],[164,7],[242,48],[164,89],[164,62],[14,62]]) p.lineTo(x,y)
    p.fill()
    const map = new CanvasTexture(canvas)
    map.colorSpace = SRGBColorSpace
    const plane = new PlaneGeometry(.312,.108)
    for (const side of [-1,1]) {
      const decal = new Mesh(plane,new MeshBasicMaterial({map,toneMapped:false}))
      decal.position.set(side*.092,.015,.035)
      decal.rotation.y = side*Math.PI/2
      decal.rotation.z = side > 0 ? Math.PI : 0
      root.add(decal)
    }
  }
  root.add(body.build('reverse-barrel'))
  const sight = new Mesh(new BoxGeometry(.008,.008,.52),new MeshBasicMaterial({color:0xff2244,toneMapped:false}))
  sight.name = 'laser'
  sight.position.set(0,.129,.55)
  root.add(sight)
  return root
}

/** Attach to a yaw-aligned torso. Avatar forward is local -Z, muzzle is +Z. */
export function attachBackwardGun(torso: Object3D, isFatMascot = false) {
  const gun = lease(rifle,torso)
  gun.root.position.set(isFatMascot ? .587 : .352, isFatMascot ? .61 : .47, .04)
  return gun
}

function fish() {
  const root = new Group(), model = new Model()
  root.name = 'westlake-fish'
  model.add(new SphereGeometry(1,20,8).scale(.419,.04,.204),0xfffeed,[0,-.075,0])
  model.add(new TorusGeometry(.38,.022,6,28).scale(1,.47,1),0xfdfcf5,[0,-.049,0],[Math.PI/2,0,0])
  const glaze = new SphereGeometry(1,24,12).scale(.304,.113,.123)
  const vertices = glaze.getAttribute('position')
  for (let i=0; i<vertices.count; i++) {
    const x = vertices.getX(i)
    vertices.setY(i, vertices.getY(i) + x*x*.95)
    vertices.setZ(i, vertices.getZ(i) + x*x*.55)
  }
  glaze.computeVertexNormals()
  model.add(glaze,0x783112,[-.048,.032,0])
  for (const s of [-1,1]) {
    model.add(new SphereGeometry(1,10,7).scale(.109,.046,.053),0xa54714,[.308,.135+s*.05,.045],[0,0,s*.58])
    model.add(new SphereGeometry(.048,12,8),0xfff6d3,[-.235,.105,s*.093+.023])
    for (const sign of [-1,1]) model.box(ink,[-.235,.105,s*.14+.023],[.078,.017,.013],[0,0,sign*.785])
    model.box(0xde6617,[-.351,.1+s*.019,.046],[.045,.026,.062])
  }
  for (let i=0; i<4; i++) model.box(0xe69a38,[-.123+i*.081,.144,0],[.025,.018,.146],[0,.42,0])
  const dish = model.build('vinegar-glaze')
  dish.material.dispose()
  root.add(new Mesh(dish.geometry,new MeshStandardMaterial({vertexColors:true,roughness:.16})))
  return root
}

function bubbles() {
  const root = new Group()
  const sphere = new SphereGeometry(1,9,7)
  const mat = new MeshBasicMaterial({color:0x78ff28, transparent:true, opacity:.86, depthWrite:false, toneMapped:false})
  for (let i=0; i<7; i++) root.add(new Mesh(sphere,mat))
  return root
}

function fumes(root: Group, seconds: number, trail: boolean) {
  root.children.forEach((bubble,i) => {
    const t = (seconds*1.75 + i/7)%1
    bubble.position.set(.18*Math.sin(i*13+t*4), t*.56, trail ? -t*1.28 : -.13-.18*Math.sin(i*3))
    bubble.scale.setScalar((.053+.016*(i%4))*Math.sin(t*Math.PI))
  })
}

/** Root faces along the velocity vector. The dish spins independently of its wake. */
export function createVinegarFish(parent?: Object3D): MemeVisual {
  const root = new Group()
  parent?.add(root)
  const dish = lease(fish,root), trail = lease(bubbles,root)
  fumes(trail.root,0,true)
  return {
    root, update(t) { dish.root.rotation.y = t*11; fumes(trail.root,t,true) },
    dispose() { dish.dispose(); trail.dispose(); root.removeFromParent() },
  }
}

export function dizzyStars(parent: Object3D) { return lease(stars,parent) }

function stars() {
  const root = new Group(), model = new Model()
  const star = new Shape()
  star.moveTo(0,.124)
  for (let i=1; i<10; i++) {
    const r = i%2 ? .052 : .124
    star.lineTo(r*Math.sin(i*TAU/10),r*Math.cos(i*TAU/10))
  }
  for (let i=0; i<4; i++) {
    const angle = TAU*i/4
    model.add(new ShapeGeometry(star),gold,[.48*Math.sin(angle),0,.48*Math.cos(angle)],[0,angle,.38])
  }
  const halo = model.build('dizzy-stars')
  halo.material.side = DoubleSide
  root.add(halo)
  return root
}

/** Call after the normal pose update. Restore only rotations we still own. */
export function attachVomit(head: Object3D, torso?: Object3D, fat = false): MemeVisual {
  const root = new Group()
  root.name = 'vinegar-vomit'
  head.add(root)
  const mouth = lease(bubbles,root), halo = lease(stars,root)
  fumes(mouth.root,0,false)
  halo.root.position.y = .52
  mouth.root.position.set(0,-.155,fat ? -.49 : -.394)
  let base = 0, applied: number | undefined
  const restore = () => { if (torso && torso.rotation.x === applied) torso.rotation.x = base }
  return {
    root, update(t) {
      restore()
      if (torso) {
        base = torso.rotation.x
        torso.rotation.x = applied = base - .47 - .115*Math.sin(t*19)
      }
      fumes(mouth.root,t,false)
      halo.root.position.y = .52+.055*Math.sin(t*8)
      halo.root.rotation.set(.16, t*6, .12)
    },
    dispose() { restore(); mouth.dispose(); halo.dispose(); root.removeFromParent() },
  }
}

function shards() {
  const root = new Group(), model = new Model()
  for (let i=0; i<15; i++) {
    const a = TAU*i/15
    model.box(i%2 ? violet : gold,[.52*Math.cos(a),.29*Math.sin(a*3),.52*Math.sin(a)],[.066,.158,.056],[a,.7,a])
  }
  root.add(model.build('hood-shards'))
  return root
}

export function hoodBurst(parent: Object3D, at: Vec3) {
  const visual = lease(shards,parent)
  visual.root.position.set(...at)
  visual.update = t => {
    visual.root.rotation.y = t*7
    visual.root.position.y = at[1]+t*2
    visual.root.scale.setScalar(.24+Math.sin(Math.min(1,t/.5)*Math.PI)*1.1)
  }
  return visual
}

function tracer() {
  const root = new Group()
  const flash = new Mesh(new SphereGeometry(1,7,5),new MeshBasicMaterial({color:0xff9125,toneMapped:false}))
  const beam = new Mesh(new BoxGeometry(.042,.042,1),new MeshBasicMaterial({color:0xfff68a,toneMapped:false}))
  root.add(flash,beam)
  return root
}

export function gunTrace(parent: Object3D, from: Vec3, to: Vec3) {
  const visual = lease(tracer,parent)
  const [flash, beam] = visual.root.children
  const distance = visual.root.position.set(...from).distanceTo(new Vector3(...to))
  visual.root.lookAt(...to)
  flash.position.z = Math.min(distance,.81)
  visual.update = t => {
    flash.scale.setScalar(.24*Math.max(0,1-t/.115))
    const front = Math.min(distance,t*245)
    const back = Math.min(distance,Math.max(0,t-.068)*245)
    beam.position.z = (front+back)/2
    beam.scale.z = front-back
  }
  return visual
}
