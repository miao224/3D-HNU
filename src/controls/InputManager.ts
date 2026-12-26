import { PerspectiveCamera } from 'three'
import type { IEventBus } from '../types/events'
import type { CameraMode, AvatarPoseState } from '../types/avatar'
import type { ControlFrame, IControls } from '../types/controls'
import type { IPhysicsWorld } from '../types/physics'
import { CameraRig } from '../avatar/CameraRig'

interface TouchPoint { x: number; y: number; originX: number; originY: number; side: 'left' | 'right' }

const movementKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
const emoteKeys: Record<string, 'wave' | 'cheer' | 'dance' | 'sit'> = {
  KeyZ: 'wave', KeyX: 'cheer', KeyC: 'dance', KeyB: 'sit',
}

function isEditable(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return !!element && (element.isContentEditable || element.tagName === 'INPUT'
    || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT')
}
function isInteractive(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return !!element?.closest('button, input, textarea, select, a, [role="dialog"], [data-hud-interactive]')
}

export class InputManager implements IControls {
  private canvas?: HTMLCanvasElement
  private camera?: PerspectiveCamera
  private physics?: IPhysicsWorld
  private readonly held = new Set<string>()
  private readonly touch = new Map<number, TouchPoint>()
  private enabled = false
  private touchEnabled = false
  private pointerLocked = false
  private dragging = false
  private lastPointerX = 0
  private lastPointerY = 0
  private jumpQueued = false
  private sprintTouch = false
  private touchMove = { forward: 0, right: 0 }
  private yaw = 0
  private pitch = 0
  private cameraMode: CameraMode = 'third-person'
  private cameraRig?: CameraRig
  private emittingLook = false
  private rightPointerMoved = false
  private readonly off: (() => void)[] = []

  constructor(private readonly bus: IEventBus) {
    this.off.push(
      bus.on('controls:move', ({ forward, right }) => {
        if (this.enabled) this.touchMove = { forward: Math.max(-1, Math.min(1, forward)), right: Math.max(-1, Math.min(1, right)) }
      }),
      bus.on('controls:look', ({ yawDelta, pitchDelta }) => {
        if (this.enabled && !this.emittingLook) this.applyLook(yawDelta, pitchDelta)
      }),
      bus.on('controls:jump', () => { if (this.enabled) this.jumpQueued = true }),
      bus.on('controls:sprint', sprint => { if (this.enabled) this.sprintTouch = sprint }),
    )
  }

  init(canvas: HTMLCanvasElement, camera: PerspectiveCamera, physics: IPhysicsWorld): void {
    this.canvas = canvas
    this.camera = camera
    this.physics = physics
    this.cameraRig = new CameraRig(camera, (origin, direction, maxDist) =>
      physics.raycast(origin, direction, maxDist))
    this.touchEnabled = (navigator.maxTouchPoints ?? 0) > 0
      || window.matchMedia?.('(pointer: coarse)').matches === true
    this.bind()
  }

  private bind() {
    if (!this.canvas) return
    const canvas = this.canvas
    const keydown = (event: KeyboardEvent) => {
      if (!this.enabled || isEditable(event.target) || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
      if (movementKeys.has(event.code)) {
        event.preventDefault(); this.held.add(event.code)
      }
      if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') this.held.add(event.code)
      if (event.repeat) return
      if (event.code === 'Space') { event.preventDefault(); this.jumpQueued = true; this.bus.emit('controls:jump') }
      if (event.code === 'KeyV') this.bus.emit('controls:toggle-camera')
      if (event.code === 'Digit1' || event.code === 'Digit2' || event.code === 'Digit3') {
        this.bus.emit('gameplay:weapon', event.code === 'Digit1' ? 'c4' : event.code === 'Digit2' ? 'firework-rpg' : 'shock-grenade')
      }
      if (event.code === 'KeyE') this.bus.emit('controls:interact')
      if (event.code === 'KeyF') this.bus.emit('controls:primary')
      if (event.code === 'KeyR') this.bus.emit('controls:secondary')
      if (event.code === 'KeyM') this.bus.emit('ui:toggle-menu')
      if (event.code === 'KeyT' || event.code === 'Enter') {
        event.preventDefault()
        this.bus.emit('ui:toggle-chat')
      }
      const emote = emoteKeys[event.code]
      if (emote) { event.preventDefault(); this.bus.emit('avatar:emote', emote) }
    }
    const keyup = (event: KeyboardEvent) => {
      this.held.delete(event.code)
    }
    const blur = () => this.clearHeld()
    const pointerlock = () => { this.pointerLocked = document.pointerLockElement === canvas }
    const pointermove = (event: PointerEvent) => {
      if (!this.enabled) return
      if (event.pointerType === 'touch' && this.touchEnabled) {
        this.touchMovePointer(event)
        return
      }
      if (this.pointerLocked || this.dragging) {
        if (this.dragging && (event.movementX !== 0 || event.movementY !== 0)) this.rightPointerMoved = true
        this.look(event.movementX || event.clientX - this.lastPointerX, event.movementY || event.clientY - this.lastPointerY)
      }
      this.lastPointerX = event.clientX; this.lastPointerY = event.clientY
    }
    const pointerdown = (event: PointerEvent) => {
      if (!this.enabled) return
      if (event.pointerType === 'touch' && this.touchEnabled) {
        this.touchStart(event); return
      }
      if (event.button === 2) {
        this.dragging = true
        this.rightPointerMoved = false
        this.lastPointerX = event.clientX; this.lastPointerY = event.clientY
        canvas.setPointerCapture?.(event.pointerId)
      }
      if (event.button === 0) {
        if (!isInteractive(event.target)) this.bus.emit('controls:primary')
        if (!this.pointerLocked && !isInteractive(event.target) && !this.modalOpen()) {
          // Embedded browsers can reject a lock. Right-drag remains available.
          canvas.requestPointerLock?.()?.catch?.(() => {})
        }
      }
    }
    const pointerup = (event: PointerEvent) => {
      if (event.pointerType === 'touch') this.touchEnd(event)
      if (event.button === 2) {
        if (this.enabled && this.dragging && !this.rightPointerMoved) this.bus.emit('controls:secondary')
        this.dragging = false
        if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
      }
    }
    const pointercancel = (event: PointerEvent) => {
      if (event.pointerType === 'touch') this.touchEnd(event)
      this.dragging = false
    }
    const wheel = (event: WheelEvent) => {
      if (this.enabled && this.cameraMode === 'third-person') this.cameraRig?.zoom(event.deltaY * 0.004)
    }
    const contextmenu = (event: MouseEvent) => event.preventDefault()
    const hudPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      const control = target?.closest<HTMLElement>('[data-control]')?.dataset.control
      if (control && !isEditable(event.target)) this.touchStartForButton(control)
    }
    const touchToggle = (event: Event) => {
      const detail = (event as CustomEvent<boolean>).detail
      if (typeof detail === 'boolean') this.touchEnabled = detail
    }
    canvas.addEventListener('pointerdown', pointerdown)
    canvas.addEventListener('pointermove', pointermove)
    canvas.addEventListener('pointerup', pointerup)
    canvas.addEventListener('pointercancel', pointercancel)
    canvas.addEventListener('wheel', wheel, { passive: true })
    canvas.addEventListener('contextmenu', contextmenu)
    window.addEventListener('keydown', keydown)
    window.addEventListener('keyup', keyup)
    window.addEventListener('blur', blur)
    document.addEventListener('pointerlockchange', pointerlock)
    window.addEventListener('controls:touch-ui', touchToggle)
    window.addEventListener('pointerdown', hudPointerDown)
    this.off.push(
      () => canvas.removeEventListener('pointerdown', pointerdown),
      () => canvas.removeEventListener('pointermove', pointermove),
      () => canvas.removeEventListener('pointerup', pointerup),
      () => canvas.removeEventListener('pointercancel', pointercancel),
      () => canvas.removeEventListener('wheel', wheel),
      () => canvas.removeEventListener('contextmenu', contextmenu),
      () => window.removeEventListener('keydown', keydown),
      () => window.removeEventListener('keyup', keyup),
      () => window.removeEventListener('blur', blur),
      () => document.removeEventListener('pointerlockchange', pointerlock),
      () => window.removeEventListener('controls:touch-ui', touchToggle),
      () => window.removeEventListener('pointerdown', hudPointerDown),
    )
  }

  private modalOpen(): boolean {
    return !!document.querySelector('[role="dialog"]:not([hidden]), [aria-modal="true"]:not([hidden]), .modal.is-open, [data-modal-open="true"]')
  }

  private applyLook(deltaX: number, deltaY: number) {
    this.yaw += deltaX
    this.pitch = Math.max(-1.38, Math.min(1.38, this.pitch + deltaY))
  }

  private look(deltaX: number, deltaY: number) {
    const sensitivity = this.pointerLocked ? 0.0024 : 0.004
    const yawDelta = -deltaX * sensitivity
    const pitchDelta = -deltaY * sensitivity
    this.applyLook(yawDelta, pitchDelta)
    this.emittingLook = true
    this.bus.emit('controls:look', { yawDelta, pitchDelta })
    this.emittingLook = false
  }

  private touchStart(event: PointerEvent) {
    if (!this.canvas || isInteractive(event.target)) return
    const rect = this.canvas.getBoundingClientRect()
    const side = event.clientX - rect.left < rect.width * 0.5 ? 'left' : 'right'
    if ([...this.touch.values()].some(item => item.side === side)) return
    this.touch.set(event.pointerId, { x: event.clientX, y: event.clientY, originX: event.clientX, originY: event.clientY, side })
    this.canvas.setPointerCapture?.(event.pointerId)
    if (side === 'right') {
      this.lastPointerX = event.clientX
      this.lastPointerY = event.clientY
    }
  }

  private touchMovePointer(event: PointerEvent) {
    const point = this.touch.get(event.pointerId)
    if (!point || !this.canvas) return
    point.x = event.clientX; point.y = event.clientY
    if (point.side === 'left') {
      const dx = event.clientX - point.originX
      const dy = event.clientY - point.originY
      const radius = Math.max(40, this.canvas.clientWidth * 0.13)
      const x = Math.max(-1, Math.min(1, dx / radius))
      const y = Math.max(-1, Math.min(1, -dy / radius))
      const length = Math.hypot(x, y)
      const deadzone = 0.12
      const scaled = length <= deadzone ? 0 : Math.min(1, (length - deadzone) / (1 - deadzone))
      const factor = length > 0 ? scaled / length : 0
      this.touchMove = { right: x * factor, forward: y * factor }
      const sprint = length > 0.85
      if (sprint !== this.sprintTouch) this.bus.emit('controls:sprint', sprint)
      this.sprintTouch = sprint
    } else {
      const dx = event.clientX - this.lastPointerX
      const dy = event.clientY - this.lastPointerY
      this.lastPointerX = event.clientX; this.lastPointerY = event.clientY
      this.look(dx, dy)
    }
  }

  private touchStartForButton(control: string) {
    if (control === 'jump') this.jumpQueued = true
    else if (control === 'primary') this.bus.emit('controls:primary')
    else if (control === 'secondary') this.bus.emit('controls:secondary')
    else if (control === 'camera') this.bus.emit('controls:toggle-camera')
    else if (control.startsWith('emote:')) {
      const id = control.slice(6) as 'wave' | 'cheer' | 'dance' | 'sit'
      this.bus.emit('avatar:emote', id)
    }
  }

  trigger(control: 'jump' | 'primary' | 'secondary' | 'camera' | 'wave' | 'cheer' | 'dance' | 'sit') {
    if (control === 'wave' || control === 'cheer' || control === 'dance' || control === 'sit') this.bus.emit('avatar:emote', control)
    else this.touchStartForButton(control)
  }

  private touchEnd(event: PointerEvent) {
    const point = this.touch.get(event.pointerId)
    if (!point) return
    this.touch.delete(event.pointerId)
    if (point.side === 'left') {
      this.touchMove = { forward: 0, right: 0 }; this.sprintTouch = false
      this.bus.emit('controls:sprint', false)
    }
  }

  private clearHeld() {
    this.held.clear()
    this.jumpQueued = false
    this.touch.clear()
    this.touchMove = { forward: 0, right: 0 }
    this.sprintTouch = false
    this.dragging = false
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) this.clearHeld()
  }
  setCameraMode(mode: CameraMode): void { this.cameraMode = mode; this.cameraRig?.setMode(mode) }
  setLook(yaw: number, pitch: number): void {
    this.yaw = yaw
    this.pitch = Math.max(-1.38, Math.min(1.38, pitch))
    this.cameraRig?.setLook(this.yaw, this.pitch)
  }

  sample(_dt: number): ControlFrame {
    if (!this.enabled) return { forward: 0, right: 0, jump: false, sprint: false, yaw: this.yaw, pitch: this.pitch }
    let forward = this.touchMove.forward
    let right = this.touchMove.right
    if (this.held.has('KeyW') || this.held.has('ArrowUp')) forward += 1
    if (this.held.has('KeyS') || this.held.has('ArrowDown')) forward -= 1
    if (this.held.has('KeyD') || this.held.has('ArrowRight')) right += 1
    if (this.held.has('KeyA') || this.held.has('ArrowLeft')) right -= 1
    const length = Math.hypot(forward, right)
    if (length > 1) { forward /= length; right /= length }
    const frame = {
      forward, right, jump: this.jumpQueued, sprint: this.sprintTouch || this.held.has('ShiftLeft') || this.held.has('ShiftRight'),
      yaw: this.yaw, pitch: this.pitch,
    }
    this.jumpQueued = false
    return frame
  }

  updateCamera(pose: AvatarPoseState, dt: number): void {
    if (!this.camera || !this.physics) return
    this.cameraRig?.setMode(this.cameraMode)
    this.cameraRig?.update({ ...pose, yaw: this.yaw, pitch: this.pitch }, dt)
  }

  dispose(): void {
    this.clearHeld()
    for (const unsubscribe of this.off) unsubscribe()
    this.off.length = 0
    if (this.canvas && document.pointerLockElement === this.canvas) document.exitPointerLock?.()
    this.canvas = undefined
    this.camera = undefined
    this.physics = undefined
  }
}
