import { el } from './dom'

export type MemeItem = 'helmet' | 'gun' | 'fish'
export interface MemeGear {
  helmet?: { hp: number; shield: number }
  gun?: number
  fish?: number
}

export interface BikeRaceHud {
  rank: number
  riders: number
  checkpoint: number
  checkpoints: number
  speedKmh: number
  /** Fraction from 0 to 1. */
  nitro: number
  superSec?: number
  ready?: boolean
  /** 0 shows GO! Omit once racing. The simulation owns the clock. */
  countdown?: 3 | 2 | 1 | 0
}

export interface BikeStanding {
  name: string
  time: string
  local?: boolean
}

export interface Wave8Actions {
  onUseItem?: (item: MemeItem) => void
  onInteract?: () => void
  onBell?: () => void
  onSprint?: () => void
  onReplay?: () => void
  onExit?: () => void
}

function updateText(node: HTMLElement, value: string) {
  if (node.textContent !== value) node.textContent = value
}

/** Append element to .hud. The campus input manager owns E/Q/G and the gameplay timers. */
export class Wave8HudWidgets {
  readonly element = el('div', 'w8-hud')
  private readonly lifetime = new AbortController()
  private readonly status = el('div', 'w8-stun')
  private readonly prompt: HTMLButtonElement
  private readonly gear = el('div', 'w8-gear')
  private readonly items = new Map<MemeItem, { button: HTMLButtonElement; detail: HTMLElement }>()
  private readonly race = el('section', 'w8-race')
  private readonly place = el('strong')
  private readonly checkpoint = el('span')
  private readonly speed = el('b')
  private readonly nitro = el('progress', 'w8-nitro')
  private readonly countdown = el('div', 'w8-countdown')
  private readonly bike = el('div', 'w8-bike')
  private readonly sprint: HTMLButtonElement
  private readonly podium = el('dialog', 'w8-podium')
  private readonly standings = el('ol')
  readonly actions = el('div', 'w8-actions')

  constructor(callbacks: Wave8Actions = {}) {
    const { signal } = this.lifetime
    const control = (text: string, className: string, action?: () => void) => {
      const button = el('button', className, text)
      button.type = 'button'
      button.addEventListener('click', () => action?.(), { signal })
      return button
    }
    this.status.setAttribute('role', 'status')
    this.countdown.setAttribute('role', 'status')
    this.prompt = control('', 'w8-prompt', callbacks.onInteract)
    this.gear.setAttribute('aria-label', '校园装备')
    for (const [item, title] of [
      ['helmet', '🪖 灭建国的头套'], ['gun', '💥 贺晨光的枪'], ['fish', '🐟 西湖醋鱼'],
    ] as const) {
      const button = control('', 'w8-slot', () => callbacks.onUseItem?.(item))
      button.dataset.item = item
      const detail = el('b')
      button.append(el('span', '', title), detail)
      if (item !== 'helmet') button.append(el('kbd','',item === 'gun' ? 'Q' : 'G'))
      this.items.set(item, { button, detail })
      this.gear.append(button)
    }
    this.nitro.max = 1
    this.nitro.setAttribute('aria-label', '氮气')
    this.race.setAttribute('aria-label', '单车竞速')
    this.race.append(this.place, this.checkpoint, this.speed, this.nitro)
    this.sprint = control('⚡ 冲刺', 'w8-primary', callbacks.onSprint)
    const bell = control('🔔 车铃', 'w8-bell', callbacks.onBell)
    bell.append(el('kbd','','R'))
    this.sprint.append(el('kbd','','Shift'))
    this.bike.append(bell,this.sprint)
    this.podium.setAttribute('aria-label', '单车赛成绩')
    const finish = (callback?: () => void) => {
      this.setPodium(null)
      callback?.()
    }
    const footer = el('div', 'w8-footer')
    footer.append(control('再来一局', 'w8-primary', () => finish(callbacks.onReplay)),
      control('退出比赛', 'w8-exit', () => finish(callbacks.onExit)))
    this.podium.addEventListener('cancel', () => finish(callbacks.onExit), { signal })
    this.podium.append(el('h2', '', '🏆 校园单车赛'), this.standings, footer)
    this.actions.append(this.prompt, this.bike, this.gear)
    this.element.append(this.race, this.status, this.actions, this.countdown, this.podium)
    this.status.hidden = this.prompt.hidden = this.gear.hidden = true
    this.bike.hidden = this.race.hidden = this.countdown.hidden = true
  }

  setGear(gear: MemeGear | null) {
    let visible = false
    for (const [item, { button, detail }] of this.items) {
      const helmet = gear?.helmet
      const count = item === 'helmet' ? 0 : Math.max(0, Math.floor(gear?.[item] ?? 0))
      button.hidden = item === 'helmet' ? !helmet : !count
      if (button.hidden) continue
      visible = true
      if (item !== 'helmet') detail.dataset.count = '×'+count
      updateText(detail, item === 'helmet' && helmet
        ? [helmet.hp ? '+' + helmet.hp + ' HP' : '', helmet.shield ? '护盾 ' + helmet.shield : ''].filter(Boolean).join(' / ')
        : (item === 'gun' ? '[Q]' : '[G]') + ' ×' + count)
    }
    this.gear.hidden = !visible
  }

  setStun(type: 'vomit' | 'web' | null, seconds?: number) {
    this.status.hidden = !type || (seconds !== undefined && seconds <= 0)
    const duration = seconds === undefined ? '' : ' ' + seconds.toFixed(1) + 's'
    updateText(this.status, this.status.hidden ? '' :
      (type === 'vomit' ? '🤮 被西湖醋鱼砸脸了！呕吐硬控' : '🕸 被蛛丝捆住！') + duration)
  }

  /** Supply the full hint, including the current input binding. */
  setPrompt(text: string | null) {
    updateText(this.prompt, text ?? '')
    this.prompt.hidden = !text
  }

  setFreeRide(active: boolean) {
    this.bike.hidden = !active
    this.sprint.disabled = false
  }

  setRace(race: BikeRaceHud | null) {
    this.race.hidden = this.bike.hidden = !race
    this.countdown.hidden = race?.countdown === undefined
    if (!race) return
    updateText(this.place, '第 ' + race.rank + ' / ' + race.riders + ' 名')
    updateText(this.checkpoint, '旗门 ' + race.checkpoint + ' / ' + race.checkpoints)
    updateText(this.speed, race.superSec ? '⚡ 氮气 '+race.superSec.toFixed(1)+'s' : race.speedKmh.toFixed(1) + ' km/h')
    const fuel = Math.min(1, Math.max(0, race.nitro))
    if (this.nitro.value !== fuel) this.nitro.value = fuel
    this.sprint.disabled = race.ready === false || !fuel || !!race.countdown
    if (race.countdown !== undefined) updateText(this.countdown, String(race.countdown || 'GO!'))
  }

  /** Pass standings in finish order after mounting. Null dismisses without an action. */
  setPodium(rows: readonly BikeStanding[] | null) {
    if (this.lifetime.signal.aborted) return
    if (!rows) {
      this.podium.close?.()
      this.podium.removeAttribute('open')
      return
    }
    this.setRace(null)
    this.standings.replaceChildren(...rows.map(({ name, time, local }, index) => {
      const row = el('li', local ? 'w8-local' : '')
      row.append(el('b', '', ['🥇', '🥈', '🥉'][index] ?? String(index + 1)),
        el('span', '', name), el('strong', '', time))
      return row
    }))
    if (!this.podium.open) {
      if (this.podium.showModal) this.podium.showModal()
      else this.podium.setAttribute('open', '')
    }
  }

  dispose() {
    this.lifetime.abort()
    this.podium.close?.()
    this.element.remove()
  }
}
