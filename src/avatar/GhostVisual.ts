import { AdditiveBlending, Color, Group, Mesh, MeshBasicMaterial, RingGeometry, SphereGeometry, TorusGeometry } from 'three'

export class GhostVisual {
  readonly root = new Group()
  private readonly ring: Mesh
  readonly body: Mesh
  private readonly motes: Mesh[] = []
  constructor() {
    this.root.name = 'ghost-visual'
    this.body = new Mesh(new SphereGeometry(.48, 20, 14), new MeshBasicMaterial({
      color: new Color('#bdefff'), transparent: true, opacity: .42, blending: AdditiveBlending, depthWrite: false,
    }))
    this.body.scale.set(.9, 1.7, .8)
    this.body.position.y = 1.02
    this.root.add(this.body)
    this.ring = new Mesh(new TorusGeometry(.5, .018, 8, 32), new MeshBasicMaterial({
      color: '#d4caff', transparent: true, opacity: .5, blending: AdditiveBlending, depthWrite: false,
    }))
    this.ring.rotation.x = Math.PI / 2
    this.ring.position.y = .18
    this.root.add(this.ring)
    for (let i = 0; i < 5; i++) {
      const mote = new Mesh(new SphereGeometry(.025, 6, 4), new MeshBasicMaterial({
        color: i % 2 ? '#baf6ff' : '#c2a6ff', transparent: true, opacity: .7, blending: AdditiveBlending, depthWrite: false,
      }))
      mote.position.set(Math.sin(i * 2.4) * .42, .42 + (i % 3) * .36, Math.cos(i * 2.4) * .42)
      this.root.add(mote)
      this.motes.push(mote)
    }
  }

  update(dt: number, downed = false) {
    const t = (this.root.userData.time = (this.root.userData.time ?? 0) + dt)
    this.root.position.y = Math.sin(t * 2.7) * .045
    this.ring.scale.setScalar(1 + Math.sin(t * 3.1) * .08)
    ;(this.ring.material as MeshBasicMaterial).opacity = .38 + Math.sin(t * 4) * .12
    this.motes.forEach((mote, index) => {
      mote.position.y += dt * (.07 + index * .012)
      if (mote.position.y > 1.7) mote.position.y = .35
    })
    if (downed) this.root.rotation.z = -.25
  }

  dispose() {
    this.root.traverse(node => {
      const mesh = node as Mesh
      mesh.geometry?.dispose()
      if (Array.isArray(mesh.material)) mesh.material.forEach(item => item.dispose())
      else mesh.material?.dispose()
    })
    this.root.clear()
  }
}

export function createDownedRing() {
  const ring = new Mesh(new RingGeometry(.48, .53, 32), new MeshBasicMaterial({
    color: '#ef355d', transparent: true, opacity: .65, depthWrite: false, side: 2,
  }))
  ring.rotation.x = -Math.PI / 2
  ring.position.y = .02
  ring.name = 'downed-ring'
  return ring
}
