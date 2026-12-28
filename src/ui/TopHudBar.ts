import { buildInviteUrl } from '../network/RoomCode'
import type { GameModeId } from '../types/gameplay'
import type { SportsHud } from '../types/ui'
import type { TimeOfDay } from '../types/world'
import { button, el, label, segment, type Context, type TeleportPolicy } from './dom'
import { icon, sportIcon } from './icons'

export const modeChoices: [GameModeId,string][] = [
  ['free-roam', '自由探索'], ['demolition', '炸校园'], ['hide-and-seek', '躲猫猫'],
  ['bike-race', '🚲 单车大赛'], ['worst-class', '🎓 最差一届'],
]

export function createTopHudBar({ bus, state, signal, open }: Context) {
  const element = el('header', 'top-hud')
  const location = el('div', 'glass landmark')
  const place = el('span', 'outdoor-place', '东方红广场')
  const indoor = el('div', 'indoor-location')
  indoor.setAttribute('role', 'status')
  const building = el('span', 'indoor-building')
  const floor = el('b', 'indoor-floor')
  const roomLabel = el('span', 'indoor-room')
  indoor.append(building, floor, roomLabel)
  location.append(icon('location'), place, indoor)
  function refreshLocation() {
    const zone = state.interiorZone
    indoor.hidden = !zone
    place.hidden = !!zone
    location.classList.toggle('indoors', !!zone)
    building.textContent = zone ? '室内 · ' + zone.buildingName : ''
    floor.textContent = zone ? zone.floor + 'F' : ''
    roomLabel.textContent = zone ? zone.roomLabel : ''
    location.title = zone ? (building.textContent + ' · ' + floor.textContent + ' ' + zone.roomLabel).trim()
      : place.textContent || ''
  }

  const room = el('div', 'glass room-pill')
  const summary = el('div', 'room-summary')
  summary.setAttribute('role', 'status')
  summary.setAttribute('aria-atomic', 'true')
  const status = el('strong', 'room-status')
  const phase = el('span', 'room-phase')
  const people = el('span', 'population')
  const count = el('span')
  people.append(count)
  const crown = el('span', 'host-badge', '👑')
  label(crown, '房主')
  const separator = el('span', 'room-separator', ' · ')
  summary.append(status, separator, phase, people, crown)
  const fallback = el('div', 'glass copy-fallback')
  const manual = el('input', 'manual-invite')
  manual.readOnly = true
  label(manual, '手动复制邀请链接')
  function hideFallback() {
    fallback.hidden = true
    element.classList.remove('copying')
  }
  manual.onclick = () => manual.select()
  manual.onkeydown = event => { if (event.key === 'Escape') hideFallback() }
  fallback.addEventListener('focusout', event => {
    if (!(event.relatedTarget instanceof Node) || !fallback.contains(event.relatedTarget)) hideFallback()
  }, { signal })
  fallback.append(manual, button('关闭手动复制', 'icon-only', hideFallback, 'close'))
  hideFallback()
  const inviteCode = () => state.session.roomCode ?? state.session.retry?.roomCode
  const invite = button('复制邀请链接', 'icon-only invite', async () => {
    const roomCode = inviteCode()
    if (!roomCode) return
    const url = buildInviteUrl(roomCode)
    try {
      await navigator.clipboard.writeText(url)
      if (!signal.aborted && roomCode === inviteCode()) {
        bus.emit('ui:toast', { level: 'success', text: '邀请链接已复制，发给同学一起玩吧！' })
      }
    } catch {
      if (signal.aborted || roomCode !== inviteCode()) return
      manual.value = url
      fallback.hidden = false
      element.classList.add('copying')
      manual.focus()
      manual.select()
      bus.emit('ui:toast', { level: 'warning', text: '浏览器未允许复制，请手动复制选中的链接。' })
    }
  }, 'copy')
  const enter = button('建房 / 进房', 'room-enter', () => open('room'))
  const retry = button('重试', 'room-retry', () => bus.emit('room:retry'))
  const claim = button('开房', 'room-claim', () => bus.emit('room:claim'))
  claim.title = '暂未发现该房间房主，请核对房间号或点此作为新房主开房'
  const leave = button('退房', 'room-leave', () => bus.emit('room:leave'), 'exit')
  room.append(summary, retry, claim, invite, enter, leave)

  const modes = segment<GameModeId>('游戏模式', modeChoices, mode => bus.emit('room:action', { type: 'set-mode', mode }), 'glass mode-switch')
  const times = segment<TimeOfDay>('校园时间', [
    ['morning', '晨'], ['noon', '昼'], ['sunset', '夕'], ['night', '夜'],
  ], timeOfDay => bus.emit('room:action', { type: 'set-time', timeOfDay }), 'glass time-switch')
  const map = button('地标传送', 'glass hud-button map-button', () => open('map'), 'map')
  const cooldown = el('span', 'hud-teleport-status')
  cooldown.hidden = true
  map.append(cooldown)
  function setTeleportPolicy(policy: TeleportPolicy) {
    const seconds = Math.ceil(policy.cooldownRemainingSec)
    cooldown.hidden = policy.allowed && seconds <= 0
    cooldown.textContent = cooldown.hidden ? '' : policy.allowed ? '传送 ' + seconds + 's' : '仅预览'
    map.classList.toggle('has-policy', !cooldown.hidden)
    label(map, cooldown.hidden ? '地标传送' : '地标传送 · ' + (policy.reason || cooldown.textContent))
  }
  const settings = button('设置与换装', 'glass hud-button settings-button', () => open('settings'), 'settings')
  const places = el('div','hud-places')
  const tools = el('div','hud-tools')
  places.append(location,room,fallback)
  tools.append(times.element,map,settings)
  element.append(places, modes.element, tools)

  // This status sits above the emote bar, outside the header's responsive grid.
  const sports = el('div', 'glass sports-hud')
  sports.setAttribute('role', 'status')
  sports.setAttribute('aria-atomic', 'true')
  sports.hidden = true
  const prompt = el('button', 'sports-prompt')
  prompt.type = 'button'
  prompt.onclick = () => {
    if (!signal.aborted && !sports.hidden && !prompt.hidden) bus.emit('sports:interact')
  }
  const score = el('strong', 'sports-score')
  sports.append(prompt, score)
  function setSports(next: SportsHud | null) {
    const sport = next?.sport
    prompt.textContent = next?.prompt || ''
    prompt.hidden = !prompt.textContent
    score.textContent = sport && Number.isFinite(next.score) ? sportIcon[sport] + ' ' + next.score : ''
    score.hidden = !score.textContent
    sports.dataset.sport = sport ?? ''
    sports.hidden = prompt.hidden && score.hidden
  }

  function refresh() {
    const { session } = state
    const code = inviteCode()
    const online = session.status === 'connected' && !!session.hostId
    status.textContent = code || '离线'
    status.classList.toggle('online', online)
    separator.hidden = phase.hidden = !code
    phase.textContent = !code ? '' : session.status === 'offline' ? '连接失败'
      : session.status === 'connecting' ? '连接中…'
      : session.status === 'reconnecting' ? '重连中…'
      : !session.hostId ? '寻主中…' : session.peerIds.length ? '' : '房主 '
    people.hidden = !online
    const path = session.path === 'direct' ? '直连' : session.path === 'mixed' ? '直连+中继' : '中继'
    count.textContent = !online ? '' : session.peerIds.length ? (session.peerIds.length + 1) + '人 · ' + path : '1人'
    crown.hidden = !online || !session.isHost
    claim.hidden = !session.retry || session.status !== 'connected' || !!session.hostId || !!session.peerIds.length
    retry.hidden = !session.retry || session.status !== 'offline'
    invite.hidden = !code
    if (invite.hidden) hideFallback()
    enter.hidden = !!code
    leave.hidden = !code
    modes.select(state.gameplay.mode)
    times.select(state.settings.timeOfDay)
  }
  function setPlace(name: string) {
    if (name !== place.textContent) {
      place.textContent = name
      if (!state.interiorZone) location.title = name
    }
  }
  refreshLocation()
  refresh()
  return { element, sports, refresh, refreshLocation, setPlace, setTeleportPolicy, setSports }
}
