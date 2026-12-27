import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from './EventBus'
import { QUALITY_CONFIG } from './QualityConfig'

interface MockRendererState {
  loop: ((time: number) => void) | null
  setAnimationLoop: ReturnType<typeof vi.fn>
  setDrawingBufferSize: ReturnType<typeof vi.fn>
  render: ReturnType<typeof vi.fn>
  compileAsync: ReturnType<typeof vi.fn>
  compile: ReturnType<typeof vi.fn>
  dispose: ReturnType<typeof vi.fn>
  shadowMap: { enabled: boolean; type: number; needsUpdate: boolean }
  toneMapping: number
  outputColorSpace: string
}

const rendererState: MockRendererState = {
  loop: null,
  setAnimationLoop: vi.fn((cb: ((time: number) => void) | null) => {
    rendererState.loop = cb
  }),
  setDrawingBufferSize: vi.fn(),
  render: vi.fn(),
  compileAsync: vi.fn(async () => {}),
  compile: vi.fn(),
  dispose: vi.fn(),
  shadowMap: { enabled: false, type: 0, needsUpdate: false },
  toneMapping: 0,
  outputColorSpace: '',
}

vi.mock('three', async importOriginal => {
  const actual = await importOriginal<typeof import('three')>()
  class MockWebGLRenderer {
    shadowMap = rendererState.shadowMap
    toneMapping = 0
    outputColorSpace = ''
    setAnimationLoop = rendererState.setAnimationLoop
    setDrawingBufferSize = rendererState.setDrawingBufferSize
    render = rendererState.render
    compileAsync = rendererState.compileAsync
    compile = rendererState.compile
    dispose = rendererState.dispose
    constructor() {
      rendererState.toneMapping = 0
      rendererState.outputColorSpace = ''
    }
  }
  return { ...actual, WebGLRenderer: MockWebGLRenderer }
})

class FakeEventTarget {
  clientWidth = 1280
  clientHeight = 720
  private listeners = new Map<string, Set<EventListener>>()
  addEventListener(type: string, listener: EventListener) {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }
  removeEventListener(type: string, listener: EventListener) {
    this.listeners.get(type)?.delete(listener)
  }
  dispatch(type: string, event: Record<string, unknown> = {}) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event as unknown as Event)
    }
  }
}

function setupBrowser(devicePixelRatio = 2) {
  const canvas = new FakeEventTarget()
  const win = Object.assign(new FakeEventTarget(), {
    devicePixelRatio,
    matchMedia: () => ({ matches: false }),
  })
  const doc = Object.assign(new FakeEventTarget(), { hidden: false })
  class MockResizeObserver {
    observe = vi.fn()
    disconnect = vi.fn()
  }
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 })
  vi.stubGlobal('ResizeObserver', MockResizeObserver)
  return { canvas, win, doc }
}

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  rendererState.loop = null
  rendererState.shadowMap.enabled = false
  rendererState.shadowMap.needsUpdate = false
})

describe('QUALITY_CONFIG VRAM & DPR safety caps', () => {
  it('enforces safe DPR and shadow map caps for low, medium and high tiers', () => {
    expect(QUALITY_CONFIG.low).toMatchObject({ maxPixelRatio: 1.0, shadowMapSize: 512, shadows: false })
    expect(QUALITY_CONFIG.medium).toMatchObject({ maxPixelRatio: 1.3, shadowMapSize: 1024, shadows: true })
    expect(QUALITY_CONFIG.high).toMatchObject({ maxPixelRatio: 1.75, shadowMapSize: 2048, shadows: true })
  })
})

describe('Engine WebGL context recovery & stability', () => {
  it('prewarms shaders asynchronously and reports raw frame percentiles without a one-frame DPR downgrade', async () => {
    const { Engine } = await import('./Engine')
    const { canvas } = setupBrowser(2)
    const bus = new EventBus()
    const dprs: number[] = []
    bus.on('engine:resize', ({ pixelRatio }) => dprs.push(pixelRatio))
    const engine = new Engine(canvas as unknown as HTMLCanvasElement, bus, 'high')
    await engine.prewarmScene()
    expect(rendererState.compileAsync).toHaveBeenCalledTimes(2)
    expect(rendererState.compileAsync.mock.calls[0]).toEqual([engine.scene, engine.camera, engine.scene])
    const [effects, camera, target] = rendererState.compileAsync.mock.calls[1]
    expect(effects.name).toBe('__v5-prewarm-effects')
    expect(effects.parent).toBeNull()
    expect(camera).toBe(engine.camera)
    expect(target).toBe(engine.scene)
    expect(rendererState.compile).not.toHaveBeenCalled()
    engine.start(() => {})
    for (const t of [0, 16, 32, 48, 168, 184, 200]) rendererState.loop!(t)
    expect(engine.getFrameTelemetry()).toMatchObject({ samples: 6, p50: 16, p95: 120, p99: 120, max: 120, burstCount: 1 })
    expect(dprs.at(-1)).toBe(1.75)
    engine.dispose()
  })

  it('stops prewarming between batches if WebGL is lost', async () => {
    const { Engine } = await import('./Engine')
    const { canvas } = setupBrowser()
    const engine = new Engine(canvas as unknown as HTMLCanvasElement, new EventBus(), 'medium')
    const warming = engine.prewarmScene()
    canvas.dispatch('webglcontextlost', { preventDefault() {} })
    await warming
    expect(rendererState.compileAsync).toHaveBeenCalledOnce()
    expect(rendererState.compile).not.toHaveBeenCalled()
    engine.dispose()
  })

  it('caps total pixels on large canvases and preserves aspect and normal DPR on resize', async () => {
    const { Engine } = await import('./Engine')
    const { canvas, win } = setupBrowser(3)
    canvas.clientWidth = 3840
    canvas.clientHeight = 2160
    const engine = new Engine(canvas as unknown as HTMLCanvasElement, new EventBus(), 'high')
    for (const tier of ['low', 'medium', 'high'] as const) {
      engine.setQuality(tier)
      const [width, height, dpr] = rendererState.setDrawingBufferSize.mock.calls.at(-1)!
      expect(width * height * dpr ** 2).toBeCloseTo(QUALITY_CONFIG[tier].maxPixels)
      expect(engine.camera.aspect).toBeCloseTo(16 / 9)
    }
    canvas.clientWidth = 800
    canvas.clientHeight = 450
    win.dispatch('resize')
    expect(rendererState.setDrawingBufferSize).toHaveBeenLastCalledWith(800, 450, 1.75)
    engine.dispose()
  })

  it('falls back to synchronous compile when async compilation is rejected', async () => {
    const { Engine } = await import('./Engine')
    const { canvas } = setupBrowser()
    const engine = new Engine(canvas as unknown as HTMLCanvasElement, new EventBus(), 'medium')
    rendererState.compileAsync.mockRejectedValueOnce(new Error('unavailable'))
    await expect(engine.prewarmScene()).resolves.toBeUndefined()
    expect(rendererState.compile).toHaveBeenCalledOnce()
    engine.dispose()
  })

  it('handles webglcontextlost and webglcontextrestored cleanly', async () => {
    const { Engine } = await import('./Engine')
    const { canvas } = setupBrowser(2)
    const bus = new EventBus()
    const errors: Array<{ source: string; message: string }> = []
    const toasts: Array<{ level: string; text: string }> = []
    bus.on('app:error', e => errors.push(e))
    bus.on('ui:toast', t => toasts.push(t))

    const engine = new Engine(canvas as unknown as HTMLCanvasElement, bus, 'high')
    const update = vi.fn()
    engine.start(update)
    expect(rendererState.loop).toBeTypeOf('function')

    // Simulate context loss
    const preventDefault = vi.fn()
    canvas.dispatch('webglcontextlost', { preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(engine.isContextLost).toBe(true)
    expect(rendererState.loop).toBeNull()
    expect(errors).toEqual([{ source: 'webgl', message: '图形上下文暂时中断，正在自动恢复画面…' }])

    // Simulate context restore
    const qualityEvents: string[] = []
    bus.on('engine:quality', q => qualityEvents.push(q))
    canvas.dispatch('webglcontextrestored', {})
    expect(engine.isContextLost).toBe(false)
    expect(rendererState.loop).toBeTypeOf('function')
    expect(qualityEvents).toEqual(['high'])
    expect(toasts).toContainEqual(expect.objectContaining({ level: 'success', text: '画面已恢复' }))

    // Loop runs normally after restore
    rendererState.loop!(1000)
    rendererState.loop!(1016)
    expect(update).toHaveBeenCalledTimes(2)
    expect(rendererState.render).toHaveBeenCalledTimes(2)
    expect(update).toHaveBeenNthCalledWith(1, 0)
    rendererState.loop!(5016)
    expect(update).toHaveBeenLastCalledWith(.05)
    engine.dispose()
  })

  it('isolates runtime errors in the frame callback without killing the render loop', async () => {
    const { Engine } = await import('./Engine')
    const { canvas } = setupBrowser(1.5)
    const bus = new EventBus()
    const errors: Array<{ source: string; message: string }> = []
    bus.on('app:error', e => errors.push(e))
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const engine = new Engine(canvas as unknown as HTMLCanvasElement, bus, 'medium')
    let shouldThrow = true
    const update = vi.fn(() => {
      if (shouldThrow) throw new Error('transient-boom')
    })
    engine.start(update)

    // Two consecutive identical errors should only log/emit once and keep the loop alive
    rendererState.loop!(100)
    rendererState.loop!(116)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toEqual({ source: 'engine', message: 'transient-boom' })
    expect(consoleSpy).toHaveBeenCalledOnce()
    expect(rendererState.loop).toBeTypeOf('function')

    // Subsequent clean frame recovers normally
    shouldThrow = false
    rendererState.loop!(132)
    expect(rendererState.render).toHaveBeenCalledOnce()

    consoleSpy.mockRestore()
    engine.dispose()
  })

  it('smoothly steps down DPR on high tier under sustained >80ms frame pressure', async () => {
    const { Engine } = await import('./Engine')
    const { canvas } = setupBrowser(2)
    const bus = new EventBus()
    const dprs: number[] = []
    bus.on('engine:resize', ({ pixelRatio }) => dprs.push(pixelRatio))

    const engine = new Engine(canvas as unknown as HTMLCanvasElement, bus, 'high')
    expect(dprs.at(-1)).toBe(1.75)

    engine.start(() => {})
    let t = 0
    rendererState.loop!(t)
    // Sustain 100ms frames for >5 seconds (51 frames = 5100ms)
    for (let i = 0; i < 52; i++) {
      t += 100
      rendererState.loop!(t)
    }
    expect(dprs.at(-1)).toBe(1.5)
    canvas.dispatch('webglcontextlost', { preventDefault() {} })
    canvas.dispatch('webglcontextrestored')
    expect(dprs.at(-1)).toBe(1.5)

    // More sustained pressure bottoms out at 1, then fast frames restore detail.
    for (let i = 0; i < 156; i++) {
      t += 100
      rendererState.loop!(t)
    }
    expect(dprs.at(-1)).toBe(1.0)
    for (let i = 0; i < 630; i++) rendererState.loop!(t += 16)
    expect(dprs.at(-1)).toBe(1.25)

    // Manual quality reset restores configured DPR cap
    engine.setQuality('high')
    expect(dprs.at(-1)).toBe(1.75)
    engine.dispose()
  })
})
