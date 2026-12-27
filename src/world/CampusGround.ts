import type { BufferGeometry, Mesh } from 'three'
import { MAX_SLOPE } from '../types/physics'
import type { InteriorZoneSpec, SurfaceMaterial, Vec3 } from '../types/world'

interface Surface {
  positions: ArrayLike<number>
  indices: ArrayLike<number>
  material: SurfaceMaterial
}
interface Cell {
  surface: Surface
  faces: number[]
}

const MAX_GRADE = Math.tan(MAX_SLOPE)
const CELL = 6
const key = (x: number, z: number) => x * 65536 + z

/** Index the already decoded walkable triangles once. No scene raycast per footstep. */
export class CampusGround {
  private readonly cells = new Map<number, Cell[]>()
  private coverage = 0

  add(source: Mesh, baked: BufferGeometry): void {
    this.coverage++
    const name = source.name
    if (!/^(?:S_|B_(?:Col_)?Denggao)/.test(name) || name.startsWith('S_Water')) return
    const paint = Array.isArray(source.material) ? source.material[0] : source.material
    const isStreet = /^B_(?:Col_)?Denggao/.test(name)
    const material = /asphalt|road|avenue/i.test(paint.name + name) || isStreet ? 'road'
      : /grass|lawn|terrain/i.test(paint.name + name) ? 'grass' : 'stone'
    const p = baked.getAttribute('position').array
    const index = baked.index!.array
    const surface: Surface = { positions: p, indices: index, material }
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3
      const x = p[a], y = p[a + 1], z = p[a + 2]
      const dx = p[b] - x, dy = p[b + 1] - y, dz = p[b + 2] - z
      const ex = p[c] - x, ey = p[c + 1] - y, ez = p[c + 2] - z
      const area = Math.abs(dx * ez - dz * ex)
      // Reject steep faces and tiny decorations. Denggao includes streetlights
      // and upstairs shop fronts in the same batch as the road.
      if (area < .00001 || Math.hypot(dy * ez - dz * ey, dx * ey - dy * ex) > area * MAX_GRADE) continue
      if (isStreet && !name.startsWith('B_Col_') && (area < .2 || y > 5)) continue
      const x1 = Math.floor(Math.min(x, p[b], p[c]) / CELL)
      const x2 = Math.floor(Math.max(x, p[b], p[c]) / CELL)
      const z1 = Math.floor(Math.min(z, p[b + 2], p[c + 2]) / CELL)
      const z2 = Math.floor(Math.max(z, p[b + 2], p[c + 2]) / CELL)
      for (let u = x1; u <= x2; u++) for (let v = z1; v <= z2; v++) {
        const id = key(u, v)
        let cell = this.cells.get(id)
        if (!cell) this.cells.set(id, cell = [])
        let batch = cell.at(-1)
        if (batch?.surface !== surface) cell.push(batch = { surface, faces: [] })
        batch.faces.push(i)
      }
    }
  }

  sample(x: number, z: number, ceiling = Infinity) {
    const cell = this.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)))
    if (!cell) return
    let height = -Infinity
    let material: SurfaceMaterial = 'stone'
    for (const { surface, faces } of cell) {
      const { positions: p, indices: index } = surface
      for (const i of faces) {
        const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3
        const dx = p[b] - p[a], dz = p[b + 2] - p[a + 2]
        const ex = p[c] - p[a], ez = p[c + 2] - p[a + 2]
        const sx = x - p[a], sz = z - p[a + 2]
        const det = dx * ez - dz * ex
        const u = (sx * ez - sz * ex) / det, v = (sz * dx - sx * dz) / det
        if (u < -1e-6 || v < -1e-6 || u + v > 1.000001) continue
        const y = p[a + 1] * (1 - u - v) + p[b + 1] * u + p[c + 1] * v
        if (y <= ceiling && y > height) {
          height = y
          material = surface.material
        }
      }
    }
    if (height !== -Infinity) return { height, material }
  }

  surfaceAt([x, y, z]: Vec3, interior: InteriorZoneSpec | null): SurfaceMaterial {
    if (interior) return /^(?:library|dorm|cafe-club)$/.test(interior.archetype) ? 'wood' : 'tile'
    if (x * x + z * z <= 16 ** 2) return 'stone'
    return this.sample(x, z, y + .65)?.material ?? 'stone'
  }

  hasCoverage(x: number, z: number): boolean {
    return this.coverage > 0 && this.cells.has(key(Math.floor(x / CELL), Math.floor(z / CELL)))
  }

  clear(): void { this.cells.clear(); this.coverage = 0 }
}

export function isInsideDongfanghongBgmQuietZone([x, , z]: Vec3): boolean {
  return x * x + z * z <= 55 ** 2
}
