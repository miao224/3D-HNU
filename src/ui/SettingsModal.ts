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
    label(input, title)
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
    }
    row.append(input, percent)
    return { row, title, update }
  }
  const bgm = slider('bgmVolume', '背景音乐 (BGM)')
  const sfx = slider('sfxVolume', '游戏音效 (SFX)')
  const mute = button('静音', 'quiet', () => bus.emit('ui:settings', { muted: !state.settings.muted }))
  sfx.row.append(mute)

  const sensitivityRow = el('div', 'sensitivity-row')
  const sensitivity = el('input', 'look-sensitivity')
  label(sensitivity, '视角灵敏度（鼠标 / 触控）')
  sensitivity.type = 'range'
  sensitivity.min = '0.2'
  sensitivity.max = '3.0'
  sensitivity.step = '0.05'
  sensitivity.defaultValue = '1.0'
  const multiplier = el('output', 'sensitivity-value')
  function normalizeSensitivity(value = 1) {
    return Number.isFinite(value) ? Math.max(.2, Math.min(3, Math.round(value * 20) / 20)) : 1
  }
  function refreshSensitivity() {
    const value = normalizeSensitivity(state.settings.lookSensitivity)
    sensitivity.value = String(value)
    multiplier.textContent = value.toFixed(2) + '×'
    sensitivity.setAttribute('aria-valuetext', multiplier.textContent)
  }
  function requestSensitivity(value: number) {
    // A drag ends with a change event for the last input value.
    if (state.settings.lookSensitivity === value) return
    // Core normally publishes the applied multiplier synchronously. Deliver it
    // directly when mounted without that settings handler, never twice.
    bus.emit('ui:settings', { lookSensitivity: value })
    if (state.settings.lookSensitivity !== value) bus.emit('controls:sensitivity', { value })
  }
  sensitivity.oninput = sensitivity.onchange = () => requestSensitivity(normalizeSensitivity(Number(sensitivity.value)))
  const reset = button('重置', 'quiet sensitivity-reset', () => requestSensitivity(1))
  reset.title = '重置视角灵敏度为 1.00×'
  sensitivityRow.append(sensitivity, multiplier, reset)
  for (const [title, field] of [
    ['画面质量', quality.element], [bgm.title, bgm.row], [sfx.title, sfx.row],
    ['镜头视角', camera.element], ['视角灵敏度', sensitivityRow], ['移动触控', touch.element],
  ] as const) {
    const row = el('section', 'setting')
    const heading = el('h3', '', title)
    if (field === sensitivityRow) {
      row.classList.add('sensitivity-setting')
      heading.append(el('small', '', '鼠标 / 触控'))
    }
    row.append(heading, field)
    if (field === bgm.row) row.append(el('small', 'quiet-zone-note', '东方红广场自动静音保持庄重'))
    controls.append(row)
  }

  const avatar = createAvatarPicker(context)
  const wardrobe = el('section', 'wardrobe')
  wardrobe.append(el('h3', '', '角色换装'), avatar.element)
  const solemn = button('查看先烈告示与免责声明', 'quiet', () => bus.emit('ui:open-solemn'))
  solemn.title = '查看庄重告示与免责声明'
  const cheatsheet = el('section', 'cheatsheet')
  cheatsheet.append(
    el('h3', '', '操作指南'), solemn,
    el('p', '', 'WASD 移动 · Shift 奔跑 · 空格跳跃 · 1 / 2 / 3 切换武器'),
    el('p', '', '锁定鼠标后移动环视 · V 切换视角 · 左键主动作 · 右键或 R 副动作 · E 交互'),
    el('p', '', '自由探索时靠近球，按 F 或点击射门、拾球或投篮。'),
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
    refreshSensitivity()
    pressed(mute, current.muted)
    avatar.refresh()
  }
  refresh()
  return { element, refresh, refreshSensitivity }
}
