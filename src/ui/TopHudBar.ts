import { buildInviteUrl } from '../network/RoomCode'
import type { GameModeId } from '../types/gameplay'
import type { TimeOfDay } from '../types/world'
import { button, el, label, segment, type Context } from './dom'
import { icon } from './icons'

export function createTopHudBar({ bus, state, signal, open }: Context) {
  const element = el('header', 'top-hud')
  const location = el('div', 'glass landmark')
  const place = el('span', '', '东方红广场')
  location.append(icon('location'), place)

  const room = el('div', 'glass room-pill')
  const status = el('strong', 'room-status')
  const people = el('span', 'population')
  const count = el('span')
  people.append(icon('people'), count)
  const crown = el('span', 'host-badge', '👑')
  label(crown, '房主')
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
  const invite = button('复制邀请链接', 'icon-only invite', async () => {
    const { roomCode } = state.session
    if (!roomCode) return
    const url = buildInviteUrl(roomCode)
    try {
      await navigator.clipboard.writeText(url)
      if (!signal.aborted && roomCode === state.session.roomCode) {
        bus.emit('ui:toast', { level: 'success', text: '邀请链接已复制，发给同学一起玩吧！' })
      }
    } catch {
      if (signal.aborted || roomCode !== state.session.roomCode) return
      manual.value = url
      fallback.hidden = false
      element.classList.add('copying')
      manual.focus()
      manual.select()
      bus.emit('ui:toast', { level: 'warning', text: '浏览器未允许复制，请手动复制选中的链接。' })
    }
  }, 'copy')
  const enter = button('建房 / 进房', 'room-enter', () => open('room'))
  const leave = button('退房', 'room-leave', () => bus.emit('room:leave'), 'exit')
  room.append(status, people, crown, invite, enter, leave)

  const modes = segment<GameModeId>('游戏模式', [
    ['free-roam', '自由探索'], ['demolition', '炸校园'], ['hide-and-seek', '躲猫猫'],
  ], mode => bus.emit('room:action', { type: 'set-mode', mode }), 'glass mode-switch')
  const times = segment<TimeOfDay>('校园时间', [
    ['morning', '晨'], ['noon', '昼'], ['sunset', '夕'], ['night', '夜'],
  ], timeOfDay => bus.emit('room:action', { type: 'set-time', timeOfDay }), 'glass time-switch')
  const map = button('地标传送', 'glass hud-button map-button', () => open('map'), 'map')
  const settings = button('设置与换装', 'glass hud-button settings-button', () => open('settings'), 'settings')
  element.append(location, room, modes.element, times.element, map, settings, fallback)

  function refresh() {
    const { session } = state
    const online = !!session.roomCode
    status.textContent = session.status === 'connecting' ? '连接中'
      : session.status === 'reconnecting' ? '重连中' : session.roomCode || '离线'
    status.classList.toggle('online', online && !!session.hostId)
    status.title = online && !session.hostId ? '正在寻找房主' : status.textContent
    count.textContent = (session.peerIds.length + 1) + '人'
    crown.hidden = !online || !session.isHost
    invite.hidden = !online || session.status !== 'connected'
    if (invite.hidden) hideFallback()
    enter.hidden = online
    leave.hidden = !online
    modes.select(state.gameplay.mode)
    times.select(state.settings.timeOfDay)
  }
  function setPlace(name: string) {
    if (name !== place.textContent) {
      place.textContent = name
      location.title = name
    }
  }
  refresh()
  return { element, refresh, setPlace }
}
