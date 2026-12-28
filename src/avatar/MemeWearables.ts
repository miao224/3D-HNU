import {
  BoxGeometry, CanvasTexture, DoubleSide, ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, Shape, ShapeGeometry, SphereGeometry, SRGBColorSpace, TorusGeometry, Vector3, type Object3D,
} from 'three'
import { disposeTree, Model, TAU } from '../gameplay/geometry'
import type { Vec3 } from '../types/world'

const plum = 0x4a207c, violet = 0x8d4bea, gold = 0xffc42b, ink = 0x201538
const cyan = 0x73ffff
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
  const root = new Group(), armor = new Model()
  root.name = 'miejianguo-hood'
  armor.add(new SphereGeometry(1,10,7).scale(.357,.36,.35), violet,[0,.045,0])
  armor.box(plum,[0,-.012,-.185],[.607,.36,.24])
  armor.box(ink,[0,.005,-.314],[.59,.153,.086])
  armor.box(gold,[0,-.193,-.241],[.515,.142,.178])
  armor.box(plum,[0,-.19,-.303],[.395,.109,.084])
  for (const side of [-1,1]) {
    armor.box(violet,[side*.282,-.11,-.177],[.116,.253,.227],[0,0,-side*.29])
    armor.box(gold,[side*.165,.115,-.301],[.363,.058,.108],[0,0,side*.23])
    armor.box(gold,[side*.343,.01,0],[.04,.188,.188],[.785,0,0])
    armor.box(ink,[side*.076,-.19,-.35],[.035,.072,.015],[0,0,side*.27])
  }
  const bolt = new Shape()
  bolt.moveTo(-.11,.52)
  for (const [x,y] of [[.026,.52],[.129,.316],[.026,.316],[.09,.148],[-.135,.37],[-.034,.37]]) bolt.lineTo(x,y)
  const crest = new Mesh(new ExtrudeGeometry(bolt,{depth:.095,bevelSize:.006,bevelThickness:.007,bevelSegments:1}),
    new MeshBasicMaterial({color:gold,toneMapped:false}))
  crest.position.z = -.313
  root.add(crest)
  root.add(armor.build('square-jaw'))
  const visor = new Mesh(new BoxGeometry(.518,.045,.025), new MeshBasicMaterial({ color:cyan, toneMapped:false }))
  visor.name = 'visor'
  visor.position.set(0,.007,-.365)
  root.add(visor)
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
