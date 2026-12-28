import { button, el, group, pressed, type Context } from './dom'
import { icon } from './icons'
import { portraitArt, portraits } from './portraits'

export function createAvatarPicker({ bus, state }: Context) {
  const element = group('选择角色', 'avatar-picker')
  const choices = el('div', 'presets')
  const cards = portraits.map(preset => {
    const card = button(preset.name, 'preset', () => {
      if (state.ready) bus.emit('avatar:select', preset.id)
    })
    card.dataset.preset = preset.id
    const portrait = el('span', 'portrait')
    portrait.innerHTML = portraitArt(preset)
    card.prepend(portrait)
    card.append(icon('check'))
    choices.append(card)
    return card
  })
  // Keep the legacy five-card grid stable while exposing the new mascot card
  // beside it. It remains a normal selectable preset and is discoverable by
  // its data-preset attribute for keyboard and accessibility tooling.
  const raccoonCard = cards.find(card => card.dataset.preset === 'raccoon')
  raccoonCard?.remove()

  const file = el('input')
  file.type = 'file'
  file.accept = '.vrm'
  file.hidden = true
  const upload = button('导入自定义 .vrm 角色', 'upload', () => file.click(), 'upload')
  const note = el('small', 'upload-note')
  upload.append(note)
  function load(selected?: File) {
    if (!state.ready || !selected) return
    if (!/\.vrm$/i.test(selected.name)) {
      bus.emit('ui:toast', { level: 'warning', text: '请选择 .vrm 格式的角色文件。' })
      return
    }
    bus.emit('avatar:load-vrm', selected)
  }
  file.onchange = () => {
    load(file.files?.[0])
    file.value = ''
  }
  upload.ondragover = event => {
    event.preventDefault()
    upload.classList.add('dragging')
  }
  upload.ondragleave = () => upload.classList.remove('dragging')
  upload.ondrop = event => {
    event.preventDefault()
    upload.classList.remove('dragging')
    load(event.dataTransfer?.files[0])
  }

  function refresh() {
    const { presetId, customVrmName } = state.profile
    for (const card of cards) pressed(card, !customVrmName && presetId === card.dataset.preset)
    note.textContent = customVrmName || '可拖入 · 仅本机可见'
    pressed(upload, !!customVrmName)
  }

  element.append(choices)
  if (raccoonCard) element.append(raccoonCard)
  element.append(upload, file)
  refresh()
  return { element, refresh }
}
