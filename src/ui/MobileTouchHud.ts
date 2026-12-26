import { button, el, holdButton, life, type Context } from './dom'
import type { Icon } from './icons'

export function createMobileTouchHud({ bus, signal, state }: Context, emotes: () => void) {
  const element = el('div', 'mobile-touch-hud')
  const pad = el('div', 'joystick')
  pad.setAttribute('role', 'group')
  pad.setAttribute('aria-label', '移动摇杆')
  const knob = el('span', 'joystick-knob')
  pad.append(knob)
  let held: number | undefined
  let sprint = false

  function move(event: PointerEvent) {
    if (held !== event.pointerId) return
    event.preventDefault()
    const rect = pad.getBoundingClientRect()
    const radius = rect.width * 0.35 || 1
    const dx = (event.clientX - rect.left - rect.width / 2) / radius
    const dy = (event.clientY - rect.top - rect.height / 2) / radius
    const length = Math.hypot(dx, dy)
    const scale = length < 0.08 ? 0 : 1 / Math.max(1, length)
    const x = dx * scale
    const y = dy * scale
    knob.style.transform = 'translate(' + x * radius + 'px,' + y * radius + 'px)'
    bus.emit('controls:move', { forward: -y, right: x })
    if (sprint !== (length >= 0.98)) {
      sprint = !sprint
      pad.classList.toggle('sprinting', sprint)
      bus.emit('controls:sprint', sprint)
    }
  }

  function release(event?: PointerEvent) {
    if (held === undefined || (event && event.pointerId !== held)) return
    const id = held
    held = undefined
    if (pad.hasPointerCapture?.(id)) pad.releasePointerCapture(id)
    knob.style.transform = ''
    pad.classList.remove('sprinting')
    bus.emit('controls:move', { forward: 0, right: 0 })
    if (sprint) bus.emit('controls:sprint', false)
    sprint = false
  }

  pad.onpointerdown = event => {
    if (held !== undefined || event.button !== 0) return
    held = event.pointerId
    pad.setPointerCapture(event.pointerId)
    move(event)
  }
  pad.onpointermove = move
  pad.onpointerup = pad.onpointercancel = pad.onlostpointercapture = release
  window.addEventListener('blur', () => release(), { signal })
  document.addEventListener('visibilitychange', () => { if (document.hidden) release() }, { signal })
  signal.addEventListener('abort', () => release(), { once: true })

  const actions = el('div', 'touch-actions')
  const ground: HTMLButtonElement[] = []
  const controls: [Icon, string, () => void][] = [
    ['jump', '跳跃', () => bus.emit('controls:jump')],
    ['primary', '主动作', () => bus.emit('controls:primary')],
    ['secondary', '副动作', () => bus.emit('controls:secondary')],
    ['camera', '视角', () => bus.emit('controls:toggle-camera')],
    ['face', '表情', emotes],
  ]
  for (const [name, text, activate] of controls) {
    const item = button(text, 'thumb thumb-' + name, activate, name)
    // Respond on contact, including a second finger while the joystick is held.
    // A keyboard or assistive click has detail 0 and still works independently.
    item.onpointerdown = event => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      activate()
    }
    item.onclick = event => { if (event.detail === 0) activate() }
    if (name === 'jump' || name === 'primary' || name === 'secondary') ground.push(item)
    actions.append(item)
  }
  const flight = (label: string, code: 'Space' | 'KeyC') => {
    const up = code === 'Space'
    const item = button(label, 'thumb flight ' + (up ? 'fly-up' : 'fly-down'), () => {})
    // ControlFrame.flyUp is sampled from held keys. Keep the same press and
    // release path as desktop, including Ctrl/C descent and diagonal movement.
    const release = holdButton(item, signal, down => {
      window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', {
        code, key: up ? ' ' : 'c', cancelable: true, bubbles: true,
      }))
    })
    actions.append(item)
    return { item, release }
  }
  const flying = [flight('上浮 ↑', 'Space'), flight('下潜 ↓', 'KeyC')]
  element.append(pad, actions)

  function show(visible: boolean) {
    element.hidden = !visible
    if (!visible) release()
    const mode = life(state)
    for (const item of ground) item.hidden = mode !== 'alive'
    for (const control of flying) {
      control.item.hidden = mode !== 'ghost'
      if (!visible || control.item.hidden) control.release()
    }
  }
  return { element, show }
}
