import { Group, type Scene } from 'three'
import type { IPhysicsWorld } from '../types/physics'
import type { SolidBox, Vec3 } from '../types/world'
import { disposeTree } from './geometry'
import type { PropLayout } from './PropLayout'
import { propModel } from './PropModels'

type PropPhysics = Pick<IPhysicsWorld, 'registerStaticBox' | 'registerStaticOrientedBox' | 'removeStaticBody'> & {
  addStaticBoxes?(boxes: SolidBox[]): void
  removeStatic?(id: string): void
}
type Room = { copies: Group[]; boxes: SolidBox[] }

/** The catalog dimensions are post-scale, with a foot pivot. Keep one exact
 * oriented box per placement, including on upper floors, never a whole row. */
export class RoundProps {
  private readonly root = new Group()
  private readonly templates = new Group()
  private readonly indoor = new Map<string, Room>()
  private readonly outdoor: SolidBox[] = []
  private readonly shapes = new Map<string, { template: Group; instances: Group[] }>()

  constructor(
    private readonly scene: Scene,
    private readonly isActive?: (id: string) => boolean,
    private readonly physics?: PropPhysics,
  ) {
    this.root.name = 'hunt-decorations'
  }

  private register(boxes: SolidBox[]): void {
    const p = this.physics
    if (!p || !boxes.length) return
    if (p.addStaticBoxes && p.removeStatic) return p.addStaticBoxes(boxes)
    for (const { id, position, halfExtents, rotationY = 0, tag } of boxes) {
      if (p.registerStaticOrientedBox) p.registerStaticOrientedBox(id, position, halfExtents, rotationY, tag)
      else {
        const [w, h, d] = halfExtents
        const c = Math.abs(Math.cos(rotationY)), s = Math.abs(Math.sin(rotationY))
        p.registerStaticBox(id, position, [c * w + s * d, h, s * w + c * d], tag)
      }
    }
  }

  private unregister(boxes: SolidBox[]): void {
    const p = this.physics
    if (!p) return
    for (const { id } of boxes) {
      if (p.addStaticBoxes && p.removeStatic) p.removeStatic(id)
      else p.removeStaticBody(id)
    }
  }

  show(layout: PropLayout): void {
    this.clear()
    this.root.userData.layoutSeed = layout.seed
    for (const [index, { item, position, yaw, zone, radius, indoor }] of layout.decorations.entries()) {
      let shape = this.shapes.get(item.id)
      if (!shape) {
        const instances: Group[] = []
        // Swap all copies together after the optional Meshopt file decodes.
        const template = propModel(item, () => {
          for (const instance of instances) attachCopy(instance, template)
        })
        this.templates.add(template)
        shape = { template, instances }
        this.shapes.set(item.id, shape)
      }
      const instance = new Group()
      instance.name = 'decoration-' + item.id
      instance.userData = { propId: item.id, zone, radius }
      instance.position.set(...position)
      instance.rotation.y = yaw
      const [w, h, d] = item.colliderSize
      const box: SolidBox = {
        id: `props/round/${layout.seed}/${zone}/${index}/${item.id}`, tag: 'round-prop',
        position: [position[0], position[1] + h / 2, position[2]],
        halfExtents: [w / 2, h / 2, d / 2], rotationY: yaw,
      }
      if (indoor && this.isActive) {
        let room = this.indoor.get(zone)
        if (!room) this.indoor.set(zone, room = { copies: [], boxes: [] })
        room.copies.push(instance)
        room.boxes.push(box)
      } else {
        this.root.add(instance)
        this.outdoor.push(box)
      }
      shape.instances.push(instance)
      attachCopy(instance, shape.template)
    }
    this.register(this.outdoor)
    this.update()
    if (!this.root.parent) this.scene.add(this.root)
  }

  /** Detach distant copies entirely so Three skips transforms and draw calls.
   * Never cull the logical placements used to validate another peer's scan. */
  update(viewer?: Vec3): void {
    if (viewer) {
      for (const instance of this.root.children) {
        const p = instance.position
        instance.visible = (viewer[0] - p.x) ** 2 + (viewer[2] - p.z) ** 2 < 105 ** 2
      }
    }
    if (!this.isActive) return
    for (const [zone, { copies, boxes }] of this.indoor) {
      const active = this.isActive(zone)
      if (active === (copies[0].parent === this.root)) continue
      if (active) {
        this.root.add(...copies)
        this.register(boxes)
      } else {
        this.root.remove(...copies)
        this.unregister(boxes)
      }
    }
  }

  /** Remove before surveying a new layout, or old desks can become support
   * surfaces in the next seed's ground rays. Retain the shared models. */
  clear(): void {
    this.unregister(this.outdoor)
    this.outdoor.length = 0
    for (const { copies, boxes } of this.indoor.values()) {
      if (copies[0].parent === this.root) this.unregister(boxes)
    }
    this.root.removeFromParent()
    this.root.clear()
    this.indoor.clear()
    for (const { instances } of this.shapes.values()) instances.length = 0
  }

  dispose(): void {
    this.clear()
    for (const { template } of this.shapes.values()) disposeTree(template)
    this.shapes.clear()
  }
}

function attachCopy(instance: Group, template: Group) {
  instance.clear()
  for (const child of template.children) instance.add(child.clone(true))
  instance.traverse(child => { child.castShadow = false })
  instance.userData.fallback = template.userData.fallback
}
