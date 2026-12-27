import { Group, type Scene } from 'three'
import type { Vec3 } from '../types/world'
import { disposeTree } from './geometry'
import type { PropLayout } from './PropLayout'
import { propModel } from './PropModels'

/** One shared visual per catalog item. A round owns its instances and its
 * scanner volumes, never any of the permanent campus nodes or static bodies. */
export class RoundProps {
  private readonly root = new Group()
  private readonly templates = new Group()
  private readonly indoor = new Map<string, Group[]>()
  private readonly shapes = new Map<string, { template: Group; instances: Group[] }>()

  constructor(private readonly scene: Scene, private readonly isActive?: (id: string) => boolean) {
    this.root.name = 'hunt-decorations'
  }

  show(layout: PropLayout): void {
    this.root.clear()
    this.indoor.clear()
    this.root.userData.layoutSeed = layout.seed
    for (const shape of this.shapes.values()) shape.instances.length = 0
    for (const { item, position, yaw, zone, radius, indoor } of layout.decorations) {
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
      if (indoor && this.isActive) {
        const copies = this.indoor.get(zone) ?? []
        copies.push(instance)
        this.indoor.set(zone, copies)
      } else this.root.add(instance)
      shape.instances.push(instance)
      attachCopy(instance, shape.template)
    }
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
    for (const [zone, copies] of this.indoor) {
      const active = this.isActive(zone)
      if (active === (copies[0].parent === this.root)) continue
      if (active) this.root.add(...copies)
      else this.root.remove(...copies)
    }
  }

  dispose(): void {
    this.root.removeFromParent()
    this.root.clear()
    this.indoor.clear()
    for (const { instances, template } of this.shapes.values()) {
      instances.length = 0
      disposeTree(template)
    }
    this.shapes.clear()
  }
}

function attachCopy(instance: Group, template: Group) {
  instance.clear()
  for (const child of template.children) instance.add(child.clone(true))
  instance.traverse(child => { child.castShadow = false })
  instance.userData.fallback = template.userData.fallback
}
