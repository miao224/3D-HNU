import { CanvasTexture, Group, Sprite, SpriteMaterial, SRGBColorSpace } from 'three'
import type { NameplateStyle, peerVisibility } from '../core/PlayerVisibility'
import type { HideSeekRole } from '../types/gameplay'

const colors: Record<NameplateStyle, string> = {
  campus: '#162139c7', combat: '#172942dd', hider: '#086859e3',
  seeker: '#ad203ee8', downed: '#d41140f5', ghost: '#52448bcf',
}
const badge: Record<NameplateStyle, string> = {
  campus: '', combat: '', hider: '🌿 ', seeker: '🔍 ', downed: '🆘 ', ghost: '👻 ',
}

const CANVAS_WIDTH = 768
const CANVAS_HEIGHT = 112
const MAX_POOLED_CANVASES = 8
const canvasPoolByDoc = new WeakMap<object, HTMLCanvasElement[]>()

function acquireCanvas(): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; ownerDoc: object } {
  const ownerDoc = document as unknown as object
  const pool = canvasPoolByDoc.get(ownerDoc)
  const reused = pool?.pop()
  const canvas = reused ?? document.createElement('canvas')
  canvas.width = CANVAS_WIDTH
  canvas.height = CANVAS_HEIGHT
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is unavailable')
  return { canvas, context, ownerDoc }
}

function releaseCanvas(ownerDoc: object, canvas: HTMLCanvasElement, context: CanvasRenderingContext2D): void {
  context.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
  let pool = canvasPoolByDoc.get(ownerDoc)
  if (!pool) {
    pool = []
    canvasPoolByDoc.set(ownerDoc, pool)
  }
  if (pool.length < MAX_POOLED_CANVASES) {
    pool.push(canvas)
  } else {
    canvas.width = 0
    canvas.height = 0
  }
}

export class Nameplate {
  readonly sprite: Sprite
  private texture?: CanvasTexture
  private readonly canvas: HTMLCanvasElement
  private readonly context: CanvasRenderingContext2D
  private readonly ownerDoc: object
  private previous = ''
  private disposed = false

  constructor(nickname: string, role?: HideSeekRole, isHost = false) {
    const { canvas, context, ownerDoc } = acquireCanvas()
    this.canvas = canvas
    this.context = context
    this.ownerDoc = ownerDoc
    this.sprite = new Sprite(new SpriteMaterial({
      transparent: true, depthWrite: false, depthTest: true,
    }))
    this.sprite.name = 'nameplate'
    this.sprite.scale.set(2.4, .35, 1)
    this.sprite.position.y = 2.2
    this.draw(nickname, role === 'hider' || role === 'seeker' ? role : 'campus', isHost)
    this.setVisible(role !== 'hider')
  }

  private draw(nickname: string, style: NameplateStyle, host: boolean, hp = 100, seconds = 0) {
    if (this.disposed) return
    const suffix = style === 'downed' ? ' (' + Math.ceil(seconds) + 's)'
      : style === 'combat' ? ' · ' + Math.ceil(hp) + ' HP' : ''
    const text = (host && style === 'campus' ? '👑 ' : badge[style]) + nickname + suffix
    const key = style + '/' + text
    if (key === this.previous) return
    this.previous = key
    const ctx = this.context
    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
    ctx.font = 'bold 48px system-ui, "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const width = Math.min(754, (ctx.measureText?.(text)?.width ?? text.length * 48) + 66)
    ctx.fillStyle = colors[style]
    ctx.beginPath()
    ctx.roundRect((CANVAS_WIDTH - width) / 2, 10, width, 92, 38)
    ctx.fill()
    ctx.fillStyle = '#fffdf6'
    ctx.fillText(text, 384, 56, 692)
    const previousTexture = this.texture
    const nextTexture = new CanvasTexture(this.canvas)
    nextTexture.colorSpace = SRGBColorSpace
    nextTexture.needsUpdate = true
    this.texture = nextTexture
    this.sprite.material.map = nextTexture
    this.sprite.material.needsUpdate = true
    previousTexture?.dispose()
  }

  update(nickname: string, isHost: boolean, visibility: ReturnType<typeof peerVisibility>) {
    if (this.disposed) return
    const { nameplate, style, depthTest, opacity, hp, downedTimeLeft } = visibility
    this.sprite.visible = nameplate
    this.sprite.material.depthTest = depthTest
    this.sprite.material.opacity = opacity
    this.sprite.renderOrder = depthTest ? 0 : 100
    this.sprite.position.y = style === 'downed' ? 1.25 : 2.2
    if (nameplate) this.draw(nickname, style, isHost, hp, downedTimeLeft)
  }

  setVisible(value: boolean) { this.sprite.visible = value }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    const parent = this.sprite.parent
    if (parent?.userData.nameplate === this) delete parent.userData.nameplate
    this.sprite.removeFromParent()
    this.sprite.material.map = null
    this.sprite.material.dispose()
    this.texture?.dispose()
    this.texture = undefined
    releaseCanvas(this.ownerDoc, this.canvas, this.context)
  }
}

export function attachNameplate(root: Group, nickname: string, role?: HideSeekRole, isHost = false) {
  const plate = new Nameplate(nickname, role, isHost)
  root.add(plate.sprite)
  root.userData.nameplate = plate
  return plate
}
