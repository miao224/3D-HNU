import {
  BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, MeshToonMaterial, SphereGeometry, TorusGeometry,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import type { PropCatalogItem } from '../types/world'

function fallback(shape: PropCatalogItem['fallbackShape'], scale: number) {
  const root = new Group()
  const material = new MeshToonMaterial({ color: 0xd45b55 })
  const add = (geometry: ConstructorParameters<typeof Mesh>[0], color = 0xd45b55, position?: [number, number, number]) => {
    const item = new Mesh(geometry, new MeshToonMaterial({ color }))
    if (position) item.position.set(...position)
    root.add(item)
  }
  if (shape === 'bike') {
    add(new TorusGeometry(0.32, 0.035, 8, 16), 0x5b6bb8, [-0.32, 0.32, 0])
    add(new TorusGeometry(0.32, 0.035, 8, 16), 0x5b6bb8, [0.32, 0.32, 0])
    add(new CylinderGeometry(0.025, 0.025, 0.7, 8), 0xa4163a, [0, 0.48, 0])
    add(new CylinderGeometry(0.025, 0.025, 0.25, 8), 0x333333, [0.28, 0.7, 0])
  } else if (shape === 'trashbin') {
    add(new CylinderGeometry(0.22, 0.28, 0.55, 12), 0x547a83, [0, 0.28, 0])
    add(new CylinderGeometry(0.26, 0.26, 0.035, 12), 0x243944, [0, 0.57, 0])
  } else if (shape === 'bench') {
    add(new BoxGeometry(0.9, 0.09, 0.25), 0x8c5a3c, [0, 0.37, 0])
    add(new BoxGeometry(0.9, 0.45, 0.08), 0x8c5a3c, [0, 0.62, 0.1])
    add(new BoxGeometry(0.08, 0.35, 0.08), 0x444444, [-0.33, 0.15, 0])
    add(new BoxGeometry(0.08, 0.35, 0.08), 0x444444, [0.33, 0.15, 0])
  } else if (shape === 'cone') {
    add(new ConeGeometry(0.24, 0.55, 16), 0xf2994a, [0, 0.28, 0])
  } else if (shape === 'stall') {
    add(new BoxGeometry(0.8, 0.6, 0.55), 0xf5c542, [0, 0.3, 0])
    add(new ConeGeometry(0.65, 0.25, 4), 0xa4163a, [0, 0.72, 0])
  } else {
    add(new CylinderGeometry(0.27, 0.32, 0.26, 12), 0x6ca66c, [0, 0.13, 0])
    add(new SphereGeometry(0.25, 12, 8), 0x4b8e5c, [0, 0.37, 0])
  }
  root.scale.setScalar(scale)
  root.userData.fallback = true
  void material
  return root
}

export class PropMorphVisuals {
  private readonly cache = new Map<string, Group>()
  private readonly catalog = new Map<string, PropCatalogItem>()
  private readonly loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)

  registerCatalog(items: readonly PropCatalogItem[]) {
    for (const item of items) this.catalog.set(item.id, item)
  }

  get(propId: string): Group {
    const cached = this.cache.get(propId)
    if (cached) return cached.clone(true)
    const item = this.catalog.get(propId) ?? {
      id: propId, name: propId, fallbackShape: 'cone' as const, scale: 1, colliderSize: [0.6, 0.8, 0.6] as [number, number, number],
    }
    const value = fallback(item.fallbackShape, item.scale)
    this.cache.set(propId, value)
    if (item.url) {
      void this.loader.loadAsync(item.url).then(gltf => {
        const loaded = gltf.scene
        loaded.scale.setScalar(item.scale)
        this.cache.set(propId, loaded)
      }).catch(() => { /* Keep the instant fallback if an optional asset is unavailable. */ })
    }
    return value.clone(true)
  }

  set(root: Group, propId: string | null): void {
    const previous = root.userData.morphProp as Group | undefined
    if (previous) {
      root.remove(previous)
      previous.traverse(object => {
        const mesh = object as Mesh
        mesh.geometry?.dispose?.()
        const material = mesh.material
        for (const item of (Array.isArray(material) ? material : [material])) item?.dispose?.()
      })
    }
    root.userData.morphPropId = propId
    if (!propId) {
      root.userData.morphProp = undefined
      root.visible = true
      return
    }
    const prop = this.get(propId)
    prop.name = 'morphed-prop'
    root.add(prop)
    root.userData.morphProp = prop
    root.visible = true
  }

  dispose() {
    for (const item of this.cache.values()) {
      item.traverse(object => {
        const mesh = object as Mesh
        mesh.geometry?.dispose?.()
        const material = mesh.material
        for (const value of (Array.isArray(material) ? material : [material])) value?.dispose?.()
      })
    }
    this.cache.clear()
    this.catalog.clear()
  }
}
