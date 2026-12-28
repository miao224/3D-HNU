import { campusNickname } from '../core/Nickname'
import { parseRoomCode, readRoomCodeFromUrl, ROOM_CODE_ERROR } from '../network/RoomCode'
import { createAvatarPicker } from './AvatarPicker'
import { modeChoices } from './TopHudBar'
import { button, el, label, segment, modal, readPreference, savePreference, type Context } from './dom'
import { icon } from './icons'

function roomOptions({ bus, state, open }: Context, enter: () => void, choose?: () => void) {
  const element = el('div', 'room-options')
  const create = button('创建联机房间', 'create-button', () => {
    if (!state.ready) return
    enter()
    open(null)
    choose?.()
    bus.emit('room:create')
  }, 'people')
  create.append(el('small', '', '免费中继 · 自动直连'))
  const form = el('form', 'join-form')
  const code = el('input', 'room-code')
  label(code, '4–6 位房间码或邀请链接')
  code.placeholder = '房间码或邀请链接'
  code.setAttribute('autocapitalize', 'characters')
  code.autocomplete = 'off'
  code.spellcheck = false
  code.value = readRoomCodeFromUrl() ?? ''
  if (code.value) {
    form.classList.add('invited')
    form.setAttribute('aria-label', '已收到房间邀请')
  }
  code.oninput = () => {
    // Preserve incomplete and invalid input so it cannot become a different room.
    const parsed = parseRoomCode(code.value)
    if (parsed && code.value !== parsed) code.value = parsed
    code.removeAttribute('aria-invalid')
    form.classList.remove('invited')
  }
  const join = button('加入房间', 'join-button', () => {}, 'arrow')
  join.type = 'submit'
  form.onsubmit = event => {
    event.preventDefault()
    if (!state.ready) return
    const value = parseRoomCode(code.value)
    if (!value) {
      code.setAttribute('aria-invalid', 'true')
      code.focus()
      bus.emit('ui:toast', { level: 'warning', text: ROOM_CODE_ERROR })
      return
    }
    enter()
    open(null)
    bus.emit('room:join', value)
  }
  form.append(icon('ticket'), code, join)
  element.append(create, form)
  return element
}

export function createLobbyModal(context: Context) {
  const { state, bus, open } = context
  const element = el('section', 'lobby campus-scene')
  element.setAttribute('role', 'dialog')
  element.setAttribute('aria-modal', 'true')
  element.setAttribute('aria-label', '3D-HNU · 千年学府二次元漫游')
  element.tabIndex = -1
  const petals = el('div', 'petals')
  petals.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < 12; i++) petals.append(el('i'))
  const hero = el('header', 'campus-title')
  const title = el('h1')
  title.append(el('strong', '', '3D-HNU'), el('span', 'title-separator', ' · '), el('span', 'subtitle', '千年学府二次元漫游'))
  hero.append(title)
  const card = el('div', 'glass welcome-card')
  const intro = el('header', 'welcome-heading')
  intro.append(icon('sparkle'), el('h2', '', '入校登记'))
  const nameField = el('label', 'nickname')
  const nickname = el('input')
  nickname.value = campusNickname(readPreference('nickname') || state.profile.nickname)
  nickname.oninput = event => {
    // Native maxlength counts UTF-16 units and would clip pasted emoji or
    // whitespace before the same normalization used by the network profile.
    if (!(event as InputEvent)?.isComposing && Array.from(nickname.value).length > 12) {
      nickname.value = nickname.value.trim() ? campusNickname(nickname.value) : ''
    }
  }
  nickname.setAttribute('autocomplete', 'nickname')
  nickname.placeholder = '1–12 个字符'
  label(nickname, '我的校园昵称')
  nameField.append(icon('user'), el('span', '', '我的校园昵称'), nickname, icon('edit'))
  const identity = el('div', 'lobby-identity')
  identity.append(nameField, el('small', 'nickname-help', '1–12 个字符 · 联机时将显示在头顶名牌与聊天中'))

  let selected = state.gameplay.mode
  const modes = segment('入校模式', modeChoices, id => {
    modes.select(selected = id)
  }, 'lobby-modes')
  modes.select(selected)
  function enter() {
    const value = campusNickname(nickname.value)
    nickname.value = value
    savePreference('nickname', value)
    bus.emit('ui:nickname', value)
  }
  function choose() {
    if (selected !== state.gameplay.mode) bus.emit('room:action', {type:'set-mode',mode:selected})
  }
  const avatar = createAvatarPicker(context)
  const solo = button('单人立刻开玩', 'primary solo-button', () => {
    if (!state.ready) return
    enter()
    if (readRoomCodeFromUrl()) bus.emit('room:leave')
    open(null)
    choose()
  }, 'play')
  solo.append(icon('next'))
  nickname.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      nickname.blur()
    }
  }
  const options = roomOptions(context, enter, choose)
  card.append(intro, identity, modes.element, avatar.element, solo, options)
  element.append(petals, hero, card)

  const room = modal(context, '联机大厅', 'room-modal')
  room.append(
    el('p', 'hint', '复制邀请链接，或输入同学的 4–6 位房间码、粘贴邀请链接。通过公共中继联机，请勿发送隐私信息。'),
    roomOptions(context, () => {}),
  )
  return { element, room, refresh: avatar.refresh }
}
