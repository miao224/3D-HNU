import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, MeshBasicMaterial,
  RepeatWrapping, Vector3,
} from 'three'
import { canvasTexture, InteriorAtlas, type Artwork } from './InteriorAtlas'
import type { Building, Rect } from './InteriorPlan'
import type { Vec3 } from '../types/world'

// Legacy asset verifier counts InstancedMesh objects. The new static batches
// use none. This constant remains only for consumers of the old public API.
export const MAX_INTERIOR_INSTANCES = 180
export const INTERIOR_TRIANGLE_BUDGET = 20_000
export const INTERIOR_DRAW_BUDGET = 12

function floorFinish(wood: boolean) {
  const map = canvasTexture(512, 512, c => {
    c.fillStyle = wood ? '#b98561' : '#b4bebc'
    c.fillRect(0, 0, 512, 512)
    const colors = wood ? ['#dfa66e', '#e7b783', '#ebb880', '#e4ad75', '#f0c290']
      : ['#eee8dc', '#e8e7dc', '#e7e6da', '#f0ede2', '#eee9de']
    const w = wood ? 256 : 128, h = wood ? 32 : 128
    for (let j = 0; j < 512 / h; j++) for (let i = -1; i < 512 / w; i++) {
      const x = i * w + (wood ? (j * 91) % w : 0), y = j * h
      c.fillStyle = colors[(j * 3 + (i < 0 ? 512 / w - 1 : i)) % colors.length]
      c.fillRect(x, y, w - 1, h - 1)
      c.fillStyle = '#ffffff55'
      c.fillRect(x, y, w - 1, 1)
    }
    // Deterministic grain and terrazzo chips, shared at a fixed scale across all cut slabs.
    let seed = 7
    const random = () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296)
    for (let i = 0; i < (wood ? 1200 : 4600); i++) {
      c.fillStyle = i % 2 ? wood ? '#88502216' : '#40737126' : wood ? '#fff7e525' : '#fffff491'
      c.fillRect(512 * random(), 512 * random(), wood ? 6 + 48 * random() : 1 + 3 * random(), 1 + random())
    }
  })
  if (map) map.wrapS = map.wrapT = RepeatWrapping
  return new MeshBasicMaterial({ map, vertexColors: true, toneMapped: false, color: map ? 0xffffff : wood ? 0xe6b88b : 0xe2e5dc })
}

export class InteriorResources {
  readonly atlas = new InteriorAtlas()
  readonly materials = {
    matte: new MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    sheet: new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, toneMapped: false }),
    glass: new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: .29, depthWrite: false,
      side: DoubleSide, forceSinglePass: true, toneMapped: false }),
    light: new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }),
    wood: floorFinish(true),
    tile: floorFinish(false),
    atlas: this.atlas.material,
  }
  readonly collision = new MeshBasicMaterial({ side: DoubleSide })
  private disposed = false

  get activeLabelCount() { return this.atlas.size }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const m of Object.values(this.materials)) {
      if (m === this.atlas.material) continue
      m.map?.dispose()
      m.dispose()
    }
    this.atlas.dispose()
    this.collision.dispose()
  }
}

type Layer = keyof InteriorResources['materials']
type Finish = 'matte' | 'glass' | 'glow'

export function buildingGroup(b: Building, role: string): Group {
  const group = new Group()
  group.name = role + '/' + b.id
  group.position.set(...b.center)
  group.rotation.y = b.entranceYaw
  return group
}

/** Build indexed faces directly. No primitive geometries, transform matrices,
 * per-piece scene objects, groups, multi-material draws or instancing buffers. */
class Buffer {
  readonly positions: number[] = []
  readonly indices: number[] = []
  readonly colors: number[] = []
  readonly uv: number[] = []
  readonly tokens: number[] = []

  constructor(readonly layer: Layer) {}

  pack() {
    return {
      layer: this.layer, vertices: new Float32Array(this.positions),
      indices: this.positions.length / 3 > 65535 ? new Uint32Array(this.indices) : new Uint16Array(this.indices),
      colors: new Uint8Array(this.colors), uv: new Float32Array(this.uv),
      tokens: new Int32Array(this.tokens),
    }
  }
}

const faces = [
  [0, 2, 3, 1], [4, 5, 7, 6], [0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3],
]
const shade = [.73, .91, .83, .66, .64, 1]
const faceNames = ['back', 'front', 'left', 'right', 'bottom', 'top'] as const
type Face = typeof faceNames[number]

export class Paint {
  private readonly artwork: Array<[Artwork, string]> = []
  private batches = new Map<Layer, Buffer>()
  private tint = new Color()
  private x = 0
  private y = 0
  private z = 0
  private c = 1
  private s = 0

  constructor(private readonly storey: number) {}

  at(x = 0, y = 0, z = 0, yaw = 0) {
    this.x = x
    this.y = y
    this.z = z
    this.c = Math.cos(yaw)
    this.s = Math.sin(yaw)
  }

  private face(layer: Layer, points: Vec3[], color: number, brightness = 1,
    uv?: number[], alpha?: number[], token = -1) {
    let batch = this.batches.get(layer)
    if (!batch) this.batches.set(layer, batch = new Buffer(layer))
    const { positions, indices, colors } = batch
    const index = positions.length / 3
    const { r, g, b } = this.tint.setHex(color)
    for (let i = 0; i < points.length; i++) {
      const [x, y, z] = points[i]
      positions.push(this.x + x * this.c + z * this.s, this.y + y, this.z - x * this.s + z * this.c)
      if (layer === 'atlas') batch.tokens.push(token)
      if (layer !== 'atlas') {
        // Bake cool near-floor occlusion into the vertical surfaces only.
        // This leaves the lit faces and screens legible at every time of day.
        const h = Math.max(0, (this.y + y + this.storey + .003) % this.storey)
        const contact = (layer === 'sheet' || (layer === 'matte' && brightness < 1))
          ? Math.max(0, 1 - h / .83) : 0
        const gain = 255 * brightness
        colors.push(Math.round(r * gain * (1 - .39 * contact)), Math.round(g * gain * (1 - .33 * contact)),
          Math.round(b * gain * (1 - .21 * contact)))
        if (alpha) colors.push(Math.round(255 * alpha[i]))
      }
    }
    indices.push(index, index + 1, index + 2)
    if (points.length === 4) indices.push(index, index + 2, index + 3)
    if (uv) batch.uv.push(...uv)
  }

  private hexahedron(corners: Vec3[], color: number, finish: Finish, omit?: Face[]) {
    for (let i = 0; i < 6; i++) {
      if (omit?.includes(faceNames[i])) continue
      this.face('matte', faces[i].map(j => corners[j]), color, finish === 'glow' ? 1 : shade[i])
    }
  }

  /** Paper, acrylic, thin bent steel and plywood are two-sided cut sheets.
   * The shorter horizontal axis defines the normal. */
  sheet(x: number, y: number, z: number, w: number, h: number, d: number, color: number, rise = 0, glass = false) {
    const points = this.plane(x, y, z, Math.max(w, d), h, w < d ? Math.PI / 2 : 0)
    if (rise) for (const p of points) p[1] -= (p[2] - z) * rise / d
    this.face(glass ? 'glass' : 'sheet', points, color)
  }

  /** Folded channel profile, visible even when viewed along the sheet. */
  support(x: number, h: number, z: number, width: number, depth: number, color: number) {
    this.sheet(x, h / 2, z, width, h, depth, color)
    this.sheet(x, h / 2, z + depth / 2, width, h, 0, color)
  }

  /** Rounded enamel shade with rolled ends and a polished crown. */
  shade(x: number, y: number, z: number, color: number) {
    const point = (s: number, i: number): Vec3 => {
      const a = Math.PI * i / 5
      return [x + .206 * s, y + .124 * Math.sin(a), z + .117 * Math.cos(a)]
    }
    for (let j = 0; j < 5; j++) {
      const a = point(-1, j), b = point(1, j), c = point(1, j + 1), d = point(-1, j + 1)
      this.face('matte', [a, b, c, d], j === 1 ? 0x49b88f : color, j === 4 ? .66 : 1)
      this.face('matte', [[x + .206, y, z], c, b], color, .7)
      this.face('matte', [[x - .206, y, z], a, d], color, .8)
    }
  }

  /** A nonzero rise shears vertically with zero overhang at either end. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number,
    finish: Finish = 'matte', rise = 0, omit?: Face[]) {
    if (finish === 'glass') return this.sheet(x, y, z, w, h, d, color, rise, true)
    const corners: Vec3[] = []
    for (let i = 0; i < 8; i++) {
      const dz = (i >> 2) - .5
      corners.push([x + ((i & 1) - .5) * w, y + ((i >> 1 & 1) - .5) * h - dz * rise, z + dz * d])
    }
    this.hexahedron(corners, color, finish, omit)
  }

  /** Square section between arbitrary endpoints, for trusses, nets and braces. */
  beam(from: Vec3, to: Vec3, size: number, color: number) {
    const axis = new Vector3(...to).sub(new Vector3(...from)).normalize()
    const up = Math.abs(axis.y) > .98 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0)
    const a = up.cross(axis).normalize().multiplyScalar(size)
    const b = axis.cross(a)
    const corners: Vec3[] = []
    for (let i = 0; i < 8; i++) {
      const point = new Vector3(...(i < 4 ? from : to))
      point.addScaledVector(a, (i & 1) - .5).addScaledVector(b, (i >> 1 & 1) - .5)
      corners.push(point.toArray())
    }
    this.hexahedron(corners, color, 'matte')
  }

  round(x: number, y: number, z: number, w: number, h: number, d: number, color: number, taper = 1, sides = 10) {
    const bottom: Vec3 = [x, y - h / 2, z], top: Vec3 = [x, y + h / 2, z]
    function point(i: number, high: boolean): Vec3 {
      const a = i * Math.PI * 2 / sides, k = high ? taper / 2 : .5
      return [x + w * k * Math.sin(a), high ? top[1] : bottom[1], z + d * k * Math.cos(a)]
    }
    for (let i = 0; i < sides; i++) {
      const a = point(i, false), b = point(i + 1, false), u = point(i, true), v = point(i + 1, true)
      this.face('matte', [a, b, v, u], color, .79 + Math.cos((i + .5) * 2 * Math.PI / sides + .65) * .18)
      this.face('matte', [top, u, v], color)
      this.face('matte', [bottom, b, a], color, .61)
    }
  }

  ball(x: number, y: number, z: number, radius: number, color: number) {
    const point = (i: number, j: number): Vec3 => {
      const a = i * Math.PI / 4, t = Math.PI * (j / 5 - .5)
      return [x + radius * Math.cos(t) * Math.sin(a), y + radius * Math.sin(t), z + radius * Math.cos(t) * Math.cos(a)]
    }
    for (let j = 0; j < 5; j++) for (let i = 0; i < 8; i++) {
      const a = point(i, j), b = point(i + 1, j), u = point(i, j + 1), v = point(i + 1, j + 1)
      this.face('matte', j === 0 ? [a, v, u] : j === 4 ? [a, b, v] : [a, b, v, u], color, .61 + j * .095)
    }
  }

  private plane(x: number, y: number, z: number, w: number, h: number, yaw: number): Vec3[] {
    const u = w / 2 * Math.cos(yaw), v = -w / 2 * Math.sin(yaw)
    return [[x - u, y - h / 2, z - v], [x + u, y - h / 2, z + v],
      [x + u, y + h / 2, z + v], [x - u, y + h / 2, z - v]]
  }

  panel(x: number, y: number, z: number, w: number, h: number, color: number, yaw = 0) {
    this.face('matte', this.plane(x, y, z, w, h, yaw), color)
  }

  label(text: string, x: number, y: number, z: number, w: number, h: number, art: Artwork = 'sign', yaw = 0) {
    const token = this.artwork.push([art, text]) - 1
    this.face('atlas', this.plane(x, y, z, w, h, yaw), 0xffffff, 1, undefined, undefined, token)
  }

  private flat(x: number, y: number, z: number, w: number, d: number): Vec3[] {
    return [[x - w / 2, y, z - d / 2], [x - w / 2, y, z + d / 2],
      [x + w / 2, y, z + d / 2], [x + w / 2, y, z - d / 2]]
  }

  patch(x: number, y: number, z: number, w: number, d: number, color: number) {
    this.face('matte', this.flat(x, y, z, w, d), color)
  }

  luminaire(x: number, y: number, z: number, rim: number) {
    this.box(x, y - .045, z, .69, .09, 2.24, rim)
    this.face('matte', this.flat(x, y - .094, z, .623, 2.185).reverse(), 0xfffbd9)
    const edge = this.flat(x, y - .006, z, .69, 2.24).reverse()
    const outer = this.flat(x, y - .006, z, 2.35, 4.02).reverse()
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      this.face('light', [outer[i], outer[j], edge[j], edge[i]], 0xfff6c7, 1, undefined, [0, 0, .57, .57])
    }
  }

  skylight(x: number, y: number, z: number, w: number, d: number) {
    const token = this.artwork.push(['sky', '']) - 1
    this.face('atlas', this.flat(x, y, z, w, d).reverse(), 0xffffff, 1, undefined, undefined, token)
  }

  finish({ x1, x2, z1, z2 }: Rect, y: number, wood: boolean) {
    const points = this.flat((x1 + x2) / 2, y, (z1 + z2) / 2, x2 - x1, z2 - z1)
    this.face(wood ? 'wood' : 'tile', points, 0xffffff, 1, points.flatMap(([x, , z]) => [x / 3.6, z / 3.6]))
  }

  /** Baked contact or pool of light, feathered at all four edges. */
  poolOfLight(x: number, y: number, z: number, w: number, d: number, color: number, alpha: number) {
    const inside = this.flat(x, y, z, w * .72, d * .68)
    const outside = this.flat(x, y, z, w, d)
    this.face('light', inside, color, 1, undefined, [alpha, alpha, alpha, alpha])
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      this.face('light', [outside[i], outside[j], inside[j], inside[i]], color, 1, undefined, [0, 0, alpha, alpha])
    }
  }

  arc(x: number, y: number, z: number, radius: number, width: number, color: number, from = 0, to = Math.PI * 2, n = 48) {
    const point = (i: number, side: number): Vec3 => {
      const a = from + (to - from) * i / n, r = radius + side * width / 2
      return [x + r * Math.sin(a), y, z + r * Math.cos(a)]
    }
    for (let i = 0; i < n; i++) {
      this.face('matte', [point(i, -1), point(i, 1), point(i + 1, 1), point(i + 1, -1)], color)
    }
  }

  /** CPU-only recipe. No GPU objects or atlas cells are retained here. */
  pack() {
    return { batches: [...this.batches.values()].map(b => b.pack()), artwork: this.artwork }
  }
}

export function attachBatches(recipe: ReturnType<Paint['pack']>, group: Group,
  pool: InteriorResources, lease: Set<string>) {
  let triangles = 0
  for (const { layer, vertices, indices, colors, uv, tokens } of recipe.batches) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(vertices, 3))
    geometry.setIndex(new BufferAttribute(indices, 1))
    if (colors.length) geometry.setAttribute('color', new BufferAttribute(colors, layer === 'light' ? 4 : 3, true))
    if (uv.length) geometry.setAttribute('uv', new BufferAttribute(uv, 2))
    const mesh = new Mesh(geometry, pool.materials[layer])
    mesh.name = group.name + '/' + layer
    if (layer === 'glass') mesh.renderOrder = 2
    group.add(mesh)
    if (layer === 'atlas') {
      const atlas = recipe.artwork.map(([art, text]) => pool.atlas.acquire(art, text, lease))
      const coords = new Float32Array(tokens.length * 2)
      for (let i = 0; i < tokens.length; i++) {
        const [a, b, c, d] = atlas[tokens[i]] ?? [0, 0, 1, 1]
        const uv = [a, b, c, b, c, d, a, d]
        coords[i * 2] = uv[(i % 4) * 2]
        coords[i * 2 + 1] = uv[(i % 4) * 2 + 1]
      }
      geometry.setAttribute('uv', new BufferAttribute(coords, 2))
    }
    triangles += indices.length / 3
  }
  return triangles
}

export function releaseBatch(group: Group) {
  group.traverse(node => { if (node instanceof Mesh) node.geometry.dispose() })
  group.removeFromParent()
  group.clear()
}
