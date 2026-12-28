import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { TeleportCooldown } from '../gameplay/TeleportCooldown'
import type { HuntRound, HuntStanding } from '../network/HuntRound'
import { localFacing } from '../network/LocalFacing'
import type { RemotePlayerState } from '../types/network'
import type { UIState } from '../types/ui'
import { createUI } from './index'
import { southCampus } from './landmarkFixture'
import { moveView } from './MapViewport'
import { projection } from './TeleportMapDrawer'

// The repository runs Vitest in Node. This small stateful fixture exercises real
// DOM builders, subscriptions and callbacks without an additional dependency.
class ElementStub extends EventTarget {
  children: ElementStub[] = []
  parent?: ElementStub
  className = ''
  attributes = new Map<string, string>()
  classList = {
    contains: (name: string) => this.className.split(' ').includes(name),
    add: (name: string) => { if (!this.classList.contains(name)) this.className += ' ' + name },
    remove: (name: string) => { this.className = this.className.split(' ').filter(s => s !== name).join(' ') },
    toggle: (name: string, force = !this.classList.contains(name)) => {
      if (force) this.classList.add(name)
      else this.classList.remove(name)
    },
  }
  dataset: Record<string, string> = {}
  style: Record<string, unknown> & {
    transform: string; top: string; bottom: string; left: string; width: string; height: string;
    aspectRatio: string; backgroundImage: string;
    setProperty: ReturnType<typeof vi.fn>;
  } = {
    transform: '', top: '', bottom: '', left: '', width: '', height: '',
    aspectRatio: '', backgroundImage: '',
    setProperty: vi.fn(),
  }
  textContent = ''
  innerHTML = ''
  value = ''
  type = ''
  hidden = false
  disabled = false
  clientWidth = 640
  clientHeight = 400
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight } }
  onclick?: (event: { detail: number }) => void
  onpointerdown?: (event: { button: number; preventDefault(): void; stopPropagation(): void }) => void
  onkeydown?: (event: { key: string; preventDefault(): void }) => void
  oninput?: () => void
  onchange?: () => void
  onsubmit?: (event: { preventDefault(): void }) => void
  ondrop?: (event: { preventDefault(): void; dataTransfer: { files: File[] } }) => void
  constructor(readonly tagName = 'DIV') { super() }
  append(...children: ElementStub[]) {
    this.children.push(...children)
    for (const child of children) child.parent = this
  }
  prepend(child: ElementStub) { this.children.unshift(child); child.parent = this }
  replaceChildren(...nodes: ElementStub[]) { this.children = []; this.append(...nodes) }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this)
    this.parent = undefined
  }
  setAttribute(name: string, value: string) { this.attributes.set(name, value) }
  removeAttribute(name: string) { this.attributes.delete(name) }
  get childElementCount() { return this.children.length }
  get firstElementChild() { return this.children[0] }
  get lastElementChild() { return this.children.at(-1) }
  get shown(): boolean { return !this.hidden && (!this.parent || this.parent.shown) }
  get text(): string { return this.textContent + this.children.map(child => child.text).join('') }
  focus() {}
  select() {}
  click() { if (this.shown && !this.disabled) this.onclick?.({ detail: 0 }) }
  submit() { this.onsubmit?.({ preventDefault() {} }) }
  all(): ElementStub[] { return [this, ...this.children.flatMap(node => node.all())] }
  visible(name: string) { return this.all().filter(el => el.shown && el.classList.contains(name)) }
  find(name: string): ElementStub {
    const match = this.all().find(element => element.classList.contains(name)
      || element.attributes.get('aria-label') === name || element.dataset.value === name)
    if (!match) throw new Error('Missing DOM element ' + name)
    return match
  }
}

function initial(): UIState {
  return {
    profile: { peerId: 'local', nickname: '湖大学子', presetId: 'hnu-sakura' },
    weapon: 'c4', settings: { timeOfDay: 'noon', cameraMode: 'third-person', quality: 'medium', volume: .7, muted: false },
    session: { status: 'offline', localId: 'local', roomCode: null, hostId: null, isHost: true, peerIds: [] },
    landmarks: [], propCatalog: [],
    gameplay: {
      mode: 'free-roam', demolitionDamage: {},
      hideSeek: { phase: 'lobby', timeLeft: 0, seekerIds: [], caughtIds: [], scores: {}, soloBotsCount: 0 },
    },
  }
}

function render(colliderReady?: (x: number, z: number) => boolean) {
  const root = new ElementStub()
  const bus = new EventBus()
  const ui = createUI(bus, colliderReady)
  const state = initial()
  const mount = () => ui.mount(root as unknown as HTMLElement, state)
  const enabled = vi.fn()
  bus.on('controls:enabled', enabled)
  mount()
  const play = () => {
    bus.emit('app:ready')
    root.find('单人立刻开玩').click()
  }
  return { bus, root, ui, state, enabled, mount, play }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    createElement: (tag: string) => new ElementStub(tag.toUpperCase()),
    getElementById: () => null,
  }))
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval, setTimeout, clearTimeout }))
  vi.stubGlobal('navigator', { maxTouchPoints: 0, clipboard: { writeText: vi.fn(async () => {}) } })
  const location = { href: 'https://campus.example/3D-HNU/' }
  vi.stubGlobal('location', location)
  Object.assign(window, { location })
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const bounds = { minX: -420, minZ: -470, maxX: 1010, maxZ: 440 }
function openCampus(colliderReady?: (x: number, z: number) => boolean) {
  localStorage.setItem('3dhnu_solemn_notice_accepted_v1', '1')
  const f = render(colliderReady)
  f.play()
  f.bus.emit('world:ready', {
    landmarks: southCampus, propCatalog: [], minimap: { url: 'assets/campus/minimap.webp', bounds, northUp: true },
  })
  f.bus.emit('physics:teleported', southCampus[0].position)
  f.root.find('map-button').click()
  const travel = vi.fn()
  f.bus.on('world:teleport', travel)
  const find = (name: string, id: string) => f.root.find('map-drawer').all()
    .find(el => el.classList.contains(name) && el.dataset.landmark === id)!
  const search = (query: string) => {
    const input = f.root.find('map-search')
    input.value = query
    input.oninput?.()
  }
  return { ...f, travel, find, search }
}

describe('South Campus map', () => {
  it('combines all four categories with name, subtitle, access and streaming filters', () => {
    let ready = false
    const { root, bus, search, find, travel, ui } = openCampus(x => ready || x < 500)
    expect(root.visible('destination')).toHaveLength(32)
    expect(root.find('map-pins').children).toHaveLength(32)
    expect(root.visible('enterable')).toHaveLength(18)
    expect(root.visible('protected')).toHaveLength(8)
    for (const [name, count] of [['地标历史', 8], ['教学院系', 15], ['运动与湖区', 5], ['生活与入口', 4]] as const) {
      root.find(name).click()
      expect(root.visible('destination')).toHaveLength(count)
      expect(root.find(name).attributes.get('aria-pressed')).toBe('true')
    }
    root.find('map-indoor-filter').click()
    expect(root.visible('destination').map(row => row.dataset.landmark)).toEqual(['fifth_canteen', 'dorm_14'])
    root.find('全部').click()
    expect(root.visible('destination')).toHaveLength(18)
    search(' 复临舍 ')
    expect(root.visible('destination')).toEqual([find('destination', 'fulin_hall')])
    expect(root.find('map-tooltip').text).toContain('可进室内')
    search('千年学府')
    expect(root.find('map-empty').shown).toBe(true)
    root.find('map-indoor-filter').click()
    expect(root.visible('destination')).toEqual([find('destination', 'yuelu_gate')])
    expect(root.find('map-tooltip').text).toContain('文保保护')
    search('湘江畔')
    const arch = find('destination', 'school_arch')
    expect(arch.find('map-loading').shown).toBe(true)
    expect(arch.find('destination-dist').text).toMatch(/^距离 \d+m$/)
    expect(root.find('map-tooltip').text).toContain('加载中')
    ready = true
    bus.emit('physics:teleported', southCampus.find(l => l.id === 'school_arch')!.position)
    expect(arch.find('map-loading').shown).toBe(false)
    expect(arch.find('destination-dist').text).toBe('距离 0m')
    expect(root.find('map-tooltip').text).not.toContain('加载中')
    root.find('map-search').onkeydown?.({ key: 'Enter', preventDefault() {} })
    expect(travel).toHaveBeenCalledExactlyOnceWith('school_arch')
    expect(root.find('map-drawer').shown).toBe(false)
    ui.dispose()
  })

  it('keeps the image, all 32 exact anchors, arena and players together through expansion, wheel, pinch, pan and Fit', () => {
    const { root, bus, state, find, ui } = openCampus()
    const viewport = root.find('map-viewport')
    const chart = root.find('map-chart')
    expect(chart.style.backgroundImage).toContain('minimap.webp')
    for (const name of ['map-pins', 'map-player', 'map-others', 'map-clusters', 'map-arena-layer']) {
      expect(chart.children).toContain(root.find(name))
    }
    expect(projection(southCampus, bounds)([-420, 0, 440])).toEqual([0, 100])
    const exact = () => {
      for (const { id, position: [x, , z] } of southCampus) {
        const pin = find('map-pin', id)
        expect(parseFloat(pin.style.left)).toBeCloseTo((x + 420) * 100 / 1430, 12)
        expect(parseFloat(pin.style.top)).toBeCloseTo((z + 470) * 100 / 910, 12)
      }
      const local = find('map-pin', 'dongfanghong_square')
      expect(root.find('map-player').style.left).toBe(local.style.left)
      expect(root.find('map-player').style.top).toBe(local.style.top)
    }
    exact()
    expect(root.visible('map-pin').length).toBeLessThan(32)
    expect(root.find('map-cluster').text).toMatch(/^\+[2-9]/)
    root.find('map-cluster').click()
    expect(viewport.dataset.zoom).toBe('3')
    expect(root.visible('map-pin')).toHaveLength(32)
    expect(root.visible('map-cluster')).toHaveLength(0)
    exact()
    const gesture = (name: string, data: object) => viewport.dispatchEvent(Object.assign(new Event(name), data))
    const finger = (name: string, pointerId: number, clientX: number, clientY: number) =>
      gesture(name, { pointerId, clientX, clientY, button: 0 })
    root.find('map-fit').click()
    expect(viewport.dataset.zoom).toBe('1')
    gesture('wheel', { deltaY: -Math.log(2) / .0025, deltaMode: 0, clientX: 160, clientY: 300 })
    expect(chart.style.transform).toBe('translate(-25%, -75%) scale(2)')
    exact()
    finger('pointerdown', 1, 100, 100)
    finger('pointerdown', 2, 200, 100)
    finger('pointermove', 2, 500, 100)
    expect(viewport.dataset.zoom).toBe('4')
    expect(root.find('map-zoom-in').disabled).toBe(true)
    finger('pointerup', 2, 500, 100)
    finger('pointermove', 1, -3000, -3000)
    expect(chart.style.transform).toBe('translate(-300%, -300%) scale(4)')
    finger('pointermove', 1, 3000, 3000)
    finger('pointerup', 1, 3000, 3000)
    expect(chart.style.transform).toBe('translate(0%, 0%) scale(4)')
    exact()
    root.find('map-zoom-out').click()
    expect(viewport.dataset.zoom).toBe('3.5')
    gesture('keydown', { key: 'Home' })
    expect(root.find('map-zoom-out').disabled).toBe(true)
    root.find('map-zoom-in').click()
    expect(viewport.dataset.zoom).toBe('1.5')
    bus.emit('gameplay:state', { ...state.gameplay, mode: 'hide-and-seek' })
    root.find('定位复临舍').click()
    expect(viewport.dataset.zoom).toBe('4')
    expect(root.find('map-tooltip').text).toContain('复临舍')
    expect(root.find('map-arena-ring').shown).toBe(true)
    exact()
    expect(moveView({ zoom: 4, left: -300, top: -80 }, .1, [100, 0])).toEqual({ zoom: 1, left: 0, top: 0 })
    document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(root.find('map-drawer').shown).toBe(false)
    ui.dispose()
  })

  it('rejects stale pin and list clicks outside both compact warning margins, including after role changes', () => {
    const { root, bus, state, find, travel, ui } = openCampus()
    const hunt = { ...state.gameplay.hideSeek, phase: 'seeking' as const, seekerIds: ['friend', 'local'] }
    const game = { ...state.gameplay, mode: 'hide-and-seek' as const }
    for (const [arenaId, blocked, count] of [['core-academic', 'south_stadium', 8], ['yuelu-hall', 'dongfanghong_square', 3]] as const) {
      bus.emit('gameplay:state', { ...game, hideSeek: { ...hunt, arenaId } })
      expect(root.visible('destination').filter(n => !n.disabled)).toHaveLength(count)
      for (const name of ['map-pin', 'destination']) {
        const node = find(name, blocked)
        expect(node.disabled).toBe(true)
        node.onclick?.({ detail: 0 })
      }
      expect(find('destination', blocked).find('destination-go').text).toBe('区域外')
      expect(travel).not.toHaveBeenCalled()
    }
    bus.emit('gameplay:state', { ...game, hideSeek: { ...hunt, seekerIds: ['friend'] } })
    expect(root.find('map-policy').text).toBe('躲藏者本局无法传送')
    expect(root.visible('destination').every(n => n.disabled)).toBe(true)
    bus.emit('gameplay:state', { ...game, hideSeek: { ...hunt, arenaId: 'full-campus' } })
    expect(root.visible('destination').every(n => !n.disabled)).toBe(true)
    find('destination', 'school_arch').click()
    expect(travel).toHaveBeenCalledExactlyOnceWith('school_arch')
    bus.emit('gameplay:state', { ...game, hideSeek: { ...hunt, phase: 'hiding' } })
    expect(root.find('blindfold').shown).toBe(true)
    expect(root.find('blindfold').text).toContain('倒计时结束后解锁传送')
    expect(root.find('map-policy').text).toBe('倒计时结束后解锁传送')
    ui.dispose()
  })

  it('shows public living peers, hides ghosts from the living and never reveals hiders to either seeker', () => {
    const { root, bus, state, ui } = openCampus()
    const peers = ['二号抓捕者', '躲藏者', '幽灵'].map((nickname, i): RemotePlayerState => ({
      peerId: String(i), nickname, presetId: 'tech-hoodie', updatedAt: 0,
      pose: { position: [600 + i, 0, 0], yaw: 0, pitch: 0, speed: 0, grounded: true, emote: 'none',
        morphedPropId: null, lifeState: i === 2 ? 'ghost' : 'alive' },
    }))
    bus.emit('network:players', peers)
    const dots = () => root.visible('map-peer').map(n => n.attributes.get('aria-label')).sort()
    for (const mode of ['free-roam', 'demolition'] as const) {
      bus.emit('gameplay:state', { ...state.gameplay, mode })
      expect(dots()).toEqual(['二号抓捕者', '躲藏者'])
      bus.emit('gameplay:state', { ...state.gameplay, mode, localLifeState: 'ghost' })
      expect(dots()).toContain('幽灵')
    }
    const hunt = { ...state.gameplay.hideSeek, phase: 'seeking' as const, seekerIds: ['0', 'local'] }
    const game = { ...state.gameplay, mode: 'hide-and-seek' as const, hideSeek: hunt }
    bus.emit('gameplay:state', game)
    expect(dots()).toEqual(['二号抓捕者'])
    const dot = root.find('map-peer')
    expect(parseFloat(dot.style.left)).toBeCloseTo((600 + 420) * 100 / 1430)
    peers[0].pose.position[0] = -40
    bus.emit('network:players', peers)
    expect(parseFloat(dot.style.left)).toBeCloseTo((-40 + 420) * 100 / 1430)
    bus.emit('gameplay:state', { ...game, hideSeek: { ...hunt, seekerIds: ['0'] } })
    expect(dots()).toEqual(['躲藏者'])
    ui.dispose()
  })
})

describe('live campus HUD', () => {
  it('tracks indoor floors and exit, throttles repeated rescues and clears transient mode notices', () => {
    const { root, bus, ui, state, play } = render()
    play()
    const zone = { buildingName: '复临舍', buildingId: 'fulin_hall', roomLabel: '阶梯教室' }
    const indoor = root.find('indoor-location')
    expect(indoor.shown).toBe(false)
    for (const floor of [1, 2, 3]) {
      bus.emit('world:interior-zone', { ...zone, floor })
      expect(indoor.shown).toBe(true)
      expect(indoor.text).toContain('室内 · 复临舍')
      expect(indoor.text).toContain(floor + 'F阶梯教室')
      expect(root.find('outdoor-place').shown).toBe(false)
    }
    bus.emit('world:interior-zone', null)
    expect(indoor.shown).toBe(false)
    expect(indoor.text).toBe('')
    expect(root.find('outdoor-place').shown).toBe(true)
    const toast = vi.fn()
    bus.on('ui:toast', toast)
    const rescue = () => bus.emit('physics:void-rescue', { from: [3, -50, 5], to: [3, 0, 5], reason: 'void' })
    rescue()
    vi.advanceTimersByTime(250)
    rescue()
    expect(toast).toHaveBeenCalledOnce()
    expect(root.visible('toast-rescue')).toHaveLength(1)
    expect(root.find('toast-stack').text).toBe('已自动返回安全地面')
    vi.advanceTimersByTime(3500)
    expect(root.find('toast-stack').childElementCount).toBe(0)
    rescue()
    expect(toast).toHaveBeenCalledTimes(2)
    bus.emit('gameplay:state', { ...state.gameplay, mode: 'hide-and-seek' })
    bus.emit('ui:toast', { level: 'success', text: '哨声嘹亮 · 勇气值 +25' })
    bus.emit('gameplay:state', state.gameplay)
    expect(root.find('toast-stack').text).toBe('')
    bus.emit('world:interior-zone', { ...zone, floor: 1 })
    ui.dispose()
    vi.advanceTimersByTime(4000)
    rescue()
    expect(indoor.text).toBe('')
    expect(toast).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('interpolates one policy on both controls, preserves map previews and expires or replaces active buffs', () => {
    const { root, bus, ui, state, find, travel } = openCampus()
    bus.emit('gameplay:state', { ...state.gameplay, mode: 'demolition' })
    const clock = new TeleportCooldown(18)
    clock.consume()
    ui.setTeleportPolicy(clock.policy(true, undefined, 4))
    ui.setActiveBuffs([
      { id: 'speed', label: '疾风汽水', remainingSec: 6, accent: '#176b44' },
      { id: 'jump', label: '跳跃汽水', remainingSec: 10 },
    ])
    expect(root.find('hud-teleport-status').text).toBe('传送 14s')
    expect(root.find('map-policy').text).toBe('传送冷却中 · 14s')
    expect(root.find('buff-tray').text).toBe('疾风汽水6s跳跃汽水10s')
    const arch = find('destination', 'school_arch')
    expect(arch.disabled).toBe(true)
    arch.onclick?.({ detail: 0 })
    root.find('定位书院牌坊').click()
    expect(travel).not.toHaveBeenCalled()
    expect(root.find('map-tooltip').text).toContain('传送冷却中')
    vi.advanceTimersByTime(6000)
    expect(root.find('buff-tray').text).toBe('跳跃汽水4s')
    expect(root.find('hud-teleport-status').text).toBe('传送 8s')
    expect(root.find('map-policy').text).toBe('传送冷却中 · 8s')
    vi.advanceTimersByTime(8000)
    expect(root.find('buff-tray').hidden).toBe(true)
    expect(root.find('hud-teleport-status').hidden).toBe(true)
    expect(root.find('map-policy').hidden).toBe(true)
    expect(arch.disabled).toBe(false)
    ui.setTeleportPolicy({ allowed: false, cooldownTotalSec: 0, cooldownRemainingSec: 0, reason: '仅可查看地图' })
    expect(root.find('map-policy').text).toBe('仅可查看地图')
    expect(arch.disabled).toBe(true)
    ui.setTeleportPolicy(null)
    arch.click()
    expect(travel).toHaveBeenCalledExactlyOnceWith('school_arch')
    bus.emit('gameplay:state', { ...state.gameplay, mode: 'hide-and-seek' })
    ui.setActiveBuffs([{ id: 'kite', label: '溜鬼加成', remainingSec: 12 }])
    expect(root.find('buff-tray').shown).toBe(true)
    ui.setActiveBuffs([{ id: 'kite', label: '溜鬼加成', remainingSec: 5 }])
    expect(root.visible('buff-pill')).toHaveLength(1)
    expect(root.find('buff-tray').text).toBe('溜鬼加成5s')
    bus.emit('gameplay:state', state.gameplay)
    expect(root.find('buff-tray').childElementCount).toBe(0)
    ui.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['seekers', 'hiders'] as const)('ranks public kiting, highlights an exposed hider and settles a %s victory once', winner => {
    const { root, bus, state, play, ui } = render()
    const actions = vi.fn()
    bus.on('room:action', actions)
    play()
    const hider: HuntStanding = { team: 'hider', peerId: 'local', nickname: '白鹿', sightSeconds: 24.5,
      kiteScore: 280, kiteRate: 15, catches: 0, caught: false }
    const round: HuntRound = {
      ...state.gameplay.hideSeek, phase: 'seeking', timeLeft: 70, seekerIds: ['z'], caughtIds: ['y'],
      leaderboard: [
        { ...hider, peerId: 'z', nickname: '山风', team: 'seeker', sightSeconds: 0, kiteScore: 0, kiteRate: 0, catches: 1 },
        { ...hider, peerId: 'y', nickname: '小溪', sightSeconds: 3, kiteScore: 35, kiteRate: 0, caught: true },
        hider,
        { ...hider, peerId: 'x', nickname: '麓山', sightSeconds: 21, kiteScore: 300, kiteRate: 0 },
      ],
    }
    const game = { ...state.gameplay, mode: 'hide-and-seek' as const, hideSeek: round }
    bus.emit('gameplay:state', game)
    expect(root.find('kite-board').text).toContain('实时溜鬼排行榜')
    expect(root.find('kite-pulse').text).toBe('被盯上了！溜鬼加分中 +15/s')
    expect(root.visible('kite-name').map(n => n.text)).toEqual(['麓山', '白鹿', '小溪'])
    expect(root.find('kite-board').text).toContain('溜鬼 24.5s280分存活')
    expect(root.find('kite-board').text).toContain('已淘汰')
    hider.kiteRate = 0
    bus.emit('gameplay:state', game)
    expect(root.find('kite-pulse').shown).toBe(false)
    const end: HuntRound = { ...round, phase: 'round-end', timeLeft: 0, winner }
    if (winner === 'seekers') {
      end.caughtIds = ['local', 'x', 'y']
      for (const row of end.leaderboard!) row.caught = row.team === 'hider'
    }
    bus.emit('gameplay:state', { ...game, hideSeek: end })
    expect(root.visible('hunt-settlement')).toHaveLength(1)
    expect(root.find('victory-badge').text).toBe('躲猫猫对局结算')
    expect(root.find('victory-winner').text).toBe(winner === 'hiders' ? '躲藏者大获全胜！' : '抓捕者全员捕获！')
    expect(root.find('kite-mvp').text).toBe('最强溜鬼王白鹿24.5s · 280分')
    const board = root.find('victory-ranking')
    expect(board.children[1].children).toHaveLength(4)
    expect(board.text).toContain('抓捕视野时长(s)溜鬼积分')
    expect(board.text).toContain('山风抓捕者——抓到 1')
    root.find(winner === 'seekers' ? 'rematch' : 'return-explore').click()
    expect(actions).toHaveBeenCalledWith(winner === 'seekers' ? { type: 'start-round' } : { type: 'set-mode', mode: 'free-roam' })
    bus.emit('gameplay:state', { ...game, hideSeek: end })
    expect(root.find('victory-modal').shown).toBe(false)
    ui.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('look sensitivity', () => {
  it('publishes input, change and reset once each without exposing a nickname field in settings', () => {
    localStorage.setItem('3dhnu_solemn_notice_accepted_v1', '1')
    const { root, bus, play, ui, state } = render()
    const changes = vi.fn()
    const applied = vi.fn()
    bus.on('ui:settings', changes)
    bus.on('controls:sensitivity', applied)
    play()
    root.find('settings-button').click()
    const settings = root.find('settings-modal')
    const slider = settings.find('look-sensitivity')
    expect(slider).toMatchObject({ type: 'range', min: '0.2', max: '3.0', step: '0.05', defaultValue: '1.0', value: '1' })
    expect(settings.find('sensitivity-value').text).toBe('1.00×')
    const settingsNickInputs = settings.all().filter(node => node.tagName === 'INPUT'
      && (node.attributes.get('autocomplete') === 'nickname' || !['file', 'range'].includes(node.type)))
    expect(settingsNickInputs).toHaveLength(0)
    expect(root.find('lobby').find('我的校园昵称').tagName).toBe('INPUT')
    slider.value = '0.2'
    slider.oninput?.()
    expect(applied).toHaveBeenCalledExactlyOnceWith({ value: .2 })
    expect(settings.find('sensitivity-value').text).toBe('0.20×')
    slider.onchange?.()
    slider.value = '3'
    slider.onchange?.()
    expect(slider.attributes.get('aria-valuetext')).toBe('3.00×')
    settings.find('重置').click()
    expect(changes.mock.calls).toEqual([[{ lookSensitivity: .2 }], [{ lookSensitivity: 3 }], [{ lookSensitivity: 1 }]])
    expect(applied.mock.calls).toEqual([[{ value: .2 }], [{ value: 3 }], [{ value: 1 }]])
    expect(slider.value).toBe('1')
    expect(settings.find('sensitivity-value').text).toBe('1.00×')
    expect(state.settings.lookSensitivity).toBeUndefined()
    ui.dispose()
  })

  it('syncs the startup value, settings refreshes and synchronous core responses without a feedback loop', () => {
    localStorage.setItem('3dhnu_solemn_notice_accepted_v1', '1')
    const { root, bus, play, ui, state } = render()
    const applied = vi.fn()
    const requests = vi.fn()
    bus.on('ui:settings', requests)
    bus.on('ui:settings', ({ lookSensitivity }) => {
      if (lookSensitivity === undefined) return
      bus.emit('controls:sensitivity', { value: lookSensitivity })
      bus.emit('ui:settings-changed', { ...state.settings, lookSensitivity })
    })
    bus.emit('controls:sensitivity', { value: 2.2 })
    play()
    root.find('settings-button').click()
    const slider = root.find('look-sensitivity')
    expect(slider.value).toBe('2.2')
    expect(root.find('sensitivity-value').text).toBe('2.20×')
    for (const [value, display] of [[-1, '0.20×'], [4, '3.00×'], [1.36, '1.35×'], [NaN, '1.00×']] as const) {
      bus.emit('controls:sensitivity', { value })
      expect(root.find('sensitivity-value').text).toBe(display)
    }
    bus.emit('controls:sensitivity', { value: 1.65 })
    bus.emit('ui:settings-changed', { ...state.settings, muted: true })
    expect(slider.value).toBe('1.65')
    expect(requests).not.toHaveBeenCalled()
    bus.on('controls:sensitivity', applied)
    slider.value = '1.35'
    slider.oninput?.()
    slider.onchange?.()
    expect(requests).toHaveBeenCalledExactlyOnceWith({ lookSensitivity: 1.35 })
    expect(applied).toHaveBeenCalledExactlyOnceWith({ value: 1.35 })
    expect(root.find('sensitivity-value').text).toBe('1.35×')
    ui.dispose()
    bus.emit('controls:sensitivity', { value: 2.5 })
    expect(slider.value).toBe('1.35')
  })
})

describe('free-roam sports', () => {
  const football = { prompt: '按 F / 点击 射门', sport: 'football', score: 2 } as const
  const goal = { sport: 'football', label: '进球啦！⚽', score: 3 } as const
  const basket = { sport: 'basketball', label: '空心入网！🏀', score: 5 } as const

  it.each(['desktop', 'touch'])('updates and clears prompts, live scores and celebrations on %s', layout => {
    localStorage.setItem('3dhnu_solemn_notice_accepted_v1', '1')
    const touch = layout === 'touch'
    Object.assign(navigator, { maxTouchPoints: touch ? 5 : 0 })
    const { root, bus, play, ui } = render()
    const interact = vi.fn()
    const primary = vi.fn()
    const network = vi.fn()
    bus.on('sports:interact', interact)
    bus.on('controls:primary', primary)
    bus.on('room:action', network)
    play()
    const thumb = root.find('thumb-primary')
    expect(thumb.shown).toBe(touch)
    expect(root.find('sports-hud').shown).toBe(false)
    bus.emit('sports:hud', football)
    expect(root.find('sports-hud').shown).toBe(true)
    expect(root.find('sports-prompt').text).toBe('按 F / 点击 射门')
    expect(root.find('sports-score').text).toBe('⚽ 2')
    if (touch) {
      expect(thumb.text).toBe('射门')
      thumb.onpointerdown?.({ button: 0, preventDefault() {}, stopPropagation() {} })
      thumb.onclick?.({ detail: 1 })
    } else root.find('sports-prompt').click()
    expect(interact).toHaveBeenCalledOnce()
    bus.emit('sports:score', goal)
    expect(root.find('sports-score').text).toBe('⚽ 3')
    expect(root.find('toast-sports').text).toBe('⚽ 进球啦！当前进球：3')
    bus.emit('sports:hud', { prompt: '按 F / 点击 拾球', sport: 'basketball', score: 0 })
    expect(root.find('sports-score').text).toBe('🏀 0')
    if (touch) expect(thumb.attributes.get('aria-label')).toBe('拾球')
    bus.emit('sports:hud', { prompt: '按 F / 点击 投篮', sport: 'basketball', score: 4, holdingBall: true })
    expect(root.find('sports-prompt').text).toBe('按 F / 点击 投篮')
    expect(root.find('sports-score').text).toBe('🏀 4')
    if (touch) {
      expect(thumb.text).toBe('投篮')
      thumb.click()
    } else root.find('sports-prompt').click()
    expect(interact).toHaveBeenCalledTimes(2)
    expect(primary).not.toHaveBeenCalled()
    bus.emit('sports:score', basket)
    expect(root.find('sports-score').text).toBe('🏀 5')
    expect(root.find('toast-stack').text).toBe('🏀 空心入网！当前得分：5')
    vi.advanceTimersByTime(1000)
    bus.emit('sports:score', basket)
    expect(root.visible('toast-sports')).toHaveLength(1)
    vi.advanceTimersByTime(1600)
    expect(root.visible('toast-sports')).toHaveLength(0)
    bus.emit('sports:hud', null)
    expect(root.find('sports-hud').shown).toBe(false)
    expect(root.find('sports-hud').text).toBe('')
    if (touch) {
      expect(thumb.text).toBe('主动作')
      thumb.click()
      expect(primary).toHaveBeenCalledOnce()
    }
    expect(interact).toHaveBeenCalledTimes(2)
    expect(network).not.toHaveBeenCalled()
    ui.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps late scores separate from the current sport and leaves rescue feedback intact', () => {
    localStorage.setItem('3dhnu_solemn_notice_accepted_v1', '1')
    const { bus, root, play, ui } = render()
    play()
    bus.emit('physics:void-rescue', { from: [0, -30, 0], to: [0, 0, 0], reason: 'void' })
    bus.emit('sports:hud', football)
    bus.emit('sports:score', { ...goal, score: NaN })
    expect(root.visible('toast-sports')).toHaveLength(0)
    bus.emit('sports:score', basket)
    expect(root.find('sports-score').text).toBe('⚽ 2')
    bus.emit('sports:hud', null)
    bus.emit('sports:score', { ...goal, label: '进球啦！⚽\uFE0F' })
    expect(root.find('sports-hud').shown).toBe(false)
    expect(root.visible('toast-sports').map(toast => toast.text)).toEqual(['⚽ 进球啦！当前进球：3'])
    expect(root.visible('toast-rescue')).toHaveLength(1)
    ui.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('suppresses actions in panels and chat, then discards stale state on ghost and mode transitions', () => {
    localStorage.setItem('3dhnu_solemn_notice_accepted_v1', '1')
    const { root, bus, play, ui, state } = render()
    const interact = vi.fn()
    bus.on('sports:interact', interact)
    play()
    bus.emit('sports:hud', { holdingBall: true, score: 0 })
    const prompt = root.find('sports-prompt')
    expect(prompt.text).toContain('投篮')
    root.find('settings-button').click()
    root.find('开启').click()
    prompt.onclick?.({ detail: 0 })
    root.find('close').click()
    const thumb = root.find('thumb-primary')
    expect(thumb.text).toBe('投篮')
    bus.emit('ui:toggle-chat')
    expect(root.find('sports-hud').shown).toBe(false)
    thumb.onclick?.({ detail: 0 })
    bus.emit('sports:score', basket)
    expect(root.visible('toast-sports')).toHaveLength(0)
    bus.emit('ui:toggle-chat')
    expect(root.find('sports-score').text).toBe('🏀 5')
    bus.emit('avatar:life-state', { peerId: 'local', state: 'ghost' })
    expect(root.find('sports-hud').shown).toBe(false)
    bus.emit('sports:hud', football)
    bus.emit('avatar:life-state', { peerId: 'local', state: 'alive' })
    expect(root.find('sports-hud').shown).toBe(false)
    bus.emit('sports:hud', { sport: 'football', score: 0 })
    expect(prompt.shown).toBe(false)
    expect(root.find('sports-score').text).toBe('⚽ 0')
    expect(thumb.text).toBe('主动作')
    bus.emit('sports:hud', football)
    bus.emit('gameplay:state', { ...state.gameplay, mode: 'demolition' })
    bus.emit('sports:score', goal)
    expect(root.find('sports-hud').shown).toBe(false)
    expect(root.visible('toast-sports')).toHaveLength(0)
    expect(thumb.text).toBe('主动作')
    bus.emit('gameplay:state', state.gameplay)
    expect(root.find('sports-hud').shown).toBe(false)
    bus.emit('sports:hud', null)
    ui.dispose()
    bus.emit('sports:hud', football)
    bus.emit('sports:score', goal)
    prompt.onclick?.({ detail: 0 })
    expect(interact).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('campus UI lifecycle', () => {
  it.each([
    ['   ', '湖大学子'],
    ['  白\u202e   鹿  ', '白 鹿'],
    ['槐花🌸同学12345678', '槐花🌸同学1234567'],
    ['   🌸🌸🌸🌸🌸🌸🌸🌸🌸🌸🌸🌸湖大', '🌸🌸🌸🌸🌸🌸🌸🌸🌸🌸🌸🌸'],
  ])('sanitizes and remembers lobby nickname %s without a settings rename field', (input, expected) => {
    const { root, bus, play, ui } = render()
    const chosen = vi.fn()
    bus.on('ui:nickname', chosen)
    root.find('我的校园昵称').value = input
    root.find('我的校园昵称').oninput?.()
    expect(root.find('nickname-help').text).toContain('联机时将显示在头顶名牌与聊天中')
    play()
    expect(chosen).toHaveBeenCalledExactlyOnceWith(expected)
    expect(localStorage.getItem('3d-hnu:nickname')).toBe(expected)
    root.find('settings-button').click()
    expect(root.find('settings-modal').all().some(n => n.attributes.get('aria-label') === '我的校园昵称')).toBe(false)
    ui.dispose()
    const next = render()
    expect(next.root.find('我的校园昵称').value).toBe(expected)
    next.ui.dispose()
  })

  it('reconciles visible map dots when a seeker catches a hider or a ghost starts spectating', () => {
    const { root, bus, state, play, ui } = render()
    play()
    root.find('map-button').click()
    const hunt = { ...state.gameplay.hideSeek, phase: 'seeking' as const, seekerIds: ['local'] }
    const game = { ...state.gameplay, mode: 'hide-and-seek' as const, hideSeek: hunt }
    const peer: RemotePlayerState = {
      peerId: 'x', nickname: '小鹿', presetId: 'tech-hoodie', updatedAt: 1, role: 'spectator',
      pose: { position: [0, 0, 2], yaw: 0, pitch: 0, speed: 0, grounded: true, emote: 'none', morphedPropId: null },
    }
    bus.emit('gameplay:state', game)
    bus.emit('network:players', [peer])
    expect(root.find('map-others').childElementCount).toBe(0)
    bus.emit('gameplay:state', { ...game, hideSeek: { ...hunt, seekerIds: ['s'] } })
    expect(root.find('map-others').childElementCount).toBe(1)
    bus.emit('gameplay:state', { ...game, hideSeek: { ...hunt, caughtIds: ['x'] } })
    expect(root.find('map-others').childElementCount).toBe(0)
    bus.emit('gameplay:state', { ...game, localLifeState: 'ghost', hideSeek: { ...hunt, caughtIds: ['x'] } })
    expect(root.find('map-others').childElementCount).toBe(1)
    expect(root.find('map-peer').classList.contains('map-ghost')).toBe(true)
    ui.dispose()
  })
  it('renders V2 combat, ghost flight, victory settlement and split audio settings without timer leaks', () => {
    const { root, bus, state, play, ui } = render()
    play()
    bus.emit('gameplay:state', {
      ...state.gameplay,
      mode: 'demolition',
      localLifeState: 'alive',
      localHp: 42,
      localMaxHp: 100,
      demolitionMatch: {
        phase: 'brawl-active',
        timeLeft: 120,
        durationSec: 300,
        botsCount: 4,
        comboCount: 2,
        treesToppled: 1,
        buildingsDestroyed: 2,
        players: {
          local: {
            peerId: 'local', nickname: '我', hp: 42, maxHp: 100, lifeState: 'alive', downedTimeLeft: 0,
            eliminations: 2, damageDealt: 77, revives: 1, demolitions: 3,
          },
        },
      },
    })
    expect(root.find('hp-label').text).toBe('42 / 100 HP')
    expect(root.find('brawl-time').text).toBe('02:00')
    expect(root.find('combo-badge').text).toContain('2')
    root.find('brawl-start').click()
    expect(root.find('brawl-duration').children).toHaveLength(3)
    bus.emit('gameplay:state', {
      ...state.gameplay, mode: 'demolition', localLifeState: 'downed', downedTimeLeft: 17,
      localHp: 0, localMaxHp: 100, demolitionMatch: {
        phase: 'brawl-active', timeLeft: 120, durationSec: 300, botsCount: 0, comboCount: 0,
        treesToppled: 0, buildingsDestroyed: 0,
        players: {
          local: {
            peerId: 'local', nickname: '我', hp: 0, maxHp: 100, lifeState: 'downed', downedTimeLeft: 17,
            eliminations: 0, damageDealt: 0, revives: 0, demolitions: 0,
          },
        },
      },
    })
    expect(root.find('downed-overlay').shown).toBe(true)
    expect(root.find('sos-button').shown).toBe(true)
    bus.emit('avatar:life-state', { peerId: 'local', state: 'ghost' })
    expect(root.find('ghost-hud').shown).toBe(true)
    bus.emit('gameplay:state', {
      ...state.gameplay, mode: 'demolition', demolitionMatch: {
        phase: 'victory', timeLeft: 0, durationSec: 300, botsCount: 0, comboCount: 0,
        treesToppled: 1, buildingsDestroyed: 3,
        winnerId: 'local', winnerName: '我', winnerReason: 'highest-hp',
        players: {
          local: {
            peerId: 'local', nickname: '我', hp: 42, maxHp: 100, lifeState: 'alive', downedTimeLeft: 0,
            eliminations: 2, damageDealt: 77, revives: 1, demolitions: 3,
          },
        },
      },
    })
    expect(root.find('victory-modal').shown).toBe(true)
    root.find('return-explore').click()
    root.find('settings-button').click()
    expect(root.find('bgm-volume').shown).toBe(true)
    expect(root.find('sfx-volume').shown).toBe(true)
    ui.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the solemn notice blocking for fifteen seconds and reopens it from settings with a close button', () => {
    const { root, bus, play, ui } = render()
    bus.emit('app:ready')
    expect(root.find('solemn-veil').shown).toBe(true)
    expect(root.find('solemn-accept').hidden).toBe(true)
    vi.advanceTimersByTime(14_999)
    root.find('solemn-close').click()
    root.find('solemn-accept').click()
    expect(root.find('solemn-veil').shown).toBe(true)
    expect(localStorage.getItem('3dhnu_solemn_notice_accepted_v1')).toBeNull()
    vi.advanceTimersByTime(101)
    expect(root.find('solemn-veil').shown).toBe(false)
    play()
    root.find('settings-button').click()
    root.find('查看先烈告示与免责声明').click()
    expect(root.find('solemn-close').shown).toBe(true)
    root.find('solemn-close').click()
    expect(root.find('solemn-veil').shown).toBe(false)
    ui.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('loads before accepting input, saves the nickname, restores controls and unsubscribes on dispose', () => {
    const { root, bus, ui, enabled, mount } = render()
    expect(root.find('lobby').shown).toBe(false)
    expect(root.find('loading').shown).toBe(true)
    bus.emit('app:progress', { fraction: 0.456, label: '书院外坪' })
    expect(root.find('load-details').text).toBe('书院外坪46%')
    expect(enabled).not.toHaveBeenCalled()
    bus.emit('app:ready')
    expect(enabled).toHaveBeenLastCalledWith(false)
    expect(root.find('lobby').shown).toBe(true)
    const nickname = vi.fn()
    bus.on('ui:nickname', nickname)
    root.find('我的校园昵称').value = '  麓山学子 '
    root.find('solo-button').click()
    expect(nickname).toHaveBeenCalledExactlyOnceWith('麓山学子')
    expect(enabled).toHaveBeenLastCalledWith(true)
    expect(root.find('top-hud').shown).toBe(true)
    expect(root.find('crosshair').shown).toBe(false)
    bus.emit('ui:toggle-menu')
    expect(root.find('settings-modal').shown).toBe(true)
    bus.emit('ui:toast', { level: 'success', text: '自在漫游' })
    expect(root.find('toast-stack').text).toContain('自在漫游')
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    ui.dispose()
    ui.dispose()
    bus.emit('ui:toast', { level: 'info', text: 'no subscribers' })
    expect(vi.getTimerCount()).toBe(0)
    expect(root.children).toHaveLength(0)
    mount()
    expect(root.find('我的校园昵称').value).toBe('麓山学子')
    mount()
    expect(root.children).toHaveLength(1)
    ui.dispose()
  })

  it('highlights an invitation, supports VRM drops and emits normalized room commands', () => {
    location.href += '?room=hk2z'
    const { root, bus, ui } = render()
    const join = vi.fn()
    const preset = vi.fn()
    const upload = vi.fn()
    bus.on('room:join', join)
    bus.on('avatar:select', preset)
    bus.on('avatar:load-vrm', upload)
    bus.emit('app:ready')
    const lobby = root.find('lobby')
    expect(lobby.find('join-form').classList.contains('invited')).toBe(true)
    expect(lobby.find('room-code').value).toBe('HK2Z')
    expect(lobby.find('presets').children).toHaveLength(6)
    expect(lobby.find('presets').children.map(c => c.dataset.preset)).toContain('raccoon')
    lobby.find('岳麓青韵汉服').click()
    expect(preset).toHaveBeenCalledExactlyOnceWith('yuelu-hanfu')
    for (const name of ['not-vrm.txt', 'student.VRM']) {
      lobby.find('upload').ondrop?.({ preventDefault() {}, dataTransfer: { files: [new File([], name)] } })
    }
    expect(upload).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'student.VRM' }))
    lobby.find('join-form').submit()
    expect(join).toHaveBeenCalledExactlyOnceWith('HK2Z')
    expect(lobby.shown).toBe(false)
    ui.dispose()
  })

  it.each(['lobby', 'room-modal'])('validates pasted links without silently joining HTTP in %s', panel => {
    const { root, bus, play, ui } = render()
    const join = vi.fn()
    bus.on('room:join', join)
    if (panel === 'lobby') bus.emit('app:ready')
    else {
      play()
      root.find('room-enter').click()
    }
    const dialog = root.find(panel)
    const field = dialog.find('room-code')
    const form = dialog.find('join-form')
    field.value = 'https://miao224.github.io/3D-HNU/?room=HNU6666'
    field.oninput?.()
    form.submit()
    expect(field.attributes.get('aria-invalid')).toBe('true')
    expect(join).not.toHaveBeenCalled()
    expect(dialog.shown).toBe(true)
    field.value = ' https://miao224.github.io/3D-HNU/?room=hnu%2066 '
    field.oninput?.()
    expect(field.value).toBe('HNU66')
    form.submit()
    expect(join).toHaveBeenCalledExactlyOnceWith('HNU66')
    expect(dialog.shown).toBe(false)
    expect(root.find('room-pill').shown).toBe(true)
    ui.dispose()
  })

  it('distinguishes signaling, retry, discovery and a joined room while keeping the invite available', () => {
    const { root, bus, state, play, ui } = render()
    const retry = vi.fn()
    bus.on('room:retry', retry)
    play()
    const roomCode = 'HNU66'
    const guest = { ...state.session, roomCode, isHost: false }
    bus.emit('network:session', { ...guest, status: 'connecting' })
    expect(root.find('room-phase').text).toContain('连接中')
    expect(root.find('population').shown).toBe(false)
    bus.emit('network:session', { ...state.session, retry: { roomCode, creating: false } })
    expect(root.find('room-phase').text).toBe('连接失败')
    root.find('invite').click()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://campus.example/3D-HNU/?room=HNU66')
    root.find('room-retry').click()
    expect(retry).toHaveBeenCalledOnce()
    bus.emit('network:session', { ...guest, status: 'connected' })
    expect(root.find('room-phase').text).toContain('寻主中')
    expect(root.find('room-retry').shown).toBe(false)
    bus.emit('network:session', { ...guest, status: 'connected', hostId: 'other', peerIds: ['other'] })
    expect(root.find('room-summary').text).toContain('HNU66 · 2人 · 中继')
    bus.emit('network:session', { ...guest, status: 'connected', hostId: 'other', peerIds: ['other'], path: 'direct' })
    expect(root.find('population').text).toBe('2人 · 直连')
    bus.emit('network:session', { ...guest, status: 'connected', hostId: 'other', peerIds: ['other', 'third'], path: 'mixed' })
    expect(root.find('population').text).toBe('3人 · 直连+中继')
    const claim = vi.fn()
    bus.on('room:claim', claim)
    bus.emit('network:session', { ...guest, status: 'connected', retry: { roomCode, creating: false } })
    expect(root.find('room-claim').shown).toBe(true)
    root.find('room-claim').click()
    expect(claim).toHaveBeenCalledOnce()
    bus.emit('network:session', { ...guest, status: 'connected', hostId: 'local', isHost: true })
    expect(root.find('room-claim').shown).toBe(false)
    expect(root.find('room-summary').text).toContain('房主 1人')
    ui.dispose()
  })

  it('uses the correct dialog, renders session changes and copies a nested invitation', async () => {
    const { root, bus, state, play, ui } = render()
    const create = vi.fn()
    const leave = vi.fn()
    bus.on('room:create', create)
    bus.on('room:leave', leave)
    play()
    root.find('room-enter').click()
    const room = root.find('room-modal')
    expect(room.shown).toBe(true)
    room.find('create-button').click()
    expect(create).toHaveBeenCalledOnce()
    bus.emit('network:session', {
      ...state.session, status: 'connected', roomCode: 'AB2Z', hostId: 'local', peerIds: ['a'],
    })
    expect(root.find('host-badge').shown).toBe(true)
    expect(root.find('population').text).toBe('2人 · 中继')
    root.find('invite').click()
    await Promise.resolve()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://campus.example/3D-HNU/?room=AB2Z')
    expect(root.find('toast-stack').text).toContain('邀请链接已复制')
    root.find('room-leave').click()
    expect(leave).toHaveBeenCalledOnce()
    ui.dispose()
  })

  it('offers a dismissible manual invite when the clipboard is unavailable', async () => {
    vi.stubGlobal('navigator', { maxTouchPoints: 0 })
    const { root, bus, play, state, ui } = render()
    play()
    bus.emit('network:session', { ...state.session, status: 'connected', roomCode: 'HNU2', hostId: 'local' })
    root.find('invite').click()
    await Promise.resolve()
    expect(root.find('copy-fallback').shown).toBe(true)
    expect(root.find('manual-invite').value).toBe('https://campus.example/3D-HNU/?room=HNU2')
    root.find('关闭手动复制').click()
    expect(root.find('copy-fallback').shown).toBe(false)
    root.find('invite').click()
    await Promise.resolve()
    bus.emit('network:session', state.session)
    expect(root.find('copy-fallback').shown).toBe(false)
    ui.dispose()
  })

  it('fits the visual viewport while a keyboard is open and releases its listeners', () => {
    const viewport = Object.assign(new EventTarget(), { scale: 1, height: 667, offsetTop: 0 })
    Object.assign(window, { visualViewport: viewport, innerHeight: 667 })
    vi.stubGlobal('HTMLInputElement', ElementStub)
    const { root, play, ui } = render()
    const surface = root.find('hnu-ui')
    play()
    root.find('chat-toggle').click()
    viewport.height = 325
    viewport.offsetTop = 12
    viewport.dispatchEvent(new Event('resize'))
    expect(surface.classList.contains('keyboard-open')).toBe(true)
    expect(surface.style.top).toBe('12px')
    expect(surface.style.bottom).toBe('330px')
    viewport.height = 667
    viewport.dispatchEvent(new Event('resize'))
    expect(surface.classList.contains('keyboard-open')).toBe(false)
    ui.dispose()
    viewport.height = 325
    viewport.dispatchEvent(new Event('scroll'))
    expect(surface.style.bottom).toBe('')
  })

  it('keeps conversation during a handover but clears drafts and history between rooms', () => {
    const { bus, play, state, root, ui } = render()
    play()
    const session = { ...state.session, status: 'connected' as const, roomCode: 'HNU2', isHost: false, hostId: 'peer' }
    bus.emit('network:session', { ...session, status: 'connecting', hostId: null })
    bus.emit('network:session', { ...session, hostId: null })
    expect(root.find('toast-stack').text).toContain('正在寻找房主')
    bus.emit('network:session', session)
    expect(root.find('toast-stack').text).toBe('已加入房间 HNU2')
    bus.emit('chat:message', { id: '1', senderId: 'peer', senderName: '同学', text: '校园见', timestamp: 0 })
    root.find('chat-toggle').click()
    root.find('chat-input').value = '集合'
    bus.emit('network:session', { ...session, isHost: true, hostId: 'local' })
    expect(root.find('chat-log').text).toBe('同学校园见')
    expect(root.find('chat-input').value).toBe('集合')
    bus.emit('network:session', { ...session, roomCode: 'HNU3' })
    expect(root.find('chat-log').childElementCount).toBe(0)
    expect(root.find('chat-input').value).toBe('')
    ui.dispose()
  })

  it('ships local settings, touch override, emotes and chat as separate intents and treats chat as text', () => {
    const { root, bus, enabled, play, ui } = render()
    const patch = vi.fn()
    const emote = vi.fn()
    const chat = vi.fn()
    bus.on('ui:settings', patch)
    bus.on('avatar:emote', emote)
    bus.on('chat:send', chat)
    play()
    root.find('settings-button').click()
    const settings = root.find('settings-modal')
    settings.find('high').click()
    settings.find('first-person').click()
    settings.find('静音').click()
    const music = vi.fn(), effects = vi.fn()
    bus.on('audio:bgm-volume', music)
    bus.on('audio:sfx-volume', effects)
    settings.find('bgm-volume').value = '41'
    settings.find('bgm-volume').oninput?.()
    settings.find('sfx-volume').value = '62'
    settings.find('sfx-volume').oninput?.()
    expect(music.mock.calls).toEqual([[.41]])
    expect(effects.mock.calls).toEqual([[.62]])
    expect(patch.mock.calls.map(([value]) => value)).toEqual([
      { quality: 'high' }, { cameraMode: 'first-person' }, { muted: true },
    ])
    settings.find('开启').click()
    settings.find('close').click()
    expect(root.find('mobile-touch-hud').shown).toBe(true)
    root.find('挥手').click()
    expect(emote).toHaveBeenCalledExactlyOnceWith('wave')
    bus.emit('ui:toggle-chat')
    expect(enabled).toHaveBeenLastCalledWith(false)
    expect(root.find('mobile-touch-hud').shown).toBe(false)
    root.find('聊天消息').value = '  嗨  '
    root.find('chat-form').submit()
    expect(chat).toHaveBeenCalledExactlyOnceWith('嗨')
    bus.emit('chat:message', { id: '1', senderId: 'a', senderName: 'a', text: '<img src=x>', timestamp: 0 })
    expect(root.find('chat-line').text).toBe('a<img src=x>')
    expect(root.find('chat-line').innerHTML).toBe('')
    vi.advanceTimersByTime(6000)
    expect(root.find('chat-log').classList.contains('recent')).toBe(false)
    ui.dispose()
  })

  it('updates weapon slots, destruction count, role actions and the opaque seeker countdown', () => {
    const { root, bus, state, enabled, play, ui } = render()
    const action = vi.fn()
    bus.on('room:action', action)
    play()
    root.find('demolition').click()
    expect(action).toHaveBeenCalledWith({ type: 'set-mode', mode: 'demolition' })
    bus.emit('gameplay:state', {
      ...state.gameplay, mode: 'demolition',
      demolitionDamage: { wall: { targetId: 'wall', destroyed: true, hp: 0, maxHp: 5 } },
    })
    expect(root.find('crosshair').shown).toBe(true)
    expect(root.find('damage-count').text).toContain('1 / 1')
    root.find('2 烟花RPG').click()
    expect(root.find('2 烟花RPG').attributes.get('aria-pressed')).toBe('true')
    root.find('一键复原校园').click()
    expect(action).toHaveBeenCalledWith({ type: 'reset-damage' })
    bus.emit('world:ready', {
      landmarks: [], propCatalog: [{ id: 'cone', name: '路锥', fallbackShape: 'cone', scale: 1, colliderSize: [1, 1, 1] }],
    })
    bus.emit('gameplay:state', { ...state.gameplay, mode: 'hide-and-seek' })
    root.find('开始新一局').click()
    expect(action).toHaveBeenCalledWith({ type: 'start-round' })
    const hiding = { ...state.gameplay.hideSeek, phase: 'hiding' as const, seekerIds: ['a'], timeLeft: 30 }
    bus.emit('gameplay:state', { ...state.gameplay, mode: 'hide-and-seek', hideSeek: hiding })
    root.find('变身道具栏').click()
    root.find('路锥').click()
    expect(action).toHaveBeenCalledWith({ type: 'morph', propId: 'cone' })
    bus.emit('avatar:morph', 'cone')
    const interact = vi.fn()
    const secondary = vi.fn()
    bus.on('controls:interact', interact)
    bus.on('controls:secondary', secondary)
    root.find('锁定朝向').click()
    expect(interact).toHaveBeenCalledOnce()
    bus.emit('gameplay:prop-lock', 0)
    expect(localFacing(bus).lockedYaw).toBe(0)
    root.find('口哨挑衅').click()
    expect(secondary).toHaveBeenCalledOnce()
    bus.emit('gameplay:state', {
      ...state.gameplay, mode: 'hide-and-seek', hideSeek: { ...hiding, seekerIds: ['local'] },
    })
    expect(root.find('blindfold').shown).toBe(true)
    expect(root.find('blind-count').text).toBe('30')
    expect(root.find('hud').shown).toBe(false)
    expect(enabled).toHaveBeenLastCalledWith(false)
    vi.advanceTimersByTime(2000)
    expect(root.find('blind-count').text).toBe('28')
    bus.emit('gameplay:state', {
      ...state.gameplay, mode: 'hide-and-seek', hideSeek: { ...hiding, phase: 'seeking', seekerIds: ['local'] },
    })
    expect(root.find('blindfold').shown).toBe(false)
    expect(root.find('role-pill').text).toBe('搜寻者')
    expect(root.find('crosshair').shown).toBe(true)
    expect(root.find('hider-actions').shown).toBe(false)
    expect(enabled).toHaveBeenLastCalledWith(true)
    ui.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('projects world-space positions and hides morphed players from the map during hide-and-seek', () => {
    const { root, bus, state, play, ui } = render()
    const travel = vi.fn()
    bus.on('world:teleport', travel)
    play()
    const landmarks: UIState['landmarks'] = [
      { id: 'a', name: '北门', subtitle: '入校', position: [0, 0, -5], lookAt: [0, 0, 0], chunkId: 'north' },
      { id: 'b', name: '南门', subtitle: '出校', position: [0, 0, 5], lookAt: [0, 0, 0], chunkId: 'south' },
    ]
    bus.emit('world:ready', { landmarks, propCatalog: [] })
    expect(projection(landmarks)([0, 0, 5])).toEqual([50, 87])
    root.find('map-button').click()
    localFacing(bus).yaw = 1
    bus.emit('physics:player', { position: [0, 0, 4], velocity: [0, 0, 0], grounded: true })
    expect(root.find('landmark').text).toBe('南门')
    expect(root.find('map-player').style.transform).toContain('-1rad')
    const remote: RemotePlayerState = {
      peerId: 'x', nickname: 'X', presetId: 'tech-hoodie', updatedAt: 12, role: 'hider',
      pose: { position: [0, 0, 2], yaw: 0, pitch: 0, speed: 1, grounded: true, emote: 'none', morphedPropId: 'cone' },
    }
    bus.emit('network:players', [remote])
    expect(root.find('map-others').childElementCount).toBe(1)
    bus.emit('gameplay:state', { ...state.gameplay, mode: 'hide-and-seek' })
    expect(root.find('map-others').childElementCount).toBe(0)
    root.find('传送至北门').click()
    expect(travel).toHaveBeenCalledExactlyOnceWith('a')
    expect(root.find('map-drawer').shown).toBe(false)
    ui.dispose()
  })

  it('uses exact 1:1 orthographic mapBounds without displacing pins, rotates player arrow accurately, and draws Hide-and-Seek arena circle', () => {
    const { root, bus, state, play, ui } = render()
    play()
    const bounds = { minX: -420, maxX: 1010, minZ: -470, maxZ: 440 }
    const landmarks: UIState['landmarks'] = [
      { id: 'dongfanghong_square', name: '东方红广场', subtitle: '向西望向纪念台与岳麓山', position: [20.5, 0.024, -0.5], lookAt: [0, 5.8, 0], chunkId: 'core_plaza' },
      { id: 'near_plaza', name: '广场东侧', subtitle: '紧邻广场', position: [22.5, 0, 1.5], lookAt: [22.5, 0, -10], chunkId: 'core_plaza' },
      { id: 'fulin_hall', name: '复临舍', subtitle: '红砖与玻璃幕墙', position: [139, -2.172, 116], lookAt: [131, 1, 124.5], chunkId: 'core_plaza' },
    ]
    bus.emit('world:ready', {
      landmarks,
      propCatalog: [],
      minimap: { url: 'assets/campus/minimap.webp', bounds, northUp: true },
      hideSeekArenas: [
        { id: 'core-academic', name: '核心教学圈', subtitle: '紧凑高密', center: [95, 0, 55], radius: 135, spawnPosition: [20.5, 0.024, -0.5], landmarkIds: ['dongfanghong_square'] },
        { id: 'yuelu-hall', name: '书院礼堂', subtitle: '古建园林', center: [-145, 3, -55], radius: 130, spawnPosition: [-185, 3.492, -70], landmarkIds: [] },
      ],
    })
    root.find('map-button').click()
    const chart = root.find('map-chart')
    expect(chart.classList.contains('has-minimap')).toBe(true)
    expect(chart.style.backgroundImage).toContain('assets/campus/minimap.webp')
    expect(chart.style.aspectRatio).toBe('1430 / 910')
    expect(root.find('compass').text).toBe('N ↑')
    expect(root.find('map-scale-label').text).toBe('200m')

    // Exact 1:1 pin placement — standing at Dongfanghong Square matches Pin dongfanghong_square to < 0.01%
    bus.emit('physics:player', { position: [20.5, 0.024, -0.5], velocity: [0, 0, 0], grounded: true })
    const dfhPin = root.find('传送至东方红广场')
    const nearPin = root.find('传送至广场东侧')
    const playerDot = root.find('map-player')
    const expectedDfh = projection(landmarks, bounds)([20.5, 0.024, -0.5])
    const expectedNear = projection(landmarks, bounds)([22.5, 0, 1.5])
    expect(Math.abs(parseFloat(dfhPin.style.left) - expectedDfh[0])).toBeLessThan(0.01)
    expect(Math.abs(parseFloat(dfhPin.style.top) - expectedDfh[1])).toBeLessThan(0.01)
    expect(Math.abs(parseFloat(playerDot.style.left) - parseFloat(dfhPin.style.left))).toBeLessThan(0.01)
    expect(Math.abs(parseFloat(playerDot.style.top) - parseFloat(dfhPin.style.top))).toBeLessThan(0.01)
    // Nearby pin MUST NOT be radially displaced by any separate() offset
    expect(Math.abs(parseFloat(nearPin.style.left) - expectedNear[0])).toBeLessThan(0.01)
    expect(Math.abs(parseFloat(nearPin.style.top) - expectedNear[1])).toBeLessThan(0.01)

    // Live distance readout in landmark list
    const distTexts = root.find('destinations').all().filter(n => n.classList.contains('destination-dist')).map(n => n.text)
    expect(distTexts[0]).toBe('距离 0m')
    expect(distTexts[2]).toBe('距离 ' + Math.round(Math.hypot(139 - 20.5, 116 - (-0.5))) + 'm')

    // Heading rotation: facing North (yaw=0) -> 0rad; turning East (yaw=-PI/2) -> +PI/2 rad (+90deg clockwise)
    localFacing(bus).yaw = -Math.PI / 2
    bus.emit('physics:player', { position: [20.5, 0.024, -0.5], velocity: [0, 0, 0], grounded: true })
    const eastMatch = /rotate\(([-0-9.e]+)rad\)/.exec(playerDot.style.transform)
    expect(eastMatch).not.toBeNull()
    expect(Number(eastMatch![1])).toBeCloseTo(Math.PI / 2, 5)

    // Heading updates immediately on world:teleport (near_plaza looks straight North -> yaw = 0)
    bus.emit('world:teleport', 'near_plaza')
    const northMatch = /rotate\(([-0-9.e]+)rad\)/.exec(playerDot.style.transform)
    expect(Math.abs(Number(northMatch![1]))).toBeLessThan(1e-6)

    // Arena circle hidden in free-roam, shown with exact projected center & radius in hide-and-seek
    expect(root.find('map-arena-layer').hidden).toBe(true)
    bus.emit('gameplay:state', {
      ...state.gameplay,
      mode: 'hide-and-seek',
      hideSeek: { ...state.gameplay.hideSeek, arenaId: 'core-academic' },
    })
    expect(root.find('map-arena-layer').hidden).toBe(false)
    const ring = root.find('map-arena-ring')
    const expectedCenter = projection(landmarks, bounds)([95, 0, 55])
    expect(Math.abs(parseFloat(ring.style.left) - expectedCenter[0])).toBeLessThan(0.01)
    expect(Math.abs(parseFloat(ring.style.top) - expectedCenter[1])).toBeLessThan(0.01)
    expect(parseFloat(ring.style.width)).toBeCloseTo((270 / 1430) * 100, 2)
    expect(parseFloat(ring.style.height)).toBeCloseTo((270 / 910) * 100, 2)
    expect(root.find('map-arena-tag').text).toContain('核心教学圈')
    ui.dispose()
  })

  it('renders Hide-and-Seek arena zone chips and 12m/20m/30m presets, emits exact actions, and smoothly fades loading', () => {
    const { root, bus, state, ui } = render()
    const loading = root.find('loading')
    expect(loading.text).toContain('正在加载东方红广场与核心教学区')
    bus.emit('app:ready')
    expect(loading.classList.contains('is-fading')).toBe(true)
    vi.advanceTimersByTime(500)
    expect(loading.parent).toBeUndefined()

    root.find('单人立刻开玩').click()
    const actions: unknown[] = []
    bus.on('room:action', action => actions.push(action))
    bus.emit('gameplay:state', {
      ...state.gameplay,
      mode: 'hide-and-seek',
      hideSeek: { ...state.gameplay.hideSeek, phase: 'lobby', arenaId: 'core-academic', durationPreset: 'standard' },
    })

    const arenaGroup = root.find('arena-presets')
    expect(arenaGroup.children.map(c => c.dataset.arena)).toEqual(['core-academic', 'yuelu-hall', 'full-campus'])
    expect(arenaGroup.children.map(c => c.text)).toEqual(['核心教学圈(推荐)', '书院礼堂', '桃子湖全图'])
    expect(arenaGroup.children[0].attributes.get('aria-pressed')).toBe('true')

    const durationGroup = root.find('duration-presets')
    expect(durationGroup.children.map(c => c.dataset.preset)).toEqual(['quick', 'standard', 'long'])
    expect(durationGroup.children.map(c => c.text)).toEqual(['快局 藏60s/搜12分', '标准 藏90s/搜20分(默认)', '持久 藏120s/搜30分'])
    expect(durationGroup.children[1].attributes.get('aria-pressed')).toBe('true')

    arenaGroup.children[1].click()
    arenaGroup.children[2].click()
    durationGroup.children[0].click()
    durationGroup.children[2].click()
    expect(actions).toEqual([
      { type: 'set-arena', arenaId: 'yuelu-hall' },
      { type: 'set-arena', arenaId: 'full-campus' },
      { type: 'set-duration', preset: 'quick' },
      { type: 'set-duration', preset: 'long' },
    ])
    expect(root.find('mode-guide').text).toContain('90 秒')
    expect(root.find('mode-guide').text).toContain('20 分钟')
    expect(root.find('mode-guide').text).toContain('14 种')
    ui.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })
})

it('keeps the five mode switches reachable, routes the C button and suspends campus input until leaving class', () => {
  localStorage.setItem('3dhnu_solemn_notice_accepted_v1','1')
  const {root,bus,play,state,enabled,ui} = render()
  expect(root.find('lobby-modes').children).toHaveLength(5)
  play()
  const emote = vi.fn()
  bus.on('avatar:emote',emote)
  bus.emit('avatar:profile',{...state.profile,presetId:'raccoon'})
  root.find('gear-zakou').click()
  expect(emote).toHaveBeenCalledExactlyOnceWith('zakou')
  bus.emit('gameplay:state',{...state.gameplay,mode:'worst-class',lesson:{
    preset:'standard',phase:'ready',elapsed:0,startedAt:0,seed:0,teachers:[],active:[],
  }})
  expect(root.visible('wc-ready')).toHaveLength(1)
  expect(root.find('mode-switch').children).toHaveLength(5)
  expect(enabled).toHaveBeenLastCalledWith(false)
  bus.emit('gameplay:state',state.gameplay)
  expect(root.visible('wc-game')).toHaveLength(0)
  expect(enabled).toHaveBeenLastCalledWith(true)
  ui.dispose()
})
