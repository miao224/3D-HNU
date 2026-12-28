import type { SportsHud } from '../types/ui'
import { button, el, holdButton, label, life, type Context } from './dom'
import { sportIcon, type Icon } from './icons'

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
  function action(name: Icon, text: string, activate: () => void) {
    const item = button(text, 'thumb thumb-' + name, activate, name)
    // Respond on contact, including a second finger while the joystick is held.
    // A keyboard or assistive click has detail 0 and still works independently.
    item.onpointerdown = event => {
      if (event.button !== 0 || element.hidden || item.hidden || signal.aborted) return
      event.preventDefault()
      event.stopPropagation()
      activate()
    }
    item.onclick = event => {
      if (event.detail === 0 && !element.hidden && !item.hidden && !signal.aborted) activate()
    }
    actions.append(item)
    return item
  }
  let sportsAction = false
  const jump = action('jump', '跳跃', () => bus.emit('controls:jump'))
  const releaseJump = holdButton(jump, signal, held => {
    if (held) bus.emit('controls:jump')
    bus.emit('controls:hold', { control: 'fly-up', held })
  })
  const primary = action('primary', '主动作', () => {
    if (sportsAction) bus.emit('sports:interact')
    else bus.emit('controls:primary')
  })
  const secondary = action('secondary', '副动作', () => bus.emit('controls:secondary'))
  const ground = [jump, primary, secondary]
  action('camera', '视角', () => bus.emit('controls:toggle-camera'))
  action('face', '表情', emotes)

  function setSports(next: SportsHud | null) {
    sportsAction = !!next?.prompt
    let text = '主动作'
    if (sportsAction) {
      if (next?.sport === 'football') text = '射门'
      else if (next?.sport === 'basketball') text = next.holdingBall ? '投篮' : '拾球'
      else text = '互动'
    }
    if (primary.lastElementChild!.textContent === text) return
    primary.lastElementChild!.textContent = text
    label(primary, text)
    primary.classList.toggle('sports-action', sportsAction)
    if (sportsAction && next?.sport) primary.dataset.ball = sportIcon[next.sport]
    else delete primary.dataset.ball
  }
  const flight = (label: string, control: 'fly-up' | 'fly-down') => {
    const item = button(label, 'thumb flight ' + control, () => {})
    const release = holdButton(item, signal, held => bus.emit('controls:hold', { control, held }))
    actions.append(item)
    return { item, release }
  }
  const flying = [flight('上浮 ↑', 'fly-up'), flight('下潜 ↓', 'fly-down')]
  element.append(pad, actions)

  function show(visible: boolean) {
    element.hidden = !visible
    if (!visible) release()
    const mode = life(state)
    if (!visible || mode !== 'alive') releaseJump()
    for (const item of ground) item.hidden = mode !== 'alive' || state.gameplay.mode === 'bike-race'
    for (const control of flying) {
      control.item.hidden = mode !== 'ghost'
      if (!visible || control.item.hidden) control.release()
    }
  }
  return { element, show, setSports }
}
