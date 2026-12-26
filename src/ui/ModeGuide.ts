import type { Context } from './dom'
import { button, el } from './dom'
import type { GameModeId } from '../types/gameplay'

const copy: Record<GameModeId, { title: string; body: string }> = {
  'free-roam': { title: '自由探索', body: 'WASD 移动 · Shift 冲刺 · Space 跳跃 · V 切换视角 · M 选择地标。手机使用左摇杆和右侧按钮。' },
  demolition: { title: '炸校园', body: '1 C4 · 2 烟花火箭筒 · 3 冲击雷，爆破现代临时设施后可一键复原。铭记历史，尊敬革命先烈。毛主席雕像、岳麓山、红楼、大礼堂、岳麓书院、老图书馆遗址等红色与文保历史建筑永久保护，禁止爆破。' },
  'hide-and-seek': { title: '躲猫猫', body: '默认 60 秒躲藏 + 7 分钟搜寻。每局装饰随机刷新，躲藏者变身道具，搜寻者扫描。单人会生成 5 个 AI 道具。' },
}

export function createModeGuide(context: Context) {
  const card = el('section', 'mode-guide')
  const title = el('strong')
  const text = el('p')
  const close = button('知道了', 'quiet', () => collapse())
  const pill = button('? 玩法', 'guide-pill', () => toggle())
  card.append(title, text, close)
  let mode: GameModeId = context.state.gameplay.mode
  let timer: number | undefined
  let open = false
  const seen = (m: GameModeId) => localStorage.getItem('3dhnu_guide_seen_' + m) === '1'
  function render() { title.textContent = copy[mode].title + ' · 玩法'; text.textContent = copy[mode].body }
  function collapse() { open = false; card.classList.remove('visible'); pill.hidden = false; localStorage.setItem('3dhnu_guide_seen_' + mode, '1'); if (timer) window.clearTimeout(timer) }
  function toggle() { open = !open; card.classList.toggle('visible', open); pill.hidden = open }
  function refresh(next = context.state.gameplay.mode) {
    if (next !== mode) { mode = next; render(); if (!seen(mode)) { open = true; card.classList.add('visible'); pill.hidden = true; timer = undefined } else collapse() }
  }
  context.on('gameplay:state', state => refresh(state.mode))
  context.on('ui:toggle-guide', () => toggle())
  window.addEventListener('keydown', event => { if (event.key.toLowerCase() === 'h' && !(event.target instanceof HTMLInputElement)) toggle() }, { signal: context.signal })
  render()
  context.signal.addEventListener('abort', () => { if (timer) window.clearTimeout(timer); timer = undefined; collapse() }, { once: true })
  card.hidden = true
  pill.hidden = true
  const root = el('div', 'mode-guide-wrap')
  root.append(card, pill)
  return { element: root, refresh, dispose: () => { if (timer) window.clearTimeout(timer); timer = undefined } }
}
