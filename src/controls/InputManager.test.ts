import { PerspectiveCamera } from 'three'
import { describe, expect, it } from 'vitest'
import { EventBus } from '../core/EventBus'
import { InputManager } from './InputManager'

class FakeTarget {
  clientWidth = 800
  clientHeight = 600
  private listeners = new Map<string, EventListener[]>()
  addEventListener(type: string, listener: EventListener) {
    const list = this.listeners.get(type) ?? []
    list.push(listener); this.listeners.set(type, list)
  }
  removeEventListener(type: string, listener: EventListener) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter(item => item !== listener))
  }
  dispatch(type: string, event: Record<string, unknown> = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event as unknown as Event)
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON() {} } }
  setPointerCapture() {}
  hasPointerCapture() { return false }
  releasePointerCapture() {}
  requestPointerLock() {}
}
function setupDom() {
  const canvas = new FakeTarget()
  const win = new FakeTarget()
  const globalValue = globalThis as unknown as Record<string, unknown>
  globalValue.window = Object.assign(win, {
    matchMedia: () => ({ matches: false }),
  })
  globalValue.document = {
    pointerLockElement: null,
    addEventListener() {}, removeEventListener() {}, querySelector: () => null,
    exitPointerLock() {},
  }
  try { Object.defineProperty(globalThis, 'navigator', { value: { maxTouchPoints: 2 }, configurable: true }) } catch { /* Node may expose an immutable navigator. */ }
  return { canvas, win }
}

describe('dual-platform input', () => {
  it('normalizes keyboard movement, consumes jump and suppresses focused text input', () => {
    const { canvas, win } = setupDom()
    const bus = new EventBus()
    const input = new InputManager(bus)
    input.init(canvas as unknown as HTMLCanvasElement, new PerspectiveCamera(), { raycast: () => null } as never)
    input.setEnabled(true)
    win.dispatch('controls:touch-ui', { detail: true })
    win.dispatch('keydown', { code: 'KeyW', preventDefault() {}, target: null })
    win.dispatch('keydown', { code: 'KeyD', preventDefault() {}, target: null })
    const diagonal = input.sample(1 / 60)
    expect(Math.hypot(diagonal.forward, diagonal.right)).toBeCloseTo(1)
    win.dispatch('keydown', { code: 'Space', preventDefault() {}, target: null })
    expect(input.sample(1 / 60).jump).toBe(true)
    win.dispatch('keyup', { code: 'KeyW' }); win.dispatch('keyup', { code: 'KeyD' })
    win.dispatch('keydown', { code: 'KeyW', preventDefault() {}, target: { tagName: 'INPUT' } })
    expect(input.sample(1 / 60).forward).toBe(0)
    input.dispose()
  })

  it('keeps left joystick and right look pointer IDs independent', () => {
    const { canvas, win } = setupDom()
    const input = new InputManager(new EventBus())
    input.init(canvas as unknown as HTMLCanvasElement, new PerspectiveCamera(), { raycast: () => null } as never)
    input.setEnabled(true)
    win.dispatch('controls:touch-ui', { detail: true })
    canvas.dispatch('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 100, clientY: 500, target: null })
    canvas.dispatch('pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 700, clientY: 300, target: null })
    canvas.dispatch('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 100, clientY: 400 })
    canvas.dispatch('pointermove', { pointerType: 'touch', pointerId: 2, clientX: 740, clientY: 300 })
    const frame = input.sample(1 / 60)
    expect(frame.forward).toBeGreaterThan(0)
    expect(frame.yaw).not.toBe(0)
    input.dispose()
  })
})
