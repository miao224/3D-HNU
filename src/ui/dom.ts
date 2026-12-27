import type { IEventBus } from '../types/events'
import type { UIState } from '../types/ui'
import { localLife } from '../network/PlayerState'
import { icon, type Icon } from './icons'

export type Panel = 'lobby' | 'room' | 'settings' | 'map' | 'victory'
export type TouchPreference = 'auto' | 'on' | 'off'

export interface TeleportPolicy {
  allowed: boolean
  cooldownRemainingSec: number
  cooldownTotalSec: number
  reason?: string
}

export interface ViewState extends UIState {
  ready: boolean
  panel: Panel | null
  touch: boolean
  preference: TouchPreference
  chatOpen: boolean
  morphedProp: string | null
}

export interface Context {
  bus: IEventBus
  state: ViewState
  signal: AbortSignal
  on: IEventBus['on']
  open(panel: Panel | null): void
  chat(expanded: boolean): void
  touchPreference(mode: TouchPreference): void
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = '', text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function label(node: HTMLElement, text: string): void {
  node.setAttribute('aria-label', text)
  node.title = text
}

export function button(text: string, className: string, click: () => void, symbol?: Icon) {
  const node = el('button', className)
  node.type = 'button'
  label(node, text)
  if (symbol) node.append(icon(symbol))
  node.append(el('span', 'button-text', text))
  node.onclick = click
  return node
}

export function pressed(node: Element, active: boolean): void {
  node.setAttribute('aria-pressed', String(active))
}

export function group(name: string, className: string) {
  const container = el('div', className)
  container.setAttribute('role', 'group')
  container.setAttribute('aria-label', name)
  return container
}

export function segment<T extends string>(
  name: string, choices: [T, string][], change: (value: T) => void, className = '',
) {
  const element = group(name, 'segment ' + className)
  const buttons = choices.map(([id, text]) => {
    const item = button(text, 'segment-item', () => change(id))
    item.dataset.value = id
    element.append(item)
    return item
  })
  function select(value: T) {
    for (const item of buttons) pressed(item, item.dataset.value === value)
  }
  return { element, select }
}

export function modal(context: Context, name: string, className: string) {
  const element = el('section', 'glass modal ' + className)
  element.setAttribute('role', 'dialog')
  element.setAttribute('aria-modal', 'true')
  element.setAttribute('aria-label', name)
  element.tabIndex = -1
  const head = el('header', 'modal-head')
  head.append(el('h2', '', name), button('关闭', 'icon-only close', () => context.open(null), 'close'))
  element.append(head)
  return element
}

export function readPreference(key: string): string | null {
  try { return localStorage.getItem('3d-hnu:' + key) } catch { return null }
}

export function savePreference(key: string, value: string): void {
  try { localStorage.setItem('3d-hnu:' + key, value) } catch { /* Private browsing. */ }
}

export function isSeeker({ session, gameplay }: ViewState): boolean {
  const { phase, seekerIds } = gameplay.hideSeek
  return gameplay.mode === 'hide-and-seek' && (phase === 'hiding' || phase === 'seeking')
    && seekerIds.includes(session.localId) && localLife(gameplay, session.localId) !== 'ghost'
}

export function isBlind(state: ViewState): boolean {
  return isSeeker(state) && state.gameplay.hideSeek.phase === 'hiding'
}

export function life({ session, gameplay }: ViewState) {
  return localLife(gameplay, session.localId)
}

export function isSolo({ session }: ViewState): boolean {
  return session.status === 'offline' && !session.roomCode
}

export function clock(seconds: number): string {
  const left = Math.max(0, Math.ceil(seconds))
  return String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0')
}

/** A held touch must also end if the player opens a panel, switches tabs or loses capture. */
export function holdButton(node: HTMLButtonElement, signal: AbortSignal, change: (held: boolean) => void) {
  let pointer: number | undefined
  function release(event?: PointerEvent) {
    if (pointer === undefined || (event && pointer !== event.pointerId)) return
    const id = pointer
    pointer = undefined
    if (node.hasPointerCapture?.(id)) node.releasePointerCapture(id)
    pressed(node, false)
    change(false)
  }
  node.onpointerdown = event => {
    if (event.button !== 0 || pointer !== undefined || node.disabled || signal.aborted) return
    event.preventDefault()
    event.stopPropagation()
    pointer = event.pointerId
    node.setPointerCapture?.(pointer)
    pressed(node, true)
    change(true)
  }
  node.onpointerup = node.onlostpointercapture = node.onpointercancel = release
  node.oncontextmenu = event => event.preventDefault()
  window.addEventListener('blur', () => release(), { signal })
  document.addEventListener('visibilitychange', () => { if (document.hidden) release() }, { signal })
  signal.addEventListener('abort', () => release(), { once: true })
  return release
}
