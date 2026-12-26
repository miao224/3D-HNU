import { InstancedMesh, Matrix4, Vector3 } from 'three'
import type { Mesh } from 'three'
import type { IWorldSystem, Vec3 } from '../types/world'

export type SolidBox = ReturnType<NonNullable<IWorldSystem['getExtraSolidColliders']>>[number]
const railing = /rail|fence|balu(?:ster|strade)|parapet|guard(?:rail)?|banister|barrier|wall|栏|护墙|女儿墙|围墙|挡墙|栅|隔离带/i

export function isBarrier(mesh: Mesh): boolean {
  for (let node: Mesh['parent'] = mesh; node; node = node.parent) if (railing.test(node.name)) return true
  return (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some(m =>
    !/\.(?:jpe?g|png|webp)$/i.test(m.name) && railing.test(m.name))
}

type Point = [number, number]

export class Barriers {
  readonly solids: SolidBox[] = []
  private readonly seen = new Set<string>()

  private span(name: string, [x, z]: Point, [u, v]: Point, foot: number, h = 1.4, thickness = .38): void {
    const length = Math.hypot(u - x, v - z)
    if (length < .01) return
    // Overlap neighbouring spans by a capsule-safe margin even on curved runs.
    const height = Math.max(1.4, h)
    const position: Vec3 = [(x + u) / 2, foot + height / 2, (z + v) / 2]
    const key = [name, ...position.map(n => Math.round(n * 5)), Math.round(length * 4)].join('/')
    if (this.seen.has(key)) return
    this.seen.add(key)
    this.solids.push({
      id: 'campus/solid/' + name + '/' + this.solids.length, position,
      halfExtents: [Math.max(.19, length / 2 + .105), height / 2, Math.max(.19, thickness / 2)],
      rotationY: Math.atan2(z - v, u - x), tag: name.includes('wall') ? 'wall' : 'railing',
    })
  }

  private outline(name: string, points: Point[], foot: number): void {
    for (let i = 0; i < points.length; i++) {
      this.span(name, points[i], points[(i + 1) % points.length], foot)
    }
  }

  add(mesh: Mesh): void {
    // The exporter folds these rails into individual statues, hedges and
    // lamps. Fit the measured runs only, never a box around the whole batch.
    if (mesh.name === 'B_Monument') {
      const r = 3.11
      this.outline('plinth-rail', [[r, r], [-r, r], [-r, -r], [r, -r]], .73)
      this.span('screen-wall', [-27, -9.1], [-27, 9.1], -.15, 5.2, .8)
    } else if (mesh.name === 'F_Parterre') {
      for (const side of [-1, 1]) {
        this.outline('square-east-rail', [[6.4, 14.7 * side], [23.1, 13 * side], [23.1, 6 * side],
          [9.2, 6 * side], [6.4, 8.7 * side]], -.06)
        this.outline('square-west-rail', [[-6.15, 15.85 * side], [-6.15, 9 * side], [-9.2, 6.16 * side],
          [-14.4, 6.16 * side], [-14.4, 17.5 * side]], -.06)
        this.outline('square-back-rail', [[-23.8, 18.3 * side], [-19, 17.9 * side], [-19.4, 9.6 * side],
          [-21.2, 10 * side], [-22.6, 14 * side]], -.06)
      }
    } else if (mesh.name === 'B_Zibei' || mesh.name === 'B_Zibei_1') {
      this.span('zibei-rail', [65, -20.85], [73.5, -20.36], -1.1, 1.95)
      this.span('zibei-rail', [73.5, -20.36], [79.85, -19.55], -1.35, 1.7)
    }

    const lamps = /^D_Lamps_/.test(mesh.name)
    const merged = /^B_(?:Walls|Academy|Zibei)|^S_(?:Courtyard|Paths)/.test(mesh.name)
    if (!lamps && !merged && !isBarrier(mesh)) return
    const matrix = new Matrix4()
    if (mesh instanceof InstancedMesh) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix)
        this.fit(mesh, matrix.premultiply(mesh.matrixWorld), lamps, merged)
      }
    } else this.fit(mesh, mesh.matrixWorld, lamps, merged)
  }

  private fit(mesh: Mesh, matrix: Matrix4, lamps: boolean, merged: boolean): void {
    const position = mesh.geometry.getAttribute('position')
    if (!position) return
    const index = mesh.geometry.index?.array
    if (!lamps && !merged) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      const box = mesh.geometry.boundingBox!
      const size = box.getSize(new Vector3()).multiply(new Vector3().setFromMatrixScale(matrix))
      const center = box.getCenter(new Vector3())
      const alongX = size.x > size.z
      const cross = alongX ? size.z : size.x
      if (cross <= 1.6) {
        const a = center.clone(), b = center.clone()
        const axis = alongX ? 'x' : 'z'
        a[axis] = box.min[axis]
        b[axis] = box.max[axis]
        a.applyMatrix4(matrix)
        b.applyMatrix4(matrix)
        this.span(/wall|墙/i.test(mesh.name) ? 'wall' : 'rail', [a.x, a.z], [b.x, b.z], Math.min(a.y, b.y) - size.y / 2 - .04,
          size.y + Math.abs(b.y - a.y) + .08, cross)
        return
      }
    }

    const a = new Vector3(), b = new Vector3(), c = new Vector3()
    const count = index?.length ?? position.count
    for (let i = 0; i < count; i += 3) {
      a.fromBufferAttribute(position, index?.[i] ?? i).applyMatrix4(matrix)
      b.fromBufferAttribute(position, index?.[i + 1] ?? i + 1).applyMatrix4(matrix)
      c.fromBufferAttribute(position, index?.[i + 2] ?? i + 2).applyMatrix4(matrix)
      const y = Math.min(a.y, b.y, c.y)
      const h = Math.max(a.y, b.y, c.y) - y
      if (lamps ? h > .12 : merged && h < (/^B_Walls|^S_Paths/.test(mesh.name) ? 1.15 : .85)) continue
      const ab = (a.x - b.x) ** 2 + (a.z - b.z) ** 2
      const bc = (b.x - c.x) ** 2 + (b.z - c.z) ** 2
      const ca = (c.x - a.x) ** 2 + (c.z - a.z) ** 2
      const length = Math.sqrt(Math.max(ab, bc, ca))
      const u = ab >= bc && ab >= ca ? a : bc >= ca ? b : c
      const v = u === a ? b : u === b ? c : a
      if (lamps) {
        // The white 2.5 m steel divider panels have two longitudinal rails.
        // Their spans are distinct from the 2.9 m dashed lane paint.
        if (length < 2.46 || length > 2.56) continue
        this.span('road-rail', [u.x, u.z], [v.x, v.z], y - .9, 1.65)
      } else {
        const projection = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x))
        if (length < .45 || projection > (merged ? .05 : .24) * length) continue
        this.span('wall', [u.x, u.z], [v.x, v.z], y - .08, h + .16)
      }
    }
  }

  clear(): void { this.solids.length = 0; this.seen.clear() }
}
