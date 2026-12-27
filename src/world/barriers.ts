import { Box3, InstancedMesh, Matrix4, Vector3, type Mesh, type Object3D } from 'three'
import type { CampusGround } from './CampusGround'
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
      // B_Profiles_stoneBox, surveyed in world metres. The square GLB only
      // contains the paving under the five concentric ceremonial treads.
      const widths = [7.550107, 7.205367, 6.860626, 6.514910, 6.170169]
      for (const [i, half] of widths.entries()) {
        const y = .16015625 * (i + 1)
        this.solids.push({ id: 'campus/core_plaza/box/protected-monument-step/' + i,
          position: [0, y / 2, 0], halfExtents: [half, y / 2, half], tag: 'stone' })
      }
      this.outline('protected-monument-plinth', [[3.11, 3.11], [-3.11, 3.11], [-3.11, -3.11], [3.11, -3.11]], .73, .97, .3)
      this.span('protected-monument-screen', [-27, -9.1], [-27, 9.1], -.15, 5.2, .8)
    }
  }

  /** Short posts survive in the visual profile batches, below the height
   * of the horizontal wall sections used for the building collision GLB. */
  addGroundPosts(root: Object3D, chunk: string, ground: CampusGround, fixtures: readonly SolidBox[]): void {
    const location = (x: number, z: number) => Math.round(x * 100) + '/' + Math.round(z * 100)
    const surveyed = new Set(fixtures.filter(f => f.halfExtents[1] > .19)
      .map(({ position }) => location(position[0], position[2])))
    const transform = new Matrix4(), box = new Box3(), center = new Vector3(), size = new Vector3()
    root.traverse(mesh => {
      if (!(mesh instanceof InstancedMesh) || !/^B_Profiles_(tube|taper)/.test(mesh.name)) return
      mesh.geometry.computeBoundingBox()
      // Distance culling changes mesh.count while other chunks stream.
      // Physics needs the full batch, even when a post is out of view.
      for (let i = 0; i < mesh.instanceMatrix.count; i++) {
        mesh.getMatrixAt(i, transform)
        box.copy(mesh.geometry.boundingBox!).applyMatrix4(transform.premultiply(mesh.matrixWorld))
        box.getSize(size)
        if (size.x > .34 || size.z > .34 || size.y <= .38 || size.y > 6 || size.x < .04 || size.z < .04) continue
        const { x, y, z } = box.getCenter(center)
        if (surveyed.has(location(x, z))) continue
        // The north flight beside Mechanical has balusters anchored below
        // the new stone cap. Sample the buried feet on their original slab.
        const northFlight = x > 290 && x < 291.2 && z > 113.7 && z < 122.2
        const floor = ground.sample(x, z, northFlight ? box.min.y + .2 : Infinity)
        if (!floor || Math.abs(floor.height - box.min.y) > .2) continue
        const key = [chunk, 'post', x, z, y].join('/')
        if (this.seen.has(key)) continue
        this.seen.add(key)
        const radius = Math.max(size.x, size.z) / 2
        this.solids.push({ id: 'campus/' + chunk + '/cylinder/profile-post/' + this.solids.length,
          position: [x, y, z], halfExtents: [radius, size.y / 2, radius], tag: 'post' })
      }
    })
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
