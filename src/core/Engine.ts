import {
  ACESFilmicToneMapping, BoxGeometry, Color, DoubleSide, Group, InstancedMesh, Mesh,
  FrontSide, MeshBasicMaterial, MeshLambertMaterial, OctahedronGeometry, PCFShadowMap, PerspectiveCamera,
  Scene, SRGBColorSpace, WebGLRenderer,
} from 'three'
import type { IEventBus } from '../types/events'
import type { QualityTier } from '../types/world'
import { CoveragePass } from './CoveragePass'
import { detectQuality, QUALITY_CONFIG } from './QualityConfig'

export type FrameUpdate = (dt: number) => void

export interface FrameTelemetry {
  samples: number
  p50: number
  p95: number
  p99: number
  max: number
  burstCount: number
}

const FRAME_PRESSURE_MS = 80
const FRAME_PRESSURE_MAX_SAMPLE_MS = 2000
const FRAME_PRESSURE_HOLD_MS = 5000
const FRAME_RECOVERY_HOLD_MS = 10000
const ADAPTIVE_DPR_STEP = 0.25
const ADAPTIVE_DPR_FLOOR = 1.0
const PREWARM_TIMEOUT_MS = 3000

/** Owns the renderer, camera, resize observer and single render loop. Modules own their assets. */
export class Engine {
  readonly scene = new Scene()
  // The riverside arch and the mountain are almost two kilometres apart.
  // Quality controls fog, mesh culling and shadows independently of the clip plane.
  readonly camera = new PerspectiveCamera(60, 1, 0.075, 2500)
  readonly renderer: WebGLRenderer
  private coverage?: CoveragePass
  private readonly observer = new ResizeObserver(() => this.resize())
  private tier: QualityTier
  private lastTime?: number
  private update?: FrameUpdate
  private running = false
  private contextLost = false
  private disposed = false
  private adaptiveMaxPixelRatio?: number
  private pressureMs = 0
  private recoveryMs = 0
  private lastFrameError?: string
  private readonly frameSamples: number[] = []
  private frameBurstCount = 0
  private prewarmCancel?: () => void
  private lastResize?: { width: number; height: number; pixelRatio: number }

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
      reversedDepthBuffer: true,
      powerPreference: quality === 'low' ? 'low-power' : 'high-performance',
    })
    this.applyRendererConfig()
    this.setQuality(quality)
    this.observer.observe(canvas)
    canvas.addEventListener('webglcontextlost', this.onContextLost, false)
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false)
    window.addEventListener('resize', this.resize)
    document.addEventListener('visibilitychange', this.resetClock)
  }

  get quality(): QualityTier {
    return this.tier
  }

  get isContextLost(): boolean {
    return this.contextLost
  }

  getFrameTelemetry(): FrameTelemetry {
    const sorted = [...this.frameSamples].sort((a, b) => a - b)
    const percentile = (fraction: number) => sorted.length
      ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)]
      : 0
    return {
      samples: sorted.length,
      p50: percentile(.5), p95: percentile(.95), p99: percentile(.99),
      max: sorted.at(-1) ?? 0, burstCount: this.frameBurstCount,
    }
  }

  /** Compile every material/program reachable from the real scene before the
   * loading overlay is removed. WebGLRenderer.compileAsync is unavailable on
   * some Three.js revisions and contexts, so fall back without failing boot. */
  async prewarmScene(scene: Scene = this.scene, camera: PerspectiveCamera = this.camera): Promise<void> {
    if (this.disposed || this.contextLost) return
    const renderer = this.renderer as WebGLRenderer & {
      compileAsync?: (scene: Scene | Group, camera: PerspectiveCamera, target?: Scene) => Promise<void>
    }
    let cancelled = false
    const cancel = () => { cancelled = true }
    this.prewarmCancel = cancel
    // ExplosionVfx creates these bounded primitive/material variants lazily on
    // the first blast. Compile them separately against the same lights and
    // fog after the main scene is ready, without attaching them to the scene.
    const warm = new Group()
    warm.name = '__v5-prewarm-effects'
    warm.frustumCulled = false
    const geometries = [new OctahedronGeometry(1), new BoxGeometry(1, 1, 1)]
    const materials = [
      new MeshBasicMaterial({ color: 0xffbc46, transparent: true, opacity: .8, toneMapped: false, depthWrite: false, side: DoubleSide, forceSinglePass: true }),
      new MeshLambertMaterial({ color: 0xb48c69, vertexColors: true }),
      new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .46, toneMapped: false, depthWrite: false, side: DoubleSide, forceSinglePass: true }),
      new MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: .89, toneMapped: false, depthWrite: false, side: FrontSide, forceSinglePass: true }),
      new MeshLambertMaterial({ color: 0xb48c69 }),
    ]
    const basic = new Mesh(geometries[0], materials[0]); basic.frustumCulled = false
    const rubble = new Mesh(geometries[1], materials[1]); rubble.frustumCulled = false
    rubble.receiveShadow = true
    const sparks = new InstancedMesh(geometries[0], materials[2], 2); sparks.frustumCulled = false
    const smoke = new InstancedMesh(geometries[0], materials[3], 2); smoke.frustumCulled = false
    const debris = new InstancedMesh(geometries[1], materials[4], 2); debris.frustumCulled = false; debris.receiveShadow = true
    sparks.setColorAt(0, new Color(0xff8c35)); sparks.setColorAt(1, new Color(0xffffad))
    smoke.setColorAt(0, new Color(0xd7baaa)); smoke.setColorAt(1, new Color(0x84788a))
    debris.setColorAt(0, new Color(0xb48c69)); debris.setColorAt(1, new Color(0x5f5660))
    warm.add(basic, rubble, sparks, smoke, debris)
    try {
      for (const batch of [scene, warm]) {
        if (this.disposed || this.contextLost || cancelled) break
        try {
          if (typeof renderer.compileAsync === 'function') {
            const compile = renderer.compileAsync(batch, camera, scene)
            // compileAsync may never settle after context loss on Three 0.188.
            // Keep the underlying promise observed while allowing teardown.
            let timer: ReturnType<typeof globalThis.setTimeout> | undefined
            let onCancel: (() => void) | undefined
            const previous: (() => void) | undefined = this.prewarmCancel
            const cancellation = new Promise<void>(resolve => {
              timer = globalThis.setTimeout(() => {
                cancelled = true
                resolve()
              }, PREWARM_TIMEOUT_MS)
              onCancel = () => {
                cancelled = true
                globalThis.clearTimeout(timer)
                resolve()
              }
              this.prewarmCancel = onCancel
            })
            try {
              await Promise.race([compile, cancellation])
            } finally {
              if (timer !== undefined) globalThis.clearTimeout(timer)
              if (this.prewarmCancel === onCancel) this.prewarmCancel = previous
            }
          }
          else renderer.compile(batch, camera, scene)
        } catch (error) {
          if (this.disposed || this.contextLost || cancelled) break
          try { renderer.compile(batch, camera, scene) } catch { /* allow lazy compilation */ }
          if (error instanceof Error && !this.lastFrameError) this.lastFrameError = error.message
        }
      }
    } finally {
      if (this.prewarmCancel === cancel) this.prewarmCancel = undefined
      for (const mesh of [sparks, smoke, debris]) mesh.dispose()
      for (const geometry of geometries) geometry.dispose()
      for (const material of materials) material.dispose()
    }
  }

  private applyRendererConfig(): void {
    this.coverage?.dispose()
    this.coverage = this.renderer.capabilities?.maxSamples ? new CoveragePass(this.renderer) : undefined
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.shadowMap.type = PCFShadowMap
  }

  setQuality(tier: QualityTier): void {
    if (tier !== this.tier) this.lastResize = undefined
    this.tier = tier
    this.adaptiveMaxPixelRatio = undefined
    this.applyQuality()
  }

  private applyQuality(): void {
    this.pressureMs = this.recoveryMs = 0
    const config = QUALITY_CONFIG[this.tier]
    this.renderer.shadowMap.enabled = config.shadows
    this.renderer.shadowMap.needsUpdate = config.shadows
    this.resize()
    this.bus.emit('engine:quality', this.tier)
  }

  private effectivePixelRatio(): number {
    const cap = this.adaptiveMaxPixelRatio !== undefined
      ? Math.min(this.basePixelRatio(), this.adaptiveMaxPixelRatio)
      : this.basePixelRatio()
    // DPR alone does not bound the color, depth and MSAA buffers on large displays.
    const area = Math.max(1, this.canvas.clientWidth) * Math.max(1, this.canvas.clientHeight)
    return Math.min(cap, Math.sqrt(QUALITY_CONFIG[this.tier].maxPixels / area))
  }

  private basePixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, QUALITY_CONFIG[this.tier].maxPixelRatio)
  }

  private adaptiveFloor(): number {
    const area = Math.max(1, this.canvas.clientWidth) * Math.max(1, this.canvas.clientHeight)
    const lowBudget = Math.sqrt(QUALITY_CONFIG.low.maxPixels / area)
    return Math.max(.5, Math.min(ADAPTIVE_DPR_FLOOR, this.basePixelRatio(), lowBudget))
  }

  private readonly resize = (): void => {
    if (this.disposed) return
    const width = Math.max(1, this.canvas.clientWidth)
    const height = Math.max(1, this.canvas.clientHeight)
    const pixelRatio = this.effectivePixelRatio()
    const previous = this.lastResize
    if (previous && previous.width === width && previous.height === height && Math.abs(previous.pixelRatio - pixelRatio) < 1e-6) {
      this.coverage?.resize(this.tier, this.adaptiveMaxPixelRatio === undefined)
      return
    }
    this.lastResize = { width, height, pixelRatio }
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setDrawingBufferSize(width, height, pixelRatio)
    this.coverage?.resize(this.tier, this.adaptiveMaxPixelRatio === undefined)
    this.bus.emit('engine:resize', { width, height, pixelRatio })
  }

  private readonly resetClock = (): void => {
    this.lastTime = undefined
    this.pressureMs = this.recoveryMs = 0
  }

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault()
    if (this.disposed || this.contextLost) return
    this.contextLost = true
    this.lastResize = undefined
    this.prewarmCancel?.()
    this.renderer.setAnimationLoop(null)
    this.resetClock()
    this.bus.emit('app:error', {
      source: 'webgl',
      message: '图形上下文暂时中断，正在自动恢复画面…',
    })
  }

  private readonly onContextRestored = (): void => {
    if (this.disposed) return
    this.contextLost = false
    this.lastResize = undefined
    this.applyRendererConfig()
    this.applyQuality()
    this.resetClock()
    if (this.running && this.update) {
      this.renderer.setAnimationLoop(this.frame)
    }
    this.bus.emit('ui:toast', {
      level: 'success',
      text: '画面已恢复',
      durationMs: 2600,
    })
  }

  private checkFramePressure(rawMs: number): void {
    // Keep near geometry intact and restore crisp edges after a temporary
    // burst of expensive frames. Ignore pauses, hidden tabs and slow resumes.
    if (this.adaptiveMaxPixelRatio !== undefined && rawMs > 0 && rawMs <= 20) {
      this.recoveryMs += rawMs
      if (this.recoveryMs >= FRAME_RECOVERY_HOLD_MS) {
        this.recoveryMs = 0
        const area = this.canvas.clientWidth * this.canvas.clientHeight
        const ceiling = area > 0
          ? Math.min(this.basePixelRatio(), Math.sqrt(QUALITY_CONFIG[this.tier].maxPixels / area))
          : this.basePixelRatio()
        const next = Math.min(ceiling, this.adaptiveMaxPixelRatio + ADAPTIVE_DPR_STEP)
        this.adaptiveMaxPixelRatio = next < ceiling ? next : undefined
        this.resize()
      }
    } else this.recoveryMs = 0
    if (this.tier === 'low' || rawMs <= FRAME_PRESSURE_MS || rawMs >= FRAME_PRESSURE_MAX_SAMPLE_MS) {
      this.pressureMs = 0
      return
    }
    this.pressureMs += rawMs
    if (this.pressureMs < FRAME_PRESSURE_HOLD_MS) return
    this.pressureMs = 0
    const current = this.effectivePixelRatio()
    // Shed the extra samples first. This also protects DPR 1 devices
    // where the existing pixel-ratio floor would otherwise prevent relief.
    if (this.coverage?.boosted) {
      this.adaptiveMaxPixelRatio = current
      this.coverage.resize(this.tier, false)
      return
    }
    const floor = Math.max(ADAPTIVE_DPR_FLOOR * .5, this.adaptiveFloor())
    if (current <= floor) return
    this.adaptiveMaxPixelRatio = Math.max(
      floor,
      Math.round((current - ADAPTIVE_DPR_STEP) * 100) / 100,
    )
    this.resize()
  }

  private readonly frame = (time: number): void => {
    if (this.disposed || this.contextLost || document.hidden || !this.update) return
    const rawMs = this.lastTime === undefined ? 0 : Math.max(0, time - this.lastTime)
    if (this.lastTime !== undefined && rawMs > 0 && rawMs < FRAME_PRESSURE_MAX_SAMPLE_MS) {
      this.frameSamples.push(rawMs)
      if (rawMs > 33) this.frameBurstCount++
      if (this.frameSamples.length > 600) {
        const removed = this.frameSamples.shift()!
        if (removed > 33) this.frameBurstCount--
      }
    }
    // Discard long pauses and cap the simulation step at 50 ms.
    const dt = Math.min(rawMs / 1000, 0.05)
    this.lastTime = time
    this.checkFramePressure(rawMs)
    try {
      this.update(dt)
      this.renderOnce()
      this.lastFrameError = undefined
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (this.lastFrameError !== message) {
        this.lastFrameError = message
        console.error('[Engine] Isolated frame error:', error)
        this.bus.emit('app:error', { source: 'engine', message })
      }
    }
  }

  renderOnce() {
    if (this.coverage) this.coverage.render(this.scene, this.camera)
    else this.renderer.render(this.scene, this.camera)
  }

  start(update: FrameUpdate): void {
    if (this.disposed) return
    this.update = update
    this.running = true
    this.resetClock()
    if (!this.contextLost) {
      this.renderer.setAnimationLoop(this.frame)
    }
  }

  stop(): void {
    this.running = false
    this.renderer.setAnimationLoop(null)
    this.update = undefined
    this.resetClock()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.prewarmCancel?.()
    this.prewarmCancel = undefined
    this.stop()
    this.observer.disconnect()
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false)
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false)
    window.removeEventListener('resize', this.resize)
    document.removeEventListener('visibilitychange', this.resetClock)
    this.coverage?.dispose()
    this.renderer.dispose()
    this.frameSamples.length = 0
  }
}
