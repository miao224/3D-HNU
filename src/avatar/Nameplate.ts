import { CanvasTexture, Group, Sprite, SpriteMaterial, SRGBColorSpace } from 'three'
import type { HideSeekRole } from '../types/gameplay'

export class Nameplate {
  readonly sprite: Sprite
  private texture?: CanvasTexture
  constructor(nickname: string, role?: HideSeekRole, isHost = false) {
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 96
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas 2D is unavailable')
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = 'rgba(22, 31, 57, 0.74)'
    context.beginPath()
    context.roundRect(8, 8, 496, 80, 24)
    context.fill()
    context.fillStyle = '#fffaf2'
    context.font = 'bold 34px system-ui, Microsoft YaHei, sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    const icon = isHost ? ' ♛' : role === 'seeker' ? ' ◇' : ''
    context.fillText(nickname + icon, canvas.width / 2, canvas.height / 2)
    this.texture = new CanvasTexture(canvas)
    this.texture.colorSpace = SRGBColorSpace
    this.sprite = new Sprite(new SpriteMaterial({ map: this.texture, transparent: true, depthWrite: false }))
    this.sprite.name = 'nameplate'
    this.sprite.scale.set(1.55, 0.29, 1)
    this.sprite.position.y = 2.2
    this.setVisible(role !== 'hider')
  }

  setVisible(value: boolean) { this.sprite.visible = value }
  dispose() {
    this.sprite.material.dispose()
    this.texture?.dispose()
    this.sprite.removeFromParent()
  }
}

export function attachNameplate(root: Group, nickname: string, role?: HideSeekRole, isHost = false) {
  const plate = new Nameplate(nickname, role, isHost)
  root.add(plate.sprite)
  root.userData.nameplate = plate
  return plate
}
