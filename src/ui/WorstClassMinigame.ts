import { el } from './dom'

const antics = {
  phone: ['📱', '刷手机', '桌下刷手机', 100],
  gaming: ['🎮', '偷开黑', '偷开黑打游戏', 120],
  sleep: ['💤', '呼呼睡', '趴桌呼呼大睡', 90],
  noodles: ['🍜', '嗦米粉', '抽屉里偷嗦长沙米粉', 130],
  fish: ['🐟', '扔醋鱼', '传纸条扔西湖醋鱼', 160],
  music: ['🎧', '摇花手', '戴耳机摇花手', 140],
} as const
const studies = [
  ['📐', '三视图', '认真画三视图'],
  ['📝', '记笔记', '专心记机械原理笔记'],
] as const
const names = [
  '唐扭矩', '罗丝钉', '周小轴', '叶片', '钱传动', '宋齿轮', '傅里叶', '梁弯弯',
  '秦一图', '吴摩擦', '方程', '林连杆', '李小焊', '苏小车', '段弹簧', '马力',
]
const lines = [
  '「你们是我带过最差的一届！」',
  '「整栋机械院就你们班最吵！」',
  '「体育老师今天请假了，这节改上机械制图！」',
  '「别以为坐后排我就看不见你在笑！」',
  '「再讲最后两分钟，讲完这题就下课！」',
]
const BEST = '3dhnu_worst_class_best_v1'
const DURATION = 60_000
const FEVER = 45_000
type Antic = keyof typeof antics
const kinds = Object.keys(antics) as Antic[]

export interface WorstClassSummary {
  score: number
  rank: 'S 级机械院严师' | 'A 级王牌班主任' | 'B 级佛系讲师' | 'C 级实习助教' | '血压爆表进校医院'
  best: number
  maxCombo: number
  satisfaction: number
  busted: Record<Antic, number>
  misses: number
  mistakes: number
}

export interface WorstClassOptions {
  host?: HTMLElement
  onComplete?: (summary: WorstClassSummary) => void
  onClose?: () => void
}

function record(score: number) {
  let best = score
  try {
    const saved = Number(localStorage.getItem(BEST))
    if (Number.isSafeInteger(saved)) best = Math.max(score, saved)
    localStorage.setItem(BEST, String(best))
  } catch { /* Storage may be unavailable in private browsing. */ }
  return best
}

function control(text: string, className: string) {
  const button = el('button', className, text)
  button.type = 'button'
  return button
}

function makeDesk(name: string, index: number) {
  const button = control('', 'wc-desk')
  const tag = String(index + 1).padStart(2, '0') + ' ' + name
  const face = el('span', 'wc-face')
  face.setAttribute('aria-hidden', 'true')
  face.append(el('i'))
  const icon = el('span', 'wc-icon')
  const action = el('span', 'wc-action')
  button.append(el('span', 'wc-name', tag), face, icon, action)
  return { button, tag, icon, action, study: studies[(index + Math.floor(index / 4)) % 2],
    kind: null as Antic | null, until: 0 }
}
type Desk = ReturnType<typeof makeDesk>

function paint(desk: Desk, kind: Antic | null, until = 0, feedback = '') {
  const { button, tag, study } = desk
  const [icon, label, title] = kind ? antics[kind] : study
  desk.kind = kind
  desk.until = until
  button.dataset.state = feedback ? 'feedback' : kind ? 'slacker' : 'diligent'
  button.dataset.antic = kind ?? ''
  button.disabled = !!feedback
  button.title = tag + ' · ' + (feedback || title)
  button.setAttribute('aria-label', button.title)
  desk.icon.textContent = feedback ? (feedback.startsWith('+') ? '✓' : '!') : icon
  desk.action.textContent = feedback || label
}

/** Opening starts the clock. The host can suspend campus input until onClose. */
export class WorstClassMinigame {
  private readonly dialog = el('dialog', 'wc-game')
  private readonly desks = names.map(makeDesk)
  private readonly timer = el('strong', 'wc-time')
  private readonly scoreText = el('strong', 'wc-score')
  private readonly comboText = el('strong', 'wc-combo')
  private readonly mood = el('progress', 'wc-mood')
  private readonly progress = el('progress', 'wc-progress')
  private readonly speech = el('div', 'wc-speech')
  private readonly banner = el('div', 'wc-banner')
  private readonly board = el('div', 'wc-board')
  private readonly room = el('div', 'wc-room')
  private readonly results = el('section', 'wc-results')
  private readonly closeButton = control('×', 'wc-close')
  private lifetime?: AbortController
  private interval?: number
  private disposed = false
  private start = 0
  private nextSpawn = 0
  private fever = false
  private score = 0
  private combo = 0
  private maxCombo = 0
  private satisfaction = 100
  private misses = 0
  private mistakes = 0
  private busted!: Record<Antic, number>

  constructor(private readonly options: WorstClassOptions = {}) {
    this.dialog.setAttribute('aria-label', '机械院 · 带过最差的一届')
    this.closeButton.setAttribute('aria-label', '返回校园')
    this.mood.max = 100
    this.mood.setAttribute('aria-label', '班主任满意度')
    this.progress.max = DURATION
    this.progress.setAttribute('aria-label', '课堂进度')
    this.speech.setAttribute('role', 'status')
    const heading = el('header', 'wc-heading')
    heading.append(el('span', 'wc-seal', '机械院'), el('h2', '', '带过最差的一届'), this.closeButton)
    const stats = el('div', 'wc-stats')
    for (const [label, value] of [
      ['下课倒计时', this.timer], ['得分', this.scoreText], ['连击', this.comboText], ['班主任满意度', this.mood],
    ] as const) {
      const cell = el('div')
      cell.append(el('span', '', label), value)
      stats.append(cell)
    }
    this.board.append(heading, stats, this.speech, this.progress)
    const grid = el('div', 'wc-grid')
    grid.append(...this.desks.map(desk => desk.button))
    this.room.append(this.board, this.banner, grid)
    this.dialog.append(this.room, this.results)
  }

  isOpen() { return !!this.lifetime }

  open() {
    if (this.disposed || this.lifetime) return
    this.lifetime = new AbortController()
    const { signal } = this.lifetime
    const close = () => this.close()
    this.closeButton.addEventListener('click', close, { signal })
    this.dialog.addEventListener('cancel', close, { signal })
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      close()
    }, { capture: true, signal })
    for (const desk of this.desks) {
      desk.button.addEventListener('click', () => this.bust(desk), { signal })
    }
    const retry = control('再来一节课', 'wc-primary')
    retry.addEventListener('click', () => this.begin(), { signal })
    const leave = control('返回校园', 'wc-leave')
    leave.addEventListener('click', close, { signal })
    const actions = el('div', 'wc-controls')
    actions.append(retry, leave)
    this.results.replaceChildren(el('div'), actions)
    const host = this.options.host ?? document.body
    host.append(this.dialog)
    this.begin()
    if (this.dialog.showModal) this.dialog.showModal()
    else this.dialog.setAttribute('open', '')
  }

  close() {
    if (!this.lifetime) return
    this.stop()
    this.lifetime.abort()
    this.lifetime = undefined
    this.dialog.close?.()
    this.dialog.removeAttribute('open')
    this.dialog.remove()
    this.options.onClose?.()
  }

  dispose() {
    this.disposed = true
    this.close()
  }

  private stop() {
    window.clearInterval(this.interval)
    this.interval = undefined
  }

  private begin() {
    if (this.interval !== undefined) return
    this.results.hidden = true
    this.room.hidden = false
    this.fever = false
    this.room.dataset.fever = 'false'
    this.score = this.combo = this.maxCombo = this.misses = this.mistakes = 0
    this.satisfaction = 100
    this.busted = { phone: 0, gaming: 0, sleep: 0, noodles: 0, fish: 0, music: 0 }
    this.speech.textContent = '「上课！后排那位，把米粉收一收。」'
    this.banner.textContent = '点红桌抓摸鱼 · 误点 −60 分 · 漏抓断连击'
    this.start = performance.now()
    this.nextSpawn = 1500
    for (const desk of this.desks) paint(desk, null)
    for (let i = 0; i < 3; i++) this.spawn(0)
    this.refresh()
    this.progress.value = 0
    this.timer.textContent = '60s'
    this.interval = window.setInterval(() => this.tick(), 100)
    this.closeButton.focus()
  }

  private refresh() {
    this.scoreText.textContent = String(this.score)
    this.comboText.textContent = '×' + this.combo
    this.mood.value = this.satisfaction
    this.mood.title = this.satisfaction + ' / 100'
  }

  private spawn(now: number) {
    const available = this.desks.filter(desk => !desk.until)
    if (!available.length) return
    const desk = available[Math.floor(Math.random() * available.length)]
    const kind = kinds[Math.floor(Math.random() * kinds.length)]
    paint(desk, kind, now + (this.fever ? 2000 : 3200))
  }

  private tick() {
    const now = performance.now() - this.start
    if (now >= DURATION) {
      this.finish()
      return
    }
    this.progress.value = now
    const time = Math.ceil((DURATION - now) / 1000) + 's'
    if (this.timer.textContent !== time) this.timer.textContent = time
    if (!this.fever && now >= FEVER) {
      this.fever = true
      this.room.dataset.fever = 'true'
      this.banner.textContent = '👀 后门小窗暗中观察 · 连击得分 ×2'
      this.nextSpawn = now
    }
    for (const desk of this.desks) {
      if (!desk.until || now < desk.until) continue
      if (desk.kind) {
        this.misses++
        this.combo = 0
        this.satisfaction = Math.max(0, this.satisfaction - 4)
        this.refresh()
      }
      paint(desk, null)
    }
    if (now >= this.nextSpawn) {
      this.spawn(now)
      this.nextSpawn = now + (this.fever ? 700 : now < 22000 ? 1500 : 1200)
    }
  }

  private bust(desk: Desk) {
    if (this.interval === undefined || desk.button.disabled) return
    const now = performance.now() - this.start
    // Resolve deadlines between ticks, without penalizing a tap on an expiring target.
    const kind = desk.kind
    this.tick()
    if (this.interval === undefined || desk.kind !== kind) return
    if (kind) {
      this.busted[kind]++
      this.combo++
      this.maxCombo = Math.max(this.maxCombo, this.combo)
      const bonus = Math.min(50, Math.floor(this.combo / 3) * 10)
      const gain = (antics[kind][3] + bonus) * (this.fever ? 2 : 1)
      this.score += gain
      this.satisfaction = Math.min(100, this.satisfaction + 3)
      this.speech.textContent = lines[(this.combo - 1) % lines.length]
      paint(desk, null, now + 550, '+' + gain)
    } else {
      this.mistakes++
      this.combo = 0
      this.satisfaction = Math.max(0, this.satisfaction - 12)
      this.score = Math.max(0, this.score - 60)
      this.speech.textContent = '「老师我真在画齿轮三视图！」'
      paint(desk, null, now + 550, '−60')
    }
    if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.speech.animate?.([{ transform: 'scale(.92)', opacity: .65 }, { transform: 'scale(1)', opacity: 1 }], 140)
    }
    this.refresh()
  }

  private finish() {
    this.stop()
    const { score, satisfaction, maxCombo, misses, mistakes } = this
    const rank = satisfaction === 0 ? '血压爆表进校医院' : score >= 2800 ? 'S 级机械院严师'
      : score >= 1900 ? 'A 级王牌班主任' : score >= 1000 ? 'B 级佛系讲师' : 'C 级实习助教'
    const best = record(score)
    const breakdown = el('div', 'wc-breakdown')
    for (const kind of kinds) {
      const [icon, , title] = antics[kind]
      const row = el('div')
      row.append(el('span', '', icon + ' ' + title), el('b', '', '×' + this.busted[kind]))
      breakdown.append(row)
    }
    this.results.firstElementChild!.replaceChildren(
      el('span', 'wc-seal', '机械院 · 课堂记录'), el('h2', '', rank),
      el('strong', 'wc-total', score + ' 分'), el('p', '', '历史最高 ' + best + ' 分 · 最高连击 ×' + maxCombo),
      breakdown, el('p', '', '漏抓 ' + misses + ' · 误判 ' + mistakes + ' · 满意度 ' + satisfaction + '%'),
    )
    this.room.hidden = true
    this.results.hidden = false
    this.results.querySelector('button')?.focus()
    this.options.onComplete?.({ score, satisfaction, maxCombo, misses, mistakes, rank, best, busted: { ...this.busted } })
  }
}
