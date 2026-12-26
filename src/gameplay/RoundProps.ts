import { Group, type Scene } from 'three'
import { disposeTree } from './geometry'
import type { PropLayout } from './PropLayout'
import { propModel } from './PropModels'

/** One shared visual per catalog item. A round owns its instances and its
 * scanner volumes, never any of the permanent campus nodes or static bodies. */
export class RoundProps {
  private readonly root = new Group()
  private readonly templates = new Group()
  private readonly shapes = new Map<string, { template: Group; instances: Group[] }>()

  constructor(private readonly scene: Scene) {
    this.root.name = 'hunt-decorations'
  }

  show(layout: PropLayout): void {
    this.root.clear()
    this.root.userData.layoutSeed = layout.seed
    for (const shape of this.shapes.values()) shape.instances.length = 0
    for (const { item, position, yaw, zone, radius } of layout.decorations) {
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
      this.root.add(instance)
      shape.instances.push(instance)
      attachCopy(instance, shape.template)
    }
    if (!this.root.parent) this.scene.add(this.root)
  }

  dispose(): void {
    this.root.removeFromParent()
    this.root.clear()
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
  instance.userData.fallback = template.userData.fallback
}
