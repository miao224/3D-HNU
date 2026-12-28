import type { EmoteId } from '../types/avatar'
import { button, el, group, label, life, type Context } from './dom'

const emotes: [EmoteId, string][] = [
  ['zakou', '\ud83e\udd9d 杂口！'],
  ['wave', '挥手'], ['cheer', '欢呼'], ['dance', '跳舞'], ['sit', '坐下'],
]
const phrases = ['先合作炸他！', '别炸我，结盟！', '救救我！', '我在楼里！', '哈哈炸飞了！']

export function createChatAndEmotePanel({ bus, on, state, chat, signal }: Context) {
  const element = el('section', 'chat-panel')
  element.setAttribute('aria-label', '聊天与表情')
  const log = el('div', 'chat-log')
  log.setAttribute('role', 'log')
  log.setAttribute('aria-live', 'polite')
  const form = el('form', 'chat-form')
  const channel = el('strong', 'chat-channel', '👻 幽灵频道 · 仅其他幽灵可见')
  const quick = group('快捷气泡', 'quick-phrases')
  const input = el('input', 'chat-input')
  input.placeholder = '和同学说点什么…'
  input.maxLength = 240
  input.autocomplete = 'off'
  input.enterKeyHint = 'send'
  label(input, '聊天消息')
  const send = button('发送', 'send', () => {}, 'send')
  send.type = 'submit'
  const close = button('收起聊天', 'icon-only', () => chat(false), 'close')
  form.append(input, send, close)
  let composing = false
  const submit = (value: string) => {
    if (!state.chatOpen) return
    const text = value.trim()
    // Core forwards this one intent. The network manager emits the same
    // authenticated chat:message and chat:bubble pair locally and remotely.
    if (text) bus.emit('chat:send', text)
    input.value = ''
    chat(false)
  }
  input.addEventListener('compositionstart', () => { composing = true }, { signal })
  input.addEventListener('compositionend', () => { composing = false }, { signal })
  input.addEventListener('keydown', event => {
    event.stopPropagation()
    if (composing || event.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault()
      if (event.key === 'Enter') submit(input.value)
      else chat(false)
    }
  }, { signal })
  form.onsubmit = event => {
    event.preventDefault()
    if (!composing) submit(input.value)
  }
  for (const phrase of phrases) {
    const chip = button(phrase, 'quick-phrase', () => submit(phrase))
    chip.onpointerdown = event => event.preventDefault()
    quick.append(chip)
  }
  const row = el('div', 'chat-row')
  const expand = button('聊天', 'glass chat-toggle', () => bus.emit('chat:open-input'), 'chat')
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
  element.append(log, channel, quick, form, row)

  let fade: number | undefined
  function clearFade() {
    if (fade !== undefined) window.clearTimeout(fade)
    fade = undefined
  }
  signal.addEventListener('abort', clearFade, { once: true })
  let currentRoom = state.session.roomCode
  let ghost = life(state) === 'ghost'
  let wasOpen = false
  on('chat:open-input', () => {
    chat(true)
    if (state.chatOpen) input.focus({ preventScroll: true })
  })
  on('network:session', ({ roomCode }) => {
    if (roomCode === currentRoom) return
    currentRoom = roomCode
    clearFade()
    log.replaceChildren()
    log.classList.remove('recent')
    input.value = ''
  })
  on('chat:message', message => {
    if (message.channel === 'ghost' && life(state) !== 'ghost') return
    const line = el('p', message.system ? 'chat-line system' : 'chat-line')
    if (message.channel === 'ghost') {
      line.classList.add('ghost-message')
      line.append(el('strong', 'ghost-tag', '[幽灵]'))
    }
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
    const nextGhost = life(state) === 'ghost'
    if (ghost !== nextGhost) {
      ghost = nextGhost
      // Never carry a ghost draft or its message history into a living round.
      input.value = ''
      if (!ghost) for (const line of [...log.children]) {
        if (line.classList.contains('ghost-message')) line.remove()
      }
    }
    channel.hidden = !expanded || !ghost
    quick.hidden = !expanded || !state.touch
    element.classList.toggle('ghost-channel', ghost)
    form.hidden = !expanded
    expand.hidden = expanded
    element.classList.toggle('expanded', expanded)
    expand.setAttribute('aria-expanded', String(expanded))
    if (expanded === wasOpen) return
    wasOpen = expanded
    tray.classList.remove('show-emotes')
    if (expanded) {
      log.scrollTop = log.scrollHeight
      input.focus({ preventScroll: true })
    } else {
      composing = false
      input.value = ''
      input.blur?.()
    }
  }

  function toggleEmotes() {
    tray.classList.toggle('show-emotes')
  }
  refresh()
  return { element, refresh, toggleEmotes, isComposing: () => composing }
}
