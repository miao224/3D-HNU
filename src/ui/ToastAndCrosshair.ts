import { el, isBlind, isSeeker, life, type Context } from './dom'
import { icon } from './icons'

export const RESCUE_TEXT = '已自动返回安全地面'

export function createToastAndCrosshair({ state, on, signal }: Context) {
  const element = el('div', 'feedback')
  const crosshair = el('div', 'crosshair')
  crosshair.setAttribute('aria-hidden', 'true')
  const stack = el('div', 'toast-stack')
  stack.setAttribute('role', 'status')
  stack.setAttribute('aria-live', 'polite')
  const cursor = el('div', 'cursor-lock-pill', '鼠标已显示 · 按 ESC 或点画面隐藏锁定视角')
  element.append(crosshair, cursor, stack)
  let locked = !!document.pointerLockElement
  const active = new Map<HTMLElement, number>()
  const remove = (toast: HTMLElement) => {
    window.clearTimeout(active.get(toast))
    active.delete(toast)
    toast.remove()
  }
  on('ui:toast', ({ level, text, durationMs }) => {
    if (!text) return
    for (const current of active.keys()) {
      if (current.lastElementChild?.textContent === text) {
        if (text === RESCUE_TEXT) return
        remove(current)
      }
    }
    const toast = el('div', 'toast toast-' + level)
    if (text === RESCUE_TEXT) toast.classList.add('toast-rescue')
    toast.append(icon(level === 'success' ? 'check' : 'sparkle'), el('span', '', text))
    stack.append(toast)
    active.set(toast, window.setTimeout(() => remove(toast), durationMs ?? 3000))
    if (active.size > 3) remove(active.keys().next().value!)
  })
  signal.addEventListener('abort', () => {
    for (const toast of active.keys()) remove(toast)
  }, { once: true })
  function clearTransient() {
    for (const toast of active.keys()) {
      if (!toast.classList.contains('toast-error')) remove(toast)
    }
  }
  let previousLayer = ''
  function refresh() {
    const blind = isBlind(state)
    const layer = state.panel || (blind ? 'blind' : state.chatOpen ? 'chat' : 'game')
    if (layer !== previousLayer) {
      previousLayer = layer
      element.dataset.layer = layer
      clearTransient()
    }
    const playing = state.ready && layer === 'game'
    cursor.hidden = !playing || state.touch || locked
    crosshair.hidden = !playing || life(state) !== 'alive'
      || !(locked || state.gameplay.mode === 'demolition' || isSeeker(state))
  }
  function pointerLock(value: boolean) {
    locked = value
    refresh()
  }
  on('controls:pointer-lock', pointerLock)
  document.addEventListener('pointerlockchange', () => pointerLock(!!document.pointerLockElement), { signal })
  refresh()
  return { element, refresh, clearTransient }
}
