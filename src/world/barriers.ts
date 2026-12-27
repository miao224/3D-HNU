import type { Mesh } from 'three'
import type { FenceSegmentSpec, SolidBox, Vec3 } from '../types/world'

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
  private readonly registeredChunks = new Set<string>()

  private span(name: string, [x, z]: Point, [u, v]: Point, foot: number, h: number, thickness = .3, chunk = 'core_plaza'): void {
    const length = Math.hypot(u - x, v - z)
    if (length < .01) return
    const height = Math.max(.25, h)
    const position: Vec3 = [(x + u) / 2, foot + height / 2, (z + v) / 2]
    const key = [name, ...position.map(n => Math.round(n * 100)), Math.round(length * 100)].join('/')
    if (this.seen.has(key)) return
    this.seen.add(key)
    this.solids.push({
      id: 'campus/' + chunk + '/box/' + name + '/' + this.solids.length, position,
      halfExtents: [length / 2, height / 2, thickness / 2],
      rotationY: Math.atan2(z - v, u - x), tag: name.includes('wall') ? 'wall' : 'railing',
    })
  }

  private outline(name: string, points: Point[], foot: number, h = 1.1, thickness = .3): void {
    for (let i = 0; i < points.length; i++) this.span(name, points[i], points[(i + 1) % points.length], foot, h, thickness)
  }

  addFenceSegments(spans: FenceSegmentSpec[]): void {
    for (const s of spans) {
      const a: Point = [s.start[0], s.start[2]]
      const b: Point = [s.end[0], s.end[2]]
      this.span('fence/' + s.id, a, b, (s.start[1] + s.end[1]) / 2, s.height, s.thickness, s.chunkId)
    }
  }

  addForChunk(chunkId: string): void {
    if (this.registeredChunks.has(chunkId)) return
    this.registeredChunks.add(chunkId)
    if (chunkId === 'core_plaza') {
      this.outline('protected-monument-plinth', [[3.11, 3.11], [-3.11, 3.11], [-3.11, -3.11], [3.11, -3.11]], .73, .97, .3)
      this.span('protected-monument-screen', [-27, -9.1], [-27, 9.1], -.15, 5.2, .8)
    }
  }

  add(mesh: Mesh): void {
    // Heritage guardrails are supplied by FenceSegmentSpec. Never synthesize
    // hand-drawn road, academy, or riverside dividers from mesh names.
    if (mesh.name === 'B_Monument' || mesh.name === 'B_Col_Monument') {
      this.outline('protected-monument-plinth', [[3.11, 3.11], [-3.11, 3.11], [-3.11, -3.11], [3.11, -3.11]], .73, .97, .3)
    }
  }

  clear(): void {
    this.solids.length = 0
    this.seen.clear()
    this.registeredChunks.clear()
  }
}
