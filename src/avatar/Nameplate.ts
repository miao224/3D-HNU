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

export class Nameplate {
  readonly sprite: Sprite
  private readonly texture: CanvasTexture
  private readonly context: CanvasRenderingContext2D
  private previous = ''

  constructor(nickname: string, role?: HideSeekRole, isHost = false) {
    const canvas = document.createElement('canvas')
    canvas.width = 768
    canvas.height = 112
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas 2D is unavailable')
    this.context = context
    this.texture = new CanvasTexture(canvas)
    this.texture.colorSpace = SRGBColorSpace
    this.sprite = new Sprite(new SpriteMaterial({
      map: this.texture, transparent: true, depthWrite: false, depthTest: true,
    }))
    this.sprite.name = 'nameplate'
    this.sprite.scale.set(2.4, .35, 1)
    this.sprite.position.y = 2.2
    this.draw(nickname, role === 'hider' || role === 'seeker' ? role : 'campus', isHost)
    this.setVisible(role !== 'hider')
  }

  private draw(nickname: string, style: NameplateStyle, host: boolean, hp = 100, seconds = 0) {
    const suffix = style === 'downed' ? ' (' + Math.ceil(seconds) + 's)'
      : style === 'combat' ? ' · ' + Math.ceil(hp) + ' HP' : ''
    const text = (host && style === 'campus' ? '👑 ' : badge[style]) + nickname + suffix
    const key = style + '/' + text
    if (key === this.previous) return
    this.previous = key
    const ctx = this.context
    ctx.clearRect(0, 0, 768, 112)
    ctx.font = 'bold 48px system-ui, "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const width = Math.min(754, (ctx.measureText?.(text)?.width ?? text.length * 48) + 66)
    ctx.fillStyle = colors[style]
    ctx.beginPath()
    ctx.roundRect((768 - width) / 2, 10, width, 92, 38)
    ctx.fill()
    ctx.fillStyle = '#fffdf6'
    ctx.fillText(text, 384, 56, 692)
    this.texture.needsUpdate = true
  }

  update(nickname: string, isHost: boolean, visibility: ReturnType<typeof peerVisibility>) {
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
    this.sprite.removeFromParent()
    this.sprite.material.dispose()
    this.texture.dispose()
  }
}

export function attachNameplate(root: Group, nickname: string, role?: HideSeekRole, isHost = false) {
  const plate = new Nameplate(nickname, role, isHost)
  root.add(plate.sprite)
  root.userData.nameplate = plate
  return plate
}
