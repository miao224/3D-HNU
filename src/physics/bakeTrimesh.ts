import { Vector3, type Mesh } from 'three'

/** Bake once at registration. Source attributes may be interleaved or shared by other instances. */
export function bakeTrimesh(mesh: Mesh) {
  const geometry = mesh.geometry
  const positions = geometry.getAttribute('position')
  if (!positions || positions.itemSize < 3 || positions.count < 3) return

  const index = geometry.index
  const count = index?.count ?? positions.count
  const vertices = new Float32Array(positions.count * 3)
  const indices = new Uint32Array(count)
  const point = new Vector3()
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld).toArray(vertices, i * 3)
  }

  const mirrored = mesh.matrixWorld.determinant() < 0
  const a = new Vector3()
  const ab = new Vector3()
  const ac = new Vector3()
  let used = 0
  for (let i = 0; i + 2 < count; i += 3) {
    const ia = index ? index.getX(i) : i
    const ib = index ? index.getX(i + 1) : i + 1
    const ic = index ? index.getX(i + 2) : i + 2
    a.fromArray(vertices, 3 * ia)
    ab.fromArray(vertices, 3 * ib).sub(a)
    ac.fromArray(vertices, 3 * ic).sub(a)
    const areaSquared = ab.cross(ac).lengthSq()
    // Includes out-of-bounds indices, NaN coordinates and zero-area triangles.
    if (!Number.isFinite(areaSquared) || areaSquared < 1e-16) continue
    indices[used++] = ia
    indices[used++] = mirrored ? ic : ib
    indices[used++] = mirrored ? ib : ic
  }
  if (!used) return
  // Keep unused invalid vertices out of the WASM bounding volume computation.
  for (let i = 0; i < vertices.length; i++) {
    if (!Number.isFinite(vertices[i])) vertices[i] = 0
  }
  return { vertices, indices: indices.subarray(0, used) }
}
