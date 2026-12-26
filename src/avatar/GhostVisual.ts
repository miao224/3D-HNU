import { Color, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, RingGeometry, SphereGeometry, TorusGeometry } from 'three'

/** A rounded cap flowing into a translucent, scalloped mantle. */
function mantle() {
  const geometry = new SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2)
  const { position, uv } = geometry.attributes
  const tint = new Color()
  const sky = new Color(0xc5fcff), hem = new Color(0x7271ec)
  const colors: number[] = []
  for (let i = 0; i < position.count; i++) {
    const t = 1 - uv.getY(i)
    const angle = uv.getX(i) * 2 * Math.PI
    const cap = Math.min(1, t * 2) * Math.PI / 2
    const drop = Math.max(0, t * 2 - 1)
    const radius = .43 * Math.sin(cap) + .045 * drop ** 2
    const y = .46 * Math.cos(cap) - drop * .75 + Math.cos(angle * 8) * .08 * drop ** 4
    position.setXYZ(i, -Math.cos(angle) * radius, y, Math.sin(angle) * radius * .9)
    tint.copy(sky).lerp(hem, t * t)
    colors.push(tint.r, tint.g, tint.b)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  return geometry
}

export class GhostVisual {
  readonly root = new Group()
  private readonly ring: Mesh
  readonly body: Mesh
  private readonly motes: Mesh[] = []
  private disposed = false
  constructor() {
    this.root.name = 'ghost-visual'
    this.body = new Mesh(mantle(), new MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: .6, side: DoubleSide, depthWrite: false,
    }))
    this.body.position.y = 1.13
    this.root.add(this.body)
    const glow = new MeshBasicMaterial({ color: '#bffbff', transparent: true, opacity: .82, depthWrite: false })
    for (const sign of [-1, 1]) {
      const arm = new Mesh(new SphereGeometry(1, 12, 8), glow)
      arm.scale.set(.23, .11, .11)
      arm.position.set(.48 * sign, .91, 0)
      arm.rotation.z = sign * .52
      const eye = new Mesh(new SphereGeometry(.055, 12, 8), new MeshBasicMaterial({ color: '#403676' }))
      eye.position.set(.15 * sign, 1.16, -.36)
      eye.scale.set(.77, 1.47, .76)
      this.root.add(arm, eye)
    }
    const halo = new Mesh(new TorusGeometry(.31, .021, 8, 32), glow)
    halo.rotation.x = Math.PI / 2
    halo.position.y = 1.78
    this.root.add(halo)
    this.ring = new Mesh(new TorusGeometry(.5, .018, 8, 32), new MeshBasicMaterial({
      color: '#d4caff', transparent: true, opacity: .5, depthWrite: false,
    }))
    this.ring.rotation.x = Math.PI / 2
    this.ring.position.y = .18
    this.root.add(this.ring)
    for (let i = 0; i < 5; i++) {
      const mote = new Mesh(new SphereGeometry(.025, 6, 4), new MeshBasicMaterial({
        color: i % 2 ? '#baf6ff' : '#c2a6ff', transparent: true, opacity: .7, depthWrite: false,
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
    if (this.disposed) return
    this.disposed = true
    const parent = this.root.parent
    if (parent?.userData.ghost === this) delete parent.userData.ghost
    this.root.removeFromParent()
    const geometries = new Set<{ dispose(): void }>()
    const materials = new Set<{ dispose(): void }>()
    this.root.traverse(node => {
      const mesh = node as Mesh
      if (mesh.geometry) geometries.add(mesh.geometry)
      if (Array.isArray(mesh.material)) mesh.material.forEach(item => { if (item) materials.add(item) })
      else if (mesh.material) materials.add(mesh.material)
    })
    for (const geometry of geometries) geometry.dispose()
    for (const material of materials) material.dispose()
    this.motes.length = 0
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
