import type { Context } from './dom'
import { button, el } from './dom'
import type { GameModeId } from '../types/gameplay'

const copy: Record<GameModeId, { title: string; body: string }> = {
  'free-roam': { title: '自由探索', body: 'WASD 移动 · Shift 冲刺 · Space 跳跃 · V 切换视角。手机用左摇杆和右侧按钮。点地图传送，走进现代建筑探索楼层，也能在楼里躲猫猫。' },
  demolition: { title: '炸校园', body: '1 C4 · 2 烟花火箭筒 · 3 冲击雷，看抛物线瞄准。大乱斗倒地后按 F 呼救，靠近后按住 E 救援。联机每局重开自动复原。铭记历史，尊敬革命先烈。毛主席雕像、岳麓山、红楼、大礼堂、岳麓书院、老图书馆遗址等红色与文保历史建筑永久保护，禁止爆破。' },
  'hide-and-seek': { title: '躲猫猫', body: '默认躲藏 90 秒、搜寻 10 分钟（支持 6/10/15 分钟三档预设），可选「核心教学圈」「书院礼堂」「桃子湖全图」三档游玩区域。每局随机布景，提供 14 种室内外可变身道具，单人有 5 个 AI 道具。躲藏者可进楼变身道具，搜寻者用扫描找人。' },
}
const shared = 'ESC 切换鼠标显示/隐藏 · T 气泡聊天。全模式出局后可幽灵飞行，幽灵频道仅幽灵可见。'

export function createModeGuide(context: Context) {
  const card = el('section', 'mode-guide')
  const title = el('strong')
  const text = el('p')
  const close = button('知道了', 'quiet', () => collapse())
  const pill = button('? 玩法', 'guide-pill', () => toggle())
  card.append(title, text, close)
  let mode: GameModeId = context.state.gameplay.mode
  let open = false
  function show(expanded: boolean) {
    open = expanded
    card.classList.toggle('visible', open)
    card.hidden = !open
    pill.hidden = open
    pill.setAttribute('aria-expanded', String(open))
  }
  function render() {
    title.textContent = copy[mode].title + ' · 玩法'
    text.textContent = copy[mode].body + ' ' + shared
    show(localStorage.getItem('3dhnu_guide_seen_' + mode) !== '1')
  }
  function collapse() {
    show(false)
    localStorage.setItem('3dhnu_guide_seen_' + mode, '1')
  }
  function toggle() {
    if (context.state.panel || context.state.chatOpen || !context.state.ready) return
    if (open) collapse()
    else show(true)
  }
  function refresh(next = context.state.gameplay.mode) {
    if (next !== mode) {
      mode = next
      render()
    }
  }
  context.on('ui:toggle-guide', () => toggle())
  window.addEventListener('keydown', event => {
    if (!event.isComposing && !event.repeat && event.key.toLowerCase() === 'h'
      && (event.target as HTMLElement | null)?.tagName !== 'INPUT') toggle()
  }, { signal: context.signal })
  render()
  const root = el('div', 'mode-guide-wrap')
  root.append(card, pill)
  return { element: root, refresh }
}
