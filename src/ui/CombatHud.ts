import { button, clock, el, holdButton, life, type Context } from './dom'
import { icon } from './icons'

const DOWNED_SECONDS = 20
const REVIVE_MS = 3000

/** Stats live in the mode panel. Damage feedback and rescue controls share the game layer. */
export function createCombatHud({ state, bus, signal, on }: Context) {
  const stats = el('div', 'combat-stats')
  const hp = el('div', 'hp-meter')
  hp.setAttribute('role', 'meter')
  hp.setAttribute('aria-label', '生命值')
  hp.setAttribute('aria-valuemin', '0')
  const hpBar = el('span', 'hp-fill')
  const hpLabel = el('strong', 'hp-label')
  hp.append(hpBar, hpLabel)
  const alive = el('span', 'combat-alive')
  const time = el('strong', 'brawl-time')
  const combo = el('span', 'combo-badge')
  stats.append(hp, alive, time, combo)

  const element = el('div', 'combat-hud')
  const marker = el('div', 'hitmarker')
  const hurt = el('div', 'hurt-pulse')
  marker.hidden = hurt.hidden = true
  marker.setAttribute('aria-hidden', 'true')
  hurt.setAttribute('aria-hidden', 'true')
  const flashes = new Map<HTMLElement, number>()
  function flash(node: HTMLElement, ms: number) {
    window.clearTimeout(flashes.get(node))
    node.hidden = false
    for (const animation of node.getAnimations?.() ?? []) animation.currentTime = 0
    flashes.set(node, window.setTimeout(() => {
      node.hidden = true
      flashes.delete(node)
    }, ms))
  }
  function clearEffects() {
    for (const [node, timer] of flashes) {
      window.clearTimeout(timer)
      node.hidden = true
    }
    flashes.clear()
  }
  on('gameplay:hitmarker', () => {
    if (!element.hidden && life(state) === 'alive') flash(marker, 210)
  })

  const downed = el('section', 'downed-overlay')
  const countdown = el('div', 'countdown-ring')
  countdown.setAttribute('role', 'timer')
  const remaining = el('strong', 'downed-time')
  const sos = button('[F] 呼救 (SOS)', 'sos-button', requestHelp, 'people')
  downed.append(countdown, remaining, sos)
  function requestHelp() {
    if (!element.hidden && !downed.hidden) bus.emit('room:action', { type: 'pvp-sos' })
  }
  on('gameplay:pvp-sos', ({ peerId }) => {
    const player = state.gameplay.demolitionMatch?.players[peerId]
    if (!player || peerId === state.session.localId || life(state) !== 'alive' || state.gameplay.mode !== 'demolition') return
    bus.emit('ui:toast', { text: player.nickname + ' 正在呼救，靠近后按住救援', level: 'warning' })
  })

  const rescue = el('section', 'revive-prompt')
  const ring = el('div', 'revive-ring')
  ring.setAttribute('role', 'progressbar')
  ring.setAttribute('aria-label', '救援进度')
  ring.setAttribute('aria-valuemin', '0')
  ring.setAttribute('aria-valuemax', '100')
  const prompt = el('strong', 'revive-label')
  const touch = button('按住救援', 'revive-button', () => {})
  touch.prepend(icon('people'))
  rescue.append(ring, prompt, touch)
  element.append(hurt, marker, downed, rescue)

  function progress(value: number) {
    const percent = Math.round(100 * Math.max(0, Math.min(1, value)))
    ring.style.setProperty('--progress', percent + '%')
    ring.setAttribute('aria-valuenow', String(percent))
    ring.textContent = percent + '%'
  }

  let heldTarget: string | undefined
  let holdTimer: number | undefined
  function stopHold(cancel = true) {
    if (!heldTarget) return
    const targetPeerId = heldTarget
    heldTarget = undefined
    window.clearInterval(holdTimer)
    holdTimer = undefined
    if (cancel && !signal.aborted && state.gameplay.revivePrompt?.targetPeerId === targetPeerId) {
      progress(0)
      bus.emit('room:action', { type: 'pvp-revive', targetPeerId, progress: 0 })
    }
  }
  function startHold() {
    const target = state.gameplay.revivePrompt
    if (heldTarget || element.hidden || rescue.hidden || !target) return
    const { targetPeerId } = target
    heldTarget = targetPeerId
    const started = performance.now()
    // This is visual progress and an intent. Only the host may actually revive
    // a player, after checking distance, life state and elapsed time.
    function advance() {
      const value = Math.min(1, (performance.now() - started) / REVIVE_MS)
      progress(value)
      if (value === 1) stopHold(false)
      bus.emit('room:action', { type: 'pvp-revive', targetPeerId, progress: value })
    }
    holdTimer = window.setInterval(advance, 100)
    advance()
  }
  const release = holdButton(touch, signal, down => down ? startHold() : stopHold())
  document.addEventListener('keydown', event => {
    if (element.hidden || event.isComposing || event.altKey || event.metaKey || event.ctrlKey
      || (event.target as HTMLElement | null)?.tagName === 'INPUT') return
    const help = event.code === 'KeyF' && !downed.hidden
    const revive = event.code === 'KeyE' && !rescue.hidden
    if (!help && !revive) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) {
      if (help) requestHelp()
      else startHold()
    }
  }, { signal, capture: true })
  document.addEventListener('keyup', event => { if (event.code === 'KeyE') stopHold() }, { signal })
  window.addEventListener('blur', () => stopHold(), { signal })
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopHold() }, { signal })

  let ticker: number | undefined
  let roundSeconds = -1
  let roundEnd = 0
  let downSeconds = -1
  let downEnd = 0
  function tick() {
    const now = performance.now()
    time.textContent = roundSeconds < 0 ? '自由练习' : clock((roundEnd - now) / 1000)
    if (downed.hidden) return
    const left = Math.max(0, (downEnd - now) / 1000)
    countdown.textContent = String(Math.ceil(left))
    countdown.style.setProperty('--progress', Math.min(100, 100 * left / DOWNED_SECONDS) + '%')
    remaining.textContent = '已倒地 · 剩余 ' + Math.ceil(left) + ' 秒'
  }
  function stopTicker() {
    if (ticker !== undefined) window.clearInterval(ticker)
    ticker = undefined
  }

  let previousHp: number | undefined
  function refresh() {
    const { gameplay, session } = state
    const match = gameplay.demolitionMatch
    const player = match?.players[session.localId]
    const local = life(state)
    const active = match?.phase === 'brawl-active'
    const inMode = gameplay.mode === 'demolition'
    const currentHp = gameplay.localHp ?? player?.hp ?? 100
    const maxHp = Math.max(1, gameplay.localMaxHp ?? player?.maxHp ?? 100)
    const target = gameplay.revivePrompt
    element.hidden = !inMode || !state.ready || !!state.panel || state.chatOpen || local === 'ghost'
    downed.hidden = element.hidden || local !== 'downed'
    rescue.hidden = element.hidden || local !== 'alive' || !target || target.distance > 3.2
    if (rescue.hidden || (heldTarget && heldTarget !== target?.targetPeerId)) {
      release()
      stopHold()
    }
    if (!rescue.hidden && target) {
      prompt.textContent = (state.touch ? '救援 ' : '按住 [E] 救援 ') + target.targetName
      touch.hidden = !state.touch
      if (!heldTarget) progress(target.progress)
    }
    if (element.hidden) clearEffects()
    else if (previousHp !== undefined && currentHp < previousHp) {
      hurt.style.setProperty('--hurt-from', -(gameplay.lastDamageDir ?? 0) + 'rad')
      flash(hurt, 480)
    }
    previousHp = inMode ? currentHp : undefined
    if (!inMode) {
      roundSeconds = downSeconds = -1
      stopTicker()
      return
    }
    hp.setAttribute('aria-valuemax', String(maxHp))
    hp.setAttribute('aria-valuenow', String(currentHp))
    hpLabel.textContent = Math.ceil(currentHp) + ' / ' + Math.ceil(maxHp) + ' HP'
    hpBar.style.transform = 'scaleX(' + Math.min(1, Math.max(0, currentHp / maxHp)) + ')'
    hp.classList.toggle('low-hp', currentHp <= maxHp * .3)
    const players = Object.values(match?.players ?? {})
    const count = players.length ? players.filter(p => p.lifeState === 'alive').length : session.peerIds.length + 1
    alive.textContent = '存活 ' + count
    combo.textContent = '连击 ×' + (match?.comboCount ?? 0)
    combo.classList.toggle('on-fire', !!match?.comboCount)

    const seconds = active ? match.timeLeft : -1
    if (seconds !== roundSeconds) {
      roundSeconds = seconds
      roundEnd = performance.now() + seconds * 1000
    }
    const down = local === 'downed' ? gameplay.downedTimeLeft ?? player?.downedTimeLeft ?? DOWNED_SECONDS : -1
    if (down !== downSeconds) {
      downSeconds = down
      downEnd = performance.now() + down * 1000
    }
    tick()
    if (!element.hidden && (active || down >= 0)) ticker ??= window.setInterval(tick, 100)
    else stopTicker()
  }
  signal.addEventListener('abort', () => {
    clearEffects()
    stopTicker()
    stopHold(false)
  }, { once: true })
  refresh()
  return { element, stats, refresh }
}
