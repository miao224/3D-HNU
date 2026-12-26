import { el, life, type Context } from './dom'

export function createGhostHud({ state }: Context) {
  const element = el('section', 'ghost-hud')
  element.setAttribute('role', 'status')
  const banner = el('strong', 'ghost-banner', '👻 幽灵观战模式 · 穿墙自由飞行 · 存活玩家看不见你')
  const hint = el('span', 'ghost-controls')
  element.append(banner, hint)
  function refresh() {
    element.hidden = life(state) !== 'ghost'
    if (element.hidden) return
    hint.textContent = state.touch
      ? '按住上浮或下潜 · 点聊天发送幽灵气泡'
      : 'Space 上浮 · Ctrl/C 下潜 · Shift 加速 · T 幽灵气泡聊天'
  }
  refresh()
  return { element, refresh }
}
