import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, InstancedMesh,
  DataTexture, LinearMipmapLinearFilter, MeshBasicMaterial, Object3D, Quaternion, Vector3,
} from 'three'
import type { FenceSegmentSpec, SolidBox } from '../types/world'

const UP = new Vector3(0, 1, 0)
const unit = new Object3D()

function segmentBox(spec: FenceSegmentSpec): SolidBox {
  const a = new Vector3(...spec.start)
  const b = new Vector3(...spec.end)
  const length = Math.hypot(b.x - a.x, b.z - a.z)
  const y = (spec.start[1] + spec.end[1]) / 2
  return {
    id: 'fence/' + spec.id,
    position: [(a.x + b.x) / 2, y + spec.height / 2, (a.z + b.z) / 2],
    halfExtents: [length / 2, spec.height / 2, spec.thickness / 2],
    rotationY: Math.atan2(a.z - b.z, b.x - a.x),
    tag: spec.kind,
  }
}

function fenceGeometry(): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute([
    -.5, 0, -.5, .5, 0, -.5, .5, 1, -.5, -.5, 1, -.5,
    -.5, 0, .5, .5, 0, .5, .5, 1, .5, -.5, 1, .5,
  ], 3))
  g.setAttribute('uv', new Float32BufferAttribute([0,0, 1,0, 1,1, 0,1, 0,0, 1,0, 1,1, 0,1], 2))
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 7, 6, 4, 6, 5, 0, 4, 5, 0, 5, 1,
    1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3])
  return g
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
    const geometry = fenceGeometry()
    const size = 64
    const pixels = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const d = ((x + y) % 16 < 3) || ((x - y + 64) % 16 < 3)
      const at = (y * size + x) * 4
      pixels[at] = pixels[at + 1] = pixels[at + 2] = 255
      pixels[at + 3] = d ? 220 : 0
    }
    const map = new DataTexture(pixels, size, size)
    map.minFilter = LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.needsUpdate = true
    const material = new MeshBasicMaterial({
      color: new Color(0x303840), map, side: DoubleSide, transparent: true, alphaTest: .42,
      depthWrite: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    })
    const mesh = new InstancedMesh(geometry, material, spans.length)
    const q = new Quaternion()
    const pos = new Vector3()
    for (let i = 0; i < spans.length; i++) {
      const box = segmentBox(spans[i])
      pos.set(...box.position)
      q.setFromAxisAngle(UP, box.rotationY ?? 0)
      unit.position.copy(pos)
      unit.quaternion.copy(q)
      unit.scale.set(box.halfExtents[0] * 2, spans[i].height, box.halfExtents[2] * 2)
      unit.updateMatrix()
      mesh.setMatrixAt(i, unit.matrix)
    }
    mesh.name = 'FenceWire_' + chunkId
    mesh.frustumCulled = false
    group.add(mesh)
    return group
  }
}
