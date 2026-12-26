import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import type { AvatarPoseState } from '../types/avatar'
import type { DemolitionEvent, GameplayState } from '../types/gameplay'
import type { ITransport, NetworkMessage, RoomAction, RoomStateSnapshot, TransportHandlers } from '../types/network'
import { MIGRATION_NOTICE } from './HostElection'
import { createNetworkManager } from './index'
import { localFacing } from './LocalFacing'
import { NetworkManager } from './NetworkManager'

class MeshTransport implements ITransport {
  handlers?: TransportHandlers
  code = ''
  sent: { message: NetworkMessage; target?: string }[] = []

  constructor(readonly id: string, private readonly mesh: Set<MeshTransport>) {}

  async connect(code: string, handlers: TransportHandlers): Promise<string> {
    handlers.onStatus('connecting')
    this.handlers = handlers
    this.code = code
    this.mesh.add(this)
    // Deliberately deliver callbacks and replies BEFORE returning the assigned ID.
    for (const peer of this.mesh) {
      if (peer === this || peer.code !== code) continue
      handlers.onPeerJoin(peer.id)
      peer.handlers?.onPeerJoin(this.id)
    }
    handlers.onStatus('connected')
    return this.id
  }

  send(message: NetworkMessage, target?: string): void {
    this.sent.push({ message, target })
    for (const peer of this.mesh) {
      if (peer === this || peer.code !== this.code || (target && target !== peer.id)) continue
      peer.handlers?.onMessage(this.id, structuredClone(message))
    }
  }

  async disconnect(): Promise<void> {
    this.mesh.delete(this)
    for (const peer of this.mesh) {
      if (peer.code === this.code) peer.handlers?.onPeerLeave(this.id)
    }
    this.handlers?.onStatus('offline')
    this.handlers = undefined
  }
}

const profile = { peerId: 'local', nickname: '阿麓', presetId: 'yuelu-hanfu' as const, customVrmName: 'secret.vrm' }

function fixture() {
  const mesh = new Set<MeshTransport>()
  async function peer(id: string) {
    const transport = new MeshTransport(id, mesh)
    const bus = new EventBus()
    const manager = new NetworkManager(bus, transport)
    const snapshots: RoomStateSnapshot[] = []
    bus.on('network:snapshot', snapshot => snapshots.push(snapshot))
    await manager.init({ ...profile, nickname: '同学' + id })
    return { transport, bus, manager, snapshots }
  }
  return { peer, mesh }
}

async function room() {
  const { peer, mesh } = fixture()
  const host = await peer('z')
  const code = await host.manager.createRoom()
  const guest = await peer('b')
  await guest.manager.joinRoom(code.toLowerCase())
  return { host, guest, code, mesh, peer }
}

function pose(): AvatarPoseState {
  return { position: [1, 2, 3], yaw: 1, pitch: 0, speed: 2, grounded: true, emote: 'none', morphedPropId: null }
}

function round(): GameplayState {
  return {
    mode: 'hide-and-seek',
    demolitionDamage: { hall: { targetId: 'hall', hp: 75, maxHp: 100, destroyed: false } },
    hideSeek: {
      phase: 'seeking', timeLeft: 61.25, seekerIds: ['z'], caughtIds: ['c'],
      scores: { a: 2, b: 17 }, soloBotsCount: 0, layoutSeed: 0x4efa4257,
    },
  }
}

const blast: DemolitionEvent = {
  id: 'boom-01', actorId: 'b', weapon: 'firework-rpg', origin: [0, 1, 2],
  radius: 12, power: 50, timestamp: 12345,
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-25T00:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('NetworkManager', () => {
  it('runs solo without loading an adapter and gives local feedback', async () => {
    const connect = vi.fn()
    const send = vi.fn()
    const bus = new EventBus()
    const chat = vi.fn()
    bus.on('chat:message', chat)
    const manager = createNetworkManager(bus, { connect, send, disconnect: vi.fn() })
    expect(manager.getSession()).toMatchObject({ isHost: true, status: 'offline', peerIds: [] })
    await manager.init(profile)
    manager.sendPose(pose())
    manager.update(12)
    manager.sendChat('   你好！ ')
    manager.sendChat(' ')
    manager.publishState(round(), 'morning')
    expect(chat).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: '你好！', senderName: '阿麓' }))
    expect(connect).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(manager.getRemotePlayers()).toEqual([])
    expect(localFacing(bus).yaw).toBe(1)
    manager.dispose()
    manager.dispose()
  })

  it('keeps the creator authoritative when early callbacks use transport IDs unlike the solo profile', async () => {
    const { host, guest, code } = await room()
    expect(host.manager.getSession()).toMatchObject({ isHost: true, localId: 'z', hostId: 'z', peerIds: ['b'] })
    expect(guest.manager.getSession()).toEqual({
      status: 'connected', isHost: false, localId: 'b', roomCode: code, hostId: 'z', peerIds: ['z'],
    })
    expect(guest.snapshots).toHaveLength(1)
    expect(guest.snapshots[0]).toMatchObject({ roomCode: code, revision: 0, hostId: 'z' })
    expect(guest.transport.sent.some(entry => entry.message.type === 'sync-request')).toBe(true)
    expect(JSON.stringify(host.transport.sent)).not.toContain('secret.vrm')
    guest.manager.sendPose(pose(), 'hider')
    expect(host.manager.getRemotePlayers()[0]).toMatchObject({
      peerId: 'b', nickname: '同学b', presetId: 'yuelu-hanfu', pose: pose(), role: 'hider',
    })
    guest.manager.setProfile({ ...profile, peerId: 'z', nickname: '换装', presetId: 'lushan-photo' })
    expect(host.manager.getRemotePlayers()[0]).toMatchObject({ peerId: 'b', nickname: '换装', presetId: 'lushan-photo' })
    await expect(guest.manager.joinRoom('O0!!')).rejects.toThrow(/房间码/)
    expect(guest.manager.getSession().roomCode).toBe(code)
  })

  it('repairs a profile sent before the receiver was ready and rate-limits duplicate sync requests', async () => {
    const { peer } = fixture()
    const host = await peer('host')
    const code = await host.manager.createRoom()
    host.transport.handlers!.onPeerJoin('guest')
    // The host has already sent its initial profile to an unready receiver.
    const guest = await peer('guest')
    await guest.manager.joinRoom(code)
    const delivered = vi.fn()
    guest.bus.on('chat:message', delivered)
    host.manager.sendChat('报到')
    expect(delivered).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ senderName: '同学host' }))
    expect(guest.manager.getSession().hostId).toBe('host')
    const count = host.transport.sent.length
    for (let i = 0; i < 100; i++) guest.transport.send({ type: 'sync-request' })
    expect(host.transport.sent).toHaveLength(count)
    host.manager.update(.25)
    guest.transport.send({ type: 'sync-request' })
    expect(host.transport.sent.slice(count).map(({ message }) => message.type)).toEqual(['profile', 'snapshot'])
  })

  it('sends at 20 Hz and immediately handles emotes, morphs and locked prop heading', async () => {
    const { host, guest } = await room()
    const next = pose()
    for (let i = 0; i < 120; i++) {
      guest.manager.update(1 / 120)
      guest.manager.sendPose(next, 'hider')
    }
    const count = () => guest.transport.sent.filter(entry => entry.message.type === 'pose').length
    expect(count()).toBe(20)
    next.emote = 'wave'
    guest.manager.sendPose(next, 'hider')
    next.morphedPropId = 'bench'
    localFacing(guest.bus).lockedYaw = 0.5
    next.yaw = 2
    guest.manager.sendPose(next, 'hider')
    expect(count()).toBe(22)
    const remote = host.manager.getRemotePlayers()[0]
    expect(remote.pose).toMatchObject({ yaw: 0.5, emote: 'wave', morphedPropId: 'bench' })
    expect(localFacing(guest.bus).yaw).toBe(2)
    const early = guest.transport.sent.find(entry => entry.message.type === 'pose')!
    guest.transport.send(early.message)
    expect(host.manager.getRemotePlayers()[0].pose).toEqual(remote.pose)
  })

  it('routes text without trusting a forged name, system flag or duplicate ID', async () => {
    const { host, guest } = await room()
    const delivered = vi.fn()
    const local = vi.fn()
    guest.bus.on('chat:message', delivered)
    host.bus.on('chat:message', local)
    host.manager.sendChat('  <b>你好</b>  ')
    expect(delivered).toHaveBeenCalledWith(expect.objectContaining({ senderId: 'z', senderName: '同学z', text: '<b>你好</b>' }))
    expect(local).toHaveBeenCalledTimes(1)
    const spoof: NetworkMessage = {
      type: 'chat', message: { id: 'fake', senderId: 'x', senderName: '系统', text: '消息', system: true, timestamp: 0 },
    }
    host.transport.send(spoof)
    host.transport.send(spoof)
    expect(delivered).toHaveBeenCalledTimes(2)
    expect(delivered.mock.calls[1][0]).toMatchObject({ senderId: 'z', senderName: '同学z' })
    expect(delivered.mock.calls[1][0].system).toBeUndefined()
  })

  it('routes well-formed requests only to the host and deduplicates host-authorized explosions', async () => {
    const { host, guest, peer, code } = await room()
    const observer = await peer('c')
    await observer.manager.joinRoom(code)
    const actions = vi.fn()
    const stray = vi.fn()
    const effects = vi.fn()
    host.bus.on('network:action', actions)
    observer.bus.on('network:action', stray)
    guest.bus.on('network:demolition', effects)
    const requests: RoomAction[] = [
      { type: 'set-mode', mode: 'demolition' }, { type: 'set-time', timeOfDay: 'morning' },
      { type: 'fire', weapon: 'c4', origin: [0, 0, 1], direction: [0, 0, -1] },
      { type: 'detonate' }, { type: 'reset-damage' }, { type: 'start-round' },
      { type: 'morph', propId: 'bench' }, { type: 'tag', targetId: 'c' }, { type: 'end-round' },
    ]
    for (const action of requests) guest.manager.sendAction(action)
    expect(actions.mock.calls.map(([value]) => value)).toEqual(requests.map(action => ({ action, actorId: 'b' })))
    expect(guest.transport.sent.filter(entry => entry.message.type === 'action').every(entry => entry.target === 'z')).toBe(true)
    expect(stray).not.toHaveBeenCalled()
    observer.transport.send({ type: 'demolition', event: blast })
    expect(effects).not.toHaveBeenCalled()
    host.manager.broadcastDemolition(blast)
    host.transport.send({ type: 'demolition', event: blast })
    expect(effects).toHaveBeenCalledExactlyOnceWith(blast)
  })

  it('syncs damage, restoration, time and a running hide-and-seek round to a late guest', async () => {
    const { host, guest, code, peer } = await room()
    const state = round()
    host.manager.publishState({ ...state, mode: 'demolition' }, 'morning')
    expect(guest.snapshots.at(-1)).toMatchObject({ mode: 'demolition', demolitionDamage: state.demolitionDamage })
    host.manager.publishState({ ...state, demolitionDamage: {} }, 'noon')
    expect(guest.snapshots.at(-1)?.demolitionDamage).toEqual({})
    host.manager.publishState(state, 'sunset')
    state.hideSeek.scores.b = 42
    const late = await peer('a')
    await late.manager.joinRoom(code)
    expect(late.snapshots.at(-1)).toEqual({ ...round(), hostId: 'z', timeOfDay: 'sunset', roomCode: code, revision: 3 })
    expect(guest.snapshots.at(-1)).toEqual(late.snapshots.at(-1))
    guest.manager.publishState(state, 'night')
    expect(late.snapshots).toHaveLength(1)
  })

  it('migrates live across staggered disconnect callbacks, without losing the cached round', async () => {
    const { host, guest, peer, code } = await room()
    const other = await peer('c')
    await other.manager.joinRoom(code)
    host.manager.publishState(round(), 'sunset')
    const previous = other.snapshots.at(-1)!
    // An App-like consumer mutates its own copy and re-enters publishState on session changes.
    guest.snapshots.at(-1)!.hideSeek.scores.b = 0
    guest.bus.on('network:session', () => guest.manager.publishState({ ...round(), mode: 'free-roam' }, 'noon'))
    const toast = vi.fn()
    const system = vi.fn()
    const migration = vi.fn()
    guest.bus.on('ui:toast', toast)
    guest.bus.on('chat:message', system)
    guest.manager.addEventListener('host-migration', migration)
    await host.manager.leaveRoom()
    expect(guest.manager.getSession()).toMatchObject({ hostId: 'b', isHost: true, peerIds: ['c'] })
    expect(other.manager.getSession()).toMatchObject({ hostId: 'b', isHost: false, peerIds: ['b'] })
    expect(other.snapshots.at(-1)).toEqual({ ...previous, hostId: 'b', revision: previous.revision + 1 })
    expect(other.snapshots.at(-1)?.hideSeek.layoutSeed).toBe(0x4efa4257)
    expect(migration).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      detail: { previous: 'z', hostId: 'b', revision: previous.revision + 1 },
    }))
    expect(toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: MIGRATION_NOTICE }))
    expect(system).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: MIGRATION_NOTICE, system: true }))
    guest.manager.publishState(round(), 'night')
    expect(other.snapshots.at(-1)).toMatchObject({ revision: previous.revision + 2, timeOfDay: 'night' })
    await guest.manager.leaveRoom()
    expect(other.manager.getSession()).toMatchObject({ hostId: 'c', isHost: true })
    expect(host.manager.getSession()).toMatchObject({ status: 'offline', isHost: true, localId: 'local' })
  })

  it('rejects stale, cross-room and forged host state even with a higher revision', async () => {
    const { host, guest, code, peer } = await room()
    const spy = await peer('a')
    await spy.manager.joinRoom(code)
    host.manager.publishState(round(), 'morning')
    const latest = guest.snapshots.at(-1)!
    const size = guest.snapshots.length
    spy.transport.send({ type: 'host', hostId: 'a', revision: 100 })
    spy.transport.send({ type: 'snapshot', snapshot: { ...latest, revision: 50, hostId: 'a' } })
    host.transport.send({ type: 'snapshot', snapshot: { ...latest, revision: 51, hostId: 'a' } })
    host.transport.send({ type: 'snapshot', snapshot: { ...latest, revision: 52, roomCode: 'WRONG' } })
    host.transport.send({ type: 'snapshot', snapshot: { ...latest, revision: 0 } })
    host.transport.send({ type: 'snapshot', snapshot: latest })
    expect(guest.snapshots).toHaveLength(size)
    expect(guest.manager.getSession()).toMatchObject({ hostId: 'z', isHost: false })
  })

  it('discards malformed and unauthenticated traffic before it reaches game listeners', async () => {
    const { host, guest } = await room()
    const accepted = vi.fn()
    host.bus.on('network:action', accepted)
    host.bus.on('chat:message', accepted)
    host.bus.on('network:players', accepted)
    const receive = host.transport.handlers!.onMessage
    receive('unknown', { type: 'action', action: { type: 'detonate' } })
    for (const packet of [
      null, {}, { type: 'pose' }, { type: 'chat', message: null },
      { type: 'chat', message: { text: 'x'.repeat(10000) } },
      { type: 'action', action: { type: 'start-round', soloBotsCount: 20000 } },
      { type: 'action', action: { type: 'reset-damage', actorId: 'z' } },
      { type: 'action', action: { type: 'fire', weapon: 'c4', origin: [0, NaN, 0], direction: [0, 0, -1] } },
      { type: 'action', action: { type: 'fire', weapon: 'c4', origin: [0, 0, 0], direction: [0, 0, 0] } },
      { type: 'action', action: { type: 'set-time', timeOfDay: 'oops' } },
      { type: 'action', action: { type: 'morph', propId: '__proto__' } },
      { type: 'action', action: { type: 'tag', targetId: 12 } },
      { type: 'pose', player: { ...profile, updatedAt: 10, pose: { ...pose(), speed: Infinity } } },
    ]) receive('b', packet)
    expect(accepted).not.toHaveBeenCalled()
    expect(host.manager.getSession().peerIds).toEqual(['b'])
    const last = guest.snapshots.at(-1)!
    guest.transport.handlers!.onMessage('z', {
      type: 'snapshot', snapshot: { ...last, revision: 99, hideSeek: { ...last.hideSeek, timeLeft: NaN } },
    })
    for (const layoutSeed of [-1, .3, 0x100000000, '123']) {
      guest.transport.handlers!.onMessage('z', {
        type: 'snapshot', snapshot: { ...last, revision: 99, hideSeek: { ...last.hideSeek, layoutSeed } },
      } as NetworkMessage)
    }
    expect(guest.snapshots).toHaveLength(1)
  })

  it('prunes silent peers together and only promotes the surviving participant', async () => {
    const { host, guest, code, peer } = await room()
    const silent = await peer('a')
    await silent.manager.joinRoom(code)
    host.manager.sendPose(pose())
    silent.manager.sendPose(pose())
    const left = vi.fn()
    guest.bus.on('network:peer-left', left)
    expect(guest.manager.getRemotePlayers()).toHaveLength(2)
    guest.manager.update(16)
    expect(left).toHaveBeenCalledTimes(2)
    expect(guest.manager.getSession()).toMatchObject({ hostId: 'b', isHost: true, peerIds: [] })
    expect(guest.manager.getRemotePlayers()).toEqual([])
    expect(guest.transport.sent.some(({ message }) => message.type === 'heartbeat')).toBe(true)
    host.transport.send({ type: 'heartbeat', timestamp: Date.now() })
    expect(guest.manager.getSession().peerIds).toEqual([])
  })

  it('keeps a background room alive when the engine pauses, and releases every timer on leave', async () => {
    vi.useRealTimers()
    vi.useFakeTimers()
    const doc = Object.assign(new EventTarget(), { hidden: false })
    vi.stubGlobal('document', doc)
    vi.stubGlobal('window', { setInterval })
    const { host, guest } = await room()
    expect(vi.getTimerCount()).toBe(0)
    doc.hidden = true
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(2)
    vi.advanceTimersByTime(30000)
    guest.manager.update(0)
    expect(guest.manager.getSession().hostId).toBe('z')
    doc.hidden = false
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(0)
    doc.hidden = true
    doc.dispatchEvent(new Event('visibilitychange'))
    guest.manager.dispose()
    await host.manager.leaveRoom()
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits for an absent creator, warns once and joins when the room is discovered', async () => {
    const { peer } = fixture()
    const guest = await peer('a')
    const toast = vi.fn()
    guest.bus.on('ui:toast', toast)
    await guest.manager.joinRoom('HNU2')
    guest.manager.update(11)
    guest.manager.update(10)
    expect(toast).toHaveBeenCalledOnce()
    expect(guest.manager.getSession()).toMatchObject({ isHost: false, hostId: null })
    guest.transport.handlers!.onPeerJoin('z')
    guest.manager.update(3)
    expect(guest.manager.getSession().hostId).toBeNull()
    guest.transport.handlers!.onMessage('z', {
      type: 'snapshot', snapshot: { ...round(), roomCode: 'HNU2', timeOfDay: 'night', revision: 21, hostId: 'z' },
    })
    expect(guest.manager.getSession().hostId).toBe('z')
  })

  it('elects deterministically when invitees meet without an initial host', async () => {
    const { peer } = fixture()
    const a = await peer('A')
    const b = await peer('Z')
    await a.manager.joinRoom('HNU2')
    await b.manager.joinRoom('HNU2')
    b.manager.update(6)
    a.manager.update(6)
    expect(a.manager.getSession()).toMatchObject({ isHost: true, hostId: 'A' })
    expect(b.manager.getSession()).toMatchObject({ isHost: false, hostId: 'A' })
    expect(b.snapshots.at(-1)).toMatchObject({ roomCode: 'HNU2', hostId: 'A' })
  })

  it('tears down old rooms, ignores obsolete callbacks and releases resources after an error', async () => {
    const { host, guest, mesh } = await room()
    const old = guest.transport.handlers!
    await guest.manager.joinRoom('TEST')
    old.onPeerJoin('intruder')
    old.onStatus('offline')
    expect(host.manager.getSession().peerIds).toEqual([])
    expect(guest.manager.getSession()).toMatchObject({ status: 'connected', roomCode: 'TEST', peerIds: [] })
    guest.manager.dispose()
    expect(mesh.size).toBe(1)
    await host.manager.leaveRoom()
    expect(mesh.size).toBe(0)

    const disconnect = vi.fn(async () => {})
    const manager = createNetworkManager(new EventBus(), {
      connect: async () => { throw new Error('no WebRTC') }, send: vi.fn(), disconnect,
    })
    await expect(manager.createRoom()).rejects.toThrow('no WebRTC')
    expect(disconnect).toHaveBeenCalledOnce()
    expect(manager.getSession()).toMatchObject({ isHost: true, status: 'offline', roomCode: null })
  })

  it('can leave while a connection is still resolving', async () => {
    let finish!: (id: string) => void
    const pending = new Promise<string>(resolve => { finish = resolve })
    const connect = vi.fn(() => pending)
    const disconnect = vi.fn(async () => {})
    const manager = createNetworkManager(new EventBus(), { connect, disconnect, send: vi.fn() })
    const joining = manager.joinRoom('AB3X')
    await Promise.resolve()
    expect(connect).toHaveBeenCalledOnce()
    await manager.leaveRoom()
    finish('late-peer')
    await joining
    expect(disconnect).toHaveBeenCalledOnce()
    expect(manager.getSession().status).toBe('offline')
  })
})
