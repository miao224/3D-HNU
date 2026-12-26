import type { CameraMode } from '../types/avatar'
import type { QualityTier } from '../types/world'
import { createAvatarPicker } from './AvatarPicker'
import { button, el, label, modal, pressed, segment, type Context, type TouchPreference } from './dom'

export function createSettingsModal(context: Context) {
  const { state, bus } = context
  const element = modal(context, '设置与换装', 'settings-modal')
  const layout = el('div', 'settings-layout')
  const controls = el('div', 'settings-controls')
  const quality = segment<QualityTier>('画面质量', [
    ['low', '低 / 流畅'], ['medium', '中 / 均衡'], ['high', '高 / 二次元极致'],
  ], quality => bus.emit('ui:settings', { quality }))
  const camera = segment<CameraMode>('镜头视角', [
    ['first-person', '第一人称'], ['third-person', '第三人称'],
  ], cameraMode => bus.emit('ui:settings', { cameraMode }))
  const touch = segment<TouchPreference>('移动触控', [
    ['auto', '自动'], ['on', '开启'], ['off', '关闭'],
  ], context.touchPreference)

  function slider(key: 'bgmVolume' | 'sfxVolume', title: string) {
    const row = el('div', 'volume-row')
    const input = el('input', key === 'bgmVolume' ? 'bgm-volume' : 'sfx-volume')
    label(input, key === 'bgmVolume' ? '主音量' : title)
    if (key === 'bgmVolume') row.setAttribute('aria-label', title)
    input.type = 'range'
    input.min = '0'
    input.max = '100'
    const percent = el('output')
    function update() {
      const value = state.settings[key] ?? state.settings.volume
      input.value = String(Math.round(value * 100))
      percent.textContent = input.value + '%'
    }
    input.oninput = () => {
      const value = Math.max(0, Math.min(1, Number(input.value) / 100))
      state.settings = { ...state.settings, [key]: value }
      update()
      bus.emit(key === 'bgmVolume' ? 'audio:bgm-volume' : 'audio:sfx-volume', value)
      if (key === 'bgmVolume') bus.emit('ui:settings', { volume: value })
    }
    row.append(input, percent)
    return { row, title, update }
  }
  const bgm = slider('bgmVolume', '背景音乐 (BGM)')
  const sfx = slider('sfxVolume', '游戏音效 (SFX)')
  const mute = button('静音', 'quiet', () => bus.emit('ui:settings', { muted: !state.settings.muted }))
  sfx.row.append(mute)
  for (const [title, field] of [
    ['画面质量', quality.element], [bgm.title, bgm.row], [sfx.title, sfx.row],
    ['镜头视角', camera.element], ['移动触控', touch.element],
  ] as const) {
    const row = el('section', 'setting')
    row.append(el('h3', '', title), field)
    if (field === bgm.row) row.append(el('small', 'quiet-zone-note', '东方红广场自动静音保持庄重'))
    controls.append(row)
  }

  const avatar = createAvatarPicker(context)
  const wardrobe = el('section', 'wardrobe')
  wardrobe.append(el('h3', '', '角色换装'), avatar.element)
  const solemn = button('查看先烈告示与免责声明', 'quiet', () => bus.emit('ui:open-solemn'))
  const cheatsheet = el('section', 'cheatsheet')
  cheatsheet.append(
    el('h3', '', '操作指南'), solemn,
    el('p', '', 'WASD 移动 · Shift 奔跑 · 空格跳跃 · 1 / 2 / 3 切换武器'),
    el('p', '', '右键拖动环视 · V 切换视角 · F 主动作 · R 副动作 · E 交互'),
    el('p', '', 'ESC 切换鼠标显示/隐藏 · T 气泡聊天 · M 设置 · H 玩法'),
    el('p', '', '倒地按 F 呼救，靠近后按住 E 救援。幽灵用空格上浮、Ctrl / C 下潜。'),
    el('p', '', '触屏左侧摇杆移动，推到边缘奔跑。滑动右侧空白处转动视角。'),
  )
  const credits = el('p')
  const assets = el('a', '', 'DigitalHNU · 资源署名')
  assets.href = import.meta.env.BASE_URL + 'assets/credits/README.md'
  const osm = el('a', '', '© OpenStreetMap contributors')
  osm.href = 'https://www.openstreetmap.org/copyright'
  for (const link of [assets, osm]) {
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }
  credits.append(assets, el('span', '', ' · '), osm)
  cheatsheet.append(credits)
  wardrobe.append(cheatsheet)
  layout.append(controls, wardrobe)
  element.append(layout)

  function refresh() {
    const current = state.settings
    quality.select(current.quality)
    camera.select(current.cameraMode)
    touch.select(state.preference)
    bgm.update()
    sfx.update()
    pressed(mute, current.muted)
    avatar.refresh()
  }
  refresh()
  return { element, refresh }
}
