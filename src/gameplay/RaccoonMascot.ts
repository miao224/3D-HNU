import { CanvasTexture, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three'
import { buildRaccoon, animateRaccoon } from '../avatar/Raccoon'
import type { AvatarPresetId } from '../types/avatar'

export const RACCOON_MASCOT_POSITION = Object.freeze(new Vector3(38, 0, 72))

function nameplate(): Mesh {
  if (typeof document === 'undefined') {
    const sprite = new Mesh(new PlaneGeometry(1.6, .3), new MeshBasicMaterial({ transparent: true }))
    sprite.name = 'zakou-mascot-nameplate'
    sprite.position.y = 1.95
    return sprite
  }
  const canvas = document.createElement('canvas')
  canvas.width = 512; canvas.height = 96
  const context = canvas.getContext('2d')!
  context.fillStyle = 'rgba(28,23,20,.9)'; context.roundRect(4, 4, 504, 88, 18); context.fill()
  context.font = 'bold 34px sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillStyle = '#fff4df'
  context.fillText('🦝 杂口小浣熊', 256, 48)
  const sprite = new Mesh(new PlaneGeometry(1.6, .3), new MeshBasicMaterial({ map: new CanvasTexture(canvas), transparent: true }))
  sprite.name = 'zakou-mascot-nameplate'; sprite.position.y = 1.95
  return sprite
}

/** Playground-side interactive mascot. Kept outside Dongfanghong Square by design. */
export class RaccoonMascot {
  readonly root = new Group()
  readonly position = RACCOON_MASCOT_POSITION.clone()
  private readonly avatar = buildRaccoon()
  private bubbleUntil = 0
  private hop = 0
  lastBubble = ''

  constructor() {
    this.root.name = 'zakou-raccoon-mascot'
    this.root.position.copy(this.position)
    this.root.add(this.avatar, nameplate())
    this.root.userData.interactionRadius = 4
  }

  canInteract(playerPosition: Vector3): boolean { return playerPosition.distanceTo(this.root.position) <= 4 }

  interact(playerPreset: AvatarPresetId, hasMiejianguoHood: boolean, sound?: { playZakouShout?: (at?: [number, number, number]) => void }): string | null {
    if (hasMiejianguoHood) this.lastBubble = '「灭建国来了？！杂口！！！」'
    else if (playerPreset === 'raccoon') this.lastBubble = '「好兄弟！一起杂口！！！」'
    else this.lastBubble = '「杂口！！！」'
    this.bubbleUntil = performance.now() + 3500
    this.hop = 1
    sound?.playZakouShout?.(this.root.position.toArray())
    this.root.userData.speechBubble = this.lastBubble
    return this.lastBubble
  }

  update(dt: number, playerPosition?: Vector3): void {
    animateRaccoon(this.avatar, dt, 0, this.hop > 0 ? 'zakou' : 'none')
    if (playerPosition) this.root.rotation.y = Math.atan2(playerPosition.x - this.root.position.x, playerPosition.z - this.root.position.z)
    if (this.hop > 0) { this.hop = Math.max(0, this.hop - dt * 2.8); this.avatar.rotation.x = Math.sin(this.hop * Math.PI) * -.9 }
    if (this.bubbleUntil && performance.now() > this.bubbleUntil) { this.bubbleUntil = 0; this.root.userData.speechBubble = undefined }
  }

  dispose(): void {
    this.root.traverse(item => {
      const mesh = item as Mesh
      if (mesh.geometry) mesh.geometry.dispose()
      const material = mesh.material as MeshBasicMaterial | undefined
      if (material) { material.map?.dispose(); material.dispose() }
    })
    this.root.clear()
  }
}
