import { type InterleavedBufferAttribute, type Matrix4, type Mesh, Vector3 } from 'three'

export const MAX_TRIMESH_TRIANGLES = 350_000

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const

function isIdentityMatrix(matrix: Matrix4): boolean {
  const e = matrix.elements
  for (let i = 0; i < 16; i++) {
    if (Math.abs(e[i] - IDENTITY[i]) > 1e-7) return false
  }
  return true
}

function allFinite(values: Float32Array, length: number): boolean {
  for (let i = 0; i < length; i++) {
    if (!Number.isFinite(values[i])) return false
  }
  return true
}

export interface BakedTrimesh {
  vertices: Float32Array
  indices: Uint32Array
  triangleCount: number
}

/**
 * Bake once at registration. Reuses clean world-space Float32Array/Uint32Array buffers
 * without copying when geometry is already valid, and rejects empty/NaN/degenerate or
 * absurdly oversized meshes cleanly before calling into Rapier WASM.
 */
export function bakeTrimesh(mesh: Mesh): BakedTrimesh | undefined {
  const geometry = mesh?.geometry
  if (!geometry) return
  const positions = geometry.getAttribute('position')
  if (!positions || positions.itemSize < 3 || positions.count < 3) return

  const matrix = mesh.matrixWorld
  const elements = matrix.elements
  for (let i = 0; i < 16; i++) {
    if (!Number.isFinite(elements[i])) return
  }

  const index = geometry.index
  const count = index?.count ?? positions.count
  const rawTriangles = Math.floor(count / 3)
  if (rawTriangles < 1 || rawTriangles > MAX_TRIMESH_TRIANGLES) return

  const vertexCount = positions.count
  const vertexFloats = vertexCount * 3
  const identity = isIdentityMatrix(matrix)
  const isInterleaved = Boolean((positions as InterleavedBufferAttribute).isInterleavedBufferAttribute)
  let vertices: Float32Array
  let ownsVertices = false

  if (
    identity
    && !isInterleaved
    && positions.itemSize === 3
    && positions.array instanceof Float32Array
    && positions.array.length >= vertexFloats
    && allFinite(positions.array, vertexFloats)
  ) {
    vertices = positions.array.length === vertexFloats
      ? positions.array
      : positions.array.subarray(0, vertexFloats)
  } else {
    vertices = new Float32Array(vertexFloats)
    ownsVertices = true
    const point = new Vector3()
    for (let i = 0; i < vertexCount; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(matrix).toArray(vertices, i * 3)
    }
  }

  const mirrored = matrix.determinant() < 0
  const canReuseIndex = !mirrored && !!index && index.array instanceof Uint32Array && index.count === count && count % 3 === 0
  let indices: Uint32Array | undefined = canReuseIndex ? undefined : new Uint32Array(count)
  const a = new Vector3()
  const ab = new Vector3()
  const ac = new Vector3()
  let used = 0

  for (let i = 0; i + 2 < count; i += 3) {
    const ia = index ? index.getX(i) : i
    const ib = index ? index.getX(i + 1) : i + 1
    const ic = index ? index.getX(i + 2) : i + 2
    let valid = Number.isInteger(ia) && Number.isInteger(ib) && Number.isInteger(ic)
      && ia >= 0 && ib >= 0 && ic >= 0
      && ia < vertexCount && ib < vertexCount && ic < vertexCount
    if (valid) {
      a.fromArray(vertices, 3 * ia)
      ab.fromArray(vertices, 3 * ib).sub(a)
      ac.fromArray(vertices, 3 * ic).sub(a)
      const areaSquared = ab.cross(ac).lengthSq()
      valid = Number.isFinite(areaSquared) && areaSquared >= 1e-16
    }
    if (!valid) {
      if (!indices && index) {
        indices = new Uint32Array(count)
        indices.set((index.array as Uint32Array).subarray(0, i), 0)
      }
      continue
    }
    if (indices) {
      indices[used++] = ia
      indices[used++] = mirrored ? ic : ib
      indices[used++] = mirrored ? ib : ic
    } else {
      used += 3
    }
  }

  if (!used) return
  // Keep unused invalid vertices out of the WASM bounding volume computation.
  if (ownsVertices) {
    for (let i = 0; i < vertices.length; i++) {
      if (!Number.isFinite(vertices[i])) vertices[i] = 0
    }
  }

  const finalIndices = indices
    ? indices.subarray(0, used)
    : (index!.array as Uint32Array).length === used
      ? (index!.array as Uint32Array)
      : (index!.array as Uint32Array).subarray(0, used)

  return { vertices, indices: finalIndices, triangleCount: used / 3 }
}
