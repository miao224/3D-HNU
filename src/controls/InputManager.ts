import type { PerspectiveCamera } from 'three'
import type { IEventBus } from '../types/events'
import type { CameraMode, AvatarPoseState, EmoteId, LifeState } from '../types/avatar'
import type { ControlFrame, IControls } from '../types/controls'
import type { GameModeId, WeaponId } from '../types/gameplay'
import type { IPhysicsWorld } from '../types/physics'
import { CameraRig } from '../avatar/CameraRig'
import { normalizeLookSensitivity } from './LookSensitivity'

interface TouchPoint { x: number; y: number; side: 'left' | 'right' }

const moveKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
const emoteKeys: Record<string, EmoteId> = { KeyZ: 'wave', KeyX: 'cheer', KeyC: 'zakou', KeyB: 'sit' }
const cameraExclusions = ['debris', 'trigger', 'ghost']

function isEditable(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return !!element && (element.isContentEditable || element.tagName === 'INPUT'
    || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT')
}

function modalOpen() {
  // The notice card remains mounted inside a hidden veil after acceptance.
  return !!document.querySelector(':is([role="dialog"], [aria-modal="true"], .modal.is-open, [data-modal-open="true"], .chat-form):not([hidden], [hidden] *, [aria-hidden="true"], [aria-hidden="true"] *)')
}

export class InputManager implements IControls {
  private canvas?: HTMLCanvasElement
  private readonly held = new Set<string>()
  private readonly touch = new Map<number, TouchPoint>()
  private readonly buttons = new Map<number, string>()
  private readonly touchHeld = new Set<string>()
  private enabled = false
  private typing = false
  private touchEnabled = false
  private pointerLocked = false
  private releasing = false
  private lockOnEnable = false
  private hasWeb = false
  private jumpQueued = false
  private sosQueued = false
  private chatQueued = false
  private mouseAim = false
  private mode?: GameModeId
  private life: LifeState = 'alive'
  private weapon: WeaponId = 'c4'
  private sprintTouch = false
  private touchMove = { forward: 0, right: 0 }
  private yaw = 0
  private pitch = 0
  private lookSensitivity = 1
  private cameraMode: CameraMode = 'third-person'
  private cameraRig?: CameraRig
  private readonly lifetime = new AbortController()
  private readonly off: (() => void)[] = []

  constructor(private readonly bus: IEventBus) {
    this.off.push(
      bus.on('controls:move', ({ forward, right }) => {
        if (this.active) this.touchMove = { forward: Math.max(-1, Math.min(1, forward)), right: Math.max(-1, Math.min(1, right)) }
      }),
      bus.on('controls:sensitivity', ({ value }) => this.setLookSensitivity(value)),
      bus.on('controls:look', ({ yawDelta, pitchDelta }) => {
        if (this.active) this.setLook(this.yaw + yawDelta, this.pitch + pitchDelta)
      }),
      bus.on('gear:hud', state => { this.hasWeb = !!state.web }),
      bus.on('controls:jump', () => { if (this.active) this.jumpQueued = true }),
      bus.on('controls:sprint', sprint => { if (this.active) this.sprintTouch = sprint }),
      bus.on('controls:hold', ({ control, held }) => {
        if (held && this.active) this.touchHeld.add(control)
        else this.touchHeld.delete(control)
      }),
      bus.on('controls:sos', () => { if (this.active) this.sosQueued = true }),
      bus.on('chat:open-input', () => {
        this.pauseInput()
        this.chatQueued = true
      }),
      bus.on('gameplay:weapon', weapon => { this.weapon = weapon }),
      bus.on('gameplay:state', state => {
        this.mode = state.mode
        this.life = state.localLifeState ?? 'alive'
      }),
      bus.on('avatar:life-state', ({ peerId, state }) => { if (peerId === 'local') this.life = state }),
      bus.on('physics:teleported', () => this.cameraRig?.resetFollow()),
      bus.on('physics:void-rescue', () => this.cameraRig?.resetFollow()),
    )
  }

  private get active() {
    return this.enabled && !this.typing && !isEditable(document.activeElement)
  }

  init(canvas: HTMLCanvasElement, camera: PerspectiveCamera, physics: IPhysicsWorld): void {
    this.canvas = canvas
    this.cameraRig = new CameraRig(camera, (origin, direction, maxDist) => physics.raycastWithFilter
      ? physics.raycastWithFilter(origin, direction, maxDist, cameraExclusions)
      : physics.raycast(origin, direction, maxDist))
    this.cameraRig.setMode(this.cameraMode)
    this.touchEnabled = (navigator.maxTouchPoints ?? 0) > 0 || window.matchMedia?.('(pointer: coarse)').matches === true

    const { signal } = this.lifetime
    window.addEventListener('keydown', event => this.keyDown(event), { signal })
    window.addEventListener('keyup', event => this.held.delete(event.code), { signal })
    window.addEventListener('blur', () => this.pauseInput(), { signal })
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.pauseInput() }, { signal })
    document.addEventListener('focusin', event => { if (isEditable(event.target)) this.pauseInput() }, { signal })
    document.addEventListener('pointerlockchange', () => this.syncPointerLock(), { signal })
    document.addEventListener('pointerlockerror', () => this.syncPointerLock(), { signal })
    document.addEventListener('mousemove', event => {
      if (this.active && this.isPointerLocked()) this.look(event.movementX, event.movementY, .0024)
    }, { signal })
    canvas.addEventListener('pointerdown', event => this.canvasDown(event), { signal })
    canvas.addEventListener('pointermove', event => {
      if (this.active && event.pointerType === 'touch') this.touchMovePointer(event)
    }, { signal })
    canvas.addEventListener('contextmenu', event => event.preventDefault(), { signal })
    canvas.addEventListener('wheel', event => {
      if (this.active && this.cameraMode === 'third-person' && !modalOpen()) this.cameraRig?.zoom(event.deltaY * .004)
    }, { passive: true, signal })

    // Capture before a HUD button stops propagation. Track each finger until
    // release, even when it moves away from the button or the HUD disappears.
    window.addEventListener('pointerdown', event => this.hudDown(event), { signal, capture: true })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      window.addEventListener(type, event => this.releasePointer(event), { signal, capture: true })
    }
    window.addEventListener('controls:touch-ui', event => {
      const detail = (event as CustomEvent<boolean>).detail
      if (typeof detail === 'boolean') this.touchEnabled = detail
      if (!this.touchEnabled) this.clearHeld()
    }, { signal })
  }

  private keyDown(event: KeyboardEvent) {
    if (!this.active || isEditable(event.target) || event.isComposing || event.metaKey || event.altKey || event.defaultPrevented) return
    const code = event.code
    const control = code === 'ControlLeft' || code === 'ControlRight'
    if (event.ctrlKey && !control && this.life !== 'ghost') return
    if (code === 'Escape') {
      if (!event.repeat && !modalOpen()) this.setPointerLockEnabled(!this.isPointerLocked())
      return
    }
    if (event.repeat || this.held.has(code)) return
    if (moveKeys.has(code) || control || code === 'Space' || code === 'KeyE' || code === 'KeyC'
        || code === 'ShiftLeft' || code === 'ShiftRight') {
      this.held.add(code)
      event.preventDefault()
    }
    if (code === 'Space') this.bus.emit('controls:jump')
    if (code === 'KeyV') this.bus.emit('controls:toggle-camera')
    if (code === 'Digit1' || code === 'Digit2' || code === 'Digit3') {
      this.bus.emit('gameplay:weapon', code === 'Digit1' ? 'c4' : code === 'Digit2' ? 'firework-rpg' : 'shock-grenade')
    }
    if ((code === 'KeyQ' || code === 'KeyG') && this.life === 'alive' && !modalOpen()) {
      this.bus.emit('room:action', { type: code === 'KeyQ' ? 'backward-gun' : 'throw-fish' })
    }
    if (code === 'KeyE') this.bus.emit('controls:interact')
    if (code === 'KeyF') {
      if (this.hasWeb && this.life === 'alive' && !modalOpen()) this.bus.emit('gear:fire')
      else if (this.mode === 'free-roam') {
        if (this.life === 'alive' && !modalOpen()) this.bus.emit('sports:interact')
      } else this.sosQueued = true
    }
    if (code === 'KeyR') this.bus.emit('controls:secondary')
    if (code === 'KeyM') this.bus.emit('ui:toggle-menu')
    if (code === 'KeyT' || code === 'Enter') {
      event.preventDefault()
      this.bus.emit('chat:open-input')
    }
    const emote = emoteKeys[code]
    if (emote && this.life !== 'ghost') {
      event.preventDefault()
      this.bus.emit('avatar:emote', emote)
    }
  }

  isPointerLocked(): boolean {
    return !!this.canvas && !this.releasing && document.pointerLockElement === this.canvas
  }

  private syncPointerLock() {
    if (!this.canvas) return
    if (document.pointerLockElement !== this.canvas) this.releasing = false
    else if (!this.active || this.releasing || modalOpen()) {
      this.setPointerLockEnabled(false)
      return
    }
    const locked = this.isPointerLocked()
    if (locked === this.pointerLocked) return
    this.pointerLocked = locked
    if (!locked) this.clearHeld()
    this.bus.emit('controls:pointer-lock', locked)
  }

  setPointerLockEnabled(locked: boolean): void {
    this.lockOnEnable = locked && !this.enabled
    if (!this.canvas) return
    if (!locked) {
      this.releasing = true
      if (document.pointerLockElement === this.canvas) document.exitPointerLock?.()
      if (this.pointerLocked) {
        this.pointerLocked = false
        this.clearHeld()
        this.bus.emit('controls:pointer-lock', false)
      }
      return
    }
    if (!this.active || modalOpen() || document.pointerLockElement) return
    this.releasing = false
    // No pending latch. Some browsers reject, others silently defer the
    // request during the post-Escape cooldown. Every fresh gesture may retry.
    try {
      this.canvas.requestPointerLock?.()?.catch?.(() => this.syncPointerLock())
    } catch {
      this.syncPointerLock()
    }
  }

  private canvasDown(event: PointerEvent) {
    if (!this.active || modalOpen() || (event.target && event.target !== this.canvas)) return
    if (event.pointerType === 'touch') {
      if (this.touchEnabled) this.touchStart(event)
      return
    }
    if (!this.isPointerLocked()) {
      if (event.button === 0) this.setPointerLockEnabled(true)
      return
    }
    if (event.button === 0) this.bus.emit('controls:primary')
    if (event.button === 2) {
      this.mouseAim = true
      this.bus.emit('controls:secondary')
    }
  }

  setLookSensitivity(value: number): void {
    this.lookSensitivity = normalizeLookSensitivity(value)
  }

  getLookSensitivity(): number { return this.lookSensitivity }

  private look(dx: number, dy: number, radiansPerPixel: number) {
    if (Number.isFinite(dx) && Number.isFinite(dy) && (dx || dy)) {
      const scale = radiansPerPixel * this.lookSensitivity
      this.bus.emit('controls:look', { yawDelta: -dx * scale, pitchDelta: -dy * scale })
    }
  }

  private touchStart(event: PointerEvent) {
    if (!this.canvas) return
    const rect = this.canvas.getBoundingClientRect()
    const side = event.clientX - rect.left < rect.width * .5 ? 'left' : 'right'
    for (const point of this.touch.values()) if (point.side === side) return
    this.touch.set(event.pointerId, { x: event.clientX, y: event.clientY, side })
    this.canvas.setPointerCapture?.(event.pointerId)
  }

  private touchMovePointer(event: PointerEvent) {
    const point = this.touch.get(event.pointerId)
    if (!point || !this.canvas) return
    const dx = event.clientX - point.x, dy = event.clientY - point.y
    if (point.side === 'left') {
      const radius = Math.max(40, this.canvas.clientWidth * .13)
      const x = dx / radius, y = -dy / radius
      const length = Math.hypot(x, y)
      const factor = length <= .12 ? 0 : Math.min(1, (length - .12) / .88) / length
      this.touchMove = { right: x * factor, forward: y * factor }
      const sprint = length > .85
      if (sprint !== this.sprintTouch) this.bus.emit('controls:sprint', sprint)
    } else {
      point.x = event.clientX
      point.y = event.clientY
      this.look(dx, dy, .004)
    }
  }

  private hudDown(event: PointerEvent) {
    if (!this.active || event.pointerType !== 'touch' || event.button !== 0 || modalOpen()) return
    const target = (event.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-control]')
    const control = target?.dataset.control
    if (!target || !control || target.matches?.(':disabled, [aria-disabled="true"]')) return
    this.buttons.set(event.pointerId, control)
    target.setPointerCapture?.(event.pointerId)
    this.trigger(control)
  }

  trigger(control: string) {
    if (!this.active) return
    switch (control) {
      case 'jump': this.bus.emit('controls:jump'); break
      case 'primary': this.bus.emit('controls:primary'); break
      case 'secondary': this.bus.emit('controls:secondary'); break
      case 'interact': case 'revive': this.bus.emit('controls:interact'); break
      case 'sos': this.sosQueued = true; break
      case 'chat': this.bus.emit('chat:open-input'); break
      case 'camera': this.bus.emit('controls:toggle-camera'); break
      default: {
        const id = control.replace(/^emote:/, '')
        if (id === 'wave' || id === 'cheer' || id === 'dance' || id === 'sit' || id === 'zakou') this.bus.emit('avatar:emote', id)
      }
    }
  }

  private releasePointer(event: PointerEvent) {
    if (event.pointerType === 'mouse') this.mouseAim = false
    this.buttons.delete(event.pointerId)
    const point = this.touch.get(event.pointerId)
    if (!point) return
    this.touch.delete(event.pointerId)
    if (point.side === 'left') {
      this.touchMove = { forward: 0, right: 0 }
      this.bus.emit('controls:sprint', false)
    }
  }

  private clearHeld() {
    this.held.clear()
    this.touch.clear()
    this.buttons.clear()
    this.touchHeld.clear()
    this.jumpQueued = this.sosQueued = this.mouseAim = this.sprintTouch = false
    this.touchMove = { forward: 0, right: 0 }
  }

  private pauseInput() {
    this.clearHeld()
    this.setPointerLockEnabled(false)
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) this.pauseInput()
    else if (this.lockOnEnable) this.setPointerLockEnabled(true)
  }

  setChatTyping(typing: boolean) {
    this.typing = typing
    if (typing) this.pauseInput()
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode
    this.cameraRig?.setMode(mode)
  }

  setLook(yaw: number, pitch: number): void {
    if (Number.isFinite(yaw)) this.yaw = yaw
    if (Number.isFinite(pitch)) this.pitch = Math.max(-1.38, Math.min(1.38, pitch))
    this.cameraRig?.setLook(this.yaw, this.pitch)
  }

  sample(_dt: number): ControlFrame {
    const active = this.active
    const frame: ControlFrame = {
      forward: 0, right: 0, jump: false, sprint: false, yaw: this.yaw, pitch: this.pitch,
      flyUp: 0, interactHold: false, sosPressed: false, chatPressed: this.chatQueued,
      pointerLocked: this.isPointerLocked(), aimingThrow: false,
    }
    this.chatQueued = false
    if (!active) return frame
    const held = this.held
    let { forward, right } = this.touchMove
    if (held.has('KeyW') || held.has('ArrowUp')) forward += 1
    if (held.has('KeyS') || held.has('ArrowDown')) forward -= 1
    if (held.has('KeyD') || held.has('ArrowRight')) right += 1
    if (held.has('KeyA') || held.has('ArrowLeft')) right -= 1
    const length = Math.max(1, Math.hypot(forward, right))
    frame.forward = forward / length
    frame.right = right / length
    frame.sprint = this.sprintTouch || held.has('ShiftLeft') || held.has('ShiftRight')
    frame.jump = this.jumpQueued
    frame.sosPressed = this.sosQueued
    frame.interactHold = held.has('KeyE') || this.touchHeld.has('revive')
    frame.aimingThrow = this.mouseAim || (this.mode === 'demolition' && this.weapon !== 'firework-rpg')
    let up = held.has('Space') || this.touchHeld.has('fly-up')
    let down = held.has('ControlLeft') || held.has('ControlRight') || held.has('KeyC') || this.touchHeld.has('fly-down')
    for (const name of this.buttons.values()) {
      if (name === 'ascend' || name === 'fly-up' || name === 'jump') up = true
      if (name === 'descend' || name === 'fly-down') down = true
      if (name === 'interact' || name === 'revive') frame.interactHold = true
      if (name === 'aim' || name === 'secondary') frame.aimingThrow = true
    }
    frame.flyUp = Number(up) - Number(down)
    this.jumpQueued = this.sosQueued = false
    return frame
  }

  updateCamera(pose: AvatarPoseState, dt: number): void {
    if (pose.lifeState) this.life = pose.lifeState
    this.cameraRig?.update({ ...pose, yaw: this.yaw, pitch: this.pitch }, dt)
  }

  dispose(): void {
    this.setEnabled(false)
    this.lifetime.abort()
    for (const unsubscribe of this.off) unsubscribe()
    this.off.length = 0
    this.cameraRig = undefined
    this.canvas = undefined
  }
}
