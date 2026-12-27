import {
  CylinderGeometry, DoubleSide, Group, InstancedMesh, Mesh, MeshBasicMaterial, Object3D,
  RingGeometry, TorusGeometry, Vector3, type Scene, type PerspectiveCamera,
} from 'three'
import { Jetpack } from '../avatar/Jetpack'
import type { GearSnapshot } from '../types/gameplay'
import type { Vec3 } from '../types/world'
import { disposeWorldLabel, worldLabel } from './WorldLabel'
import { disposeTree } from './geometry'

// Mean of the four surveyed goal uprights. The centre spot is 42 mm
// above the S_Courts collider, on top of the painted centre circle.
export const PITCH: Vec3 = [160.78, -3.489, -91.025]

export class GearDisplay {
  private readonly root = new Group()
  private readonly pad = new Group()
  private readonly pack = new Jetpack()
  private readonly label = worldLabel('🚀 喷气背包','bot')
  private readonly meter = new Mesh(new RingGeometry(.8,.91,80),
    new MeshBasicMaterial({ color:0xffcc51, side:DoubleSide, toneMapped:false }))
  private readonly wraps = new InstancedMesh(new TorusGeometry(.43,.024,5,24),
    new MeshBasicMaterial({ color:0xe2ffff }), 64*8)
  private readonly scratch = new Object3D()
  private readonly beams = Array.from({length:8}, () => ({
    mesh:new Mesh(new CylinderGeometry(.042,.022,1,7),new MeshBasicMaterial({transparent:true, depthWrite:false})),
    life:0,
  }))
  private time = 0
  private cursor = 0

  constructor(scene: Scene) {
    this.root.name = 'gear-effects'
    this.pad.name = 'jetpack-pad'
    this.pad.position.set(...PITCH)
    this.label.scale.setScalar(2)
    this.label.position.y = 2.1
    this.pack.root.scale.setScalar(1.44)
    const base = new Mesh(new RingGeometry(.63,.93,80),
      new MeshBasicMaterial({color:0x71f9ff, opacity:.55, transparent:true, side:DoubleSide, depthWrite:false}))
    base.rotation.x = this.meter.rotation.x = -Math.PI/2
    base.position.y = .012
    this.meter.position.y = .017
    this.pad.add(this.pack.root,this.label,this.meter,base)
    this.wraps.frustumCulled = false
    this.wraps.count = 0
    for (const beam of this.beams) {
      beam.mesh.name = 'web-strand'
      beam.mesh.visible = false
      this.root.add(beam.mesh)
    }
    this.root.add(this.wraps,this.pad)
    scene.add(this.root)
  }

  shot(shot: NonNullable<GearSnapshot['shot']>) {
    const beam = this.beams[this.cursor++ % this.beams.length]
    const delta = new Vector3(...shot.to).sub(new Vector3(...shot.from))
    beam.mesh.position.set(...shot.from).addScaledVector(delta,.5)
    beam.mesh.scale.y = delta.length()
    beam.mesh.quaternion.setFromUnitVectors(new Vector3(0,1,0),delta.normalize())
    beam.mesh.visible = true
    beam.mesh.material.opacity = 1
    beam.life = .35
  }

  update(dt: number, camera: PerspectiveCamera, enabled: boolean, cooldown: number) {
    const t = this.time += dt
    this.pad.visible = enabled && camera.position.distanceToSquared(this.pad.position)<110**2
    this.pack.root.visible = cooldown<=0
    this.pack.root.rotation.y = Math.PI + t*1.3
    this.pack.root.position.y = 1.08+.1*Math.sin(t*2.8)
    this.label.visible = cooldown<=0 && camera.position.distanceToSquared(this.pad.position)<45**2
    this.label.quaternion.copy(camera.quaternion)
    this.meter.geometry.setDrawRange(0,6*Math.floor(80*(1-cooldown)))
    this.wraps.count = 0
    for (const beam of this.beams) {
      if (beam.life<=0) continue
      beam.life -= dt
      beam.mesh.visible = beam.life>0
      beam.mesh.material.opacity = Math.max(0,Math.min(1,beam.life*5))
    }
  }

  wrap([x,y,z]: Vec3) {
    if (this.wraps.count+8>this.wraps.instanceMatrix.count) return
    for (let i=0;i<8;i++) {
      const o = this.scratch
      o.position.set(x,y+.29+i*.148,z)
      o.rotation.set(Math.PI/2+(i%2 ? .18 : -.18),.14*Math.sin(this.time+i),.08)
      o.scale.setScalar(i<3?.9:1.24)
      o.updateMatrix()
      this.wraps.setMatrixAt(this.wraps.count++,o.matrix)
    }
    this.wraps.instanceMatrix.needsUpdate = true
  }

  dispose() {
    this.pack.dispose()
    disposeWorldLabel(this.label)
    disposeTree(this.root)
  }
}
