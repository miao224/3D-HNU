import {
  BoxGeometry, Color, CylinderGeometry, Euler, Float32BufferAttribute, InstancedMesh, Matrix4,
  Mesh, MeshLambertMaterial, Quaternion, Sprite, Texture, Vector3,
} from 'three'
import type { BufferGeometry, ColorRepresentation, Material, Object3D } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Vec3 } from '../types/world'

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

/** Bake static trim, windows, spokes, etc. into a single draw per object. */
export class Model {
  private readonly parts: BufferGeometry[] = []

  add(geometry: BufferGeometry, color: ColorRepresentation, at: Vec3, rotation: Vec3 = [0, 0, 0]): void {
    geometry.applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(...rotation)).setPosition(...at))
    const tint = new Color(color)
    const colors = new Float32BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 3), 3)
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, tint.r, tint.g, tint.b)
    geometry.setAttribute('color', colors)
    this.parts.push(geometry)
  }

  box(color: ColorRepresentation, at: Vec3, size: Vec3, rotation?: Vec3): void {
    this.add(new BoxGeometry(...size), color, at, rotation)
  }

  rod(color: ColorRepresentation, start: Vec3, end: Vec3, radius: number): void {
    const a = new Vector3(...start)
    const b = new Vector3(...end)
    const rod = new CylinderGeometry(radius, radius, a.distanceTo(b), 8)
    const direction = b.clone().sub(a).normalize()
    rod.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction))
    this.add(rod, color, a.lerp(b, .5).toArray())
  }

  build(name: string): Mesh<BufferGeometry, MeshLambertMaterial> {
    const geometry = mergeGeometries(this.parts)
    for (const part of this.parts) part.dispose()
    this.parts.length = 0
    const mesh = new Mesh(geometry, new MeshLambertMaterial({ vertexColors: true }))
    mesh.name = name
    mesh.castShadow = true
    mesh.receiveShadow = true
    return mesh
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
