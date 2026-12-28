import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
    const race = { rank: 1, riders: 6, checkpoint: 5, checkpoints: 20, speedKmh: 16.82, nitro: .65 }
    for (const countdown of [3, 2, 1, 0] as const) {
      hud.setRace({ ...race, countdown })
      expect(textOf('w8-countdown')).toBe(String(countdown || 'GO!'))
      expect(find('w8-primary').disabled).toBe(countdown > 0)
    }
    hud.setRace(race)
    expect(find('w8-countdown').hidden).toBe(true)
    expect(textOf('w8-race')).toContain('第 1 / 6 名')
    expect(textOf('w8-race')).toContain('5 / 20')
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
