import {
  BufferGeometry, DataTexture, DoubleSide, Float32BufferAttribute, LinearFilter,
  Mesh, MeshBasicMaterial, Object3D, RepeatWrapping, Vector3,
} from 'three'
import { Model } from '../core/Model'
import type { FenceSegmentSpec, SolidBox, Vec3 } from '../types/world'

function segmentBox(spec: FenceSegmentSpec): SolidBox {
  const a = new Vector3(...spec.start)
  const b = new Vector3(...spec.end)
  const length = Math.hypot(b.x - a.x, b.z - a.z)
  const y = (spec.start[1] + spec.end[1]) / 2
  return {
    id: 'campus/' + spec.chunkId + '/box/fence/' + spec.id,
    position: [(a.x + b.x) / 2, y + spec.height / 2, (a.z + b.z) / 2],
    halfExtents: [length / 2, spec.height / 2, spec.thickness / 2],
    rotationY: Math.atan2(a.z - b.z, b.x - a.x),
    tag: spec.kind,
  }
}

function diamondWire() {
  // One metre per tile, independent of the length of each surveyed bay.
  const size = 256, pixels = new Uint8Array(size * size * 4).fill(255)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const distance = Math.min(Math.abs((x + y) % 32 - 16), Math.abs((size + x - y) % 32 - 16))
    // Feather just the wire edge so the mip chain covers subpixel strands.
    pixels[(y * size + x) * 4 + 3] = distance < 2 ? 255 : distance === 2 ? 72 : 0
  }
  const map = new DataTexture(pixels, size, size)
  map.wrapS = map.wrapT = RepeatWrapping
  // Mipmapped alpha coverage lets the chain-link pattern switch coverage at
  // sub-pixel distances, which produces high-frequency temporal shimmer while
  // the camera moves. Keep linear filtering for smooth strands but sample the
  // authored 256 px tile directly. The alpha test remains the single depth
  // owner, so there is no transparent overdraw or z-fighting layer.
  map.minFilter = LinearFilter
  map.magFilter = LinearFilter
  map.generateMipmaps = false
  map.anisotropy = 8
  map.needsUpdate = true
  return new MeshBasicMaterial({
    color: 0x104949, map, side: DoubleSide, transparent: false,
    alphaTest: .45, alphaToCoverage: false, forceSinglePass: true, depthWrite: true,
  })
}

export class FenceMeshes {
  readonly solids: SolidBox[]
  constructor(private readonly spans: FenceSegmentSpec[]) {
    this.solids = spans.map(segmentBox)
  }

  getSolidColliders(): SolidBox[] {
    return this.solids.slice()
  }

  build(chunkId: string): Object3D | null {
    const spans = this.spans.filter(s => s.chunkId === chunkId)
    if (!spans.length) return null
    const group = new Object3D()
    group.name = 'Fences_' + chunkId
    const frame = new Model(), posts = new Set<string>()
    const xyz: number[] = [], uv: number[] = [], indices: number[] = []
    for (const spec of spans) {
      const { start: a, end: b, height } = spec
      const length = Math.hypot(a[0] - b[0], a[2] - b[2])
      const wire = spec.kind === 'chain-link'
      const color = wire ? 0x0e5954 : 0x783923
      const cap = wire ? 0x90c2ad : 0xd68b4e
      const point = (t: number, h: number): Vec3 => [
        a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]) + h, a[2] + t * (b[2] - a[2]),
      ]
      const bays = Math.ceil(length / (wire ? 3.8 : 1.9))
      for (let j = 0; j <= bays; j++) {
        const t = j / bays
        const key = point(t, 0).map(v => v.toFixed(2)).join('/')
        if (posts.has(key)) continue
        posts.add(key)
        const width = wire ? .096 : .114
        frame.box(color, point(t, height / 2), [width, height, width])
        frame.box(cap, point(t, height), [width + .024, .051, width + .024])
        frame.box(wire ? 0x426569 : 0x604b38, point(t, .07), [.163, .14, .163])
      }
      for (const h of wire ? [.075, height * .49, height - .06] : [.45, height - .064]) {
        frame.rod(color, point(0, h), point(1, h), wire ? .029 : .054)
      }
      if (!wire) continue
      const i = xyz.length / 3
      xyz.push(...point(0, .075), ...point(1, .075), ...point(1, height - .06), ...point(0, height - .06))
      uv.push(0, 0, length, 0, length, height - .135, 0, height - .135)
      indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
    }
    group.add(frame.build('Fence posts and rails · ' + chunkId))
    if (indices.length) {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(xyz, 3))
      geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
      geometry.setIndex(indices)
      const mesh = new Mesh(geometry, diamondWire())
      mesh.name = 'FenceWire_' + chunkId
      group.add(mesh)
    }
    return group
  }
}
