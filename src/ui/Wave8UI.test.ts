import { Group, Mesh, Sprite } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorstClassMinigame, type WorstClassSummary } from './WorstClassMinigame'
import { WorstClassKiosk } from './WorstClassKiosk'
import { Wave8HudWidgets } from './Wave8HudWidgets'

// The project has no DOM dependency. Run the same suite with --environment jsdom
// when available, or use the small EventTarget fixture in the stock Node runner.
class NodeElement extends EventTarget {
  children: NodeElement[] = []
  parent?: NodeElement
  dataset: Record<string, string> = {}
  className = ''
  textContent = ''
  disabled = false
  hidden = false
  open = false
  constructor(readonly tagName: string) { super() }
  append(...nodes: NodeElement[]) {
    for (const node of nodes) node.parent = this
    this.children.push(...nodes)
  }
  replaceChildren(...nodes: NodeElement[]) { this.children = []; this.append(...nodes) }
  get firstElementChild() { return this.children[0] }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this)
    this.parent = undefined
  }
  querySelector(tag: string): NodeElement | undefined {
    for (const node of this.children) {
      const match = node.tagName === tag ? node : node.querySelector(tag)
      if (match) return match
    }
  }
  setAttribute(name: string) { if (name === 'open') this.open = true }
  removeAttribute(name: string) { if (name === 'open') this.open = false }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')) }
  focus() {}
  getContext() { return null }
}

function elements(parent: Element = document.body): HTMLElement[] {
  return Array.from(parent.children, child => [child as HTMLElement, ...elements(child)]).flat()
}
function find<T extends HTMLElement = HTMLButtonElement>(name: string) {
  const node = elements().find(n => n.className === name)
  if (!node) throw new Error('Missing ' + name)
  return node as T
}
function desks(state?: string) {
  return elements().filter(n => n.className === 'wc-desk' && (!state || n.dataset.state === state))
}
function textOf(name: string) {
  const node = find(name)
  return node.textContent || elements(node).map(n => n.textContent).join('')
}

beforeEach(() => {
  vi.useFakeTimers()
  if (typeof document === 'undefined') {
    vi.stubGlobal('document', { body: new NodeElement('body'), createElement: (tag: string) => new NodeElement(tag) })
    vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval }))
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value) })
  } else {
    localStorage.clear()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  }
})
afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('WorstClassMinigame', () => {
  it('opens only once, handles Escape, reopens and disposes cleanly mid-class', () => {
    const onClose = vi.fn()
    const onComplete = vi.fn()
    const game = new WorstClassMinigame({ onClose, onComplete })
    game.open()
    game.open()
    expect(game.isOpen()).toBe(true)
    expect(desks()).toHaveLength(16)
    expect(desks('slacker')).toHaveLength(3)
    expect(vi.getTimerCount()).toBe(1)
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(game.isOpen()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    game.close()
    expect(onClose).toHaveBeenCalledTimes(1)
    game.open()
    desks('slacker')[0].click()
    game.dispose()
    game.dispose()
    game.open()
    vi.advanceTimersByTime(61000)
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(onComplete).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    expect(elements()).toHaveLength(0)
  })

  it.each([
    ['phone', 100], ['gaming', 120], ['sleep', 90], ['noodles', 130], ['fish', 160], ['music', 140],
  ] as const)('awards the advertised points for %s and penalizes a false accusation', (kind, points) => {
    const index = ['phone', 'gaming', 'sleep', 'noodles', 'fish', 'music'].indexOf(kind)
    vi.spyOn(Math, 'random').mockReturnValue((index + .5) / 6)
    const game = new WorstClassMinigame()
    game.open()
    const [first, second] = desks('slacker')
    expect(first.dataset.antic).toBe(kind)
    first.click()
    first.click()
    expect(textOf('wc-score')).toBe(String(points))
    expect(textOf('wc-combo')).toBe('×1')
    expect(textOf('wc-speech')).toContain('你们是我带过最差的一届')
    second.click()
    expect(textOf('wc-combo')).toBe('×2')
    expect(textOf('wc-speech')).toContain('整栋机械院')
    desks('diligent')[0].click()
    expect(textOf('wc-score')).toBe(String(2 * points - 60))
    expect(textOf('wc-combo')).toBe('×0')
    expect(textOf('wc-speech')).toBe('「老师我真在画齿轮三视图！」')
    expect(find<HTMLProgressElement>('wc-mood').value).toBe(88)
    vi.advanceTimersByTime(600)
    expect(first.dataset.state).toBe('diligent')
    game.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('breaks a streak on a miss and doubles hits exactly in the final 15 seconds', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const game = new WorstClassMinigame()
    game.open()
    desks('slacker')[0].click()
    vi.advanceTimersByTime(3200)
    expect(textOf('wc-combo')).toBe('×0')
    vi.advanceTimersByTime(41799)
    expect(textOf('wc-banner')).not.toContain('后门')
    vi.advanceTimersByTime(1)
    expect(textOf('wc-time')).toBe('15s')
    expect(textOf('wc-banner')).toContain('后门小窗暗中观察')
    desks('slacker')[0].click()
    expect(textOf('wc-score')).toBe('300')
    for (const desk of desks('slacker')) desk.click()
    vi.advanceTimersByTime(700)
    expect(desks('slacker')).toHaveLength(1)
    game.dispose()
  })

  it('settles once at 60s, records a breakdown and keeps the high score across a bad replay', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const onComplete = vi.fn<(summary: WorstClassSummary) => void>()
    const game = new WorstClassMinigame({ onComplete })
    game.open()
    for (let tick = 0; tick < 120; tick++) {
      for (const desk of desks('slacker')) desk.click()
      vi.advanceTimersByTime(500)
    }
    expect(onComplete).toHaveBeenCalledTimes(1)
    // Let JSDOM finish the document task and render frame queued by the focus switch.
    vi.advanceTimersByTime(20)
    expect(vi.getTimerCount()).toBe(0)
    const summary = onComplete.mock.calls[0][0]
    expect(summary.rank).toBe('S 级机械院严师')
    expect(summary.busted.phone).toBe(summary.maxCombo)
    expect(summary.maxCombo).toBeGreaterThan(50)
    expect(summary.misses + summary.mistakes).toBe(0)
    expect(summary.best).toBe(summary.score)
    expect(textOf('wc-results')).toContain(summary.rank)
    expect(textOf('wc-breakdown')).toContain('桌下刷手机')
    expect(localStorage.getItem('3dhnu_worst_class_best_v1')).toBe(String(summary.best))
    find('wc-primary').click()
    expect(textOf('wc-score')).toBe('0')
    vi.advanceTimersByTime(59999)
    expect(onComplete).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(onComplete).toHaveBeenLastCalledWith(expect.objectContaining({
      rank: '血压爆表进校医院', score: 0, best: summary.best,
    }))
    find('wc-leave').click()
    expect(game.isOpen()).toBe(false)
    vi.advanceTimersByTime(20)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('WorstClassKiosk', () => {
  it('checks range in world coordinates, animates and releases shared GPU resources once', () => {
    const parent = new Group()
    const first = new WorstClassKiosk([10, 3, 5])
    const other = new WorstClassKiosk([0, 0, 0])
    parent.add(first.group, other.group)
    expect(first.isInRange([13.5, 4, 5])).toBe(true)
    expect(first.isInRange([10, 7, 5])).toBe(false)
    expect(first.isInRange([14, 3, 5])).toBe(false)
    const sign = first.group.children.find(node => node instanceof Sprite)!
    const otherSign = other.group.children.find(node => node instanceof Sprite)!
    expect(sign.material.map).toBe(otherSign.material.map)
    const height = sign.position.y
    first.update(.25)
    expect(sign.position.y).toBeGreaterThan(height)
    const resources = new Set<{ dispose(): void }>([sign.material.map!, sign.material])
    const meshes = first.group.children.filter(node => node instanceof Mesh)
    for (const mesh of meshes) {
      resources.add(mesh.geometry)
      resources.add(mesh.material)
    }
    const release = [...resources].map(resource => vi.spyOn(resource, 'dispose'))
    first.dispose()
    first.dispose()
    expect(first.isInRange([10, 3, 5])).toBe(false)
    expect(parent.children).toHaveLength(1)
    for (const spy of release) expect(spy).not.toHaveBeenCalled()
    other.dispose()
    expect(parent.children).toHaveLength(0)
    for (const spy of release) expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('Wave8HudWidgets', () => {
  it('renders equipped items, debuffs and interactive prompts, and unbinds buttons on disposal', () => {
    const onUseItem = vi.fn()
    const onInteract = vi.fn()
    const hud = new Wave8HudWidgets({ onUseItem, onInteract })
    document.body.append(hud.element)
    expect(find('w8-gear').hidden).toBe(true)
    hud.setGear({ helmet: { hp: 20, shield: 10 }, gun: 7, fish: 2 })
    expect(textOf('w8-gear')).toContain('灭建国的头套')
    expect(textOf('w8-gear')).toContain('+20 HP / 护盾 10')
    expect(textOf('w8-gear')).toContain('[Q] ×7')
    expect(textOf('w8-gear')).toContain('[G] ×2')
    const slots = elements().filter(n => n.className === 'w8-slot')
    slots.forEach(slot => slot.click())
    expect(onUseItem.mock.calls).toEqual([['helmet'], ['gun'], ['fish']])
    hud.setGear({ fish: 0 })
    expect(find('w8-gear').hidden).toBe(true)
    hud.setStun('vomit', 2.2)
    expect(textOf('w8-stun')).toContain('被西湖醋鱼砸脸了！呕吐硬控 2.2s')
    hud.setStun('web', 1)
    expect(textOf('w8-stun')).toContain('被蛛丝捆住')
    hud.setStun(null)
    expect(find('w8-stun').hidden).toBe(true)
    const prompt = find('w8-prompt')
    hud.setPrompt('按 E / 点击 骑上共享单车')
    expect(prompt.textContent).toContain('骑上共享单车')
    prompt.click()
    hud.setPrompt(null)
    expect(prompt.hidden).toBe(true)
    hud.dispose()
    prompt.click()
    slots[0].click()
    expect(onInteract).toHaveBeenCalledTimes(1)
    expect(onUseItem).toHaveBeenCalledTimes(3)
    expect(elements()).toHaveLength(0)
  })

  it('updates the countdown, telemetry, bike controls and safe podium names with replay/exit', () => {
    const onBell = vi.fn(), onSprint = vi.fn(), onReplay = vi.fn(), onExit = vi.fn()
    const hud = new Wave8HudWidgets({ onBell, onSprint, onReplay, onExit })
    document.body.append(hud.element)
    const race = { rank: 1, riders: 6, checkpoint: 5, checkpoints: 12, speedKmh: 16.82, nitro: .65 }
    for (const countdown of [3, 2, 1, 0] as const) {
      hud.setRace({ ...race, countdown })
      expect(textOf('w8-countdown')).toBe(String(countdown || 'GO!'))
      expect(find('w8-primary').disabled).toBe(countdown > 0)
    }
    hud.setRace(race)
    expect(find('w8-countdown').hidden).toBe(true)
    expect(textOf('w8-race')).toContain('第 1 / 6 名')
    expect(textOf('w8-race')).toContain('5 / 12')
    expect(textOf('w8-race')).toContain('16.8 km/h')
    expect(find<HTMLProgressElement>('w8-nitro').value).toBe(.65)
    find('w8-bell').click()
    find('w8-primary').click()
    expect(onBell).toHaveBeenCalledOnce()
    expect(onSprint).toHaveBeenCalledOnce()
    const standings = [{ name: '<b>同学</b>', time: '01:20', local: true }]
    hud.setPodium(standings)
    expect(find('w8-race').hidden).toBe(true)
    expect(textOf('w8-local')).toContain('🥇<b>同学</b>01:20')
    elements(find('w8-footer')).find(node => node.textContent === '再来一局')!.click()
    expect(onReplay).toHaveBeenCalledOnce()
    hud.setPodium(standings)
    find('w8-exit').click()
    expect(onExit).toHaveBeenCalledOnce()
    expect(find<HTMLDialogElement>('w8-podium').open).toBe(false)
    hud.dispose()
    expect(vi.getTimerCount()).toBe(0)
    expect(elements()).toHaveLength(0)
  })
})
