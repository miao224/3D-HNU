import { CanvasTexture, Group, Sprite, SpriteMaterial, SRGBColorSpace } from 'three'
import type { SpeechBubbleData } from '../types/avatar'

const WIDTH = 768
const HEIGHT = 224
const LINE_LIMIT = 22
const FONT = 'bold 34px system-ui, Microsoft YaHei, "Noto Sans CJK SC", sans-serif'

function wrap(text: string): string[] {
  const lines: string[] = []
  let line = ''
  for (const char of Array.from(text)) {
    if (char === '\n' || (line.length >= LINE_LIMIT && /[\u4e00-\u9fff]/.test(char))) {
      if (line) lines.push(line)
      line = char === '\n' ? '' : char
      if (lines.length === 3) break
    } else line += char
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
  private readonly texture: CanvasTexture
  private readonly canvas: HTMLCanvasElement
  private readonly birth = performance.now()
  private expiresAt: number
  private readonly channel: SpeechBubbleData['channel']

  constructor(data: SpeechBubbleData) {
    this.id = data.id
    this.channel = data.channel
    this.expiresAt = data.expiresAt > 0 ? data.expiresAt : Date.now() + 5500
    this.canvas = document.createElement('canvas')
    this.canvas.width = WIDTH
    this.canvas.height = HEIGHT
    this.texture = new CanvasTexture(this.canvas)
    this.texture.colorSpace = SRGBColorSpace
    this.sprite = new Sprite(new SpriteMaterial({ map: this.texture, transparent: true, depthWrite: false }))
    this.sprite.name = 'speech-bubble'
    this.sprite.scale.set(1.86, .54, 1)
    this.sprite.position.y = 2.7
    this.draw(data.text)
    this.sprite.scale.setScalar(.001)
  }

  private draw(text: string) {
    const ctx = this.canvas.getContext('2d')
    if (!ctx) return
    const style = palette(this.channel)
    ctx.clearRect(0, 0, WIDTH, HEIGHT)
    ctx.fillStyle = style.fill
    ctx.strokeStyle = style.stroke
    ctx.lineWidth = 10
    ctx.beginPath()
    ctx.roundRect(18, 16, WIDTH - 36, HEIGHT - 57, 30)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(WIDTH / 2 - 22, HEIGHT - 44)
    ctx.lineTo(WIDTH / 2, HEIGHT - 10)
    ctx.lineTo(WIDTH / 2 + 22, HEIGHT - 44)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = style.text
    ctx.font = FONT
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const lines = wrap(text)
    const step = 42
    const start = HEIGHT / 2 - (lines.length - 1) * step / 2 - 13
    lines.forEach((line, index) => ctx.fillText(line, WIDTH / 2, start + index * step))
    this.texture.needsUpdate = true
  }

  update(now = Date.now(), dt = 1 / 60): boolean {
    const age = performance.now() - this.birth
    const pop = Math.min(1, age / 170)
    const fade = this.expiresAt - now
    if (fade <= 0) {
      this.sprite.visible = false
      return false
    }
    this.sprite.visible = true
    this.sprite.scale.set(1.86 * (1 - Math.pow(1 - pop, 3)), .54 * (1 - Math.pow(1 - pop, 3)), 1)
    this.sprite.material.opacity = Math.min(1, fade < 360 ? fade / 360 : 1) *
      (this.channel === 'sos' ? .86 + Math.sin(now * .018) * .14 : 1)
    return true
  }

  dispose() {
    this.sprite.removeFromParent()
    this.sprite.material.dispose()
    this.texture.dispose()
  }
}

export function showSpeechBubble(root: Group, data: SpeechBubbleData): SpeechBubble {
  const previous = root.userData.speechBubble as SpeechBubble | undefined
  previous?.dispose()
  const bubble = new SpeechBubble(data)
  root.add(bubble.sprite)
  root.userData.speechBubble = bubble
  return bubble
}
