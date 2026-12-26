import {
  BoxGeometry, BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, Vector3,
} from 'three'
import type { Object3D } from 'three'
import { Barriers, isBarrier } from './barriers'
import { CampusGround } from './CampusGround'

/**
 * Decode normalized Meshopt attributes to metre-space floats once. Thin rails
 * often consist entirely of small triangles, so area is not a trim classifier.
 * These meshes stay outside the render scene and have identity world matrices.
 */
export class CampusColliders {
  readonly meshes: Mesh[] = []
  readonly barriers = new Barriers()
  readonly ground = new CampusGround()
  private readonly solidMeshes: Mesh[] = []
  private readonly material = new MeshBasicMaterial({ side: DoubleSide })

  add(root: Object3D, id: string, replaced?: Set<Mesh>): void {
    root.updateWorldMatrix(true, true)
    root.traverse(source => {
      if (!(source instanceof Mesh) || replaced?.has(source) ||
        replaced && [...replaced].some(mesh => mesh.name === source.name)) return
      this.barriers.add(source)
      if ('isInstancedMesh' in source || (/^[FD]_/.test(source.name) && !isBarrier(source))) return
      const geometry = this.bake(source)
      if (!geometry) return
      this.ground.add(source, geometry)
      const mesh = new Mesh(geometry, this.material)
      mesh.name = 'campus/' + id + '/' + source.name + '/' + this.meshes.length
      mesh.updateMatrixWorld()
      this.meshes.push(mesh)
    })
  }

  finalizeSolids(): void {
    for (const solid of this.barriers.solids) {
      const mesh = new Mesh(new BoxGeometry(2, 2, 2))
      mesh.name = solid.id
      mesh.position.fromArray(solid.position)
      mesh.rotation.y = solid.rotationY ?? 0
      mesh.scale.set(solid.halfExtents[0] * 2, solid.halfExtents[1] * 2, solid.halfExtents[2] * 2)
      mesh.updateMatrixWorld()
      mesh.geometry.applyMatrix4(mesh.matrixWorld)
      mesh.position.set(0, 0, 0)
      mesh.rotation.set(0, 0, 0)
      mesh.scale.set(1, 1, 1)
      mesh.updateMatrixWorld()
      this.solidMeshes.push(mesh)
    }
  }

  getSolidMeshes(): Mesh[] { return this.solidMeshes.slice() }

  dispose(): void {
    this.barriers.clear()
    this.ground.clear()
    for (const mesh of this.meshes) mesh.geometry.dispose()
    for (const mesh of this.solidMeshes) mesh.geometry.dispose()
    this.solidMeshes.length = 0
    this.material.dispose()
    this.meshes.length = 0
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
