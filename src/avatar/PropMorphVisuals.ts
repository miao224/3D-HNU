import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshLambertMaterial, type Object3D } from 'three'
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
    if (!item || ['desk', 'bookshelf', 'dispenser', 'extinguisher', 'box-stack', 'locker', 'coffee-table', 'chair'].includes(item.fallbackShape)) {
      return this.indoor(propId)
    }
    return propModel(item, () => { if (owner) this.onLoaded?.(owner) })
  }

  private indoor(propId: string): Group {
    const root = new Group()
    root.userData.fallback = true
    root.userData.indoor = propId
    const material = (color: number) => new MeshLambertMaterial({ color })
    const box = (size: [number, number, number], y: number, color = 0xb46d41) => {
      const mesh = new Mesh(new BoxGeometry(...size), material(color))
      mesh.position.y = y
      root.add(mesh)
    }
    switch (propId) {
      case 'desk': box([1.35, .08, .65], .72); box([.08, .72, .08], .36); box([.08, .72, .08], .36); break
      case 'bookshelf': box([.85, 1.9, .26], .95, 0x8d5b43); for (let y = .28; y < 1.8; y += .34) box([.72, .045, .29], y, 0xffd6a4); break
      case 'dispenser': box([.55, 1.2, .4], .6, 0x9db7bf); box([.42, .28, .02], .78, 0x4b93a7); break
      case 'extinguisher': root.add(new Mesh(new CylinderGeometry(.14, .16, .62, 16), material(0xde3847)).translateY(.36)); break
      case 'box-stack': box([.72, .72, .72], .36, 0xc28e55); box([.64, .64, .64], 1.02, 0xe1ad6c); box([.5, .5, .5], 1.6, 0xc28e55); break
      case 'locker': box([.72, 1.8, .45], .9, 0x51748a); for (const y of [.42, .9, 1.38]) box([.04, .025, .02], y, 0xf4d48c); break
      case 'coffee-table': box([1.25, .1, .72], .58, 0x7d4932); for (const x of [-.48, .48]) for (const z of [-.23, .23]) { const leg = new Mesh(new CylinderGeometry(.035, .035, .55, 8), material(0x4a3443)); leg.position.set(x, .3, z); root.add(leg) } break
      case 'chair': box([.5, .08, .5], .48, 0x5276a1); box([.5, .8, .08], .86, 0x5276a1); break
      default: box([.6, .6, .6], .3, 0x7d6a66)
    }
    return root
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
      const children = root.children.filter(child => child.visible && child.name !== 'nameplate')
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
    for (const root of this.active) this.set(root, null)
    this.catalog.clear()
  }
}
