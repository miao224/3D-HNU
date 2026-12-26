import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { localFacing } from '../network/LocalFacing'
import type { RemotePlayerState } from '../types/network'
import type { UIState } from '../types/ui'
import { createUI } from './index'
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
  hidden = false
  disabled = false
  onclick?: (event: { detail: number }) => void
  oninput?: () => void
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
  get shown(): boolean { return !this.hidden && (!this.parent || this.parent.shown) }
  get text(): string { return this.textContent + this.children.map(child => child.text).join('') }
  focus() {}
  select() {}
  click() { if (this.shown && !this.disabled) this.onclick?.({ detail: 0 }) }
  submit() { this.onsubmit?.({ preventDefault() {} }) }
  all(): ElementStub[] { return [this, ...this.children.flatMap(node => node.all())] }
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

function render() {
  const root = new ElementStub()
  const bus = new EventBus()
  const ui = createUI(bus)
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
    expect(lobby.find('presets').children).toHaveLength(4)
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
    expect(root.find('population').text).toBe('2人')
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

  it('renders Hide-and-Seek arena zone chips and 6m/10m/15m presets, emits exact actions, and smoothly fades loading', () => {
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
    expect(durationGroup.children.map(c => c.text)).toEqual(['快局 60s/6分', '标准 90s/10分(默认)', '持久 120s/15分'])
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
    expect(root.find('mode-guide').text).toContain('10 分钟')
    expect(root.find('mode-guide').text).toContain('14 种')
    ui.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })
})
