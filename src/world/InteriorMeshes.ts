import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide,
  Euler, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, Matrix4,
  Mesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, Quaternion, RepeatWrapping, SRGBColorSpace, Vector3,
} from 'three'
import type { Material, Texture } from 'three'
import type { Vec3 } from '../types/world'
import type { Building } from './InteriorCatalog'

type Primitive = 'box' | 'round' | 'leaf' | 'glass' | 'glow'
type Stroke = { matrix: Matrix4; color: number }

export const MAX_INTERIOR_INSTANCES = 180

function drawTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): Texture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  draw(ctx)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function floorFinish(wood: boolean) {
  const map = drawTexture(256, 256, ctx => {
    ctx.fillStyle = wood ? '#ad7751' : '#adb8b6'
    ctx.fillRect(0, 0, 256, 256)
    const colors = wood ? ['#dba777', '#e6b88b', '#e4b381', '#dbab7d'] : ['#e2e5dc', '#dce4de', '#e0e4df', '#e4e8e3']
    const w = wood ? 128 : 64, h = wood ? 32 : 64
    for (let j = 0; j < 256 / h; j++) {
      for (let i = -1; i < 256 / w; i++) {
        const x = i * w + (wood ? (j * 37) % w : 0), y = j * h
        ctx.fillStyle = colors[(j * 3 + (i < 0 ? 256 / w - 1 : i)) % colors.length]
        ctx.fillRect(x, y, w - 1, h - 1)
        ctx.fillStyle = '#ffffff38'
        ctx.fillRect(x, y, w - 1, 1)
      }
    }
  })
  if (map) map.wrapS = map.wrapT = RepeatWrapping
  return new MeshLambertMaterial({ map, color: map ? 0xffffff : wood ? 0xe6b88b : 0xe2e5dc, emissive: 0x201a18 })
}

/** One draw per building. World-scale UVs line up across stairwell cutouts. */
export class FloorBatch {
  private readonly positions: number[] = []
  private readonly uv: number[] = []

  add(x1: number, x2: number, z1: number, z2: number, y: number) {
    for (const [x, z] of [[x1, z1], [x1, z2], [x2, z2], [x1, z1], [x2, z2], [x2, z1]]) {
      this.positions.push(x, y, z)
      this.uv.push(x / 3.6, z / 3.6)
    }
  }

  mesh(material: Material) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    geometry.computeVertexNormals()
    const mesh = new Mesh(geometry, material)
    mesh.name = 'floor-finish'
    mesh.receiveShadow = true
    return mesh
  }
}

interface LabelEntry {
  material: MeshBasicMaterial
  refs: number
}

/** Shared geometry & materials for active interiors; ref-counted label CanvasTextures dispose on unload. */
export class InteriorResources {
  readonly cube = new BoxGeometry()
  readonly disc = new CylinderGeometry(.5, .5, 1, 10)
  readonly leaf = new IcosahedronGeometry(.5)
  readonly face = new PlaneGeometry()
  readonly paint = new MeshLambertMaterial({ emissive: 0x282220 })
  readonly glass = new MeshLambertMaterial({
    transparent: true, opacity: .28, emissive: 0x335066, depthWrite: false,
  })
  readonly glow = new MeshBasicMaterial({ toneMapped: false })
  readonly wood = floorFinish(true)
  readonly tile = floorFinish(false)
  readonly collision = new MeshBasicMaterial({ side: DoubleSide })
  readonly pane = new MeshBasicMaterial({
    map: drawTexture(128, 256, ctx => {
      ctx.fillStyle = '#75c6d862'
      ctx.fillRect(0, 0, 128, 256)
      ctx.strokeStyle = '#23445b'
      ctx.lineWidth = 8
      ctx.strokeRect(0, 0, 128, 256)
      ctx.fillStyle = '#fff5ce'
      ctx.fillRect(3, 123, 122, 6)
      ctx.fillStyle = '#337780'
      ctx.fillRect(105, 108, 4, 52)
    }),
    side: DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true,
  })
  private readonly labels = new Map<string, LabelEntry>()

  label(group: Group, text: string, x: number, y: number, z: number, width: number, height: number,
    ink = '#fff2b9', panel = '#174d5c', yaw = 0): string {
    const key = text + '|' + ink + '|' + panel
    let entry = this.labels.get(key)
    if (!entry) {
      const map = drawTexture(512, 64, ctx => {
        ctx.fillStyle = panel
        ctx.fillRect(0, 0, 512, 64)
        ctx.strokeStyle = ink
        ctx.lineWidth = 2
        ctx.strokeRect(6, 5, 500, 54)
        ctx.fillStyle = ink
        ctx.font = 'bold 40px "Microsoft YaHei", "Noto Sans SC", sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(text, 256, 34, 472)
      })
      entry = {
        material: new MeshBasicMaterial({ map, color: map ? 0xffffff : panel, toneMapped: false }),
        refs: 0,
      }
      this.labels.set(key, entry)
    }
    entry.refs++
    const mesh = new Mesh(this.face, entry.material)
    mesh.name = text
    mesh.position.set(x, y, z)
    mesh.scale.set(width, height, 1)
    mesh.rotation.y = yaw
    group.add(mesh)
    return key
  }

  releaseLabels(keys: string[]): void {
    for (const key of keys) {
      const entry = this.labels.get(key)
      if (!entry) continue
      entry.refs--
      if (entry.refs <= 0) {
        entry.material.map?.dispose()
        entry.material.dispose()
        this.labels.delete(key)
      }
    }
  }

  get activeLabelCount(): number {
    return this.labels.size
  }

  dispose(): void {
    for (const geometry of [this.cube, this.disc, this.leaf, this.face]) geometry.dispose()
    for (const m of [this.paint, this.wood, this.tile, this.glass, this.glow, this.collision, this.pane]) {
      m.map?.dispose()
      m.dispose()
    }
    for (const entry of this.labels.values()) {
      entry.material.map?.dispose()
      entry.material.dispose()
    }
    this.labels.clear()
  }
}

function transform(x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, pitch: number) {
  return new Matrix4().compose(new Vector3(x, y, z),
    new Quaternion().setFromEuler(new Euler(pitch, yaw, 0, 'YXZ')), new Vector3(w, h, d))
}

export function buildingGroup(b: Building, role: string): Group {
  const group = new Group()
  group.name = role + '/' + b.id
  group.position.set(...b.center)
  group.rotation.y = b.entranceYaw
  return group
}

/** Bounded instanced batch builder: enforces <= MAX_INTERIOR_INSTANCES per building! */
export class Paint {
  private readonly strokes = new Map<Primitive, Stroke[]>()
  private readonly frame = new Matrix4()
  private count = 0

  constructor(private readonly maxInstances = MAX_INTERIOR_INSTANCES) {}

  get totalCount(): number { return this.count }
  get remaining(): number { return Math.max(0, this.maxInstances - this.count) }

  at(x: number, y: number, z: number, yaw: number): void {
    this.frame.makeRotationY(yaw).setPosition(x, y, z)
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number,
    type: Primitive = 'box', yaw = 0, pitch = 0): void {
    if (w <= 0 || h <= 0 || d <= 0 || this.count >= this.maxInstances) return
    if (!this.strokes.has(type)) this.strokes.set(type, [])
    const matrix = transform(x, y, z, w, h, d, yaw, pitch).premultiply(this.frame)
    this.strokes.get(type)!.push({ matrix, color })
    this.count++
  }

  flush(group: Group, pool: InteriorResources): number {
    const tint = new Color()
    let flushed = 0
    for (const [type, items] of this.strokes) {
      const primitive = type === 'round' ? pool.disc : type === 'leaf' ? pool.leaf : pool.cube
      const material: Material = type === 'glass' ? pool.glass : type === 'glow' ? pool.glow : pool.paint
      const mesh = new InstancedMesh(primitive, material, items.length)
      mesh.name = group.name + '/' + type
      for (const [i, item] of items.entries()) {
        mesh.setMatrixAt(i, item.matrix)
        mesh.setColorAt(i, tint.setHex(item.color))
      }
      mesh.receiveShadow = type !== 'glow'
      mesh.castShadow = false
      group.add(mesh)
      flushed += items.length
    }
    this.strokes.clear()
    return flushed
  }
}

export function releaseBatch(group: Group): void {
  group.traverse(mesh => { if (mesh instanceof InstancedMesh) mesh.dispose() })
  group.removeFromParent()
  group.clear()
}

const faces = [
  0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5,
  0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3,
]

/** One compact, indexed metre-space collider per building and streaming level. */
export class CollisionBatch {
  private readonly vertices: number[] = []
  private readonly indices: number[] = []
  private readonly frame: Matrix4

  constructor(private readonly building: Building) {
    this.frame = new Matrix4().makeRotationY(building.entranceYaw).setPosition(...building.center)
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0, pitch = 0): void {
    const matrix = transform(x, y, z, w, h, d, yaw, pitch).premultiply(this.frame)
    const index = this.vertices.length / 3
    const vertex = new Vector3()
    for (let n = 0; n < 8; n++) {
      vertex.set((n & 1) - .5, (n >> 1 & 1) - .5, (n >> 2) - .5).applyMatrix4(matrix)
      this.vertices.push(vertex.x, vertex.y, vertex.z)
    }
    for (const i of faces) this.indices.push(i + index)
  }

  finish(pool: InteriorResources, role: string): Mesh {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.vertices, 3))
    geometry.setIndex(this.indices)
    const mesh = new Mesh(geometry, pool.collision)
    mesh.name = 'campus/interior/' + this.building.id + '/' + role
    return mesh
  }
}

export interface Door {
  position: Vec3
  width: number
  height: number
  yaw: number
}
