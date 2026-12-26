import type { IEventBus, Unsubscribe } from '../types/events'
import type { IUI, UIState } from '../types/ui'
import { localFacing } from '../network/LocalFacing'
import { createChatAndEmotePanel } from './ChatAndEmotePanel'
import { createGhostHud } from './GhostHud'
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
import { createVictoryModal } from './VictoryModal'
import { el, isBlind, life, readPreference, savePreference, type Context, type Panel, type ViewState } from './dom'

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
      layout()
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
  const ghost = createGhostHud(context)
  const victory = createVictoryModal(context)
  const guide = createModeGuide(context)
  const solemn = createSolemnNoticeModal(context)
  const conversation = createChatAndEmotePanel(context)
  const settings = createSettingsModal(context)
  const touch = createMobileTouchHud(context, conversation.toggleEmotes)
  const feedback = createToastAndCrosshair(context)
  const panels = { lobby: lobby.element, settings: settings.element, room: lobby.room, map: map.element, victory: victory.element }
  hud.append(top.element, mode.element, mode.combat, ghost.element, guide.element, conversation.element, touch.element)
  veil.append(panels.settings, panels.room, panels.map, panels.victory)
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
      if (reduced && !state.chatOpen && field instanceof HTMLInputElement && surface.contains(field)) {
        field.scrollIntoView?.({ block: 'nearest' })
      }
    }
    viewport.addEventListener('resize', fitKeyboard, { signal })
    viewport.addEventListener('scroll', fitKeyboard, { signal })
    window.addEventListener('resize', fitKeyboard, { signal })
    fitKeyboard()
  }

  let controlsEnabled: boolean | undefined
  let typing = false
  let blind = false

  function updateTouch() {
    state.touch = state.preference === 'on'
      || (state.preference === 'auto' && (!!coarse?.matches || navigator.maxTouchPoints > 0))
    surface.classList.toggle('touch', state.touch)
  }

  function refreshHud() {
    hud.dataset.life = life(state)
    hud.dataset.mode = state.gameplay.mode
    touch.show(state.touch && state.ready && !state.panel && !state.chatOpen && !blind)
    mode.refresh()
    ghost.refresh()
    conversation.refresh()
    feedback.refresh()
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
    veil.classList.toggle('celebrating', state.panel === 'victory')
    for (const [name, panel] of Object.entries(panels)) panel.hidden = !state.ready || state.panel !== name
    if (state.panel === 'map') map.refresh()
    updateTouch()
    refreshHud()
    const enabled = !hud.hidden && !state.chatOpen
    if (state.chatOpen !== typing) {
      typing = state.chatOpen
      bus.emit('chat:typing', typing)
    }
    if (state.ready && enabled !== controlsEnabled) {
      controlsEnabled = enabled
      bus.emit('controls:enabled', enabled)
    }
  }

  function open(panel: Panel | null) {
    if (!state.ready || blind) return
    const entering = state.panel === 'lobby'
    state.panel = panel
    state.chatOpen = false
    layout()
    if (panel) panels[panel].focus({ preventScroll: true })
    else document.getElementById('game-canvas')?.focus({ preventScroll: true })
    if (entering) victory.refresh()
  }

  function chat(expanded: boolean) {
    if (!state.ready || state.panel || blind) return
    state.chatOpen = expanded
    layout()
    if (!expanded) document.getElementById('game-canvas')?.focus({ preventScroll: true })
  }

  function refreshGame() {
    top.refresh()
    guide.refresh()
    victory.refresh()
    if (state.panel === 'map') map.refresh()
    if (blind !== (state.ready && state.panel !== 'lobby' && isBlind(state))) layout()
    else refreshHud()
  }

  // Prevent keyboard focus passing through the notice to the lobby or settings.
  // Its existing countdown and close action both publish controls:enabled.
  function syncNotice() {
    const showing = !solemn.element.hidden
    lobby.element.inert = veil.inert = hud.inert = showing
    // The notice is rendered above every layer. Keep its focus trap independent
    // from inert, because embedded browsers and the light DOM test harness do
    // not consistently implement HTMLElement.inert.
    const card = solemn.element.firstElementChild as HTMLElement
    card.hidden = !showing
    if (showing) {
      card.tabIndex = -1
      card.focus({ preventScroll: true })
    }
  }
  syncNotice()
  on('controls:enabled', syncNotice)
  on('ui:open-solemn', () => {
    if (!solemn.element.hidden || state.panel !== 'settings') return
    solemn.open()
    syncNotice()
  })
  on('app:ready', () => {
    state.ready = true
    layout()
  })
  on('app:error', ({ message }) => bus.emit('ui:toast', { level: 'error', text: message, durationMs: 5000 }))
  on('world:ready', ({ landmarks, propCatalog, minimap, hideSeekArenas }) => {
    state.landmarks = landmarks
    state.propCatalog = propCatalog
    if (minimap !== undefined) state.minimap = minimap
    if (hideSeekArenas !== undefined) state.hideSeekArenas = hideSeekArenas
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
    const modeChanged = gameplay.mode !== state.gameplay.mode
    state.gameplay = gameplay
    if (modeChanged) feedback.clearTransient()
    refreshGame()
  })
  on('avatar:life-state', ({ peerId, state: next }) => {
    if (peerId !== 'local' && peerId !== state.session.localId) return
    state.gameplay = { ...state.gameplay, localLifeState: next }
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
    state.settings = { ...state.settings, ...next }
    top.refresh()
    settings.refresh()
  })
  on('ui:toggle-menu', () => {
    if (state.panel !== 'lobby' && state.panel !== 'victory') open(state.panel ? null : 'settings')
  })
  on('ui:toggle-chat', () => {
    if (state.chatOpen) chat(false)
    else bus.emit('chat:open-input')
  })

  veil.onpointerdown = event => { if (event.target === veil && state.panel !== 'victory') open(null) }
  coarse?.addEventListener?.('change', layout, { signal })
  document.addEventListener('keydown', event => {
    if (!solemn.element.hidden || !state.ready || (!state.panel && !state.chatOpen)
      || event.isComposing || conversation.isComposing()) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      event.preventDefault()
      if (state.chatOpen) chat(false)
      else if (state.panel !== 'lobby' && state.panel !== 'victory') open(null)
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
