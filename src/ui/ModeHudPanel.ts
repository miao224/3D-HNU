import { localFacing } from '../network/LocalFacing'
import { rankHunt, type HuntRound } from '../network/HuntRound'
import type { HideSeekPhase, WeaponId } from '../types/gameplay'
import type { HideSeekArenaId } from '../types/world'
import { createCombatHud } from './CombatHud'
import { button, clock, el, group, isBlind, isSeeker, isSolo, life, pressed, segment, type Context } from './dom'
import type { Icon } from './icons'

const weapons: [WeaponId, string, Icon][] = [
  ['c4', '1 C4', 'c4'], ['firework-rpg', '2 烟花RPG', 'rpg'], ['shock-grenade', '3 冲击雷', 'grenade'],
]
const phases: Record<HideSeekPhase, string> = {
  lobby: '等待开局', hiding: '藏身时间', seeking: '搜寻时间', 'round-end': '本局结束',
}
const arenaChoices: readonly [HideSeekArenaId, string, string][] = [
  ['core-academic', '核心教学圈(推荐)', '核心教学圈'],
  ['yuelu-hall', '书院礼堂', '书院礼堂'],
  ['full-campus', '桃子湖全图', '桃子湖全图'],
]
const durationChoices: readonly ['quick' | 'standard' | 'long', string][] = [
  ['quick', '快局 藏60s/搜12分'],
  ['standard', '标准 藏90s/搜20分(默认)'],
  ['long', '持久 藏120s/搜30分'],
]
export interface ActiveBuff {
  id: string
  label: string
  remainingSec: number
  accent?: string
}

function buffTray(signal: AbortSignal) {
  const element = group('生效中的道具', 'buff-tray')
  element.hidden = true
  let timer: number | undefined
  const pills = new Map<string, { node: HTMLElement; seconds: HTMLElement; end: number }>()
  function tick() {
    window.clearTimeout(timer)
    let wait = Infinity
    for (const [id, { node, seconds, end }] of pills) {
      const remaining = end - performance.now()
      if (remaining <= 0) {
        node.remove()
        pills.delete(id)
      } else {
        const text = Math.ceil(remaining / 1000) + 's'
        if (seconds.textContent !== text) seconds.textContent = text
        wait = Math.min(wait, remaining % 1000 || 1000)
      }
    }
    element.hidden = !pills.size
    if (pills.size) timer = window.setTimeout(tick, Math.ceil(wait))
  }
  signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
  function setActiveBuffs(next: readonly ActiveBuff[]) {
    for (const pill of pills.values()) pill.end = 0
    for (const buff of next) {
      if (!Number.isFinite(buff.remainingSec) || buff.remainingSec <= 0) continue
      let pill = pills.get(buff.id)
      if (!pill) {
        const node = el('span', 'buff-pill')
        const seconds = el('b')
        node.append(el('span'), seconds)
        element.append(node)
        pill = { node, seconds, end: 0 }
        pills.set(buff.id, pill)
      }
      const title = pill.node.firstElementChild!
      if (title.textContent !== buff.label) title.textContent = buff.label
      pill.node.style.setProperty('--accent', buff.accent || '#087864')
      pill.end = performance.now() + buff.remainingSec * 1000
    }
    tick()
  }
  return { element, setActiveBuffs }
}

export function createModeHudPanel(context: Context) {
  const { bus, state, signal, on } = context
  const facing = localFacing(bus)
  const element = el('section', 'glass mode-panel')
  const buffs = buffTray(signal)
  element.setAttribute('aria-label', '当前模式')
  const demolition = el('div', 'demolition')
  const combat = createCombatHud(context)
  const slots = group('武器选择', 'weapon-row')
  const items = weapons.map(([id, text, symbol]) => {
    const item = button(text, 'weapon-slot', () => bus.emit('gameplay:weapon', id), symbol)
    item.dataset.weapon = id
    slots.append(item)
    return item
  })
  const counter = el('span', 'damage-count')
  const restore = button('一键复原校园', 'restore', () => {
    if (isSolo(state)) bus.emit('room:action', { type: 'reset-damage' })
  }, 'restore')
  const automatic = el('span', 'auto-restore', '联机中每局重开自动复原')
  let minutes = '5'
  const setup = group('大乱斗设置', 'brawl-setup')
  const length = segment('大乱斗时长', [['3', '3m'], ['5', '5m'], ['8', '8m']], next => {
    minutes = next
    length.select(next)
  }, 'brawl-duration')
  length.select('5')
  const brawl = button('开启大乱斗（PVP / 单人4AI）', 'primary brawl-start', () => {
    if (!state.session.isHost) return
    bus.emit('room:action', { type: 'brawl-start', durationSec: 60 * Number(minutes), botsCount: isSolo(state) ? 4 : 0 })
  }, 'play')
  setup.append(length.element, brawl)
  demolition.append(combat.stats, slots, counter, restore, automatic, setup)

  const game = el('div', 'hide-seek')
  const summary = el('div', 'round-summary')
  const badge = el('strong', 'role-pill')
  const phase = el('span', 'phase')
  const time = el('b', 'timer')
  const counts = el('span', 'alive-count')
  const metaRow = el('div', 'hide-seek-meta')
  const arenaPill = el('span', 'arena-pill')
  const layout = el('span', 'layout-code')
  metaRow.append(arenaPill, layout)
  summary.append(badge, phase, time, counts)

  const arenaSection = el('div', 'preset-group arena-group')
  const arenaTitle = el('span', 'preset-label', '游玩区域')
  const arenaPresets = group('游玩区域', 'arena-presets')
  for (const [arenaId, labelText] of arenaChoices) {
    const choice = button(labelText, 'quiet preset-chip', () => bus.emit('room:action', { type: 'set-arena', arenaId }))
    choice.dataset.arena = arenaId
    choice.dataset.value = arenaId
    arenaPresets.append(choice)
  }
  arenaSection.append(arenaTitle, arenaPresets)

  const durationSection = el('div', 'preset-group duration-group')
  const durationTitle = el('span', 'preset-label', '对局时长')
  const duration = group('对局时长', 'duration-presets')
  for (const [preset, labelText] of durationChoices) {
    const choice = button(labelText, 'quiet preset-chip', () => bus.emit('room:action', { type: 'set-duration', preset }))
    choice.dataset.preset = preset
    choice.dataset.value = preset
    duration.append(choice)
  }
  durationSection.append(durationTitle, duration)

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
  const lock = button('锁定朝向', 'quiet', () => bus.emit('controls:interact'), 'lock')
  const taunt = button('口哨挑衅', 'quiet', () => bus.emit('controls:secondary'), 'whistle')
  on('gameplay:prop-lock', yaw => {
    facing.lockedYaw = yaw
    pressed(lock, yaw !== null)
  })
  actions.append(choose, lock, taunt)
  const board = el('section', 'kite-board')
  const head = el('header')
  const chase = el('span', 'kite-pulse')
  head.append(el('strong', '', '实时溜鬼排行榜'), chase)
  const ranking = el('ol', 'kite-ranking')
  board.append(head, ranking)
  function refreshBoard(round: HuntRound) {
    const rows = (round.leaderboard ?? []).filter(row => row.team === 'hider').sort(rankHunt)
    board.hidden = state.gameplay.mode !== 'hide-and-seek' || round.phase !== 'seeking' || !rows.length
    if (board.hidden) return
    const me = rows.find(row => row.peerId === state.session.localId)
    const rate = me?.kiteRate
    chase.hidden = !rate || me?.caught || life(state) !== 'alive'
    const message = chase.hidden ? '' : '被盯上了！溜鬼加分中 +' + Number(rate!.toFixed(1)) + '/s'
    if (chase.textContent !== message) chase.textContent = message
    ranking.replaceChildren(...rows.slice(0, 3).map((row, i) => {
      const line = el('li', row.peerId === state.session.localId ? 'is-local' : '')
      line.append(el('b', 'kite-rank', String(i + 1)), el('strong', 'kite-name', row.nickname),
        el('span', '', '溜鬼 ' + row.sightSeconds.toFixed(1) + 's'),
        el('b', '', Math.round(row.kiteScore) + '分'),
        el('span', 'kite-status' + (row.caught ? ' caught' : ''), row.caught ? '已淘汰' : '存活'))
      return line
    }))
  }
  game.append(summary, metaRow, arenaSection, durationSection, start, actions, props)
  element.append(demolition, game, buffs.element, board)

  const blind = el('section', 'blindfold')
  blind.setAttribute('role', 'status')
  const count = el('strong', 'blind-count')
  blind.append(
    el('span', 'blind-badge', '搜寻者 · 蒙眼中'), count,
    el('h2', '', '藏好了吗？'), el('p', '', '倒计时结束后解锁传送'),
  )

  let timer: number | undefined
  let phaseEnds = 0
  let seconds = -1
  let currentPhase: HideSeekPhase | undefined
  function tick() {
    const left = Math.max(0, Math.ceil((phaseEnds - performance.now()) / 1000))
    time.textContent = clock(left)
    count.textContent = String(left).padStart(2, '0')
  }
  function stopTimer() {
    if (timer !== undefined) window.clearInterval(timer)
    timer = undefined
  }
  signal.addEventListener('abort', stopTimer, { once: true })

  function morph(propId: string | null) {
    bus.emit('room:action', { type: 'morph', propId })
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
    combat.refresh()
    const local = life(state)
    refreshBoard(hideSeek)
    element.hidden = mode === 'worst-class' || mode === 'bike-race' || mode === 'free-roam' || (local === 'ghost' && board.hidden)
    element.classList.toggle('spectating', local === 'ghost')
    demolition.hidden = mode !== 'demolition'
    game.hidden = mode !== 'hide-and-seek' || local === 'ghost'
    blind.hidden = !isBlind(state)
    if (!demolition.hidden) {
      for (const item of items) pressed(item, state.weapon === item.dataset.weapon)
      const damage = Object.values(demolitionDamage)
      counter.textContent = '已破坏 ' + damage.filter(target => target.destroyed).length + ' / ' + damage.length
      const sandbox = !state.gameplay.demolitionMatch || state.gameplay.demolitionMatch.phase === 'sandbox'
      slots.hidden = local !== 'alive'
      setup.hidden = !sandbox || local !== 'alive' || !state.session.isHost
      brawl.disabled = !state.session.isHost || (!isSolo(state) && state.session.status !== 'connected')
      restore.hidden = restore.disabled = !isSolo(state) || local !== 'alive'
      automatic.hidden = isSolo(state)
    }

    const active = !element.hidden && !game.hidden && (hideSeek.phase === 'hiding' || hideSeek.phase === 'seeking')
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
    const activeArena: HideSeekArenaId = hideSeek.arenaId ?? 'core-academic'
    const activePreset = hideSeek.durationPreset ?? 'standard'
    const arenaShort = state.hideSeekArenas?.find(a => a.id === activeArena)?.name
      ?? arenaChoices.find(([id]) => id === activeArena)?.[2]
      ?? '核心教学圈'
    arenaPill.textContent = '区域 · ' + arenaShort
    layout.hidden = hideSeek.layoutSeed === undefined
    if (hideSeek.layoutSeed !== undefined) {
      layout.textContent = '随机布景 #' + (hideSeek.layoutSeed & 0xffff).toString(16).toUpperCase().padStart(4, '0')
    }
    const showSetup = state.session.isHost && !active
    start.hidden = !showSetup
    arenaSection.hidden = !showSetup
    durationSection.hidden = !showSetup
    for (const item of arenaPresets.children) pressed(item, (item as HTMLElement).dataset.arena === activeArena)
    for (const item of duration.children) pressed(item, (item as HTMLElement).dataset.preset === activePreset)
    const preview = !active && state.session.status === 'offline'
    actions.hidden = !preview && (!active || seeker || caught)
    lock.hidden = taunt.hidden = preview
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
  return { element, blind, combat: combat.element, refresh, rebuild, setActiveBuffs: buffs.setActiveBuffs }
}
