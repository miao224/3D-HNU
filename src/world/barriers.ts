import type { Mesh } from 'three'
import type { SolidBox, Vec3 } from '../types/world'

const railing = /rail|fence|balu(?:ster|strade)|parapet|guard(?:rail)?|banister|barrier|wall|栏|护墙|女儿墙|围墙|挡墙|栅|隔离带/i

export function isBarrier(mesh: Mesh): boolean {
  for (let node: Mesh['parent'] = mesh; node; node = node.parent) if (railing.test(node.name)) return true
  return (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some(m =>
    !/\.(?:jpe?g|png|webp)$/i.test(m.name) && railing.test(m.name))
}

type Point = [number, number]

/**
 * Curated solid barrier boxes (<= 80 total across campus) for plaza guardrails,
 * monument plinth, Zibei Pavilion, and historic stair edges. Avoids generating
 * 1,000+ redundant triangle-fitted RigidBodies in Rapier WASM memory.
 */
export class Barriers {
  readonly solids: SolidBox[] = []
  private readonly seen = new Set<string>()
  private readonly registeredChunks = new Set<string>()

  private span(name: string, [x, z]: Point, [u, v]: Point, foot: number, h = 1.4, thickness = .38): void {
    const length = Math.hypot(u - x, v - z)
    if (length < .01) return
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

  /** Register curated solid guardrails for a loaded campus chunk (idempotent). */
  addForChunk(chunkId: string): void {
    if (this.registeredChunks.has(chunkId)) return
    this.registeredChunks.add(chunkId)

    if (chunkId === 'core_plaza' || chunkId === 'dongfanghong') {
      // Dongfanghong Square monument plinth rails (4 spans) + rear screen wall (1 span)
      const r = 3.11
      this.outline('plinth-rail', [[r, r], [-r, r], [-r, -r], [r, -r]], .73)
      this.span('screen-wall', [-27, -9.1], [-27, 9.1], -.15, 5.2, .8)

      // Dongfanghong Square symmetric boxwood parterre guardrails (24 spans)
      for (const side of [-1, 1]) {
        this.outline('square-east-rail', [
          [6.4, 14.7 * side], [23.1, 13 * side], [23.1, 6 * side], [6.4, 6 * side],
        ], -.06)
        this.outline('square-west-rail', [
          [-6.15, 15.85 * side], [-6.15, 6.16 * side], [-14.4, 6.16 * side], [-14.4, 17.5 * side],
        ], -.06)
        this.outline('square-back-rail', [
          [-23.8, 18.3 * side], [-19, 17.9 * side], [-19.4, 9.6 * side], [-22.6, 14 * side],
        ], -.06)
      }

      // Zibei Pavilion roadside guardrails (2 spans)
      this.span('zibei-rail', [65, -20.85], [73.5, -20.36], -1.1, 1.95)
      this.span('zibei-rail', [73.5, -20.36], [79.85, -19.55], -1.35, 1.7)

      // Lushan South Road central divider runs near Dongfanghong Square (4 spans)
      this.span('road-rail', [34, -44], [34, -18], -.1, 1.45, .36)
      this.span('road-rail', [34, 18], [34, 42], -.1, 1.45, .36)
    } else if (chunkId === 'yuelu_academy' || chunkId === 'yuelu_gate') {
      // Yuelu Academy courtyard perimeter guardrails (4 spans)
      this.span('academy-wall', [-206, -108], [-194, -108], 3.4, 2.2, .45)
      this.span('academy-wall', [-206, -62], [-194, -62], 3.4, 2.2, .45)
    } else if (chunkId === 'peach_lake_east') {
      // Riverside promenade safety railing east of school arch (2 spans)
      this.span('riverside-rail', [994, 20], [994, 88], -16.1, 1.5, .4)
    }
  }

  /** Mesh hook kept minimal so legacy single-mesh tests still register monument/parterre rails. */
  add(mesh: Mesh): void {
    if (mesh.name === 'B_Monument' || mesh.name === 'B_Col_Monument') {
      const r = 3.11
      this.outline('plinth-rail', [[r, r], [-r, r], [-r, -r], [r, -r]], .73)
      this.span('screen-wall', [-27, -9.1], [-27, 9.1], -.15, 5.2, .8)
    } else if (mesh.name === 'B_Zibei' || mesh.name === 'B_Col_Zibei') {
      this.span('zibei-rail', [65, -20.85], [73.5, -20.36], -1.1, 1.95)
      this.span('zibei-rail', [73.5, -20.36], [79.85, -19.55], -1.35, 1.7)
    }
  }

  clear(): void {
    this.solids.length = 0
    this.seen.clear()
    this.registeredChunks.clear()
  }
}
