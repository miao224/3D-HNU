import { Group, type Object3D } from 'three'
import { defaultProps, propModel } from '../gameplay/PropModels'
import { disposeTree } from '../gameplay/geometry'
import type { PropCatalogItem } from '../types/world'

/** Each attached prop owns its subtree. Removing one disguise never disposes a peer's model. */
export class PropMorphVisuals {
  private readonly catalog = new Map<string, PropCatalogItem>()
  private readonly hidden = new WeakMap<Group, Object3D[]>()
  private readonly active = new Set<Group>()

  constructor(private readonly onLoaded?: (root: Group) => void) {}

  registerCatalog(items: readonly PropCatalogItem[]) {
    this.catalog.clear()
    for (const item of items) this.catalog.set(item.id, item)
  }

  get(propId: string, owner?: Group): Group {
    const item = this.catalog.get(propId) ?? defaultProps.find(item => item.id === propId)
    const prop = propModel(item ?? defaultProps.find(p => p.id === 'box-stack')!, () => {
      if (owner) this.onLoaded?.(owner)
    })
    if (item && ['desk', 'bookshelf', 'dispenser', 'extinguisher', 'box-stack', 'locker', 'coffee-table', 'chair'].includes(item.fallbackShape)) {
      prop.userData.indoor = propId
    }
    return prop
  }

  set(root: Group, propId: string | null): void {
    const previous = root.userData.morphProp as Group | undefined
    if (previous && root.userData.morphPropId === propId) return
    if (previous) disposeTree(previous)
    root.userData.morphPropId = propId
    if (!propId) {
      for (const child of this.hidden.get(root) ?? []) child.visible = true
      this.hidden.delete(root)
      this.active.delete(root)
      delete root.userData.morphProp
      return
    }
    if (!this.hidden.has(root)) {
      const children = root.children.filter(child => child.visible && child.name !== 'nameplate' && child.name !== 'speech-bubble')
      this.hidden.set(root, children)
      for (const child of children) child.visible = false
    }
    const prop = this.get(propId, root)
    prop.name = 'morphed-prop'
    root.add(prop)
    root.userData.morphProp = prop
    this.active.add(root)
    this.onLoaded?.(root)
  }

  dispose() {
    for (const root of [...this.active]) this.set(root, null)
    this.catalog.clear()
  }
}
