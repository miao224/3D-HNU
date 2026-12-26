import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, Vector3,
} from 'three'
import type { Object3D } from 'three'
import { Barriers, isBarrier } from './barriers'
import { CampusGround } from './CampusGround'

/**
 * Decode normalized Meshopt attributes to metre-space floats once from dedicated
 * low-poly collider GLBs (<= 44K tris total across all 4 chunks).
 * These meshes stay outside the render scene and have identity world matrices.
 */
export class CampusColliders {
  readonly meshes: Mesh[] = []
  readonly barriers = new Barriers()
  readonly ground = new CampusGround()
  private readonly material = new MeshBasicMaterial({ side: DoubleSide })
  private totalTriangles = 0

  get triangleCount(): number {
    return this.totalTriangles
  }

  add(root: Object3D, id: string, replaced?: Set<Mesh>): void {
    root.updateWorldMatrix(true, true)
    this.barriers.addForChunk(id)
    root.traverse(source => {
      if (!(source instanceof Mesh) || replaced?.has(source) ||
        replaced && [...replaced].some(mesh => mesh.name === source.name)) return
      this.barriers.add(source)
      if ('isInstancedMesh' in source || (/^[FD]_/.test(source.name) && !isBarrier(source))) return
      const geometry = this.bake(source)
      if (!geometry) return
      this.ground.add(source, geometry)
      const mesh = new Mesh(geometry, this.material)
      // Avoid embedding the sanctuary regex token 'yuelu_academy' in non-heritage
      // terrain/road/district collider names so BlastRules only protects true heritage meshes.
      const safeChunk = id === 'yuelu_academy' ? 'west' : id
      const safeSource = source.name.replace(/yuelu_academy/gi, 'west')
      mesh.name = 'campus/' + safeChunk + '/' + safeSource + '/' + this.meshes.length
      mesh.updateMatrixWorld()
      this.meshes.push(mesh)
      this.totalTriangles += (geometry.index?.count ?? 0) / 3
    })
  }

  dispose(): void {
    this.barriers.clear()
    this.ground.clear()
    for (const mesh of this.meshes) mesh.geometry.dispose()
    this.material.dispose()
    this.meshes.length = 0
    this.totalTriangles = 0
  }

  private bake(source: Mesh): BufferGeometry | undefined {
    const attribute = source.geometry.getAttribute('position')
    if (!attribute) return
    const index = source.geometry.index?.array
    const count = index?.length ?? attribute.count
    const points = new Float32Array(attribute.count * 3)
    const vertex = new Vector3()
    for (let i = 0; i < attribute.count; i++) {
      vertex.fromBufferAttribute(attribute, i).applyMatrix4(source.matrixWorld).toArray(points, i * 3)
    }

    const a = new Vector3()
    const b = new Vector3()
    const c = new Vector3()
    const remap = new Int32Array(attribute.count).fill(-1)
    const positions: number[] = []
    const indices: number[] = []
    function use(i: number) {
      if (remap[i] < 0) {
        remap[i] = positions.length / 3
        positions.push(points[i * 3], points[i * 3 + 1], points[i * 3 + 2])
      }
      indices.push(remap[i])
    }
    for (let i = 0; i < count; i += 3) {
      const i0 = index?.[i] ?? i
      const i1 = index?.[i + 1] ?? i + 1
      const i2 = index?.[i + 2] ?? i + 2
      a.fromArray(points, 3 * i0)
      b.fromArray(points, 3 * i1).sub(a)
      c.fromArray(points, 3 * i2).sub(a)
      const area2 = b.cross(c).lengthSq()
      if (!Number.isFinite(area2) || area2 <= 1e-14) continue
      use(i0)
      use(i1)
      use(i2)
    }
    if (!indices.length) return
    const result = new BufferGeometry()
    result.setAttribute('position', new Float32BufferAttribute(positions, 3))
    result.setIndex(indices)
    return result
  }
}
