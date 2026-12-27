import { InstancedMesh, Mesh, Sprite, Texture } from 'three'
import type { BufferGeometry, Material, Object3D } from 'three'
export { Model } from '../core/Model'

export const TAU = Math.PI * 2

/** Repeatable jitter keeps the same fracture pattern on every peer. */
export function seededRandom(key: string): () => number {
  let seed = 17
  for (let i = 0; i < key.length; i++) seed = (Math.imul(seed, 31) + key.charCodeAt(i)) | 0
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

/** Only use for private subtrees. Shared resources marked userData.shared are preserved. */
export function disposeTree(root: Object3D): void {
  root.removeFromParent()
  const resources = new Set<BufferGeometry | Material | Texture>()
  root.traverse(child => {
    if (!(child instanceof Mesh) && !(child instanceof Sprite)) return
    if (child instanceof InstancedMesh) child.dispose()
    if (child.geometry && !child.geometry.userData?.shared) resources.add(child.geometry)
    for (const mat of Array.isArray(child.material) ? child.material : [child.material]) {
      if (!mat || mat.userData?.shared) continue
      resources.add(mat)
      for (const value of Object.values(mat)) if (value instanceof Texture) resources.add(value)
    }
  })
  for (const resource of resources) resource.dispose()
  root.clear()
}
