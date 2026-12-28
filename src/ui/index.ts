import type { IEventBus, Unsubscribe } from '../types/events'
import type { IUI, SportsHud, UIState } from '../types/ui'
import type { IWorldSystem } from '../types/world'
import { localFacing } from '../network/LocalFacing'
import { createChatAndEmotePanel } from './ChatAndEmotePanel'
import { createGhostHud } from './GhostHud'
import { createSolemnNoticeModal } from './SolemnNoticeModal'
import { createModeGuide } from './ModeGuide'
import { createLoadingOverlay } from './LoadingOverlay'
import { createLobbyModal } from './LobbyModal'
import { createMobileTouchHud } from './MobileTouchHud'
import { createModeHudPanel, type ActiveBuff } from './ModeHudPanel'
import { createSettingsModal } from './SettingsModal'
import { createTeleportMapDrawer } from './TeleportMapDrawer'
import { createToastAndCrosshair, RESCUE_TEXT } from './ToastAndCrosshair'
import { createTopHudBar } from './TopHudBar'
import { Wave8HudWidgets } from './Wave8HudWidgets'
import { WorstClassMinigame } from './WorstClassMinigame'
import { createVictoryModal } from './VictoryModal'
import { el, isBlind, isSeeker, life, readPreference, savePreference, type Context, type Panel, type TeleportPolicy, type ViewState } from './dom'

export type { ActiveBuff, TeleportPolicy }
export interface CampusUI extends IUI {
  setTeleportPolicy(policy: TeleportPolicy | null): void
  setActiveBuffs(buffs: readonly ActiveBuff[]): void
}

function mountCampus(bus: IEventBus, root: HTMLElement, initial: UIState, colliderReady?: IWorldSystem['getChunkColliderReady']) {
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
  const gear = el('div','gear-hud')
  const tank = el('div','gear-tank')
  const bar = el('div','gear-fill')
  const value = el('span')
  const web = el('button','gear-web')
  web.type = 'button'
  web.onclick = () => bus.emit('gear:fire')
  const bound = el('span','gear-bound')
  tank.append(bar,value)
  gear.append(bound,tank,web)
  gear.hidden = true
  const wave = new Wave8HudWidgets({
    onInteract: () => bus.emit('controls:interact'),
    onBell: () => bus.emit('controls:secondary'),
    onSprint: () => bus.emit('bike:boost'),
    onUseItem: item => {
      if (item !== 'helmet') bus.emit('room:action',{type:item === 'gun' ? 'backward-gun' : 'throw-fish'})
    },
    onReplay: () => bus.emit('room:action',{type:'race-restart'}),
    onExit: () => bus.emit('room:action',{type:'set-mode',mode:'free-roam'}),
  })
  const zakou = el('button','gear-zakou','🦝 杂口！')
  zakou.type = 'button'
  zakou.dataset.emote = 'zakou'
  zakou.append(el('kbd','','C'))
  zakou.onclick = () => bus.emit('avatar:emote','zakou')
  on('zakou:shout', () => {
    zakou.animate?.([{backgroundSize:'0% 100%'},{backgroundSize:'100% 100%'}],3500)
  })
  wave.actions.prepend(zakou)
  wave.actions.prepend(gear)
  hud.append(wave.element)
  let celebration = ''
  const lesson = new WorstClassMinigame({
    host: hud,
    dispatch: action => bus.emit('room:action',action),
    onShout: () => bus.emit('avatar:emote','zakou'),
    onLeave: () => bus.emit('room:action',{type:'set-mode',mode:'free-roam'}),
    canEscape: () => !state.panel && !state.chatOpen && !!solemn.element.hidden,
    onBell: () => bus.emit('lesson:bell'),
    onHit: () => bus.emit('lesson:hit'),
    onClose: () => {
      if (signal.aborted) return
      layout()
      if (celebration) bus.emit('ui:toast',{level:'success',text:celebration,durationMs:5500})
      celebration = ''
    },
    onComplete: ({score,rank}) => {
      const text = '🎓 '+state.profile.nickname+' 在机械院玩《带过最差的一届》拿下 '+rank+'（'+score+'分）！'
      celebration = text
      if (state.session.status === 'connected') bus.emit('chat:send',text)
    },
  })
  on('lesson:open', () => {
    if (state.panel || state.chatOpen || state.gameplay.mode !== 'free-roam' || lesson.isOpen()) return
    bus.emit('room:action',{type:'set-mode',mode:'worst-class'})
  })
  let activity: string | null = null
  let atMascot = false
  const promptActivity = () => wave.setPrompt(atMascot ? '按 E / 点击 逗杂口小浣熊' : activity)
  on('zakou:near', near => { atMascot = near; promptActivity() })
  on('wave8:prompt', prompt => {
    activity = prompt
    promptActivity()
    wave.setFreeRide(!!prompt?.endsWith('下车'))
  })
  on('wave8:gear', p => {
    wave.setGear(p && {
      helmet:p.hoodHp || p.shotgunShield ? {hp:p.hoodHp,shield:Number(p.shotgunShield)} : undefined,
      gun:p.shots, fish:p.throws,
    })
    wave.setStun(p?.stun ? 'vomit' : null,p?.stun)
  })
  let podium = false
  on('wave8:race', race => {
    const me = race?.racers.find(r=>r.id === state.session.localId)
    if (race?.phase === 'finished') {
      if (podium) return
      podium = true
      layout()
      wave.setPodium(race.racers.map(r=>({name:r.name,local:r===me,
        time:r.finishedMs ? (r.finishedMs/1000).toFixed(2)+' 秒' : '未完赛'})))
      return
    }
    if (podium) {
      podium = false
      wave.setPodium(null)
      layout()
    }
    wave.setRace(race && me ? {
      rank:me.rank,riders:race.racers.length,checkpoint:me.checkpointIndex,checkpoints:12,
      speedKmh:Math.abs(me.speed)*3.6,nitro:1-me.cooldownSec/7,ready:!me.cooldownSec && !me.boosting,
      countdown:race.phase === 'countdown' ? Math.ceil(race.countdownSec) as 1|2|3 : race.elapsedSec < .85 ? 0 : undefined,
    } : null)
  })
  let previousGear = ''
  on('gear:hud', ({fuel,time,web:ammo,root,immune,blocked}) => {
    const key = [Math.round(fuel*100), Math.ceil(time), ammo, root.toFixed(1), Math.ceil(immune), blocked, state.touch].join('/')
    if (key === previousGear) return
    previousGear = key
    gear.hidden = fuel<0 && !ammo && !immune
    tank.hidden = fuel<0
    web.hidden = !ammo
    bound.hidden = !immune
    if (fuel>=0) {
      bar.style.width = Math.round(100*fuel)+'%'
      value.textContent = '🚀 '+(blocked ? '暂停' : Math.round(fuel*100)+'%')+(time>0 ? ' · '+Math.ceil(time)+'s' : '')
    }
    if (ammo) {
      web.textContent = '🕸 蛛丝 '+ammo
      if (!state.touch) web.append(el('kbd','','F'))
    }
    if (immune) bound.textContent = root ? '🕸 束缚 '+root.toFixed(1)+'s' : '免控 '+Math.ceil(immune)+'s'
  })
  const veil = el('div', 'veil')
  const loading = createLoadingOverlay(context)
  const lobby = createLobbyModal(context)
  const top = createTopHudBar(context)
  const map = createTeleportMapDrawer(context, top.setPlace, colliderReady)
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
  hud.append(top.element, mode.element, mode.combat, ghost.element, top.sports, guide.element, conversation.element, touch.element)
  veil.append(panels.settings, panels.room, panels.map, panels.victory)
  surface.append(hud, veil, mode.blind, lobby.element, loading, solemn.element, feedback.element)
  root.append(surface)

  // Core owns successful teleports and the timer. Interpolate a single update
  // locally so both controls tick together even when the simulation is paused.
  let policy: TeleportPolicy | null = null
  let expires = 0
  let policyTimer: number | undefined
  function refreshPolicy() {
    window.clearTimeout(policyTimer)
    const { mode, hideSeek } = state.gameplay
    const hunt = mode === 'hide-and-seek' && life(state) !== 'ghost'
      && (hideSeek.phase === 'hiding' || hideSeek.phase === 'seeking')
    const blocked = hunt && (isBlind(state) || !isSeeker(state))
    const remaining = Math.max(0, expires - performance.now())
    const next: TeleportPolicy = {
      allowed: !blocked && (policy?.allowed ?? true),
      cooldownRemainingSec: Math.ceil(remaining / 1000),
      cooldownTotalSec: policy?.cooldownTotalSec ?? 0,
      reason: blocked ? (isBlind(state) ? '倒计时结束后解锁传送' : '躲藏者本局无法传送') : policy?.reason,
    }
    top.setTeleportPolicy(next)
    map.setTeleportPolicy(next)
    if (remaining > 0) policyTimer = window.setTimeout(refreshPolicy, Math.ceil(remaining % 1000 || 1000))
  }
  function setTeleportPolicy(next: TeleportPolicy | null) {
    const seconds = next?.cooldownRemainingSec ?? 0
    // The gameplay gate closes during recharge. The map renders that case
    // with a countdown and keeps role, life and arena restrictions explicit.
    policy = next && !next.reason && Number.isFinite(seconds) && seconds > 0 ? { ...next, allowed: true } : next
    expires = performance.now() + (Number.isFinite(seconds) ? Math.max(0, seconds) * 1000 : 0)
    refreshPolicy()
  }
  signal.addEventListener('abort', () => window.clearTimeout(policyTimer), { once: true })
  refreshPolicy()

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

  // Gameplay publishes changes only. Retain the last hint across temporary
  // panels, but discard it when the player leaves free roam or loses eligibility.
  let sports: SportsHud | null = null
  const canPlaySports = () => state.gameplay.mode === 'free-roam' && life(state) === 'alive'
  function refreshSports() {
    const current = hud.hidden || state.chatOpen ? null : sports
    top.setSports(current)
    touch.setSports(current)
  }
  on('sports:hud', next => {
    sports = next && canPlaySports() ? {
      ...next,
      sport: next.sport ?? (next.holdingBall ? 'basketball' : undefined),
      prompt: next.prompt?.trim() || (next.holdingBall ? '按 F / 点击 投篮' : ''),
    } : null
    refreshSports()
  })
  on('sports:score', event => {
    if (!canPlaySports() || !Number.isFinite(event.score)) return
    if (sports?.sport === event.sport && sports.score !== event.score) {
      sports = { ...sports, score: event.score }
      refreshSports()
    }
    if (!hud.hidden && !state.chatOpen) feedback.celebrate(event)
  })

  function updateTouch() {
    state.touch = state.preference === 'on'
      || (state.preference === 'auto' && (!!coarse?.matches || navigator.maxTouchPoints > 0))
    surface.classList.toggle('touch', state.touch)
  }

  function refreshHud() {
    zakou.hidden = state.profile.presetId !== 'raccoon' || life(state) !== 'alive'
    hud.dataset.life = life(state)
    hud.dataset.mode = state.gameplay.mode
    touch.show(!lesson.isOpen() && state.touch && state.ready && !state.panel && !state.chatOpen && !blind)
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
    if (sports) refreshSports()
    mode.blind.hidden = !blind
    veil.hidden = !state.ready || !state.panel || state.panel === 'lobby'
    veil.classList.toggle('celebrating', state.panel === 'victory')
    for (const [name, panel] of Object.entries(panels)) panel.hidden = !state.ready || state.panel !== name
    if (state.panel === 'map') map.refresh()
    else map.pause()
    updateTouch()
    refreshHud()
    const enabled = !hud.hidden && !state.chatOpen && !podium && !lesson.isOpen()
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
    if (!state.ready || state.panel || blind || lesson.isOpen()) return
    state.chatOpen = expanded
    layout()
    if (!expanded) document.getElementById('game-canvas')?.focus({ preventScroll: true })
  }

  function refreshGame() {
    if (sports && !canPlaySports()) {
      sports = null
      refreshSports()
    }
    top.refresh()
    refreshPolicy()
    guide.refresh()
    if (blind !== (state.ready && state.panel !== 'lobby' && isBlind(state))) layout()
    else refreshHud()
    victory.refresh()
    if (state.panel === 'map') map.refresh()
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
  on('world:interior-zone', zone => {
    state.interiorZone = zone
    top.refreshLocation()
  })
  let lastRescue = -Infinity
  on('physics:void-rescue', () => {
    const now = performance.now()
    if (now - lastRescue < 3500) return
    lastRescue = now
    bus.emit('ui:toast', { level: 'info', text: RESCUE_TEXT, durationMs: 2600 })
  })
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
    refreshHud()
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
    if (gameplay.mode === 'worst-class' && gameplay.lesson) {
      if (!lesson.isOpen()) {
        state.chatOpen = false
        lesson.open()
        layout()
      }
      lesson.sync(gameplay.lesson,state.session.localId,state.session.isHost)
    } else if (modeChanged) lesson.close()
    if (modeChanged) {
      feedback.clearTransient()
      mode.setActiveBuffs([])
      policy = null
      expires = 0
    }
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
  on('controls:sensitivity', ({ value }) => {
    state.settings = { ...state.settings, lookSensitivity: value }
    settings.refreshSensitivity()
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
    const fields = [...panel.querySelectorAll<HTMLElement>('button:enabled,input:enabled,a[href],[tabindex="0"]')]
      .filter(field => !field.closest('[hidden]'))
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

  function dispose() {
    state.interiorZone = null
    top.refreshLocation()
    sports = null
    refreshSports()
    solemn.dispose()
    lifetime.abort()
    lesson.dispose()
    wave.dispose()
    subscriptions.forEach(off => off())
    localFacing(bus).lockedYaw = null
    surface.remove()
    if (controlsEnabled === false) bus.emit('controls:enabled', true)
  }
  return { dispose, setTeleportPolicy, setActiveBuffs: mode.setActiveBuffs }
}

export function createUI(bus: IEventBus, colliderReady?: IWorldSystem['getChunkColliderReady']): CampusUI {
  let mounted: ReturnType<typeof mountCampus> | undefined
  return {
    mount(root, initialState) {
      mounted?.dispose()
      mounted = mountCampus(bus, root, initialState, colliderReady)
    },
    setTeleportPolicy(policy) {
      mounted?.setTeleportPolicy(policy)
    },
    setActiveBuffs(buffs) {
      mounted?.setActiveBuffs(buffs)
    },
    dispose() {
      mounted?.dispose()
      mounted = undefined
    },
  }
}
