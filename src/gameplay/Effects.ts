import {
  BoxGeometry, BufferGeometry, CylinderGeometry, DoubleSide, Group, InstancedMesh, Mesh,
  MeshBasicMaterial, Object3D, OctahedronGeometry, RingGeometry, Shape, ShapeGeometry,
  SphereGeometry, Vector3,
} from 'three'
import type { Scene } from 'three'
import type { Vec3 } from '../types/world'
import { disposeTree, Model, TAU } from './geometry'

interface Animation {
  object: Object3D
  age: number
  duration: number
  draw: (progress: number) => void
  onDispose?: () => void
}

export function markShared<T extends BufferGeometry>(geometry: T): T {
  geometry.userData.shared = true
  return geometry
}

export function ink(color: number, opacity = 1): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color, transparent: true, opacity, toneMapped: false, depthWrite: false, side: DoubleSide, forceSinglePass: true,
  })
}

function star() {
  const shape = new Shape()
  shape.moveTo(0, 1)
  shape.quadraticCurveTo(.12, .14, .82, 0)
  shape.quadraticCurveTo(.12, -.14, 0, -1)
  shape.quadraticCurveTo(-.12, -.14, -.82, 0)
  shape.quadraticCurveTo(-.12, .14, 0, 1)
  return new ShapeGeometry(shape, 4)
}

function note() {
  const model = new Model()
  for (const x of [-.36, .36]) {
    model.add(new SphereGeometry(.19, 10, 6).scale(1.25, .85, .65), 0xffffff, [x, -.29 + .22 * x, 0])
    model.box(0xffffff, [x + .146, .12 + .22 * x, 0], [.092, .79, .08])
  }
  model.box(0xffffff, [.146, .488, 0], [.83, .175, .09], [0, 0, .21])
  const mesh = model.build('note')
  mesh.material.dispose()
  return mesh.geometry
}

/** Bounded, game-clock effects with pooled shared primitive geometries. */
export class Effects {
  protected readonly root = new Group()
  private readonly animations: Animation[] = []
  protected readonly sharedBox = markShared(new BoxGeometry(1, 2, .07))
  protected readonly sharedOctahedron = markShared(new OctahedronGeometry(1))
  protected readonly sharedRing = markShared(new RingGeometry(.935, 1, 56))
  protected readonly sharedStar = markShared(star())
  protected readonly sharedNote = markShared(note())
  protected readonly sharedBeamCylinder = markShared(new CylinderGeometry(1, 1, 1, 8))
  protected readonly sharedBeamSphere = markShared(new SphereGeometry(.089, 8, 6))

  constructor(
    scene: Scene,
    name: string,
    protected readonly maxAnimations = 48,
  ) {
    this.root.name = name
    scene.add(this.root)
  }

  get activeAnimationCount(): number { return this.animations.length }

  protected animate(object: Object3D, duration: number, draw: (t: number) => void, onDispose?: () => void): void {
    while (this.animations.length >= this.maxAnimations) {
      const oldest = this.animations.shift()!
      oldest.onDispose?.()
      disposeTree(oldest.object)
    }
    this.root.add(object)
    this.animations.push({ object, age: 0, duration, draw, onDispose })
    draw(0)
  }

  burst(position: Vec3, kind: 'stars' | 'confetti' | 'notes' | 'sparks', size = 1): void {
    const notes = kind === 'notes'
    const sparks = kind === 'sparks'
    const confetti = kind === 'confetti'
    const count = notes ? 3 : sparks ? 34 : confetti ? 38 : 16
    const geometry = notes ? this.sharedNote : sparks ? this.sharedOctahedron : confetti ? this.sharedBox : this.sharedStar
    const pieces = new InstancedMesh(geometry, ink(0xffffff), count)
    const colors = sparks ? [0xff8c35, 0xffffad, 0xffda72] : [0xff7791, 0xffdc54, 0x48eddb, 0xfff2b7]
    pieces.name = kind
    pieces.position.set(...position)
    pieces.frustumCulled = false
    const particle = new Object3D()
    const motion = Array.from({ length: count }, (_, i) => {
      const angle = i * 2.39996
      pieces.material.color.set(colors[i % colors.length])
      pieces.setColorAt(i, pieces.material.color)
      return { x: Math.sin(angle), z: Math.cos(angle), speed: .42 + Math.random() * .58, turn: Math.random() * TAU, lift: Math.random() }
    })
    pieces.material.color.set(0xffffff)
    this.animate(pieces, notes ? 1.9 : sparks ? .73 : confetti ? 1.12 : .7, t => {
      for (let i = 0; i < count; i++) {
        const { x, z, speed, turn, lift } = motion[i]
        const reach = size * (sparks ? .22 + 1.2 * t * (2 - t) : .11 + t * (2 - t)) * speed
        const scale = (1 - t * t) * (notes ? .36 : sparks ? size * .012 : confetti ? .074 : .175)
        if (notes) {
          particle.position.set(.39 * (i - 1) + .17 * Math.sin(t * 6 + i), 1.42 + t * 1.76 + i * .38, z * .27)
          particle.rotation.set(0, t * 2 + i * .67, x * .3)
        } else {
          const y = sparks ? size * (1.5 * t * lift - .48 * t * t) : .42 + (2 + speed * 2.4) * t - 2.73 * t * t
          particle.position.set(x * reach, y, z * reach)
          particle.rotation.set(confetti ? t * 9 + turn : 0, turn + t * 4, sparks ? x * -1.2 : turn + t * 5)
        }
        particle.scale.set(scale, scale * (sparks ? 5 : 1), scale)
        particle.updateMatrix()
        pieces.setMatrixAt(i, particle.matrix)
      }
      pieces.instanceMatrix.needsUpdate = true
      pieces.material.opacity = Math.min(1, (1 - t) * 3)
    })
  }

  ring(position: Vec3, radius: number, color: number, duration: number): void {
    const ring = new Mesh(this.sharedRing, ink(color))
    ring.name = 'shockwave'
    ring.position.set(...position)
    ring.rotation.x = -Math.PI / 2
    this.animate(ring, duration, t => {
      ring.scale.setScalar(Math.max(.04, (1 - (1 - t) ** 3) * radius))
      ring.material.opacity = .97 * (1 - t) ** 1.4
    })
  }

  /** All pellets share two luminous beam passes and one batch of endpoint sparks. */
  pelletTracers(start: Vec3, ends: Vec3[]): void {
    if (!ends.length) return
    const origin = new Vector3(...start), up = new Vector3(0, 1, 0)
    const group = new Group(), part = new Object3D()
    group.name = 'scanner-beam'
    const halo = new InstancedMesh(this.sharedBeamCylinder, ink(0xff8b28, .54), ends.length)
    const core = new InstancedMesh(this.sharedBeamCylinder, ink(0xfff5bf), ends.length)
    const dots = new InstancedMesh(this.sharedBeamSphere, ink(0xffdd7e), ends.length)
    core.name = 'shotgun-pellet-tracers'
    for (const [i, end] of ends.entries()) {
      const b = new Vector3(...end)
      const length = Math.max(.001, origin.distanceTo(b))
      part.position.copy(b)
      part.scale.setScalar(.55)
      part.updateMatrix()
      dots.setMatrixAt(i, part.matrix)
      part.position.lerp(origin, .5)
      part.quaternion.setFromUnitVectors(up, b.sub(origin).normalize())
      for (const pass of [halo, core]) {
        const width = pass === halo ? .016 : .0048
        part.scale.set(width, length, width)
        part.updateMatrix()
        pass.setMatrixAt(i, part.matrix)
      }
    }
    group.add(halo, core, dots)
    this.animate(group, .22, t => {
      halo.material.opacity = .54 * (1 - t)
      core.material.opacity = dots.material.opacity = 1 - t * t
    })
  }

  shotgunMuzzle(position: Vec3, direction: Vec3, socket?: Object3D): void {
    const flash = new Mesh(this.sharedStar, ink(0xfff6b0, .98))
    flash.name = 'shotgun-muzzle-flash'
    flash.position.set(...position)
    flash.lookAt(new Vector3(...position).add(new Vector3(...direction)))
    this.animate(flash, .12, t => {
      if (socket?.parent?.visible) socket.getWorldPosition(flash.position)
      flash.scale.setScalar((1 - t) * .17)
      flash.material.opacity = (1 - t) ** 2
    })
    this.burst(position, 'sparks', .23)
  }

  shotgunImpact(position: Vec3, protectedSurface = false, hitHider = false): void {
    if (hitHider) {
      this.burst(position, 'stars', 1.35)
      this.ring(position, .48, 0xfff2a1, .26)
    } else {
      // Protected surfaces receive only an air-spark puff. No decal or scorch
      // object is created in either branch.
      this.burst(position, 'sparks', protectedSurface ? .42 : .78)
    }
  }

  update(dt: number): void {
    for (let i = this.animations.length - 1; i >= 0; i--) {
      const animation = this.animations[i]
      animation.age += dt
      if (animation.age < animation.duration) animation.draw(animation.age / animation.duration)
      else {
        animation.onDispose?.()
        disposeTree(animation.object)
        this.animations.splice(i, 1)
      }
    }
  }

  clear(): void {
    for (const animation of this.animations) {
      animation.onDispose?.()
      disposeTree(animation.object)
    }
    this.animations.length = 0
  }

  dispose(): void {
    this.clear()
    this.root.removeFromParent()
    this.sharedBox.dispose()
    this.sharedOctahedron.dispose()
    this.sharedRing.dispose()
    this.sharedStar.dispose()
    this.sharedNote.dispose()
    this.sharedBeamCylinder.dispose()
    this.sharedBeamSphere.dispose()
  }
}
