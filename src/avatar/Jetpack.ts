import {
  ConeGeometry, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, OctahedronGeometry, SphereGeometry, TorusGeometry,
} from 'three'
import { Model } from '../core/Model'

function buildKit() {
  const body = new Model(), fire = new Model()
  const gold = 0xffb32b, red = 0xcd113c, ink = 0x262340
  body.box(ink, [0,0,0], [.43,.39,.15])
  body.box(red, [0,0,.078], [.26,.32,.07])
  body.add(new TorusGeometry(.083,.021,6,18), gold, [0,0,.125])
  for (const s of [-1,1]) {
    const x = .195*s
    body.add(new CylinderGeometry(.112,.112,.42,16),0xfff4da,[x,0,0])
    body.add(new SphereGeometry(.113,16,10).scale(1,1.23,1),red,[x,.205,0])
    body.add(new CylinderGeometry(.112,.075,.128,16),ink,[x,-.263,0])
    for (const y of [.198,-.18,-.323]) {
      body.add(new CylinderGeometry(.117,.117,.033,16),gold,[x,y,0])
    }
    body.box(red,[x,0,.109],[.072,.27,.018])
    body.box(red,[.342*s,-.028,0],[.098,.29,.088],[0,0,-.44*s])
    body.box(gold,[.39*s,.079,0],[.093,.055,.091],[0,0,-.44*s])
    fire.add(new ConeGeometry(.092,.46,12),0xff841b,[x,-.23,0],[Math.PI,0,0])
    fire.add(new ConeGeometry(.084,.32,12),0xffff9a,[x,-.16,.026],[Math.PI,0,0])
    fire.add(new ConeGeometry(.061,.21,10),0xf8ffff,[x,-.105,.05],[Math.PI,0,0])
  }
  const shell = body.build('jet-shell'), exhaust = fire.build('jet-exhaust')
  shell.material.dispose()
  exhaust.material.dispose()
  const hull = new Mesh(shell.geometry, new MeshStandardMaterial({ vertexColors:true, metalness:.26, roughness:.36 }))
  const core = new Mesh(new SphereGeometry(.079,12,8),new MeshBasicMaterial({color:0x61ffff}))
  core.position.z = .132
  hull.add(core)
  const flame = new Mesh(exhaust.geometry,new MeshBasicMaterial({vertexColors:true}))
  const spark = new Mesh(new OctahedronGeometry(.019),new MeshBasicMaterial({color:0xffed98}))
  return { hull, flame, spark, core }
}

let kit: ReturnType<typeof buildKit> | undefined
let users = 0
/** One kit shared by pad, wardrobe swaps and peers. Effects own only instance buffers. */
export class Jetpack {
  readonly root = new Group()
  private readonly kit = kit ??= buildKit()
  private readonly flame = this.kit.flame.clone()
  private readonly sparks = new InstancedMesh(this.kit.spark.geometry, this.kit.spark.material, 16)
  private readonly matrix = new Matrix4()
  private time = 0
  private released = false
  constructor() {
    users++
    this.root.name = 'jetpack'
    this.root.add(this.kit.hull.clone(), this.flame, this.sparks)
    this.flame.position.y = -.334
    this.sparks.frustumCulled = false
    this.update(0,false)
  }

  update(dt: number, firing: boolean) {
    this.time += dt
    this.flame.visible = this.sparks.visible = firing
    if (!firing) return
    this.flame.scale.y = 1.12 + Math.sin(this.time*45)*.16
    for (let i=0;i<16;i++) {
      const age = (i*.618 + this.time*1.85)%1, side = i%2 ? 1 : -1
      this.matrix.makeScale(1-age,2*(1-age),1-age).setPosition(
        side*(.2+.19*age)+.052*Math.sin(43*i), -.69+.72*age, .095+.13*age)
      this.sparks.setMatrixAt(i,this.matrix)
    }
    this.sparks.instanceMatrix.needsUpdate = true
  }

  dispose() {
    if (this.released) return
    this.released = true
    this.root.removeFromParent().clear()
    this.sparks.dispose()
    if (!--users) {
      for (const mesh of Object.values(this.kit)) {
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      kit = undefined
    }
  }
}

export function equip(root: Group, equipped: boolean, thrust: boolean, dt: number) {
  let pack = root.userData.pack as Jetpack | undefined
  if (!pack && equipped) {
    const mount = new Group()
    mount.name = 'backSocket'
    const wide = root.userData.presetId === 'thunder-spider'
    const torso = root.userData.parts?.torso
    mount.position.set(0, torso ? .29 : 1.03, wide ? .545 : root.userData.presetId === 'tech-hoodie' ? .405 : .355)
    if (root.userData.raccoon) mount.position.set(0,.26,.438)
    ;(torso ?? root).add(mount)
    pack = root.userData.pack = new Jetpack()
    mount.add(pack.root)
  }
  if (!pack) return
  const cape = root.userData.parts?.cape
  if (cape) cape.visible = !equipped
  pack.root.visible = equipped
  pack.update(dt, equipped && thrust)
}
