import type { Vec3 } from '../types/world'

export const MECHANICAL_PLAZA: Vec3 = [295.5, -4.933220, 144.25]
export const LESSONS = {
  standard: ['普通课堂', 60000, '最后 15 秒，后门小窗双倍得分'],
  midterm: ['期中突击', 90000, '节奏逐渐加快，两轮集体刷手机'],
  'night-study': ['晚自习炼狱', 60000, '高频抓包，全程双倍得分'],
} as const
export type LessonPreset = keyof typeof LESSONS
export const antics = {
  phone: ['📱', '刷手机', '桌下刷手机', 100],
  gaming: ['🎮', '偷开黑', '偷开黑打游戏', 120],
  sleep: ['💤', '呼呼睡', '趴桌呼呼大睡', 90],
  noodles: ['🍜', '嗦米粉', '抽屉里偷嗦长沙米粉', 130],
  fish: ['🐟', '扔醋鱼', '传纸条扔西湖醋鱼', 160],
  music: ['🎧', '摇花手', '戴耳机摇花手', 140],
} as const
export type Antic = keyof typeof antics
export const kinds = Object.keys(antics) as Antic[]
export const grades = ['血压爆表进校医院', 'C 级实习助教', 'B 级佛系讲师', 'A 级王牌班主任', 'S 级机械院严师'] as const
const faculty = ['张制图教授', '王力学助教', '李液压班主任']

export interface Incident { id: number; desk: number; kind: Antic; at: number; until: number }
export interface Teacher {
  id: string
  name: string
  score: number
  combo: number
  maxCombo: number
  satisfaction: number
  misses: number
  mistakes: number
  busted: Record<Antic, number>
  caught: number[]
  last?: { desk: number; at: number; gain: number }
  rank: typeof grades[number]
}
export interface LessonSnapshot {
  phase: 'ready' | 'playing' | 'finished'
  preset: LessonPreset
  seed: number
  startedAt: number
  elapsed: number
  teachers: Teacher[]
  active: Incident[]
}
export type LessonAction =
  | { type: 'lesson-select'; preset: LessonPreset }
  | { type: 'lesson-start' | 'lesson-ready' }
  | { type: 'lesson-tap'; seed: number; desk: number; incident: number }

export function doublePoints(preset: LessonPreset, ms: number) {
  return preset === 'night-study' || (preset === 'standard' ? ms >= 45000
    : (ms >= 30000 && ms < 34000) || (ms >= 65000 && ms < 69000))
}

// Host generates the entire timetable once. Hits never change anyone else's next desk.
export function timetable(preset: LessonPreset, seed: number, random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 4294967296
}) {
  const events: Incident[] = []
  const busy = Array<number>(16).fill(0)
  const night = preset === 'night-study'
  const mid = preset === 'midterm'
  for (let at = 0; at < LESSONS[preset][1];) {
    const raid = mid && (at === 30000 || at === 65000)
    const fever = doublePoints(preset, at)
    const free = busy.map((_, i) => i).filter(i => busy[i] <= at)
    const count = raid ? 16 : at === 0 ? 3 : 1
    for (let i = 0; i < count && free.length; i++) {
      const desk = free.splice(Math.floor(random() * free.length), 1)[0]
      const kind = raid ? 'phone' : kinds[Math.floor(random() * kinds.length)]
      const until = busy[desk] = at + (raid ? 4000 : night ? 1800 : fever ? 2000 : 3200)
      events.push({ desk, at, until, kind, id: events.length + 1 })
    }
    if (mid) {
      const next = at + (raid ? 4000 : 1500 - Math.floor(at / 10000) * 100)
      const boundary = at < 30000 ? 30000 : at < 65000 ? 65000 : Infinity
      at = next + 3200 > boundary ? boundary : next
    } else if (night) at += 510
    else at = fever ? at + 700 : Math.min(45000, at + (at < 22000 ? 1500 : 1200))
  }
  return events
}

function teacher(id: string, name: string): Teacher {
  return { id, name, score: 0, combo: 0, maxCombo: 0, satisfaction: 100, misses: 0, mistakes: 0,
    caught: [], busted: { phone: 0, gaming: 0, sleep: 0, noodles: 0, fish: 0, music: 0 }, rank: grades[1] }
}
export const bustedCount = (t: Teacher) => kinds.reduce((total, key) => total + t.busted[key], 0)

function grade(t: Teacher) {
  t.rank = grades[t.satisfaction === 0 ? 0 : t.score >= 2800 ? 4 : t.score >= 1900 ? 3 : t.score >= 1000 ? 2 : 1]
}
function hit(t: Teacher, incident: Incident, double: boolean) {
  t.combo++
  t.maxCombo = Math.max(t.maxCombo, t.combo)
  t.busted[incident.kind]++
  t.satisfaction = Math.min(100, t.satisfaction + 3)
  const bonus = Math.min(50, Math.floor(t.combo / 3) * 10)
  const gain = (antics[incident.kind][3] + bonus) * (double ? 2 : 1)
  t.score += gain
  t.caught.push(incident.id)
  return gain
}

/** The room host is the only clock and scorekeeper. No per-mode timers or listeners. */
export class WorstClassMode {
  private data: LessonSnapshot = { phase: 'ready', preset: 'standard', seed: 0, startedAt: 0, elapsed: 0, teachers: [], active: [] }
  private events: Incident[] = []
  private origin = 0
  constructor(private readonly clock = Date.now, private readonly random?: () => number) {}

  get snapshot() { return structuredClone(this.data) }
  apply(snapshot: LessonSnapshot) {
    if (this.data.seed !== snapshot.seed)
      this.events = snapshot.phase === 'playing' ? timetable(snapshot.preset, snapshot.seed) : []
    this.data = structuredClone(snapshot)
    // On promotion resume the host's elapsed time, even on a clock-skewed machine.
    this.origin = this.clock() - snapshot.elapsed
  }

  reconcile(players: Map<string, string>) {
    const s = this.data
    if (s.phase !== 'playing') return
    const names = new Map(players)
    if (names.size === 1) faculty.forEach((name,i) => names.set('faculty-' + i, name))
    s.teachers = Array.from(names, ([id,name]) => {
      const t = s.teachers.find(item => item.id === id) ?? teacher(id,name)
      t.name = name
      return t
    })
  }

  action(action: LessonAction, actor: string, players: Map<string,string>, host: string) {
    const s = this.data
    if (!players.has(actor)) return false
    if (action.type === 'lesson-tap') {
      if (s.phase !== 'playing' || s.seed !== action.seed || !Number.isInteger(action.desk) || action.desk < 0 || action.desk > 15) return false
      const changed = this.update(true)
      const t = s.teachers.find(t => t.id === actor)
      if (!t || this.data.phase !== 'playing') return changed
      const event = s.active.find(e => e.desk === action.desk)
      if ((event?.id ?? 0) !== action.incident || (event && t.caught.includes(event.id))
        || (t.last?.desk === action.desk && s.elapsed - t.last.at < 550)) return changed
      const gain = event ? hit(t, event, doublePoints(s.preset,s.elapsed)) : -60
      if (!event) {
        t.mistakes++
        t.combo = 0
        t.satisfaction = Math.max(0, t.satisfaction - 12)
        t.score = Math.max(0,t.score - 60)
      }
      t.last = { desk: action.desk, at: s.elapsed, gain }
      grade(t)
      return true
    }
    if (actor !== host || s.phase === 'playing') return false
    if (action.type === 'lesson-ready' && s.phase === 'finished') {
      this.data = { phase:'ready', preset:s.preset, startedAt:0, elapsed:0, seed:0, teachers:[], active:[] }
      this.events = []
      return true
    }
    if (s.phase !== 'ready') return false
    if (action.type === 'lesson-select') {
      s.preset = action.preset
      return true
    }
    if (action.type !== 'lesson-start') return false
    this.origin = this.clock()
    s.startedAt = Date.now()
    s.seed = (s.seed + 1 + Math.floor(Math.random() * 0xfffffffe)) >>> 0 || 1
    this.events = timetable(s.preset, s.seed, this.random)
    s.phase = 'playing'
    s.elapsed = 0
    s.active = this.events.filter(e => !e.at)
    this.reconcile(players)
    return true
  }

  update(force = false) {
    const s = this.data
    if (s.phase !== 'playing') return false
    const duration = LESSONS[s.preset][1]
    const now = Math.max(s.elapsed, Math.min(duration, this.clock() - this.origin))
    if (!force && now < duration && now - s.elapsed < 200) return false
    const before = s.elapsed
    s.elapsed = now
    s.active = this.events.filter(e => e.at <= now && now < e.until)
    for (const t of s.teachers) {
      const ai = faculty.indexOf(t.name)
      for (const e of this.events) {
        if (e.at > now || e.until <= before) continue
        const delay = 480 + ((e.id * 137 + s.seed + ai * 109) % 980)
        if (ai >= 0 && t.id === 'faculty-' + ai && e.at + delay <= now && !t.caught.includes(e.id)
          && (Math.imul(e.id + ai * 41 + s.seed, 2654435761) >>> 0) % 100 < 54 - 10 * ai)
          hit(t, e, doublePoints(s.preset, e.at + delay))
        if (e.until <= now && !t.caught.includes(e.id)) {
          t.misses++
          t.combo = 0
          t.satisfaction = Math.max(0,t.satisfaction - 4)
        }
      }
      t.caught = t.caught.filter(id => s.active.some(e => e.id === id))
      grade(t)
    }
    if (now === duration) s.phase = 'finished'
    return now !== before
  }
}
