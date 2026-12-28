import type { Context } from './dom'
import { button, el } from './dom'
import type { GameModeId } from '../types/gameplay'

const copy: Record<GameModeId, { title: string; body: string }> = {
  'worst-class': { title: '带过最差的一届', body: '由房主选课并开课。点红桌抓摸鱼，误判扣 60 分，漏抓断连击。普通课堂最后 15 秒双倍，期中有两轮手机突袭，晚自习全程双倍。下课按得分排名，按 ESC 返回校园。' },
  'bike-race': { title: '共享单车大赛', body: 'W 加速，S 刹车，A / D 转向。Shift 冲刺，R 响铃，手机可点按钮。沿路面箭头依次穿过 12 道旗门，绿色加速带补充氮气。' },
  'free-roam': { title: '自由探索', body: 'WASD 移动 · Shift 冲刺 · Space 跳跃 · V 切换视角。手机用左摇杆和右侧按钮。操场中圈拾取喷气背包，跳起后长按跳跃喷射。雷霆胖蛛侠按 F 发射蛛丝。操场旁按 E 骑共享单车，再按 E 下车。传送机械院，按 E 玩《带过最差的一届》。点地图传送，走进现代建筑探索楼层，也能在楼里躲猫猫。' },
  demolition: { title: '炸校园', body: '1 C4 · 2 烟花火箭筒 · 3 冲击雷，看抛物线瞄准。中圈背包可飞行 40 秒，拾取蛛丝后按 F 发射。大乱斗倒地后按 F 呼救，靠近后按住 E 救援。联机每局重开自动复原。铭记历史，尊敬革命先烈。毛主席雕像、岳麓山、红楼、大礼堂、岳麓书院、老图书馆遗址等红色与文保历史建筑永久保护，禁止爆破。' },
  'hide-and-seek': { title: '躲猫猫', body: '默认躲藏 90 秒、搜寻 20 分钟，可选 12 / 20 / 30 分钟。每局随机布景，提供 14 种室内外道具。单人找出 5 个 AI，联机按人数随机抽取搜寻者。瞄准 16 米内的可疑道具发射霰弹。躲藏者进入搜寻者视野每秒得 10 分，在 20 米内移动每秒得 15 分。捡到蛛丝后按 F 发射。变身时无法喷射。躲藏者本局无法传送，搜寻者只能在活动区域内传送，冷却 22 秒。' },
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
    const loot = mode === 'demolition' || mode === 'hide-and-seek'
      ? ' 靠近蓝紫金宝箱自动开箱，⚡ 雷霆 MJ 宝箱送两发蛛丝。灭建国的头套自动护身，Q 贺晨光的枪向后射击，G 西湖醋鱼眩晕 2.2 秒。' : ''
    text.textContent = copy[mode].body + loot + (mode === 'worst-class' ? '' : ' ' + shared)
    show(mode !== 'worst-class' && localStorage.getItem('3dhnu_guide_seen_' + mode) !== '1')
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
