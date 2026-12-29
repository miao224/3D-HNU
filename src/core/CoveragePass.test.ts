import { expect, it, vi } from 'vitest'
import { PerspectiveCamera, Scene } from 'three'
import type { WebGLRenderer, WebGLRenderTarget } from 'three'
import { CoveragePass, sampleSize } from './CoveragePass'

it('keeps output resolution while respecting tier budgets and pressure', () => {
  expect(sampleSize(1280,720,'high',true)).toEqual([1920,1080])
  expect(sampleSize(1280,720,'medium',true)).toEqual([1536,864])
  expect(sampleSize(1280,720,'low',true)).toEqual([1280,720])
  expect(sampleSize(1280,720,'high',false)).toEqual([1280,720])
  expect(sampleSize(2560,1440,'high',true)).toEqual([2560,1440])
  const [w,h] = sampleSize(1420,884,'medium',true)
  expect(w*h).toBeLessThanOrEqual(1920*1080)
  expect(w).toBeGreaterThanOrEqual(1420)
})

function setup(reverse: boolean, aa = true, complete = true) {
  const gl = {
    FRAMEBUFFER_COMPLETE: 1, DEPTH_COMPONENT32F: 2,
    getInternalformatParameter: (_: number, format: number) => format === 2 && !reverse ? [] : [4],
    getParameter: () => 8192, getContextAttributes: () => ({ antialias: aa }),
    checkFramebufferStatus: () => Number(complete),
  }
  const r = {
    getContext: () => gl, capabilities: { reversedDepthBuffer: reverse, maxTextureSize: 8192 },
    domElement: { width: 1280, height: 720 },
    setRenderTarget: vi.fn<(target: WebGLRenderTarget | null) => void>(),
    render: vi.fn(), info: { autoReset: true },
  }
  const pass = new CoveragePass(r as unknown as WebGLRenderer)
  return { r, pass }
}

it('uses float depth only with reverse Z, releases boosted storage and restores the framebuffer', () => {
  for (const reverse of [true, false]) {
    const { r, pass } = setup(reverse)
    pass.resize('high', true)
    const target = r.setRenderTarget.mock.calls[0][0]!
    expect(target.samples).toBe(4)
    expect(!!target.depthTexture).toBe(reverse)
    expect(pass.boosted).toBe(true)
    const dispose = vi.spyOn(target,'dispose')
    pass.render(new Scene(),new PerspectiveCamera())
    expect(r.render).toHaveBeenCalledTimes(2)
    expect(r.setRenderTarget).toHaveBeenLastCalledWith(null)
    expect(r.info.autoReset).toBe(true)
    pass.resize('high',false)
    expect(dispose).toHaveBeenCalledOnce()
    expect(pass.boosted).toBe(false)
    pass.resize('low', true)
    pass.render(new Scene(), new PerspectiveCamera())
    expect(r.render).toHaveBeenCalledTimes(3)
    pass.dispose()
  }
})

it('keeps a single native-size sample for a cold low start, even after changing tiers', () => {
  const { r, pass } = setup(true, false)
  for (const tier of ['low', 'high', 'low'] as const) {
    pass.resize(tier,false)
    const t = r.setRenderTarget.mock.calls.at(-2)![0]!
    expect(t.samples).toBe(tier === 'low' ? 0 : 4)
    expect(t.width).toBe(1280)
  }
  pass.dispose()
})

it('falls back to the native draw after framebuffer failure', () => {
  const { r, pass } = setup(true, true, false)
  const warning = vi.spyOn(console,'warn').mockImplementation(() => {})
  try {
    pass.resize('medium',true)
    pass.render(new Scene(),new PerspectiveCamera())
    expect(r.setRenderTarget).toHaveBeenLastCalledWith(null)
    expect(r.render).toHaveBeenCalledOnce()
    expect(warning).toHaveBeenCalledOnce()
  } finally {
    warning.mockRestore()
    pass.dispose()
  }
})
