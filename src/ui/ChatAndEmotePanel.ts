import type { EmoteId } from '../types/avatar'
import { button, el, group, label, type Context } from './dom'

const emotes: [EmoteId, string][] = [
  ['wave', '挥手'], ['cheer', '欢呼'], ['dance', '跳舞'], ['sit', '坐下'],
]

export function createChatAndEmotePanel({ bus, on, state, chat, signal }: Context) {
  const element = el('section', 'chat-panel')
  element.setAttribute('aria-label', '聊天与表情')
  const log = el('div', 'chat-log')
  log.setAttribute('role', 'log')
  log.setAttribute('aria-live', 'polite')
  const form = el('form', 'chat-form')
  const input = el('input', 'chat-input')
  input.placeholder = '和同学说点什么…'
  input.maxLength = 240
  input.autocomplete = 'off'
  label(input, '聊天消息')
  const send = button('发送', 'send', () => {}, 'send')
  send.type = 'submit'
  const close = button('收起聊天', 'icon-only', () => chat(false), 'close')
  form.append(input, send, close)
  form.onsubmit = event => {
    event.preventDefault()
    const text = input.value.trim()
    if (!text) {
      chat(false)
      return
    }
    bus.emit('chat:send', text)
    input.value = ''
    input.focus()
  }
  const row = el('div', 'chat-row')
  const expand = button('聊天', 'glass chat-toggle', () => chat(true), 'chat')
  const tray = group('快捷表情', 'glass emotes')
  for (const [id, text] of emotes) {
    const item = button(text, 'emote', () => {
      bus.emit('avatar:emote', id)
      tray.classList.remove('show-emotes')
    })
    item.dataset.emote = id
    tray.append(item)
  }
  row.append(expand, tray)
  element.append(log, form, row)

  let fade: number | undefined
  function clearFade() {
    if (fade !== undefined) window.clearTimeout(fade)
    fade = undefined
  }
  signal.addEventListener('abort', clearFade, { once: true })
  let currentRoom = state.session.roomCode
  on('network:session', ({ roomCode }) => {
    if (roomCode === currentRoom) return
    currentRoom = roomCode
    clearFade()
    log.replaceChildren()
    log.classList.remove('recent')
    input.value = ''
  })
  on('chat:message', message => {
    const line = el('p', message.system ? 'chat-line system' : 'chat-line')
    line.append(el('b', '', message.senderName), el('span', '', message.text))
    log.append(line)
    while (log.childElementCount > 60) log.firstElementChild?.remove()
    log.scrollTop = log.scrollHeight
    clearFade()
    log.classList.add('recent')
    fade = window.setTimeout(() => log.classList.remove('recent'), 5500)
  })

  function refresh() {
    const expanded = state.chatOpen
    form.hidden = !expanded
    expand.hidden = expanded
    element.classList.toggle('expanded', expanded)
    expand.setAttribute('aria-expanded', String(expanded))
    tray.classList.remove('show-emotes')
    if (expanded) {
      log.scrollTop = log.scrollHeight
      input.focus({ preventScroll: true })
    }
  }

  function toggleEmotes() {
    tray.classList.toggle('show-emotes')
  }
  refresh()
  return { element, refresh, toggleEmotes }
}
