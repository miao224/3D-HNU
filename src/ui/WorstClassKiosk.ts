import {
  CanvasTexture, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, RingGeometry, Sprite, SpriteMaterial, SRGBColorSpace,
} from 'three'
import { Model } from '../core/Model'

type Position = readonly [number, number, number]
const TITLE = '🎓 机械院 · 《带过最差的一届》'

function nameplate() {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 140
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#173e39'
    ctx.strokeStyle = '#ffda87'
    ctx.lineWidth = 7
    ctx.beginPath()
    ctx.roundRect(6, 6, 1012, 128, 40)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#fff8dd'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = 'bold 56px "Microsoft YaHei", "PingFang SC", sans-serif'
    ctx.fillText(TITLE, 512, 73, 966)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

function createAssets() {
  const wood = 0x9b5338
  const honey = 0xf1b465
  const red = 0xb32841
  const chalk = 0xfff3d2
  const model = new Model()
  // Desk with brass feet, crimson fascia and a chalk tray facing +Z.
  for (const x of [-.7, .7]) {
    for (const z of [-.28, .28]) {
      model.box(wood, [x, .47, z], [.11, .94, .11])
      model.box(honey, [x, .08, z], [.14, .16, .14])
    }
    model.box(wood, [x, 1.43, -.27], [.08, 1, .09])
  }
  model.box(red, [0, .63, .26], [1.4, .51, .09])
  model.box(honey, [0, .43, .32], [1.4, .035, .02])
  model.box(wood, [0, .91, 0], [1.8, .14, .86])
  model.box(honey, [0, .98, 0], [1.84, .06, .89])
  model.box(wood, [0, 1.64, -.24], [1.87, 1.04, .12])
  model.box(0x1c5146, [0, 1.64, -.24], [1.74, .91, .132])
  model.box(honey, [0, 1.15, -.15], [1.87, .07, .18])
  model.box(chalk, [.44, 1.205, -.11], [.18, .035, .035])
  model.box(chalk, [-.4, 1.05, .12], [.47, .08, .37])
  model.box(red, [-.4, 1.1, .12], [.5, .026, .39])
  // A gear sketch and two lines of chalk on the miniature blackboard.
  model.add(new RingGeometry(.13, .21, 24), chalk, [-.38, 1.65, -.17])
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4
    model.box(chalk, [-.38 + .22 * Math.cos(angle), 1.65 + .22 * Math.sin(angle), -.17],
      [.09, .085, .008], [0, 0, angle])
  }
  model.box(chalk, [.37, 1.76, -.17], [.68, .035, .008])
  model.box(honey, [.27, 1.57, -.17], [.48, .035, .008])
  const desk = model.build('机械院讲台')
  const ring = new RingGeometry(1.13, 1.24, 64).rotateX(-Math.PI / 2)
  // A soft radial falloff without a light, postprocessing pass or extra texture.
  const glow = new RingGeometry(.95, 1.41, 64, 10).rotateX(-Math.PI / 2)
  const vertices = glow.getAttribute('position')
  const colors = new Float32BufferAttribute(new Float32Array(vertices.count * 4), 4)
  for (let i = 0; i < vertices.count; i++) {
    const radius = Math.hypot(vertices.getX(i), vertices.getZ(i))
    const fade = Math.max(0, 1 - Math.abs(radius - 1.18) / .23)
    colors.setXYZW(i, 1, 1, 1, Math.min(1, 2 * fade ** 3))
  }
  glow.setAttribute('color', colors)
  const crimson = new MeshBasicMaterial({ color: red, toneMapped: false })
  const gold = new MeshBasicMaterial({
    color: 0xffcf57, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false,
  })
  const texture = nameplate()
  const sign = new SpriteMaterial({ map: texture, depthWrite: false, toneMapped: false })
  return {
    desk, ring, glow, crimson, gold, sign, users: 0,
    dispose() {
      desk.geometry.dispose()
      desk.material.dispose()
      ring.dispose()
      glow.dispose()
      crimson.dispose()
      gold.dispose()
      sign.dispose()
      texture?.dispose()
    },
  }
}

let pool: ReturnType<typeof createAssets> | undefined

/** Add kiosk.group to the scene at the surveyed ground position. dt is in seconds. */
export class WorstClassKiosk {
  readonly group = new Group()
  private readonly assets = pool ??= createAssets()
  private readonly plaque = new Sprite(this.assets.sign)
  private readonly halo = new Mesh(this.assets.glow, this.assets.gold)
  private elapsed = 0
  private disposed = false

  constructor(position: Position, private readonly range = 3.5) {
    this.assets.users++
    this.group.name = TITLE
    this.group.position.set(...position)
    const ring = new Mesh(this.assets.ring, this.assets.crimson)
    ring.position.y = .026
    this.halo.position.y = .03
    this.plaque.scale.set(4.1, .56, 1)
    this.group.add(this.assets.desk.clone(), ring, this.halo, this.plaque)
    this.update(0)
  }

  isInRange([x, y, z]: Position) {
    if (this.disposed) return false
    const p = this.group.position
    return Math.abs(y - p.y) <= 2.5 && Math.hypot(x - p.x, z - p.z) <= this.range
  }

  update(dt: number) {
    if (this.disposed) return
    this.elapsed += dt
    this.plaque.position.y = 2.76 + .07 * Math.sin(this.elapsed * 2)
    this.halo.scale.setScalar(1.12 + .035 * Math.sin(this.elapsed * 3))
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.group.removeFromParent()
    this.group.clear()
    if (--this.assets.users === 0) {
      this.assets.dispose()
      pool = undefined
    }
  }
}
