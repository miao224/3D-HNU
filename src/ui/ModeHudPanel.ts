import { localFacing } from '../network/LocalFacing'
import type { HideSeekPhase, WeaponId } from '../types/gameplay'
import { button, el, group, isBlind, isSeeker, pressed, type Context } from './dom'
import type { Icon } from './icons'

const weapons: [WeaponId, string, Icon][] = [
  ['c4', '1 C4', 'c4'], ['firework-rpg', '2 烟花RPG', 'rpg'], ['shock-grenade', '3 冲击雷', 'grenade'],
]
const phases: Record<HideSeekPhase, string> = {
  lobby: '等待开局', hiding: '藏身时间', seeking: '搜寻时间', 'round-end': '本局结束',
}
const whistleText = '吹了一声口哨，来找我呀！'

/** One short, synthesized whistle. The chat cue works over the existing protocol. */
function whistle(context: Context) {
  let audio: AudioContext | undefined
  let last = -Infinity
  const { state, signal } = context
  signal.addEventListener('abort', () => { void audio?.close() }, { once: true })
  return () => {
    if (state.settings.muted || !state.settings.volume || !globalThis.AudioContext) return
    if (Date.now() - last < 1500) return
    last = Date.now()
    try {
      audio ??= new AudioContext()
      const tone = audio.createOscillator()
      const gain = audio.createGain()
      const t = audio.currentTime
      tone.frequency.setValueAtTime(1150, t)
      tone.frequency.exponentialRampToValueAtTime(1900, t + 0.16)
      tone.frequency.exponentialRampToValueAtTime(1500, t + 0.45)
      gain.gain.setValueAtTime(0, t)
      gain.gain.linearRampToValueAtTime(0.09 * state.settings.volume, t + 0.04)
      gain.gain.linearRampToValueAtTime(0, t + 0.48)
      tone.connect(gain).connect(audio.destination)
      tone.start(t)
      tone.stop(t + 0.5)
      if (audio.state === 'suspended') void audio.resume().catch(() => {})
    } catch {
      // Text still reaches the other players if audio output is unavailable.
    }
  }
}

export function createModeHudPanel(context: Context) {
  const { bus, state, signal, on } = context
  const facing = localFacing(bus)
  const element = el('section', 'glass mode-panel')
  element.setAttribute('aria-label', '当前模式')
  const demolition = el('div', 'demolition')
  const slots = group('武器选择', 'weapon-row')
  const items = weapons.map(([id, text, symbol]) => {
    const item = button(text, 'weapon-slot', () => bus.emit('gameplay:weapon', id), symbol)
    item.dataset.weapon = id
    slots.append(item)
    return item
  })
  const counter = el('span', 'damage-count')
  const restore = button('一键复原校园', 'restore', () => bus.emit('room:action', { type: 'reset-damage' }), 'restore')
  demolition.append(slots, counter, restore)

  const game = el('div', 'hide-seek')
  const summary = el('div', 'round-summary')
  const badge = el('strong', 'role-pill')
  const phase = el('span', 'phase')
  const time = el('b', 'timer')
  const counts = el('span', 'alive-count')
  summary.append(badge, phase, time, counts)
  const start = button('开始新一局', 'primary round-start', () => {
    bus.emit('room:action', { type: 'start-round' })
  }, 'play')
  const actions = el('div', 'hider-actions')
  const props = group('可变身道具', 'props')
  props.hidden = true
  const choose = button('变身道具栏', 'quiet', () => {
    props.hidden = !props.hidden
    choose.setAttribute('aria-expanded', String(!props.hidden))
  }, 'box')
  choose.setAttribute('aria-expanded', 'false')
  const lock = button('锁定朝向', 'quiet', () => {
    facing.lockedYaw = facing.lockedYaw === null ? facing.yaw : null
    pressed(lock, facing.lockedYaw !== null)
    const text = facing.lockedYaw === null ? '已解除朝向锁定' : '已固定道具朝向，仍可自由观察。'
    bus.emit('ui:toast', { text, level: 'info' })
  }, 'lock')
  const playWhistle = whistle(context)
  let lastTaunt = -Infinity
  const taunt = button('口哨挑衅', 'quiet', () => {
    if (Date.now() - lastTaunt < 3000) return
    lastTaunt = Date.now()
    playWhistle()
    bus.emit('chat:send', whistleText)
  }, 'whistle')
  on('chat:message', message => {
    if (state.gameplay.mode === 'hide-and-seek' && message.text === whistleText
      && message.senderId !== state.session.localId && !message.system) playWhistle()
  })
  actions.append(choose, lock, taunt)
  game.append(summary, start, actions, props)
  element.append(demolition, game)

  const blind = el('section', 'blindfold')
  blind.setAttribute('role', 'status')
  const count = el('strong', 'blind-count')
  blind.append(
    el('span', 'blind-badge', '搜寻者 · 蒙眼中'), count,
    el('h2', '', '藏好了吗？'), el('p', '', '倒计时结束后，开始搜寻！'),
  )

  let timer: number | undefined
  let phaseEnds = 0
  let seconds = -1
  let currentPhase: HideSeekPhase | undefined
  function tick() {
    const left = Math.max(0, Math.ceil((phaseEnds - performance.now()) / 1000))
    time.textContent = String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0')
    count.textContent = String(left).padStart(2, '0')
  }
  function stopTimer() {
    if (timer !== undefined) window.clearInterval(timer)
    timer = undefined
  }
  signal.addEventListener('abort', stopTimer, { once: true })

  function morph(propId: string | null) {
    bus.emit('room:action', { type: 'morph', propId })
    // A guest's prop also travels in its pose. Snapshots only contain round state.
    if (state.morphedProp !== propId) bus.emit('avatar:morph', propId)
    props.hidden = true
    choose.setAttribute('aria-expanded', 'false')
  }

  function rebuild() {
    props.replaceChildren()
    const clear = button('解除变身', 'prop', () => morph(null))
    props.append(clear)
    for (const prop of state.propCatalog) {
      const item = button(prop.name, 'prop', () => morph(prop.id))
      item.dataset.prop = prop.id
      props.append(item)
    }
    if (!state.propCatalog.length) props.append(el('span', 'hint', '此区域暂无可用道具'))
  }

  function refresh() {
    const { mode, demolitionDamage, hideSeek } = state.gameplay
    element.hidden = mode === 'free-roam'
    demolition.hidden = mode !== 'demolition'
    game.hidden = mode !== 'hide-and-seek'
    blind.hidden = !isBlind(state)
    if (!demolition.hidden) {
      for (const item of items) pressed(item, state.weapon === item.dataset.weapon)
      const damage = Object.values(demolitionDamage)
      counter.textContent = '已破坏 ' + damage.filter(target => target.destroyed).length + ' / ' + damage.length
    }

    const active = !game.hidden && (hideSeek.phase === 'hiding' || hideSeek.phase === 'seeking')
    if (active && (currentPhase !== hideSeek.phase || seconds !== hideSeek.timeLeft)) {
      currentPhase = hideSeek.phase
      seconds = hideSeek.timeLeft
      phaseEnds = performance.now() + seconds * 1000
      tick()
      timer ??= window.setInterval(tick, 250)
    } else if (!active) {
      stopTimer()
      currentPhase = undefined
    }
    const seeker = isSeeker(state)
    const caught = hideSeek.caughtIds.includes(state.session.localId)
    const total = state.session.peerIds.length + 1 + hideSeek.soloBotsCount
    const alive = Math.max(0, total - hideSeek.seekerIds.length - hideSeek.caughtIds.length)
    badge.textContent = !active ? '躲猫猫' : seeker ? '搜寻者' : caught ? '已被抓' : '躲藏者'
    phase.textContent = hideSeek.phase === 'round-end' && hideSeek.winner
      ? (hideSeek.winner === 'hiders' ? '躲藏者获胜' : '搜寻者获胜') : phases[hideSeek.phase]
    time.hidden = !active
    counts.textContent = '存活 ' + alive + ' · 抓到 ' + hideSeek.caughtIds.length
    counts.hidden = hideSeek.phase === 'lobby'
    start.hidden = !state.session.isHost || active
    actions.hidden = !active || seeker || caught
    if (actions.hidden) {
      props.hidden = true
      choose.setAttribute('aria-expanded', 'false')
    }
    if (actions.hidden || !state.morphedProp) facing.lockedYaw = null
    lock.disabled = !state.morphedProp
    pressed(lock, facing.lockedYaw !== null)
    for (const item of props.children) {
      if (item.tagName === 'BUTTON') pressed(item, (item as HTMLButtonElement).dataset.prop === state.morphedProp)
    }
  }

  rebuild()
  refresh()
  return { element, blind, refresh, rebuild }
}
