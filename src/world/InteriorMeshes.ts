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
  const map = drawTexture(512, 512, ctx => {
    ctx.fillStyle = wood ? '#ad7751' : '#adb8b6'
    ctx.fillRect(0, 0, 512, 512)
    const colors = wood ? ['#dba777', '#e6b88b', '#e4b381', '#dbab7d'] : ['#e2e5dc', '#dce4de', '#e0e4df', '#e4e8e3']
    const w = wood ? 256 : 128, h = wood ? 64 : 128
    for (let j = 0; j < 512 / h; j++) {
      for (let i = -1; i < 512 / w; i++) {
        const x = i * w + (wood ? (j * 73) % w : 0), y = j * h
        ctx.fillStyle = colors[(j * 3 + (i < 0 ? 512 / w - 1 : i)) % colors.length]
        ctx.fillRect(x, y, w - 2, h - 2)
        ctx.fillStyle = '#ffffff38'
        ctx.fillRect(x, y, w - 2, 2)
        if (wood) {
          for (let n = 1; n < 10; n++) {
            ctx.fillStyle = n % 2 ? '#ffefd71a' : '#824c2a0e'
            ctx.fillRect(x + (n * 37) % 82, y + n * 6, 78 + (n * 57) % 92, 1 + n % 3)
          }
        }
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

/** Shared by every shell, furnishing batch and moving pane for the lifetime of the campus. */
export class InteriorResources {
  readonly cube = new BoxGeometry()
  readonly disc = new CylinderGeometry(.5, .5, 1, 12)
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
    map: drawTexture(256, 512, ctx => {
      ctx.fillStyle = '#75c6d862'
      ctx.fillRect(0, 0, 256, 512)
      ctx.strokeStyle = '#23445b'
      ctx.lineWidth = 15
      ctx.strokeRect(0, 0, 256, 512)
      ctx.fillStyle = '#fff5ce'
      ctx.fillRect(6, 246, 244, 10)
      ctx.fillRect(6, 259, 244, 3)
      ctx.fillStyle = '#337780'
      ctx.fillRect(211, 215, 7, 102)
      ctx.fillStyle = '#f6ddaf'
      ctx.fillRect(210, 220, 4, 90)
      ctx.strokeStyle = '#ffffff55'
      ctx.lineWidth = 14
      ctx.beginPath()
      ctx.moveTo(6, 151)
      ctx.lineTo(111, 9)
      ctx.stroke()
    }),
    side: DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true,
  })
  private readonly labels = new Map<string, MeshBasicMaterial>()

  label(group: Group, text: string, x: number, y: number, z: number, width: number, height: number,
    ink = '#fff2b9', panel = '#174d5c', yaw = 0): void {
    const key = text + ink + panel
    let material = this.labels.get(key)
    if (!material) {
      const map = drawTexture(768, 96, ctx => {
        ctx.fillStyle = panel
        ctx.fillRect(0, 0, 768, 96)
        ctx.strokeStyle = ink
        ctx.lineWidth = 2
        ctx.strokeRect(8, 7, 752, 82)
        ctx.fillStyle = ink
        ctx.font = 'bold 62px "Microsoft YaHei", "Noto Sans SC", sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(text, 384, 51, 707)
      })
      material = new MeshBasicMaterial({ map, color: map ? 0xffffff : panel, toneMapped: false })
      this.labels.set(key, material)
    }
    const label = new Mesh(this.face, material)
    label.name = text
    label.position.set(x, y, z)
    label.scale.set(width, height, 1)
    label.rotation.y = yaw
    group.add(label)
  }

  dispose(): void {
    for (const geometry of [this.cube, this.disc, this.leaf, this.face]) geometry.dispose()
    for (const m of [this.paint, this.wood, this.tile, this.glass, this.glow, this.collision, this.pane, ...this.labels.values()]) {
      m.map?.dispose()
      m.dispose()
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

/** Instance colour varies within each batch, including the individual book spines. */
export class Paint {
  private readonly strokes = new Map<Primitive, Stroke[]>()
  private readonly frame = new Matrix4()

  at(x: number, y: number, z: number, yaw: number): void {
    this.frame.makeRotationY(yaw).setPosition(x, y, z)
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number,
    type: Primitive = 'box', yaw = 0, pitch = 0): void {
    if (w <= 0 || h <= 0 || d <= 0) return
    if (!this.strokes.has(type)) this.strokes.set(type, [])
    const matrix = transform(x, y, z, w, h, d, yaw, pitch).premultiply(this.frame)
    this.strokes.get(type)!.push({ matrix, color })
  }

  flush(group: Group, pool: InteriorResources): void {
    const tint = new Color()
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
      mesh.castShadow = type === 'box' && group.name.startsWith('shell/')
      group.add(mesh)
    }
    this.strokes.clear()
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
