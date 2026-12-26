import { el, isBlind, isSeeker, type Context } from './dom'
import { icon } from './icons'

export function createToastAndCrosshair({ state, on, signal }: Context) {
  const element = el('div', 'feedback')
  const crosshair = el('div', 'crosshair')
  crosshair.setAttribute('aria-hidden', 'true')
  const stack = el('div', 'toast-stack')
  stack.setAttribute('role', 'status')
  stack.setAttribute('aria-live', 'polite')
  element.append(crosshair, stack)
  const active = new Map<HTMLElement, number>()
  const remove = (toast: HTMLElement) => {
    window.clearTimeout(active.get(toast))
    active.delete(toast)
    toast.remove()
  }
  on('ui:toast', ({ level, text, durationMs }) => {
    if (!text) return
    for (const current of active.keys()) {
      if (current.lastElementChild?.textContent === text) remove(current)
    }
    const toast = el('div', 'toast toast-' + level)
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
    crosshair.hidden = !state.ready || !!state.panel || state.chatOpen || blind
      || !(document.pointerLockElement || state.gameplay.mode === 'demolition' || isSeeker(state))
  }
  document.addEventListener('pointerlockchange', refresh, { signal })
  refresh()
  return { element, refresh, clearTransient }
}
