import { el } from './dom'
import {
  antics, kinds, LESSONS, WorstClassMode, doublePoints, bustedCount,
  type LessonAction, type LessonSnapshot, type LessonPreset, type Antic, type Teacher,
} from '../gameplay/WorstClassMode'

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
  dispatch?: (action: LessonAction) => void
  onLeave?: () => void
  onShout?: () => void
  onBell?: () => void
  onHit?: () => void
  canEscape?: () => boolean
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
    kind: null as Antic | null, incident: 0 }
}
type Desk = ReturnType<typeof makeDesk>

function paint(desk: Desk, kind: Antic | null, incident = 0, feedback = '') {
  const { button, tag, study } = desk
  const [icon, label, title] = kind ? antics[kind] : study
  desk.kind = kind
  desk.incident = incident
  button.dataset.state = feedback ? 'feedback' : kind ? 'slacker' : 'diligent'
  button.dataset.antic = kind ?? ''
  button.disabled = !!feedback
  button.title = tag + ' · ' + (feedback || title)
  button.setAttribute('aria-label', button.title)
  desk.icon.textContent = feedback ? (feedback.startsWith('+') ? '✓' : '!') : icon
  desk.action.textContent = feedback || label
}

/** Render host snapshots. Standalone callers can use the same rules with a local clock. */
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
  private readonly ready = el('section', 'wc-ready')
  private readonly ranking = el('aside', 'wc-ranking')
  private readonly rankLabel = el('strong','wc-position')
  private readonly standings = el('ol','wc-standings')
  private readonly back = control('返回校园','wc-back')
  private readonly start = control('敲响上课铃', 'wc-start')
  private readonly presets = new Map<LessonPreset,HTMLButtonElement>()
  private readonly retry = control('再来一节课', 'wc-primary')
  private readonly solo = new WorstClassMode(() => performance.now(), Math.random)
  private readonly local = new Map([['local','我']])
  private previous?: LessonSnapshot
  private lastRank = ''

  constructor(private readonly options: WorstClassOptions = {}) {
    this.dialog.setAttribute('aria-label', '机械院 · 带过最差的一届')
    this.closeButton.setAttribute('aria-label', '返回校园')
    this.mood.max = 100
    this.mood.setAttribute('aria-label', '班主任满意度')
    this.progress.max = 60000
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
    const courses = el('div','wc-courses')
    for (const key of Object.keys(LESSONS) as LessonPreset[]) {
      const [title,ms,description] = LESSONS[key]
      const item = control('', 'wc-course')
      item.append(el('b','',title),el('span','',ms/1000+' 秒'),el('small','',description))
      courses.append(item)
      this.presets.set(key,item)
    }
    const footer = el('div','wc-controls')
    footer.append(this.back,this.start)
    this.ready.append(el('span','wc-seal','机械院 · 选课单'),el('h2','','带过最差的一届'),
      el('p','','点红桌抓摸鱼，别冤枉认真听课的同学。'),courses,footer)
    this.ranking.append(el('h3','','🏆 机械院金牌严师榜'),this.rankLabel,this.standings)
    this.dialog.append(this.ready,this.room,this.results,this.ranking)
  }

  isOpen() { return !!this.lifetime }

  open() {
    if (this.disposed || this.lifetime) return
    this.lifetime = new AbortController()
    const { signal } = this.lifetime
    const close = () => this.options.onLeave ? this.options.onLeave() : this.close()
    this.closeButton.addEventListener('click',close,{signal})
    this.back.addEventListener('click',close,{signal})
    this.dialog.addEventListener('cancel', close, {signal})
    window.addEventListener('keydown', event => {
      if (this.options.canEscape?.() === false) return
      if (event.code === 'KeyC' && !event.repeat) this.options.onShout?.()
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      close()
    }, {capture:true,signal})
    this.presets.forEach((item,preset) => item.addEventListener('click',
      () => this.dispatch({type:'lesson-select',preset}),{signal}))
    this.start.addEventListener('click',() => this.dispatch({type:'lesson-start'}),{signal})
    this.desks.forEach((item,desk) => item.button.addEventListener('click', () => {
      if (this.previous?.phase === 'playing') this.dispatch({
        type:'lesson-tap', desk, seed:this.previous.seed, incident:item.incident,
      })
    }, {signal}))
    this.retry.addEventListener('click', () => {
      if (this.options.dispatch) this.dispatch({type:'lesson-ready'})
      else this.begin()
    }, {signal})
    const leave = control('返回校园', 'wc-leave')
    leave.addEventListener('click',close,{signal})
    const actions = el('div', 'wc-controls')
    actions.append(this.retry,leave)
    this.results.replaceChildren(el('div'),actions)
    const host = this.options.host ?? document.body
    host.append(this.dialog)
    if (!this.options.dispatch) this.begin()
    if (!this.options.dispatch && this.dialog.showModal) this.dialog.showModal()
    else this.dialog.setAttribute('open','')
  }

  close() {
    if (!this.lifetime) return
    this.stop()
    this.previous = undefined
    this.lastRank = ''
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
    this.stop()
    this.solo.apply({phase:'ready',seed:0,startedAt:0,preset:'standard',teachers:[],elapsed:0,active:[]})
    this.dispatch({type:'lesson-start'})
    this.interval = window.setInterval(() => {
      if (this.solo.update(true)) this.sync(this.solo.snapshot,'local',true)
    },100)
  }

  private dispatch(action: LessonAction) {
    if (this.options.dispatch) return this.options.dispatch(action)
    if (this.solo.action(action,'local',this.local,'local')) this.sync(this.solo.snapshot,'local',true)
  }

  sync(s: LessonSnapshot, local: string, host: boolean) {
    if (!this.lifetime) return
    const prev = this.previous
    const entering = prev?.phase !== s.phase || prev.seed !== s.seed
    this.previous = s
    this.dialog.dataset.phase = s.phase
    this.ready.hidden = s.phase !== 'ready'
    this.room.hidden = s.phase !== 'playing'
    this.results.hidden = s.phase !== 'finished'
    this.ranking.hidden = s.phase === 'ready'
    this.retry.hidden = !host
    if (s.phase === 'ready') {
      this.presets.forEach((item,id) => {
        item.disabled = !host
        item.setAttribute('aria-pressed',String(id === s.preset))
      })
      this.start.disabled = !host
      this.start.textContent = host ? '敲响上课铃' : '等房主开课'
      if (entering) this.start.focus()
      return
    }
    const rows = [...s.teachers].sort((a,b) => b.score-a.score || bustedCount(b)-bustedCount(a)
      || (a.id < b.id ? -1 : 1))
    const me = rows.find(t => t.id === local)
    this.rankLabel.textContent = me ? '第 '+(rows.indexOf(me)+1)+' / '+rows.length+' 名' : '旁听中'
    const key = s.phase + local + JSON.stringify(rows.map(t => [t.id,t.name,t.score,t.combo,t.rank,bustedCount(t)]))
    if (key !== this.lastRank) {
      this.lastRank = key
      this.standings.replaceChildren(...rows.map((t,i) => {
        const row = el('li', t === me ? 'wc-me' : '')
        row.append(el('b','', ['🥇','🥈','🥉'][i] ?? String(i+1)),el('span','',t.name),el('strong','',String(t.score)),
          el('small','',(s.phase === 'finished' ? t.rank : '连击 ×'+t.combo)+' · 抓包 '+bustedCount(t)))
        return row
      }))
    }
    if (s.phase === 'finished') {
      if (entering) {
        this.stop()
        this.options.onBell?.()
        if (me) this.finish(me)
        else this.results.firstElementChild!.replaceChildren(el('h2','','下课啦'))
      }
      return
    }
    const duration = LESSONS[s.preset][1]
    this.progress.max = duration
    this.progress.value = s.elapsed
    this.timer.textContent = Math.ceil((duration - s.elapsed) / 1000) + 's'
    const fever = doublePoints(s.preset,s.elapsed)
    this.room.dataset.fever = String(fever)
    this.banner.textContent = !fever ? LESSONS[s.preset][0]+' · 误点 −60 分 · 漏抓断连击'
      : s.preset === 'standard' ? '👀 后门小窗暗中观察 · 连击得分 ×2'
      : s.preset === 'midterm' ? '📱 全班集体低头刷手机 · 得分 ×2' : '🌙 晚自习炼狱 · 全程得分 ×2'
    if (entering) {
      this.options.onBell?.()
      this.closeButton.focus()
      this.speech.textContent = '「上课！后排那位，把米粉收一收。」'
    }
    this.scoreText.textContent = String(me?.score ?? 0)
    this.comboText.textContent = '×' + (me?.combo ?? 0)
    this.mood.value = me?.satisfaction ?? 100
    this.mood.title = this.mood.value + ' / 100'
    const last = me?.last
    const previous = prev?.teachers.find(t => t.id === local)?.last
    if (me && last && (last.at !== previous?.at || last.desk !== previous?.desk)) {
      if (last.gain > 0) this.options.onHit?.()
      this.speech.textContent = last.gain > 0 ? lines[(Math.max(1,me.combo)-1)%lines.length]
        : '「老师我真在画齿轮三视图！」'
      if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        this.speech.animate?.([{ opacity:.5 }, { opacity:1 }],140)
      }
    }
    this.desks.forEach((d,index) => {
      const active = s.active.find(e => e.desk === index)
      const event = active && !me?.caught.includes(active.id) ? active : undefined
      const feedback = last?.desk === index && s.elapsed - last.at < 550
        ? last.gain > 0 ? '+' + last.gain : '−60' : ''
      if (entering || d.incident !== (event?.id ?? 0) || !!feedback !== d.button.disabled)
        paint(d,event?.kind ?? null,event?.id,feedback)
    })
  }

  private finish({ score, satisfaction, maxCombo, misses, mistakes, rank, busted }: Teacher) {
    const best = record(score)
    const breakdown = el('div', 'wc-breakdown')
    for (const kind of kinds) {
      const [icon, , title] = antics[kind]
      const row = el('div')
      row.append(el('span', '', icon + ' ' + title), el('b', '', '×' + busted[kind]))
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
    this.options.onComplete?.({ score, satisfaction, maxCombo, misses, mistakes, rank, best, busted: { ...busted } })
  }
}
