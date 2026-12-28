import { PerspectiveCamera } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { CameraRig } from '../avatar/CameraRig'
import { InputManager } from './InputManager'

class FakeTarget {
  clientWidth = 800
  clientHeight = 600
  private listeners = new Map<string, EventListener[]>()
  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions) {
    options?.signal?.addEventListener('abort', () => this.removeEventListener(type, listener), { once: true })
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
  requestPointerLock = vi.fn<() => Promise<void> | void>()
}
function setupDom() {
  const canvas = new FakeTarget()
  const win = new FakeTarget()
  const doc = Object.assign(new FakeTarget(), {
    pointerLockElement: null as FakeTarget | null,
    activeElement: null as { tagName: string } | null,
    querySelector: vi.fn<() => unknown>(() => null),
    exitPointerLock: vi.fn(() => lock(false)),
  })
  const lock = (value: boolean) => {
    doc.pointerLockElement = value ? canvas : null
    doc.dispatch('pointerlockchange')
  }
  vi.stubGlobal('window', Object.assign(win, { matchMedia: () => ({ matches: false }) }))
  vi.stubGlobal('document', doc)
  vi.stubGlobal('navigator', { maxTouchPoints: 2 })
  return { canvas, win, doc, lock }
}

afterEach(() => vi.unstubAllGlobals())

function setupControls() {
  const { canvas, win, doc, lock } = setupDom()
  const bus = new EventBus()
  const input = new InputManager(bus)
  const physics = { raycast: vi.fn(() => null), raycastWithFilter: vi.fn(() => null) }
  input.init(canvas as unknown as HTMLCanvasElement, new PerspectiveCamera(), physics as never)
  input.setEnabled(true)
  const sample = () => input.sample(1 / 60)
  const down = (code: string, extras = {}) => win.dispatch('keydown', { code, preventDefault() {}, ...extras })
  const up = (code: string) => win.dispatch('keyup', { code })
  const mouse = (button: number) => canvas.dispatch('pointerdown', { pointerType: 'mouse', target: canvas, button })
  const touch = (control: string, pointerId: number) => win.dispatch('pointerdown', {
    pointerType: 'touch', button: 0, pointerId, target: { closest: () => ({ dataset: { control } }) },
  })
  return { canvas, win, doc, lock, bus, input, physics, sample, down, up, mouse, touch }
}

describe('dual-platform input', () => {
  it('maps C to a single raccoon emote and clears held movement when suspended', () => {
    const {bus,input,down,sample} = setupControls()
    const emote = vi.fn()
    bus.on('avatar:emote',emote)
    down('KeyW')
    down('KeyC')
    down('KeyC',{repeat:true})
    input.setEnabled(false)
    input.setEnabled(true)
    expect(emote).toHaveBeenCalledExactlyOnceWith('zakou')
    expect(sample().forward).toBe(0)
    input.dispose()
  })

  it('normalizes direct and live sensitivity changes, including while paused, and unsubscribes', () => {
    const { input, bus } = setupControls()
    expect(input.getLookSensitivity()).toBe(1)
    input.setEnabled(false)
    for (const [raw, expected] of [[-1, .2], [0, .2], [.224, .2], [1.025, 1.05], [2.876, 2.9],
      [3.5, 3], [NaN, 1], [Infinity, 1], [-Infinity, 1]]) {
      input.setLookSensitivity(raw)
      expect(input.getLookSensitivity()).toBe(expected)
    }
    bus.emit('controls:sensitivity', { value: 1.83 })
    expect(input.getLookSensitivity()).toBe(1.85)
    input.dispose()
    bus.emit('controls:sensitivity', { value: 3 })
    expect(input.getLookSensitivity()).toBe(1.85)
  })

  it.each([.2, 1, 1.75, 3])('scales raw mouse and right-touch once at %s× without changing scripted angles or zoom', value => {
    const { input, doc, lock, bus, canvas, sample } = setupControls()
    const look = vi.fn()
    bus.on('controls:look', look)
    const zoom = vi.spyOn(CameraRig.prototype, 'zoom')
    try {
      lock(true)
      bus.emit('controls:sensitivity', { value })
      input.setLook(.75, -.25)
      expect(sample()).toMatchObject({ yaw: .75, pitch: -.25 })
      doc.dispatch('mousemove', { movementX: 25, movementY: -10 })
      expect(look).toHaveBeenCalledOnce()
      expect(look.mock.calls[0][0].yawDelta).toBeCloseTo(-25 * .0024 * value, 12)
      expect(look.mock.calls[0][0].pitchDelta).toBeCloseTo(10 * .0024 * value, 12)
      expect(sample().yaw).toBeCloseTo(.75 - 25 * .0024 * value, 12)
      expect(sample().pitch).toBeCloseTo(-.25 + 10 * .0024 * value, 12)

      const touch = { pointerType: 'touch', pointerId: 7 }
      canvas.dispatch('pointerdown', { ...touch, clientX: 600, clientY: 200 })
      canvas.dispatch('pointermove', { ...touch, clientX: 590, clientY: 205 })
      expect(look).toHaveBeenCalledTimes(2)
      expect(look.mock.calls[1][0].yawDelta).toBeCloseTo(10 * .004 * value, 12)
      expect(look.mock.calls[1][0].pitchDelta).toBeCloseTo(-5 * .004 * value, 12)
      expect(sample().yaw).toBeCloseTo(.75 + (-25 * .0024 + 10 * .004) * value, 12)
      expect(sample().pitch).toBeCloseTo(-.25 + (10 * .0024 - 5 * .004) * value, 12)
      input.setLook(1.125, .25)
      bus.emit('controls:look', { yawDelta: .125, pitchDelta: -.5 })
      expect(sample()).toMatchObject({ yaw: 1.25, pitch: -.25 })
      canvas.dispatch('wheel', { deltaY: 100 })
      expect(zoom).toHaveBeenCalledExactlyOnceWith(.4)
    } finally {
      zoom.mockRestore()
      input.dispose()
    }
  })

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

describe('desktop pointer lock', () => {
  it('uses relative mouse movement exclusively while locked and never fires on capture or HUD clicks', () => {
    const { doc, canvas, win, input, bus, mouse, sample, lock } = setupControls()
    const primary = vi.fn(), secondary = vi.fn(), changed = vi.fn()
    bus.on('controls:primary', primary)
    bus.on('controls:secondary', secondary)
    bus.on('controls:pointer-lock', changed)
    const move = () => doc.dispatch('mousemove', { buttons: 0, movementX: 160, movementY: -30 })
    move()
    mouse(2)
    canvas.dispatch('pointermove', { pointerType: 'mouse', buttons: 2, movementX: 300, movementY: 40 })
    move()
    expect(sample()).toMatchObject({ pointerLocked: false, yaw: 0, pitch: 0 })
    mouse(0)
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(1)
    expect(primary).not.toHaveBeenCalled()
    expect(secondary).not.toHaveBeenCalled()
    lock(true)
    expect(changed).toHaveBeenCalledWith(true)
    move()
    const active = sample()
    expect(active.pointerLocked).toBe(true)
    expect(active.yaw).toBeCloseTo(-.384)
    expect(active.pitch).toBeCloseTo(.072)
    mouse(0)
    mouse(2)
    expect(sample().aimingThrow).toBe(true)
    win.dispatch('pointerup', { pointerType: 'mouse', button: 2 })
    expect(sample().aimingThrow).toBe(false)
    const preventDefault = vi.fn()
    canvas.dispatch('contextmenu', { preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    lock(false)
    expect(changed).toHaveBeenLastCalledWith(false)
    win.dispatch('pointerdown', { pointerType: 'mouse', button: 0, target: { closest: () => ({ dataset: { control: 'primary' } }) } })
    move()
    expect(sample().yaw).toBe(active.yaw)
    expect(primary).toHaveBeenCalledOnce()
    expect(secondary).toHaveBeenCalledOnce()
    input.dispose()
  })

  it('retries Escape and click after native unlock, errors, deferred requests or rejected promises', async () => {
    const { input, lock, down, canvas, doc, sample, mouse } = setupControls()
    input.setPointerLockEnabled(true)
    expect(canvas.requestPointerLock).toHaveBeenCalledOnce()
    lock(true)
    down('Escape')
    expect(doc.exitPointerLock).toHaveBeenCalledOnce()
    expect(sample().pointerLocked).toBe(false)
    down('Escape')
    doc.dispatch('pointerlockerror')
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(2)
    canvas.requestPointerLock.mockRejectedValueOnce(new Error('cooldown'))
    mouse(0)
    await Promise.resolve()
    down('Escape')
    mouse(0)
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(5)
    lock(true)
    expect(sample().pointerLocked).toBe(true)
    input.dispose()
    expect(doc.pointerLockElement).toBeNull()
    mouse(0)
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(5)
  })

  it('suppresses capture over dialog, editable or chat focus, even when a prior request finishes late', () => {
    const { input, lock, down, canvas, doc, mouse, sample } = setupControls()
    doc.querySelector.mockReturnValue({})
    mouse(0)
    down('Escape')
    input.setPointerLockEnabled(true)
    doc.querySelector.mockReturnValue(null)
    doc.activeElement = { tagName: 'TEXTAREA' }
    mouse(0)
    down('Escape')
    expect(canvas.requestPointerLock).not.toHaveBeenCalled()
    doc.activeElement = null
    mouse(0)
    input.setChatTyping(true)
    lock(true)
    expect(sample().pointerLocked).toBe(false)
    expect(doc.exitPointerLock).toHaveBeenCalledOnce()
    down('Escape')
    expect(canvas.requestPointerLock).toHaveBeenCalledOnce()
    input.dispose()
  })

  it('casts with exclusions and never falls back to an unfiltered camera hit on a miss', () => {
    const { input, physics } = setupControls()
    input.updateCamera({
      position: [0, 0, 0], pitch: 0, yaw: 0, emote: 'none', speed: 0, grounded: true, morphedPropId: null,
    }, 1 / 60)
    expect(physics.raycastWithFilter).toHaveBeenCalledTimes(5)
    expect(physics.raycastWithFilter).toHaveBeenCalledWith(expect.any(Array), expect.any(Array),
      expect.any(Number), ['debris', 'trigger', 'ghost'])
    expect(physics.raycast).not.toHaveBeenCalled()
    input.dispose()
  })
})

describe('V2 input frame', () => {
  it('routes a single free-roam F press to sports, keeping menus, ghosts and demolition SOS separate', () => {
    const { input, bus, down, doc, sample } = setupControls()
    const sports = vi.fn()
    bus.on('sports:interact', sports)
    bus.emit('gameplay:state', { mode: 'free-roam' } as never)
    down('KeyF')
    down('KeyF', { repeat: true })
    expect(sports).toHaveBeenCalledOnce()
    doc.querySelector.mockReturnValue({})
    down('KeyF')
    doc.querySelector.mockReturnValue(null)
    bus.emit('avatar:life-state', { peerId: 'local', state: 'ghost' })
    down('KeyF')
    expect(sample().sosPressed).toBe(false)
    bus.emit('gameplay:state', { mode: 'demolition', localLifeState: 'downed' } as never)
    down('KeyF')
    expect(sample().sosPressed).toBe(true)
    expect(sports).toHaveBeenCalledOnce()
    input.dispose()
  })

  it('holds E and each flight key but consumes F and jump once per non-repeat press', () => {
    const { input, bus, down, up, sample } = setupControls()
    const primary = vi.fn(), interact = vi.fn(), emote = vi.fn()
    bus.on('controls:primary', primary)
    bus.on('controls:interact', interact)
    bus.on('avatar:emote', emote)
    down('KeyE')
    down('KeyF')
    down('Space')
    expect(sample()).toMatchObject({ interactHold: true, sosPressed: true, jump: true, flyUp: 1 })
    down('KeyF', { repeat: true })
    down('KeyE', { repeat: true })
    expect(sample()).toMatchObject({ interactHold: true, sosPressed: false, jump: false, flyUp: 1 })
    up('KeyE')
    up('Space')
    expect(interact).toHaveBeenCalledOnce()
    expect(primary).not.toHaveBeenCalled()
    expect(sample()).toMatchObject({ interactHold: false, flyUp: 0 })
    bus.emit('avatar:life-state', { peerId: 'local', state: 'ghost' })
    for (const code of ['ControlLeft', 'ControlRight', 'KeyC']) {
      down(code, { ctrlKey: code !== 'KeyC' })
      expect(sample().flyUp).toBe(-1)
      up(code)
      expect(sample().flyUp).toBe(0)
    }
    expect(emote).not.toHaveBeenCalled()
    input.dispose()
  })

  it('opens chat exactly once and releases movement and lock even on synchronous UI deactivation', () => {
    const { input, bus, lock, down, doc, sample } = setupControls()
    const open = vi.fn(() => { input.setEnabled(false); input.setChatTyping(true) })
    bus.on('chat:open-input', open)
    down('KeyT', { target: { tagName: 'INPUT' } })
    down('KeyT', { target: { tagName: 'TEXTAREA' } })
    down('KeyT', { isComposing: true })
    expect(open).not.toHaveBeenCalled()
    lock(true)
    down('KeyW')
    down('KeyT')
    expect(open).toHaveBeenCalledOnce()
    expect(doc.exitPointerLock).toHaveBeenCalledOnce()
    expect(sample()).toMatchObject({ pointerLocked: false, chatPressed: true, forward: 0 })
    input.setEnabled(true)
    down('KeyT')
    down('KeyF')
    bus.emit('controls:look', { yawDelta: 1, pitchDelta: 1 })
    input.setChatTyping(false)
    expect(sample()).toMatchObject({ chatPressed: false, sosPressed: false, forward: 0, yaw: 0, pitch: 0 })
    expect(open).toHaveBeenCalledOnce()
    input.dispose()
  })

  it('holds independent mobile actions and releases fingers on cancel, capture loss, focus loss and disable', () => {
    const { input, touch, sample, win, bus } = setupControls()
    const open = vi.fn()
    bus.on('chat:open-input', open)
    touch('ascend', 1)
    touch('revive', 2)
    touch('sos', 3)
    touch('aim', 4)
    expect(sample()).toMatchObject({ flyUp: 1, interactHold: true, sosPressed: true, aimingThrow: true })
    expect(sample()).toMatchObject({ flyUp: 1, interactHold: true, sosPressed: false })
    touch('descend', 5)
    expect(sample().flyUp).toBe(0)
    win.dispatch('pointercancel', { pointerId: 1 })
    win.dispatch('lostpointercapture', { pointerId: 2 })
    win.dispatch('pointerup', { pointerId: 4 })
    expect(sample()).toMatchObject({ flyUp: -1, interactHold: false, aimingThrow: false })
    win.dispatch('blur')
    expect(sample().flyUp).toBe(0)
    touch('chat', 6)
    expect(open).toHaveBeenCalledOnce()
    expect(sample().chatPressed).toBe(true)
    expect(sample().chatPressed).toBe(false)
    touch('interact', 7)
    input.setEnabled(false)
    input.setEnabled(true)
    expect(sample().interactHold).toBe(false)
    input.dispose()
  })

  it('keeps the throwable preview live across frames and resets it when the weapon or mode changes', () => {
    const { input, bus, sample } = setupControls()
    bus.emit('gameplay:state', { mode: 'demolition' } as never)
    expect(sample().aimingThrow).toBe(true)
    bus.emit('gameplay:weapon', 'firework-rpg')
    expect(sample().aimingThrow).toBe(false)
    bus.emit('gameplay:weapon', 'shock-grenade')
    expect(sample().aimingThrow).toBe(true)
    expect(sample().aimingThrow).toBe(true)
    bus.emit('gameplay:state', { mode: 'free-roam' } as never)
    expect(sample().aimingThrow).toBe(false)
    input.dispose()
  })

  it('syncs teleported look yaw immediately and keeps camera heading exact with zero drag while unlocked', () => {
    const { input, bus, doc, sample } = setupControls()
    input.setLook(1.57, -0.1)
    bus.emit('physics:teleported', [20.5, 0.024, -0.5])
    // Mouse move while unlocked must NOT perturb the synced teleport yaw
    doc.dispatch('mousemove', { buttons: 0, movementX: 240, movementY: 80 })
    const frame = sample()
    expect(frame.pointerLocked).toBe(false)
    expect(frame.yaw).toBeCloseTo(1.57, 6)
    expect(frame.pitch).toBeCloseTo(-0.1, 6)
    input.dispose()
  })
})
