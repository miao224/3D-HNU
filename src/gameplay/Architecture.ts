import {
  BoxGeometry, CanvasTexture, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial,
  PlaneGeometry, SphereGeometry, SRGBColorSpace,
} from 'three'
import type { PerspectiveCamera } from 'three'
import type { DestructibleTargetSpec, Vec3 } from '../types/world'
import { disposeTree, Model, seededRandom } from './geometry'

const tile = 0x375068
const trim = 0xc64638
const gold = 0xf6c36e
const wood = 0x763d34
const stone = 0xd3c8b6

/** A tapered, upswept ridge, with the top corners raised above the central run. */
function roof(model: Model, w: number, h: number, d: number): void {
  const depth = h * .175
  const y = h * .5 - depth / 2
  const tiles = new BoxGeometry(w * 1.075, depth, d * 1.09, 8, 1, 4)
  const vertices = tiles.getAttribute('position')
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i)
    const z = vertices.getZ(i)
    const top = vertices.getY(i) > 0
    const lift = Math.pow(Math.abs(x) / (w * .538), 5) * depth * .25
    vertices.setXYZ(i, x * (top ? .71 : 1), vertices.getY(i) + lift, z * (top ? .16 : 1))
  }
  tiles.computeVertexNormals()
  model.add(tiles, tile, [0, y, 0])
  model.box(0x29405b, [0, .5 * h, 0], [w * .79, h * .036, d * .19])
  for (const sign of [-1, 1]) {
    model.box(gold, [sign * w * .39, h * .513, 0], [w * .018, h * .07, d * .19])
    model.box(wood, [0, .31 * h, sign * d * .488], [w * 1.04, h * .034, d * .05])
    model.box(gold, [0, .293 * h, sign * d * .509], [w * 1.04, h * .012, d * .015])
    // Fluted tile caps along both slopes, continuing the curved eaves.
    const ribs = Math.max(8, Math.min(24, Math.round(w / .35)))
    for (let j = 0; j <= ribs; j++) {
      const t = j / ribs * 2 - 1
      const lift = Math.abs(t) ** 5 * depth * .25
      model.rod(0x526d81, [w * .382 * t, h * .5 + lift, sign * d * .084],
        [w * .54 * t, h * .325 + lift, sign * d * .55], Math.min(.046, w * .009))
    }
  }
}

function plaque(name: string, width: number, height: number): Mesh | undefined {
  if (typeof document === 'undefined' || typeof CanvasRenderingContext2D === 'undefined') return
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.fillStyle = '#263747'
  ctx.fillRect(0, 0, 512, 128)
  ctx.strokeStyle = '#efbc63'
  ctx.lineWidth = 4
  ctx.strokeRect(7, 7, 498, 114)
  ctx.fillStyle = '#ffecbb'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.font = 'bold 78px "STKaiti", "KaiTi", serif'
  ctx.fillText(name, 256, 67, 464)
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  return new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ map }))
}

function pavilion(spec: DestructibleTargetSpec) {
  const [w, h, d] = spec.size
  const model = new Model()
  model.box(spec.colorHex, [0, -.08 * h, 0], [w * .959, h * .8, d * .93])
  model.box(stone, [0, -.445 * h, 0], [w, h * .11, d])
  model.box(0xa99990, [0, -.37 * h, 0], [w * .99, h * .04, d * .968])
  const bays = Math.max(3, Math.min(7, 1 + Math.round(w / 3.5) * 2))
  const spacing = w * .91 / bays
  const radius = Math.min(w * .023, d * .054, h * .043)
  for (const sign of [-1, 1]) {
    const z = d * .482 * sign
    for (let i = 0; i <= bays; i++) {
      const x = (i - bays / 2) * spacing
      model.add(new CylinderGeometry(radius, radius * 1.06, h * .66, 10), trim, [x, -.03 * h, z])
      for (const band of [-.316, .228, .269]) {
        const base = band < 0
        model.box(base ? stone : gold, [x, band * h, z], [radius * 2.8, h * (base ? .076 : .026), radius * 2.8])
      }
      if (i === bays) break
      const cx = x + spacing / 2
      const door = i === Math.floor(bays / 2)
      const height = (door ? .56 : .364) * h
      const cy = door ? -.075 * h : -.017 * h
      const width = spacing * .69
      model.box(wood, [cx, cy, d * .472 * sign], [width * 1.08, height * 1.09, d * .02])
      model.box(door ? 0xa13b32 : 0x84b6c4, [cx, cy, d * .481 * sign], [width, height, d * .01])
      const face = d * .492 * sign
      model.box(wood, [cx, cy, face], [width * .047, height, d * .014])
      if (door) {
        for (const edge of [-1, 1]) {
          model.add(new SphereGeometry(radius * .36, 8, 6), gold, [cx + edge * width * .118, cy, face])
        }
      } else {
        model.box(0xc5e3db, [cx, cy + height * .35, d * .488 * sign], [width, height * .294, d * .005])
        model.box(wood, [cx, cy + height * .2, face], [width, h * .013, d * .013])
        model.box(stone, [cx, cy - height * .55, face], [width * 1.17, h * .03, d * .048])
      }
    }
    model.box(gold, [0, .21 * h, sign * .506 * d], [w * .343, h * .16, d * .046])
    model.box(0x2a4051, [0, .21 * h, sign * .533 * d], [w * .327, h * .14, d * .014])
    for (const y of [-.3, .237]) model.box(wood, [sign * .48 * w, y * h, 0], [w * .024, h * .036, d * .92])
  }
  roof(model, w, h, d)
  const mesh = model.build('pavilion')
  for (const sign of [-1, 1]) {
    const board = plaque(spec.name, w * .325, h * .14)
    if (!board) break
    board.position.set(0, .21 * h, sign * .541 * d)
    board.rotation.y = sign < 0 ? Math.PI : 0
    mesh.add(board)
  }
  return mesh
}

function modernTarget(spec: DestructibleTargetSpec) {
  const [w, h, d] = spec.size
  const model = new Model()
  const tint = new Color(spec.colorHex)
  if (spec.kind === 'barrel') {
    const r = Math.min(w, d) * .49
    model.add(new CylinderGeometry(r, r, h * .97, 16), spec.colorHex, [0, 0, 0])
    for (const y of [-.46, -.24, .24, .46]) {
      model.add(new CylinderGeometry(r * 1.035, r * 1.035, h * .054, 16), y < -.4 || y > .4 ? 0x3f5261 : gold, [0, h * y, 0])
    }
    for (const sign of [-1, 1]) {
      model.box(0xffedbf, [0, 0, sign * r], [r * .58, r * .58, .014], [0, 0, Math.PI / 4])
      model.box(0xe64937, [0, 0, sign * (r + .017)], [r * .27, r * .27, .022], [0, 0, Math.PI / 4])
    }
  } else if (spec.kind === 'prop' || spec.explosiveChain) {
    model.box(spec.colorHex, [0, 0, 0], [w * .96, h * .93, d * .95])
    for (const sign of [-1, 1]) {
      model.box(wood, [0, h * .453 * sign, 0], [w, h * .094, d])
      model.box(gold, [w * .32 * sign, 0, 0], [w * .088, h, d * 1.01])
      const face = sign * d * .484
      model.box(0xffefb7, [0, 0, face], [w * .35, h * .47, .022])
      model.box(0xd3402d, [0, 0, face + .019 * sign], [w * .18, h * .22, .027], [0, 0, Math.PI / 4])
    }
  } else {
    const side = w < d
    const width = side ? d : w
    const depth = side ? w : d
    const box = (color: Color | string | number, x: number, y: number, z: number, a: number, b: number, c: number) =>
      model.box(color, side ? [z, y, x] : [x, y, z], side ? [c, b, a] : [a, b, c])
    box(0xb9aca0, 0, 0, 0, width, h, depth * .925)
    const rows = Math.min(9, Math.ceil(h / .38)), columns = Math.min(14, Math.ceil(width / .85))
    const step = width / columns, rise = h / rows
    const random = seededRandom(spec.id)
    for (const sign of [-1, 1]) {
      for (let row = 0; row < rows; row++) {
        const odd = row % 2
        for (let col = 0; col < columns + odd; col++) {
          const start = Math.max(0, col - odd * .5)
          const end = Math.min(columns, col + 1 - odd * .5)
          const shade = tint.clone().offsetHSL(0, .01, random() * .09 - .045)
          box(shade, (start + end - columns) * step / 2, (row + .5) * rise - h / 2, sign * depth * .48,
            (end - start) * step * .976, rise * .936, depth * .04)
        }
      }
      if (spec.kind === 'structure') {
        const windows = Math.max(1, Math.min(6, Math.floor(width / 1.74)))
        for (let i = 0; i < windows; i++) {
          const x = width * ((i + .5) / windows - .5)
          box(0xe3d8c9, x, h * .065, depth * .502 * sign, width * .72 / windows, h * .46, .06)
          box(0x456879, x, h * .065, (depth * .502 + .035) * sign, width * .65 / windows, h * .41, .032)
          box(0x8bd3d9, x, h * .13, (depth * .502 + .055) * sign, width * .59 / windows, h * .22, .017)
        }
      }
    }
    box(stone, 0, h * .469, 0, width * 1.012, h * .062, depth * 1.044)
    box(0x766c65, 0, -h * .46, 0, width * 1.012, h * .08, depth * 1.044)
  }
  return model.build('modern-' + (spec.kind ?? 'crate'))
}

function damageMarks([w, h, d]: Vec3, advanced: boolean) {
  const model = new Model()
  const soot = advanced ? 0x3e3435 : 0x6d4b40
  for (const sign of [-1, 1]) {
    for (let side = 0; side < 2; side++) {
      const width = side ? d : w
      const u = (advanced ? .24 : -.29) * width
      const v = (advanced ? -.092 : .05) * h
      const plane = (side ? .504 * w : .505 * d) * sign
      function onWall(x: number, y: number): Vec3 {
        return side ? [plane, v + y * h, u + x * width] : [u + x * width, v + y * h, plane]
      }
      const scale = Math.min(width, h)
      const mark = new SphereGeometry(scale * (advanced ? .125 : .075), 7, 5)
      mark.scale(side ? .09 : 1, 1.15, side ? 1 : .09)
      model.add(mark, soot, onWall(0, 0))
      const paths = [[-.09, .22], [-.03, .092], [-.063, .07], [0, 0], [-.048, -.109], [.047, -.23]]
      for (let i = 1; i < paths.length; i++) {
        const [x, y] = paths[i - 1]
        model.rod(0x392e33, onWall(x, y), onWall(paths[i][0], paths[i][1]), scale * .008)
      }
      model.rod(0x392e33, onWall(0, 0), onWall(.11, .045), scale * .009)
      model.rod(0x392e33, onWall(.11, .045), onWall(.129, .12), scale * .006)
    }
  }
  const marks = model.build(advanced ? 'scorched-masonry' : 'hairline-cracks')
  marks.castShadow = false
  return marks
}

export class Architecture {
  readonly root = new Group()
  private readonly bar = new Group()
  private readonly fill = new Mesh(new PlaneGeometry(1, .056), new MeshBasicMaterial({ color: 0x4fe1af, toneMapped: false }))
  private readonly building
  private restoring = 0
  private readonly cracks
  private readonly scorch

  constructor(readonly spec: DestructibleTargetSpec) {
    this.root.name = 'destructible-' + spec.id
    this.root.userData.targetId = spec.id
    this.root.position.set(...spec.position)
    this.building = spec.kind || spec.explosiveChain ? modernTarget(spec) : pavilion(spec)
    this.cracks = damageMarks(spec.size, false)
    this.scorch = damageMarks(spec.size, true)
    this.building.add(this.cracks, this.scorch)
    this.bar.name = 'target-hp'
    this.bar.position.y = spec.size[1] * .55 + .36
    this.bar.scale.setScalar(Math.min(3, Math.max(1.1, spec.size[0] * .37)))
    this.fill.position.z = .008
    this.bar.add(new Mesh(new PlaneGeometry(1.042, .094), new MeshBasicMaterial({ color: 0x253446 })), this.fill)
    this.root.add(this.building, this.bar)
    this.setHealth(1)
  }

  setHealth(fraction: number): void {
    this.cracks.visible = fraction < 1
    this.scorch.visible = fraction < .3
    this.building.material.color.setScalar(this.scorch.visible ? .56 : this.cracks.visible ? .82 : 1)
    this.building.rotation.z = this.scorch.visible ? -.065 : this.cracks.visible ? -.016 : 0
    this.fill.material.color.set(this.scorch.visible ? 0xff595f : this.cracks.visible ? 0xffbf49 : 0x5af2be)
    this.fill.scale.x = fraction
    this.fill.position.x = (fraction - 1) * .5
  }

  restore(animate: boolean): void {
    this.restoring = animate ? .48 : 0
    this.root.scale.y = animate ? .04 : 1
    this.root.position.y = this.spec.position[1] - (1 - this.root.scale.y) * this.spec.size[1] / 2
  }

  update(camera: PerspectiveCamera, dt = 0): void {
    if (this.restoring > 0) {
      this.restoring = Math.max(0, this.restoring - dt)
      const t = 1 - this.restoring / .48
      this.root.scale.y = .04 + .96 * (1 - (1 - t) ** 3) + .06 * Math.sin(Math.PI * t)
      this.root.position.y = this.spec.position[1] - (1 - this.root.scale.y) * this.spec.size[1] / 2
    }
    const distance = this.root.position.distanceToSquared(camera.position)
    // Keep the whole 120 m RPG range visible. Health bars and shadows
    // have much shorter useful ranges than the intact architecture.
    this.building.visible = distance < 185 ** 2
    this.building.castShadow = distance < 65 ** 2
    this.bar.visible = distance < 45 ** 2
    if (this.bar.visible) this.bar.quaternion.copy(camera.quaternion)
  }

  dispose(): void { disposeTree(this.root) }
}

export interface Fragment {
  position: Vec3
  size: Vec3
  color: number
  kind: 'tile' | 'brick' | 'beam' | 'stone'
  lifetime: number
  spin: Vec3
}

export function prefracture(spec: DestructibleTargetSpec): Fragment[] {
  const [w, h, d] = spec.size
  const [x, y, z] = spec.position
  const random = seededRandom(spec.id)
  const tint = new Color(spec.colorHex).getHex()
  const piece = Math.min(.86, Math.max(w, d) * .21, h * .22, Math.max(.46, Math.min(d, w) * .36))
  const spin = () => (random() > .5 ? 1 : -1) * (3 + random() * 9)
  const count = spec.kind === 'wall' || spec.kind === 'structure'
    ? Math.max(24, Math.min(42, spec.shardCount))
    : spec.shardCount
  return Array.from({ length: count }, (_, i) => {
    const a = x + (random() - .5) * w * .88
    const b = z + (random() - .5) * d * .8
    const s = piece * (.6 + random() * .43)
    const common = { lifetime: 4.3 + random() * 2.4, spin: [spin(), spin(), spin()] as Vec3 }
    switch (i % 4) {
      case 0: return { ...common, kind: 'tile', color: tile, size: [s * 1.2, .18 * s, .78 * s], position: [a, y + .41 * h, b] }
      case 1: return { ...common, kind: 'brick', color: i % 8 === 1 ? tint : trim, size: [s, .41 * s, .54 * s], position: [a, y + (random() - .5) * h * .65, b] }
      case 2: return { ...common, kind: 'beam', color: wood, size: [s * 2.5, .32 * s, .28 * s], position: [a, y + h * .266, b] }
      default: return { ...common, kind: 'stone', color: stone, size: [s, .68 * s, .86 * s], position: [a, y - h * .38, b] }
    }
  })
}
