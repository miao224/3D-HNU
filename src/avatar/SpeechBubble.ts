import { CanvasTexture, Group, type PerspectiveCamera, Sprite, SpriteMaterial, SRGBColorSpace, Vector3 } from 'three'
import type { SpeechBubbleData } from '../types/avatar'

const WIDTH = 768
const HEIGHT = 224
const LINE_LIMIT = 14
const FONT = 'bold 48px system-ui, Microsoft YaHei, "Noto Sans CJK SC", sans-serif'

function wrap(text: string): string[] {
  const lines: string[] = []
  let line = ''
  let width = 0
  for (const char of text) {
    const advance = /[\x00-\x7f]/.test(char) ? .58 : 1
    if (char === '\n' || width + advance > LINE_LIMIT) {
      if (line) lines.push(line)
      if (lines.length === 3) {
        lines[2] = Array.from(lines[2]).slice(0, -1).join('') + '…'
        break
      }
      line = ''
      width = 0
      if (char === '\n') continue
    }
    line += char
    width += advance
  }
  if (line && lines.length < 3) lines.push(line)
  return lines.length ? lines : ['']
}

function palette(channel: SpeechBubbleData['channel']) {
  if (channel === 'sos') return { fill: 'rgba(255,249,249,.97)', stroke: '#d72d55', text: '#9f1239' }
  if (channel === 'ghost') return { fill: 'rgba(211,242,255,.76)', stroke: '#9ba8ff', text: '#353b7b' }
  return { fill: 'rgba(255,250,241,.97)', stroke: '#d72d55', text: '#3b2134' }
}

export class SpeechBubble {
  readonly sprite: Sprite
  readonly id: string
  private readonly view = new Vector3()
  private readonly texture: CanvasTexture
  private readonly canvas: HTMLCanvasElement
  private readonly birth = performance.now()
  private readonly expiresAt: number
  readonly channel: SpeechBubbleData['channel']
  private disposed = false

  constructor(data: SpeechBubbleData) {
    this.id = data.id
    this.channel = data.channel
    this.expiresAt = data.expiresAt > 0 ? data.expiresAt : Date.now() + 5500
    this.canvas = document.createElement('canvas')
    const lines = wrap(data.text)
    const longest = Math.max(...lines.map(line => Array.from(line).length))
    this.canvas.width = Math.min(WIDTH, Math.max(316, longest * 48 + 94))
    this.canvas.height = HEIGHT
    this.texture = new CanvasTexture(this.canvas)
    this.texture.colorSpace = SRGBColorSpace
    this.sprite = new Sprite(new SpriteMaterial({ map: this.texture, transparent: true, depthWrite: false }))
    this.sprite.name = 'speech-bubble'
    this.sprite.position.y = 2.21
    this.draw(lines)
    this.sprite.scale.setScalar(.001)
  }

  private draw(lines: string[]) {
    const ctx = this.canvas.getContext('2d')
    if (!ctx) return
    const width = this.canvas.width
    const style = palette(this.channel)
    ctx.clearRect(0, 0, width, HEIGHT)
    ctx.fillStyle = style.fill
    ctx.strokeStyle = style.stroke
    ctx.lineWidth = 10
    ctx.beginPath()
    ctx.roundRect(18, 16, width - 36, HEIGHT - 57, 30)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(width / 2 - 22, HEIGHT - 44)
    ctx.lineTo(width / 2, HEIGHT - 10)
    ctx.lineTo(width / 2 + 22, HEIGHT - 44)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = style.text
    ctx.font = FONT
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const step = 49
    const start = HEIGHT / 2 - (lines.length - 1) * step / 2 - 13
    lines.forEach((line, index) => ctx.fillText(line, width / 2, start + index * step, width - 74))
    this.texture.needsUpdate = true
  }

  update(now = Date.now(), _dt = 1 / 60): boolean {
    if (this.disposed) return false
    const age = performance.now() - this.birth
    const pop = Math.min(1, Math.max(.005, age / 170))
    const fade = this.expiresAt - now
    if (fade <= 0) {
      this.dispose()
      return false
    }
    this.sprite.visible = true
    const scale = 2.2 * (1 - Math.pow(1 - pop, 3)) / WIDTH
    this.sprite.scale.set(this.canvas.width * scale, HEIGHT * scale, 1)
    this.sprite.material.opacity = Math.min(1, fade < 360 ? fade / 360 : 1) *
      (this.channel === 'sos' ? .86 + Math.sin(now * .018) * .14 : 1)
    return true
  }

  fitLocal(camera: PerspectiveCamera) {
    // Keep the tail close to the player's head with a portrait camera and an
    // over-the-shoulder view. Three projects sprite scale in view-space units.
    camera.updateWorldMatrix(true, false)
    this.sprite.getWorldPosition(this.view).applyMatrix4(camera.matrixWorldInverse)
    const half = -this.view.z / camera.projectionMatrix.elements[0]
    if (half <= 0) return
    const scale = this.sprite.scale
    scale.multiplyScalar(Math.min(1, 1.9 * half / scale.x))
    const left = (this.view.x + .95 * half) / scale.x
    const right = (.95 * half - this.view.x) / scale.x
    this.sprite.center.x = Math.max(1 - right, Math.min(.5, left))
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    const root = this.sprite.parent
    if (root?.userData.speechBubble === this) delete root.userData.speechBubble
    this.sprite.visible = false
    this.sprite.removeFromParent()
    this.sprite.material.map = null
    this.sprite.material.dispose()
    this.texture.dispose()
    this.canvas.width = 0
    this.canvas.height = 0
  }
}

export function showSpeechBubble(root: Group, data: SpeechBubbleData): SpeechBubble {
  const previous = root.userData.speechBubble as SpeechBubble | undefined
  previous?.dispose()
  const bubble = new SpeechBubble(data)
  if (root.userData.remote) bubble.sprite.position.y = 2.74
  root.add(bubble.sprite)
  root.userData.speechBubble = bubble
  return bubble
}
