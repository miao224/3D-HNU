import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from 'three'
import type { IEventBus, Unsubscribe } from '../types/events'
import type { GameplayContext } from '../types/gameplay'
import { disposeTree, TAU } from './geometry'

const tips = [
  '准备出发！瞄准可疑道具，点击发射九发霰弹',
  '霰弹落空后，需要等待 1.2 秒',
  '靠近到 16 米以内，避开墙壁和遮挡',
  '听声辨位，哨声会暴露躲藏者的方向',
  '留意长椅、花盆和停在路边的自行车',
]

/** A camera-facing curtain also works when the camera is not in the scene. */
export class Blindfold {
  private readonly curtain = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({
    color: 0x172e49, toneMapped: false, fog: false, depthTest: false, depthWrite: false, transparent: true,
  }))
  private canvas?: HTMLCanvasElement
  private readonly off: Unsubscribe
  private lastSeconds = -1
  private lastAspect = 0
  private enabled = true
  private sending = false
  private relock = false

  constructor(private readonly ctx: GameplayContext, private readonly bus: IEventBus) {
    this.curtain.name = 'seeker-blindfold'
    this.curtain.frustumCulled = false
    this.curtain.renderOrder = 1e6
    this.off = bus.on('controls:enabled', value => {
      if (this.sending) return
      this.enabled = value
      this.relock = value && !!this.curtain.parent
    })
    if (typeof document !== 'undefined' && typeof CanvasRenderingContext2D !== 'undefined') {
      this.canvas = document.createElement('canvas')
      const map = new CanvasTexture(this.canvas)
      map.colorSpace = SRGBColorSpace
      this.curtain.material.map = map
      this.curtain.material.color.set(0xffffff)
    }
  }

  private lock(enabled: boolean): void {
    this.sending = true
    try { this.bus.emit('controls:enabled', enabled) }
    finally { this.sending = false }
  }

  show(time: number): void {
    const { camera, scene } = this.ctx
    if (!this.curtain.parent || this.relock) {
      this.relock = false
      scene.add(this.curtain)
      this.lock(false)
    }
    const distance = camera.near * 2
    const height = 2.01 * distance * Math.tan(camera.getEffectiveFOV() * Math.PI / 360)
    this.curtain.quaternion.copy(camera.quaternion)
    this.curtain.position.copy(camera.position)
    this.curtain.translateZ(-distance)
    this.curtain.scale.set(height * camera.aspect, height, 1)
    const seconds = Math.ceil(time)
    if (this.canvas && (seconds !== this.lastSeconds || camera.aspect !== this.lastAspect)) {
      this.lastSeconds = seconds
      this.lastAspect = camera.aspect
      this.paint(this.canvas, seconds, camera.aspect)
    }
  }

  private paint(canvas: HTMLCanvasElement, seconds: number, aspect: number): void {
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = canvas.width = Math.round(Math.min(1600, 900 * aspect))
    const h = canvas.height = Math.round(w / aspect)
    const wash = ctx.createLinearGradient(0, 0, w, h)
    wash.addColorStop(0, '#13263f')
    wash.addColorStop(1, '#224765')
    ctx.fillStyle = wash
    ctx.fillRect(0, 0, w, h)
    ctx.translate(w * .5, h * .5)
    const scale = Math.min(w, h) / 800
    ctx.scale(scale, scale)
    ctx.fillStyle = '#3b657b'
    for (let i = 0; i < 80; i++) {
      const angle = i * 2.4
      const distance = 245 + i * 7
      ctx.fillRect(Math.cos(angle) * distance, Math.sin(angle) * distance, 4, 4)
    }
    ctx.lineWidth = 9
    ctx.lineCap = 'round'
    for (const [progress, color] of [[1, '#3d5b70'], [seconds / 30, '#72f1db']] as const) {
      ctx.strokeStyle = color
      ctx.beginPath()
      ctx.arc(0, -8, 115, -Math.PI / 2, TAU * progress - Math.PI / 2)
      ctx.stroke()
    }
    ctx.fillStyle = '#ffeed3'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = 'bold 116px system-ui'
    ctx.fillText(String(seconds).padStart(2, '0'), 0, -13)
    ctx.font = 'bold 38px system-ui'
    ctx.fillText('搜寻者 · 等待出发', 0, -194)
    ctx.font = '26px system-ui'
    ctx.fillStyle = '#c0eae9'
    ctx.fillText(tips[Math.max(0, Math.ceil(seconds / 6) - 1)] ?? tips[0], 0, 179)
    this.curtain.material.map!.needsUpdate = true
  }

  hide(): void {
    if (!this.curtain.parent) return
    this.curtain.removeFromParent()
    if (this.enabled) this.lock(true)
  }

  dispose(): void {
    this.hide()
    this.off()
    disposeTree(this.curtain)
  }
}
