import {
  Color, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, MeshBasicMaterial, Object3D, Shape,
  ShapeGeometry, Vector3,
} from 'three'
import type { GameplayContext } from '../types/gameplay'
import type { IEventBus } from '../types/events'
import type { Vec3 } from '../types/world'
import { disposeTree, seededRandom, TAU } from './geometry'

function grove(at: Vec3, leaves: boolean) {
  const shape = new Shape()
  shape.moveTo(0, -.64)
  shape.bezierCurveTo(-.56, -.14, -.47, .47, -.1, .5)
  shape.lineTo(0, leaves ? .68 : .36)
  shape.lineTo(.1, .5)
  shape.bezierCurveTo(.46, .47, .56, -.14, 0, -.64)
  const material = new MeshBasicMaterial({ side: DoubleSide, toneMapped: false })
  const mesh = new InstancedMesh(new ShapeGeometry(shape, 5), material, 84)
  mesh.name = leaves ? 'academy-leaves' : 'square-petals'
  mesh.position.set(...at)
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  mesh.frustumCulled = false
  const random = seededRandom(mesh.name)
  const tint = new Color()
  const petals = Array.from({ length: mesh.count }, (_, i) => {
    mesh.setColorAt(i, tint.set(leaves ? (i % 3 ? 0xb3da72 : 0xf1b84d) : (i % 3 ? 0xffaac6 : 0xffe6e9)))
    return { x: 25 * random() - 12.5, z: 22 * random() - 11, phase: TAU * random(), speed: .34 + random() * .43 }
  })
  const body = new Object3D()
  function update(t: number, player: Vector3): void {
    mesh.visible = mesh.position.distanceToSquared(player) < 52 ** 2
    if (!mesh.visible) return
    for (let i = 0; i < petals.length; i++) {
      const { x, z, phase, speed } = petals[i]
      const wind = t * speed + phase
      const height = 7.3 - (wind % 7.3)
      body.position.set(x + 1.7 * Math.sin(wind) - height * .47, height, z + .92 * Math.cos(wind * 1.4))
      body.rotation.set(wind * 2.4, Math.sin(wind), wind + Math.cos(wind * 2))
      body.scale.setScalar((leaves ? .22 : .14) * speed * Math.min(1, height * 2, (7.3 - height) * 2))
      body.updateMatrix()
      mesh.setMatrixAt(i, body.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }
  return { mesh, update }
}

export class FreeRoam {
  private readonly root = new Group()
  private readonly groves
  private readonly landmarks
  private readonly position = new Vector3()
  private time = 0

  constructor(ctx: GameplayContext, private readonly bus: IEventBus, private readonly visited: Set<string>) {
    this.landmarks = ctx.world.getLandmarks()
    const square = this.landmarks.find(l => l.id === 'dongfanghong_square')
    const academy = this.landmarks.find(l => l.id.includes('academy')) ?? this.landmarks.find(l => l.id === 'yuelu_gate')
    this.groves = [grove(square?.position ?? [0, 0, 0], false)]
    if (academy) this.groves.push(grove(academy.position, true))
    this.root.name = 'free-roam-campus-ambience'
    for (const { mesh } of this.groves) this.root.add(mesh)
    ctx.scene.add(this.root)
  }

  update(dt: number, feet: Vec3): void {
    this.time += dt
    this.position.set(...feet)
    for (const grove of this.groves) grove.update(this.time, this.position)
    for (const { id, position, name } of this.landmarks) {
      if (this.visited.has(id)) continue
      if (Math.hypot(feet[0] - position[0], feet[1] - position[1], feet[2] - position[2]) > 5) continue
      this.visited.add(id)
      this.bus.emit('ui:toast', { text: '发现地标 · ' + name, level: 'success', durationMs: 2600 })
    }
  }

  dispose(): void { disposeTree(this.root) }
}
