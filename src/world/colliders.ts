import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, Vector3,
} from 'three'
import type { Object3D } from 'three'

/**
 * Decode normalized Meshopt attributes to metre-space floats once. Keep paths
 * intact and skip fine architectural trim that would catch the character.
 * These meshes stay outside the render scene and have identity world matrices.
 */
export class CampusColliders {
  readonly meshes: Mesh[] = []
  private readonly material = new MeshBasicMaterial({ side: DoubleSide })

  add(root: Object3D, id: string): void {
    root.updateWorldMatrix(true, true)
    root.traverse(source => {
      if (!(source instanceof Mesh) || 'isInstancedMesh' in source || /^[FD]_/.test(source.name)) return
      const geometry = this.bake(source)
      if (!geometry) return
      const mesh = new Mesh(geometry, this.material)
      mesh.name = 'campus/' + id + '/' + source.name + '/' + this.meshes.length
      mesh.updateMatrixWorld()
      this.meshes.push(mesh)
    })
  }

  dispose(): void {
    for (const mesh of this.meshes) mesh.geometry.dispose()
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

    // The monument's sculpted surfaces are small triangles. Retain all of
    // them as solid static geometry just like the steps and stone plinth.
    const architecture = source.name.startsWith('B_') && !source.name.startsWith('B_Monument')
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
      // Cross-product length is twice the triangle area in square metres.
      // Retain small horizontal steps, but omit narrow trim, mullions and
      // roof decorations. Keep every nondegenerate triangle of the ground.
      const area2 = b.cross(c).lengthSq()
      if (area2 <= 1e-14) continue
      if (architecture && area2 < (b.y ** 2 > .82 * area2 ? .01 : .16)) continue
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
