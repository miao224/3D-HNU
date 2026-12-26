import type { IEventBus, Unsubscribe } from '../types/events'
import type { IUI, UIState } from '../types/ui'
import { localFacing } from '../network/LocalFacing'
import { createChatAndEmotePanel } from './ChatAndEmotePanel'
import { createSolemnNoticeModal } from './SolemnNoticeModal'
import { createModeGuide } from './ModeGuide'
import { createLoadingOverlay } from './LoadingOverlay'
import { createLobbyModal } from './LobbyModal'
import { createMobileTouchHud } from './MobileTouchHud'
import { createModeHudPanel } from './ModeHudPanel'
import { createSettingsModal } from './SettingsModal'
import { createTeleportMapDrawer } from './TeleportMapDrawer'
import { createToastAndCrosshair } from './ToastAndCrosshair'
import { createTopHudBar } from './TopHudBar'
import { el, isBlind, readPreference, savePreference, type Context, type Panel, type ViewState } from './dom'

function mountCampus(bus: IEventBus, root: HTMLElement, initial: UIState) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  const subscriptions: Unsubscribe[] = []
  const on: IEventBus['on'] = (name, handler) => {
    const off = bus.on(name, handler)
    subscriptions.push(off)
    return off
  }
  const coarse = window.matchMedia?.('(pointer: coarse)')
  const saved = readPreference('touch')
  const state: ViewState = {
    ...initial, ready: false, panel: 'lobby', chatOpen: false, morphedProp: null, touch: false,
    preference: saved === 'on' || saved === 'off' ? saved : 'auto',
  }
  const context: Context = {
    bus, state, signal, on, open, chat,
    touchPreference(mode) {
      savePreference('touch', mode)
      state.preference = mode
      updateTouch()
      settings.refresh()
    },
  }

  const surface = el('div', 'hnu-ui')
  const hud = el('div', 'hud')
  const veil = el('div', 'veil')
  const loading = createLoadingOverlay(context)
  const lobby = createLobbyModal(context)
  const top = createTopHudBar(context)
  const map = createTeleportMapDrawer(context, top.setPlace)
  const mode = createModeHudPanel(context)
  const guide = createModeGuide(context)
  const solemn = createSolemnNoticeModal(context)
  const conversation = createChatAndEmotePanel(context)
  const settings = createSettingsModal(context)
  const touch = createMobileTouchHud(context, conversation.toggleEmotes)
  const feedback = createToastAndCrosshair(context)
  const panels = { lobby: lobby.element, settings: settings.element, room: lobby.room, map: map.element }
  hud.append(top.element, mode.element, guide.element, conversation.element, touch.element)
  veil.append(panels.settings, panels.room, panels.map)
  surface.append(hud, veil, mode.blind, lobby.element, loading, solemn.element, feedback.element)
  root.append(surface)

  // Mobile keyboards can resize only the visual viewport. Keep the canvas
  // stable and fit text entry into the part of the page above the keyboard.
  const viewport = window.visualViewport
  if (viewport) {
    const fitKeyboard = () => {
      const reduced = viewport.scale === 1 && window.innerHeight - viewport.height > 80
      surface.classList.toggle('keyboard-open', reduced)
      surface.style.top = reduced ? viewport.offsetTop + 'px' : ''
      surface.style.bottom = reduced ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + 'px' : ''
      surface.style.setProperty('--visible-height', viewport.height + 'px')
      const field = document.activeElement
      if (reduced && field instanceof HTMLInputElement && surface.contains(field)) {
        field.scrollIntoView({ block: 'nearest' })
      }
    }
    viewport.addEventListener('resize', fitKeyboard, { signal })
    viewport.addEventListener('scroll', fitKeyboard, { signal })
    fitKeyboard()
  }

  let controlsEnabled: boolean | undefined
  let blind = false

  function updateTouch() {
    state.touch = state.preference === 'on'
      || (state.preference === 'auto' && (!!coarse?.matches || navigator.maxTouchPoints > 0))
    surface.classList.toggle('touch', state.touch)
    touch.show(state.touch && state.ready && !state.panel && !state.chatOpen && !blind)
  }

  function layout() {
    blind = state.ready && state.panel !== 'lobby' && isBlind(state)
    if (blind) {
      state.panel = null
      state.chatOpen = false
    }
    hud.hidden = !state.ready || !!state.panel || blind
    hud.classList.toggle('chatting', state.chatOpen)
    mode.blind.hidden = !blind
    veil.hidden = !state.ready || !state.panel || state.panel === 'lobby'
    for (const [name, panel] of Object.entries(panels)) panel.hidden = !state.ready || state.panel !== name
    if (state.panel === 'map') map.refresh()
    updateTouch()
    conversation.refresh()
    feedback.refresh()
    const enabled = !hud.hidden && !state.chatOpen
    if (state.ready && enabled !== controlsEnabled) {
      controlsEnabled = enabled
      if (!enabled && document.pointerLockElement) document.exitPointerLock?.()
      bus.emit('controls:enabled', enabled)
    }
  }

  function open(panel: Panel | null) {
    if (!state.ready || blind) return
    state.panel = panel
    state.chatOpen = false
    layout()
    if (panel) panels[panel].focus({ preventScroll: true })
    else document.getElementById('game-canvas')?.focus({ preventScroll: true })
  }

  function chat(expanded: boolean) {
    if (!state.ready || state.panel || blind) return
    state.chatOpen = expanded
    layout()
    if (!expanded) document.getElementById('game-canvas')?.focus({ preventScroll: true })
  }

  function refreshGame() {
    top.refresh()
    mode.refresh()
    guide.refresh()
    feedback.refresh()
    if (state.panel === 'map') map.refresh()
    if (blind !== (state.ready && state.panel !== 'lobby' && isBlind(state))) layout()
  }

  on('ui:open-solemn', () => solemn.open())
  on('app:ready', () => {
    state.ready = true
    layout()
  })
  on('app:error', ({ message }) => bus.emit('ui:toast', { level: 'error', text: message, durationMs: 5000 }))
  on('world:ready', ({ landmarks, propCatalog }) => {
    state.landmarks = landmarks
    state.propCatalog = propCatalog
    map.rebuild()
    mode.rebuild()
    mode.refresh()
  })
  on('avatar:profile', profile => {
    state.profile = profile
    lobby.refresh()
    settings.refresh()
  })
  on('avatar:morph', prop => {
    state.morphedProp = prop
    mode.refresh()
  })
  on('gameplay:weapon', weapon => {
    state.weapon = weapon
    mode.refresh()
  })
  on('gameplay:state', gameplay => {
    state.gameplay = gameplay
    refreshGame()
  })
  on('network:session', session => {
    const previous = state.session
    state.session = session
    if (previous.roomCode !== session.roomCode || previous.hostId !== session.hostId) {
      feedback.clearTransient()
    }
    if (session.status === 'connected' && session.hostId && !previous.hostId) {
      const text = session.isHost ? '房间已创建，邀请码 ' : '已加入房间 '
      bus.emit('ui:toast', { level: 'success', text: text + session.roomCode })
    } else if (session.status === 'connected' && !session.hostId && previous.status === 'connecting') {
      bus.emit('ui:toast', { level: 'info', text: '正在寻找房主，请保持页面打开。' })
    }
    refreshGame()
  })
  on('world:time', timeOfDay => {
    state.settings = { ...state.settings, timeOfDay }
    top.refresh()
  })
  on('ui:settings-changed', next => {
    state.settings = next
    top.refresh()
    settings.refresh()
  })
  on('ui:toggle-menu', () => {
    if (state.panel !== 'lobby') open(state.panel ? null : 'settings')
  })
  on('ui:toggle-chat', () => chat(!state.chatOpen))

  veil.onpointerdown = event => { if (event.target === veil) open(null) }
  coarse?.addEventListener?.('change', updateTouch, { signal })
  document.addEventListener('keydown', event => {
    if (!state.ready || (!state.panel && !state.chatOpen) || event.isComposing) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      event.preventDefault()
      if (state.chatOpen) chat(false)
      else if (state.panel !== 'lobby') open(null)
    }
    if (event.key !== 'Tab' || !state.panel) return
    const panel = panels[state.panel]
    const fields = [...panel.querySelectorAll<HTMLElement>('button:enabled,input:enabled:not([hidden]),a[href]')]
    if (!fields.length) return
    const first = fields[0]
    const last = fields[fields.length - 1]
    if (!panel.contains(document.activeElement) || document.activeElement === panel
      || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
      event.preventDefault()
      if (event.shiftKey) last.focus()
      else first.focus()
    }
  }, { signal, capture: true })
  layout()

  return () => {
    guide.dispose()
    solemn.dispose()
    lifetime.abort()
    subscriptions.forEach(off => off())
    localFacing(bus).lockedYaw = null
    surface.remove()
    if (controlsEnabled === false) bus.emit('controls:enabled', true)
  }
}

export function createUI(bus: IEventBus): IUI {
  let remove: (() => void) | undefined
  return {
    mount(root, initialState) {
      remove?.()
      remove = mountCampus(bus, root, initialState)
    },
    dispose() {
      remove?.()
      remove = undefined
    },
  }
}
