import { SpeechBubble } from '../avatar/SpeechBubble'
import { CanvasTexture, CylinderGeometry, Group, Mesh, MeshBasicMaterial, Sprite, SpriteMaterial, SRGBColorSpace, Vector3 } from 'three'
import { buildRaccoon, animateRaccoon } from '../avatar/Raccoon'
import type { AvatarPresetId } from '../types/avatar'

export const RACCOON_MASCOT_POSITION = Object.freeze(new Vector3(146, -3.531, -50))

function nameplate() {
  if (typeof document === 'undefined') {
    return new Sprite(new SpriteMaterial())
  }
  const canvas = document.createElement('canvas')
  canvas.width = 512; canvas.height = 96
  const context = canvas.getContext('2d')!
  context.fillStyle = 'rgba(28,23,20,.9)'; context.roundRect(4, 4, 504, 88, 18); context.fill()
  context.font = 'bold 34px sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillStyle = '#fff4df'
  context.fillText('🦝 杂口小浣熊', 256, 48)
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  const sprite = new Sprite(new SpriteMaterial({map,depthWrite:false,toneMapped:false}))
  sprite.scale.set(1.64,.308,1)
  sprite.name = 'zakou-mascot-nameplate'
  return sprite
}

/** Playground-side interactive mascot. Kept outside Dongfanghong Square by design. */
export class RaccoonMascot {
  readonly root = new Group()
  readonly position = RACCOON_MASCOT_POSITION.clone()
  private readonly avatar = buildRaccoon()
  private bubble?: SpeechBubble
  private bubbleUntil = 0
  private hop = 0
  lastBubble = ''

  constructor(ground = RACCOON_MASCOT_POSITION.y) {
    this.position.y = ground
    this.root.name = 'zakou-raccoon-mascot'
    this.root.position.copy(this.position)
    const mat = new Mesh(new CylinderGeometry(.74,.78,.032,32),new MeshBasicMaterial({color:0xb91c3c}))
    mat.position.y = .016
    this.avatar.position.y = .032
    const label = nameplate()
    label.position.y = 2.19
    this.root.add(this.avatar, label, mat)
    this.root.userData.interactionRadius = 4
  }

  canInteract(playerPosition: Vector3): boolean { return playerPosition.distanceTo(this.root.position) <= 4 }

  interact(playerPreset: AvatarPresetId, hasMiejianguoHood: boolean, sound?: { playZakouShout?: (at?: [number, number, number]) => void }): string | null {
    if (hasMiejianguoHood) this.lastBubble = '「灭建国来了？！杂口！！！」'
    else if (playerPreset === 'raccoon') this.lastBubble = '「好兄弟！一起杂口！！！」'
    else this.lastBubble = '「杂口！！！」'
    this.bubbleUntil = performance.now() + 3500
    if (!this.hop) this.hop = 1
    if (typeof document !== 'undefined') {
      this.bubble?.dispose()
      this.bubble = new SpeechBubble({id:'mascot',text:this.lastBubble,channel:'all',expiresAt:Date.now()+3500})
      this.bubble.sprite.position.y = 2.77
      this.root.add(this.bubble.sprite)
    }
    sound?.playZakouShout?.(this.root.position.toArray())
    this.root.userData.speechBubble = this.lastBubble
    return this.lastBubble
  }

  update(dt: number, playerPosition?: Vector3): void {
    if (!Number.isFinite(dt) || dt < 0) return
    dt = Math.min(dt,.05)
    this.root.visible = !playerPosition || playerPosition.distanceToSquared(this.position) < 65 ** 2
    if (!this.root.visible) return
    if (this.bubble && !this.bubble.update()) this.bubble = undefined
    animateRaccoon(this.avatar, dt, 0, this.hop > 0 ? 'zakou' : 'none')
    if (playerPosition) {
      const dx = this.position.x-playerPosition.x, dz = this.position.z-playerPosition.z
      if (dx*dx+dz*dz > .25) {
        const delta = Math.atan2(dx,dz)-this.root.rotation.y
        const turn = Math.atan2(Math.sin(delta),Math.cos(delta))*(1-Math.exp(-7*dt))
        this.root.rotation.y += Math.max(-4*dt,Math.min(4*dt,turn))
      }
    }
    if (this.hop > 0) { this.hop = Math.max(0, this.hop - dt * 2.8); this.avatar.position.y = .032 + Math.sin(this.hop * Math.PI) * .19 }
    if (this.bubbleUntil && performance.now() > this.bubbleUntil) { this.bubbleUntil = 0; this.root.userData.speechBubble = undefined }
  }

  dispose(): void {
    this.root.removeFromParent()
    this.bubble?.dispose()
    this.root.traverse(item => {
      const mesh = item as Mesh
      if (item instanceof Mesh) mesh.geometry.dispose()
      const material = mesh.material as MeshBasicMaterial | undefined
      if (material) { material.map?.dispose(); material.dispose() }
    })
    this.root.clear()
  }
}
