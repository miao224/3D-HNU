import {
  ACESFilmicToneMapping, Color, PCFShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, WebGLRenderer,
} from 'three'
import type { IEventBus } from '../types/events'
import type { QualityTier } from '../types/world'
import { detectQuality, QUALITY_CONFIG } from './QualityConfig'

export type FrameUpdate = (dt: number) => void

/** Owns the renderer, camera, resize observer and single render loop. Modules own their assets. */
export class Engine {
  readonly scene = new Scene()
  // The riverside arch and the mountain are almost two kilometres apart.
  // Quality controls fog, mesh culling and shadows independently of the clip plane.
  readonly camera = new PerspectiveCamera(60, 1, 0.075, 2500)
  readonly renderer: WebGLRenderer
  private readonly observer = new ResizeObserver(() => this.resize())
  private tier: QualityTier
  private lastTime?: number
  private update?: FrameUpdate

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly bus: IEventBus,
    quality = detectQuality(),
  ) {
    this.tier = quality
    this.scene.background = new Color(0xd9efff)
    this.camera.position.set(0, 1.6, 4)
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: quality !== 'low',
      powerPreference: quality === 'low' ? 'low-power' : 'high-performance',
    })
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.shadowMap.type = PCFShadowMap
    this.setQuality(quality)
    this.observer.observe(canvas)
    window.addEventListener('resize', this.resize)
    document.addEventListener('visibilitychange', this.resetClock)
  }

  get quality(): QualityTier {
    return this.tier
  }

  setQuality(tier: QualityTier): void {
    this.tier = tier
    const config = QUALITY_CONFIG[tier]
    this.renderer.shadowMap.enabled = config.shadows
    this.resize()
    this.bus.emit('engine:quality', tier)
  }

  private readonly resize = (): void => {
    const width = Math.max(1, this.canvas.clientWidth)
    const height = Math.max(1, this.canvas.clientHeight)
    const pixelRatio = Math.min(window.devicePixelRatio || 1, QUALITY_CONFIG[this.tier].maxPixelRatio)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setDrawingBufferSize(width, height, pixelRatio)
    this.bus.emit('engine:resize', { width, height, pixelRatio })
  }

  private readonly resetClock = (): void => {
    this.lastTime = undefined
  }

  private readonly frame = (time: number): void => {
    if (document.hidden || !this.update) return
    // Discard long pauses and cap the simulation step at 50 ms.
    const dt = Math.max(0, Math.min((time - (this.lastTime ?? time)) / 1000, 0.05))
    this.lastTime = time
    this.update(dt)
    this.renderer.render(this.scene, this.camera)
  }

  start(update: FrameUpdate): void {
    this.update = update
    this.resetClock()
    this.renderer.setAnimationLoop(this.frame)
  }

  stop(): void {
    this.renderer.setAnimationLoop(null)
    this.update = undefined
    this.resetClock()
  }

  dispose(): void {
    this.stop()
    this.observer.disconnect()
    window.removeEventListener('resize', this.resize)
    document.removeEventListener('visibilitychange', this.resetClock)
    this.renderer.dispose()
  }
}
