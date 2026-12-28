import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { createGameplaySystem } from '../gameplay'
import { fixture as gameFixture, pose as at } from '../gameplay/testFixture'
import type { AvatarPoseState } from '../types/avatar'
import type { DemolitionEvent, DemolitionMatchState, GameplayState, PlayerCombatState } from '../types/gameplay'
import type { ChatMessage, ITransport, NetworkMessage, RoomAction, RoomStateSnapshot, TransportHandlers } from '../types/network'
import { southCampus } from '../ui/landmarkFixture'
import { MIGRATION_NOTICE } from './HostElection'
import type { HuntRound, HuntStanding } from './HuntRound'
import { createNetworkManager } from './index'
import { localFacing } from './LocalFacing'
import { flushRelay, relayFixture } from './relayFixture'
import { P2PTransport } from './P2PTransport'
import { NetworkManager } from './NetworkManager'
import { validAction, validHunt, validId } from './Protocol'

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

function fighter(peerId: string): PlayerCombatState {
  return {
    peerId, nickname: '玩家' + peerId, hp: 100, maxHp: 100, lifeState: 'alive',
    downedTimeLeft: 0, eliminations: 0, damageDealt: 0, revives: 0, demolitions: 0,
  }
}

function brawl(): DemolitionMatchState {
  return {
    phase: 'brawl-active', durationSec: 300, timeLeft: 222.5, botsCount: 0, comboCount: 3,
    players: { z: fighter('z'), b: fighter('b'), c: fighter('c') },
    treesToppled: 0, buildingsDestroyed: 2,
  }
}

function chatMessage(id: string, channel: ChatMessage['channel']): ChatMessage {
  return { id, channel, senderId: 'forged', senderName: '伪造', text: '消息' + id, timestamp: Date.now(), bubble: true }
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
  it('shares lesson choice, clock, sender-scoped taps and final podium through the room protocol', async () => {
    const {host,guest} = await room()
    const a = await gameFixture([],[],true), b = await gameFixture([],[],false)
    Object.assign(a.session,host.manager.getSession())
    Object.assign(b.session,guest.manager.getSession())
    a.bus.on('gameplay:state', s => host.manager.publishState(s,'noon'))
    guest.bus.on('network:snapshot', s => b.game.applySnapshot(s))
    host.bus.on('network:action', ({actorId,action}) => {
      if (action.type !== 'set-mode' && action.type !== 'set-time') a.game.handleAction(action,actorId)
    })
    a.game.setMode('worst-class')
    expect(b.game.getState().lesson?.phase).toBe('ready')
    a.act({type:'lesson-select',preset:'midterm'})
    guest.manager.sendAction({type:'lesson-start'})
    expect(b.game.getState().lesson).toMatchObject({phase:'ready',preset:'midterm'})
    a.act({type:'lesson-start'})
    const lesson = b.game.getState().lesson!
    expect(lesson).toEqual(a.game.getState().lesson)
    const [target] = lesson.active
    const tap = {type:'lesson-tap',desk:target.desk,incident:target.id,seed:lesson.seed} as const
    guest.manager.sendAction(tap)
    guest.manager.sendAction(tap)
    const live = b.game.getState().lesson!
    expect(live.teachers.find(t => t.id === 'b')).toMatchObject({combo:1,busted:{[target.kind]:1}})
    expect(live.teachers.find(t => t.id === 'z')?.score).toBe(0)
    vi.setSystemTime(Date.now()+90000)
    a.advance(.01)
    expect(b.game.getState().lesson).toEqual(a.game.getState().lesson)
    expect(b.game.getState().lesson?.phase).toBe('finished')
    a.game.setMode('free-roam')
    expect(b.game.getState().lesson).toBeUndefined()
    a.game.dispose()
    b.game.dispose()
    guest.manager.dispose()
    host.manager.dispose()
  })

  it('syncs raccoon profile, emote and timed shout on the same peer', async () => {
    const {host,guest} = await room()
    guest.manager.setProfile({...profile,presetId:'raccoon',customVrmName:undefined})
    const speechBubble = {id:'zakou-1',text:'「杂口！！！」',channel:'all' as const,expiresAt:Date.now()+3500}
    guest.manager.sendPose({...pose(),position:[130,-3.5,-65],emote:'zakou',speechBubble})
    expect(host.manager.getRemotePlayers()[0]).toMatchObject({presetId:'raccoon',pose:{emote:'zakou',speechBubble}})
    guest.manager.dispose()
    host.manager.dispose()
  })

  it('routes race inputs by sender and only accepts fresh host ticks for the current room revision', async () => {
    const {host,guest} = await room()
    const game = await gameFixture([],[],true)
    game.game.setMode('bike-race')
    const state = game.game.getState()
    host.manager.publishState(state,'noon')
    const roomState = guest.snapshots.at(-1)!
    expect(roomState.race?.phase).toBe('countdown')
    const accepted = vi.fn(), input = vi.fn()
    guest.bus.on('network:race',accepted)
    host.bus.on('network:action',input)
    const action = {type:'bike-input',round:1,sequence:8,input:{forward:1,right:.4,sprint:true,bell:false}} as const
    guest.manager.sendAction(action)
    expect(input).toHaveBeenCalledWith({actorId:'b',action})
    const race = {...state.race!,tick:10}
    host.manager.broadcastRace(race)
    host.manager.broadcastRace(race)
    guest.transport.handlers!.onMessage('z',{type:'race',revision:roomState.revision-1,race:{...race,tick:11}})
    guest.transport.handlers!.onMessage('z',{type:'race',revision:roomState.revision,race:{...race,tick:12,racers:[{}]}})
    expect(accepted).toHaveBeenCalledTimes(1)
    expect(accepted).toHaveBeenCalledWith(race)
    game.game.dispose()
    guest.manager.dispose()
    host.manager.dispose()
  })

  it('sends the same active lesson and bounded desk intent over the MQTT fallback', async () => {
    relayFixture()
    const hostBus = new EventBus()
    const host = new NetworkManager(hostBus,new P2PTransport())
    const guestBus = new EventBus()
    const guest = new NetworkManager(guestBus,new P2PTransport())
    const received = vi.fn()
    guestBus.on('network:snapshot',received)
    await host.init(profile)
    await guest.init(profile)
    await guest.joinRoom(await host.createRoom())
    await flushRelay()
    const room = await gameFixture()
    Object.assign(room.session,host.getSession())
    room.game.setMode('worst-class')
    room.act({type:'lesson-select',preset:'night-study'})
    room.act({type:'lesson-start'})
    const state = room.game.getState()
    host.publishState(state,'noon')
    await flushRelay()
    expect(received.mock.calls.at(-1)?.[0].lesson).toEqual(state.lesson)
    expect(guest.getSession().path).toBe('relay')
    const receivedTap = vi.fn()
    hostBus.on('network:action',receivedTap)
    const first = state.lesson!.active[0]
    const action = {type:'lesson-tap',seed:state.lesson!.seed,desk:first.desk,incident:first.id} as const
    guest.sendAction(action)
    await flushRelay()
    expect(receivedTap).toHaveBeenCalledWith({actorId:guest.getSession().localId,action})
    room.game.dispose()
    guest.dispose()
    host.dispose()
  })

  it('migrates a live round over MQTT alone and syncs the preserved state to a late joiner', async () => {
    relayFixture()
    const members = [0, 1, 2].map(() => {
      const bus = new EventBus()
      const manager = new NetworkManager(bus, new P2PTransport())
      const snapshots: RoomStateSnapshot[] = []
      bus.on('network:snapshot', snapshot => snapshots.push(snapshot))
      return { bus, manager, snapshots }
    })
    const [host, guest, late] = members
    for (const member of members) await member.manager.init(profile)
    const code = await host.manager.createRoom()
    await guest.manager.joinRoom(code)
    await flushRelay()
    const hostId = host.manager.getSession().localId
    expect(guest.manager.getSession()).toMatchObject({ hostId, isHost: false, path: 'relay' })
    host.manager.publishState(round(), 'sunset')
    await flushRelay()
    const last = guest.snapshots.at(-1)!
    expect(last.timeOfDay).toBe('sunset')
    await host.manager.leaveRoom()
    await flushRelay()
    expect(guest.manager.getSession()).toMatchObject({ isHost: true, peerIds: [] })
    await late.manager.joinRoom(code)
    await flushRelay()
    expect(late.snapshots.at(-1)).toEqual({ ...last, hostId: guest.manager.getSession().localId, revision: last.revision + 1 })
    for (const member of members) member.manager.dispose()
  })

  it('accepts the first lobby name after a faster binary pose, then locks that name', async () => {
    const { peer } = fixture()
    const host = await peer('z')
    await host.manager.createRoom()
    const wire = host.transport.handlers!
    wire.onPeerJoin('b')
    wire.onMessage('b', { type: 'pose', player: {
      peerId: 'b', nickname: '湖大学子', presetId: 'hnu-sakura', pose: pose(), updatedAt: Date.now(),
    } })
    for (const nickname of ['湘江乙', '冒名']) {
      wire.onMessage('b', { type: 'profile', profile: { peerId: 'b', presetId: 'hnu-sakura', nickname } })
      expect(host.manager.getRemotePlayers()[0].nickname).toBe('湘江乙')
    }
    host.manager.dispose()
  })

  it('offers the absent creator code only to an isolated guest after ten seconds', async () => {
    const { peer } = fixture()
    const guest = await peer('guest')
    await guest.manager.joinRoom('HNU2')
    guest.bus.emit('room:claim')
    expect(guest.manager.getSession().isHost).toBe(false)
    guest.manager.update(10)
    guest.bus.emit('room:claim')
    expect(guest.manager.getSession()).toMatchObject({ isHost: true, roomCode: 'HNU2', hostId: 'guest' })
    expect(guest.manager.getSession().retry).toBeUndefined()
    guest.manager.dispose()
  })

  it('keeps all 32 teleport intents, interior updates and rescue feedback local, including pose extensions', async () => {
    const { host, guest } = await room()
    const actions = vi.fn()
    host.bus.on('network:action', actions)
    const before = guest.transport.sent.length
    expect(southCampus).toHaveLength(32)
    for (const landmark of southCampus) {
      expect(validId(landmark.id)).toBe(true)
      guest.bus.emit('world:teleport', landmark.id)
      expect(validAction({ type: 'world:teleport', id: landmark.id })).toBe(false)
    }
    const interiorZone = { buildingId: 'fulin_hall', buildingName: '复临舍', floor: 2, roomLabel: '阶梯教室' }
    guest.bus.emit('world:interior-zone', interiorZone)
    guest.bus.emit('physics:void-rescue', { from: [0, -80, 0], to: [10, 0, 10], reason: 'unloaded' })
    guest.bus.emit('world:interior-zone', null)
    for (const key of ['interiorZone', 'voidRescue', 'physics:void-rescue', 'world:interior-zone']) {
      const action = { type: 'start-round' as const, [key]: interiorZone }
      guest.manager.sendAction(action)
      host.transport.handlers!.onMessage('b', { type: 'action', action })
    }
    expect(actions).not.toHaveBeenCalled()
    expect(guest.transport.sent).toHaveLength(before)
    const localPose = { ...pose(), interiorZone, voidRescue: true }
    guest.manager.sendPose(localPose)
    const received = host.manager.getRemotePlayers()[0].pose
    expect(received).toMatchObject(pose())
    expect(received).not.toHaveProperty('interiorZone')
    expect(received).not.toHaveProperty('voidRescue')
    const state = { ...round(), interiorZone, voidRescue: true }
    host.manager.publishState(state, 'noon')
    expect(guest.snapshots.at(-1)).not.toHaveProperty('interiorZone')
    expect(guest.snapshots.at(-1)).not.toHaveProperty('voidRescue')
  })

  it('accepts only authoritative public standings, preserves multiple seekers, scores and seed on migration', async () => {
    const { host, guest, code, peer } = await room()
    const other = await peer('c')
    await other.manager.joinRoom(code)
    const player: HuntStanding = {
      peerId: 'b', nickname: '同学b', team: 'hider', caught: false,
      sightSeconds: 24.5, kiteScore: 280, kiteRate: 15, catches: 0,
    }
    const seeker = { ...player, team: 'seeker' as const, kiteRate: 0, kiteScore: 0, sightSeconds: 0 }
    const hunt: HuntRound = {
      ...round().hideSeek, seekerId: 'z', seekerIds: ['z', 'c'], caughtIds: ['y'],
      arenaId: 'core-academic', hidingDurationSec: 180, seekingDurationSec: 1200,
      leaderboard: [player, { ...player, peerId: 'y', caught: true, kiteRate: 0 }, { ...player, peerId: 'x' },
        { ...seeker, peerId: 'z', nickname: '同学z', catches: 1 }, { ...seeker, peerId: 'c', nickname: '同学c' }],
    }
    expect(host.manager.nicknameFor('b')).toBe('同学b')
    expect(guest.manager.nicknameFor('b')).toBe('同学b')
    expect(validHunt(hunt)).toBe(true)
    const state = { ...round(), hideSeek: hunt }
    host.manager.publishState(state, 'morning')
    const first = other.snapshots.at(-1)!
    expect(first.hideSeek).toEqual(hunt)
    const count = other.snapshots.length
    const actions = vi.fn()
    host.bus.on('network:action', actions)
    for (const extra of [{ leaderboard: [player] }, { seekerIds: ['b'] }, { seekerId: 'b' }]) {
      const action = { type: 'start-round' as const, ...extra }
      guest.manager.sendAction(action)
      host.transport.handlers!.onMessage('b', { type: 'action', action })
    }
    expect(actions).not.toHaveBeenCalled()
    const forged = { ...hunt, leaderboard: [{ ...player, kiteScore: 9999 }] }
    guest.manager.publishState({ ...state, hideSeek: forged }, 'night')
    guest.transport.send({ type: 'snapshot', snapshot: { ...first, hideSeek: forged, revision: 90 } })
    for (const changes of [
      { seekerId: 'b' }, { seekerIds: ['z', 'z'] }, { caughtIds: ['z'] }, { leaderboard: [player, player] },
      { interiorZone: {} }, { leaderboard: [{ ...player, position: [2, 4, 6] }] },
      { leaderboard: [{ ...player, morphedPropId: 'bench' }] }, { leaderboard: [{ ...player, kiteRate: 23 }] },
      { leaderboard: [{ ...player, kiteScore: Infinity }] }, { leaderboard: [{ ...player, sightSeconds: -1 }] },
      { leaderboard: [{ ...player, team: 'seeker' }] }, { leaderboard: [{ ...player, caught: true }] },
      { phase: 'round-end' },
    ]) {
      const invalid = { ...hunt, ...changes }
      expect(validHunt(invalid)).toBe(false)
      other.transport.handlers!.onMessage('z', { type: 'snapshot', snapshot: { ...first, revision: 91, hideSeek: invalid } })
    }
    expect(other.snapshots).toHaveLength(count)
    ;(guest.snapshots.at(-1)!.hideSeek as HuntRound).leaderboard![0].kiteScore = 0
    await host.manager.leaveRoom()
    expect(guest.manager.getSession().isHost).toBe(true)
    expect(other.snapshots.at(-1)).toMatchObject({ hostId: 'b', revision: first.revision + 1, hideSeek: hunt })
    const settlement: HuntRound = { ...hunt, phase: 'round-end', timeLeft: 0, winner: 'hiders',
      leaderboard: hunt.leaderboard!.map(row => ({ ...row, kiteRate: 0 })) }
    guest.manager.publishState({ ...state, hideSeek: settlement }, 'night')
    expect(other.snapshots.at(-1)?.hideSeek).toEqual(settlement)
  })

  it('shares sanitized lobby names with peers and chat and locks identity when changing outfits', async () => {
    const { peer } = fixture()
    const host = await peer('a'), guest = await peer('b')
    host.manager.setProfile({ ...profile, nickname: '   麓山 小鹿   ' })
    guest.manager.setProfile({ ...profile, nickname: '  星\u202e 河🌸1234567890  ' })
    const code = await host.manager.createRoom()
    await guest.manager.joinRoom(code)
    host.manager.sendPose(pose())
    guest.manager.sendPose(pose())
    expect(guest.manager.getRemotePlayers()[0].nickname).toBe('麓山 小鹿')
    expect(host.manager.getRemotePlayers()[0].nickname).toBe('星 河🌸12345678')
    guest.manager.setProfile({ ...profile, nickname: '冒名同学', presetId: 'tech-hoodie' })
    expect(host.manager.getRemotePlayers()[0]).toMatchObject({ nickname: '星 河🌸12345678', presetId: 'tech-hoodie' })
    const chat = vi.fn()
    host.bus.on('chat:bubble', chat)
    guest.manager.sendChat('你好')
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ senderName: '星 河🌸12345678' }))
  })

  it('replicates real blasts and resets the grove and damage after migration without accepting manual restores', async () => {
    const { host, guest, code, peer } = await room()
    const observer = await peer('c')
    await observer.manager.joinRoom(code)
    async function play({ bus, manager }: typeof host) {
      const { context, game: standalone } = await gameFixture()
      standalone.dispose()
      context.world.getDestructibleTrees.mockReturnValue([{
        id: 'maple', height: 6, canopyRadius: 1.6, position: [154, 0, -6],
        trunkColorHex: '#854333', colorHex: '#65bc71',
      }])
      const game = createGameplaySystem(bus)
      await game.init({ ...context, network: manager })
      bus.on('network:action', ({ actorId, action }) => {
        if (action.type !== 'set-mode' && action.type !== 'set-time') game.handleAction(action, actorId)
      })
      bus.on('network:snapshot', s => game.applySnapshot(s))
      bus.on('network:demolition', e => game.applyDemolitionEvent(e))
      bus.on('gameplay:demolition', e => manager.broadcastDemolition(e))
      bus.on('gameplay:state', state => manager.publishState(state, 'noon'))
      return { game, scene: context.scene }
    }
    const a = await play(host), b = await play(guest), c = await play(observer)
    a.game.setMode('demolition')
    guest.manager.sendAction({ type: 'tree-topple', treeId: 'maple', origin: [150, 0, -6], impulse: [1, 0, 0] })
    expect(a.game.getState().toppledTreeIds).toEqual([])
    for (let i = 0; i < 2; i++) {
      a.game.handleAction({ type: 'fire', weapon: 'firework-rpg', origin: [150, 1.51, 0], direction: [0, 0, -1] }, 'z')
      a.game.update(.8, at([150, 0, 0]))
    }
    const topple = host.transport.sent.map(item => item.message)
      .find(m => m.type === 'action' && m.action.type === 'tree-topple')
    expect(topple).toMatchObject({ action: { treeId: 'maple', revision: expect.any(Number) } })
    expect(c.scene.getObjectByName('fluttering-leaves')).toBeDefined()
    host.manager.sendAction({ type: 'reset-damage' })
    guest.manager.sendAction({ type: 'reset-damage' })
    for (const { game } of [a, b, c]) {
      expect(game.getState()).toMatchObject({ toppledTreeIds: ['maple'], demolitionDamage: { hall: { destroyed: true } } })
    }
    await host.manager.leaveRoom()
    expect(guest.manager.getSession().isHost).toBe(true)
    const late = await peer('d')
    await late.manager.joinRoom(code)
    expect(late.snapshots.at(-1)).toMatchObject({ hostId: 'b', toppledTreeIds: ['maple'], demolitionDamage: { hall: { destroyed: true } } })
    guest.manager.sendAction({ type: 'brawl-start' })
    guest.transport.send(topple!)
    for (const { game, scene } of [b, c]) {
      const state = game.getState()
      expect(state).toMatchObject({ toppledTreeIds: [], demolitionDamage: { hall: { destroyed: false, hp: 100 } } })
      expect(Object.values(state.demolitionMatch!.players).every(p => p.lifeState === 'alive' && p.hp === 100)).toBe(true)
      expect(scene.getObjectByName('scorch')).toBeUndefined()
      expect(game.getDebrisMeshes()).toHaveLength(0)
    }
    for (const { game } of [a, b, c]) game.dispose()
  })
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
      status: 'connected', isHost: false, path: 'relay', localId: 'b', roomCode: code, hostId: 'z', peerIds: ['z'],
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
    expect(host.manager.getRemotePlayers()[0]).toMatchObject({ peerId: 'b', nickname: '同学b', presetId: 'lushan-photo' })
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
      { type: 'detonate' }, { type: 'set-duration', preset: 'long' }, { type: 'start-round' },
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

  it('allows manual restoration only offline, including host and forged guest requests', async () => {
    const { host, guest } = await room()
    const actions = vi.fn()
    host.bus.on('network:action', actions)
    const reset = { type: 'reset-damage' } as const
    host.manager.sendAction(reset)
    guest.manager.sendAction(reset)
    expect(guest.transport.sent.some(({ message }) => message.type === 'action')).toBe(false)
    guest.transport.send({ type: 'action', action: reset })
    host.transport.handlers!.onStatus('reconnecting')
    host.manager.sendAction(reset)
    expect(actions).not.toHaveBeenCalled()
    await host.manager.leaveRoom()
    host.manager.sendAction(reset)
    expect(actions).toHaveBeenCalledExactlyOnceWith({ actorId: 'local', action: reset })
  })

  it('delivers all and ghost chat to ghosts without crossing a living host or its action listeners', async () => {
    const { host, guest, peer, code } = await room()
    const ghost = await peer('c')
    await ghost.manager.joinRoom(code)
    const monitor = (bus: EventBus) => {
      const feed: ChatMessage[] = []
      const bubbles: ChatMessage[] = []
      bus.on('chat:message', message => feed.push(message))
      bus.on('chat:bubble', message => bubbles.push(message))
      return { feed, bubbles }
    }
    const living = monitor(host.bus)
    const fallen = monitor(guest.bus)
    const spectator = monitor(ghost.bus)
    const action = vi.fn()
    host.bus.on('network:action', action)
    guest.manager.sendPose({ ...pose(), lifeState: 'ghost' })
    ghost.bus.emit('gameplay:state', { ...round(), localLifeState: 'ghost' })
    ghost.manager.sendPose({ ...pose(), lifeState: 'ghost' })
    host.manager.sendChat('大家好')
    guest.manager.sendChat('幽灵集合')
    ghost.manager.sendAction({ type: 'chat-bubble', message: chatMessage('秘密', 'all') })
    expect(living.feed).toEqual([expect.objectContaining({ text: '大家好', channel: 'all', bubble: true })])
    expect(living.bubbles).toEqual(living.feed)
    for (const { feed, bubbles } of [fallen, spectator]) {
      expect(feed.map(m => [m.senderId, m.text, m.channel, m.bubble])).toEqual([
        ['z', '大家好', 'all', true], ['b', '幽灵集合', 'ghost', true], ['c', '消息秘密', 'ghost', true],
      ])
      expect(bubbles).toEqual(feed)
    }
    expect(action).not.toHaveBeenCalled()
    expect(guest.transport.sent.at(-1)?.message).toMatchObject({ type: 'chat', message: { channel: 'ghost', bubble: true } })
    expect(guest.transport.sent.at(-1)?.target).toBe('c')
    expect(ghost.transport.sent.at(-1)?.target).toBe('b')
    expect(ghost.transport.sent.at(-1)?.message).toMatchObject({
      type: 'action', action: { type: 'chat-bubble', message: { senderId: 'c', senderName: '同学c', channel: 'ghost' } },
    })
    guest.bus.emit('avatar:life-state', { peerId: 'b', state: 'downed' })
    ghost.manager.sendChat('只有幽灵能读')
    expect(fallen.feed).toHaveLength(3)
    expect(fallen.bubbles).toHaveLength(3)
    expect(living.bubbles).toHaveLength(1)
  })

  it('enforces channel isolation even without pose metadata and deduplicates chat and chat-bubble by sender', async () => {
    const { host, guest } = await room()
    const feed = vi.fn()
    const bubbles = vi.fn()
    guest.bus.on('chat:message', feed)
    guest.bus.on('chat:bubble', bubbles)
    const blocked = chatMessage('hidden', 'ghost')
    host.transport.send({ type: 'chat', message: blocked })
    host.transport.send({ type: 'action', action: { type: 'chat-bubble', message: chatMessage('blocked', 'ghost') } })
    guest.manager.sendPose({ ...pose(), lifeState: 'ghost' })
    host.transport.send({ type: 'chat', message: blocked })
    expect(feed).not.toHaveBeenCalled()
    expect(bubbles).not.toHaveBeenCalled()
    for (const channel of ['ghost', 'all'] as const) {
      const message = chatMessage(channel, channel)
      host.transport.send({ type: 'chat', message })
      host.transport.send({ type: 'action', action: { type: 'chat-bubble', message } })
      expect(feed).toHaveBeenLastCalledWith(expect.objectContaining({ channel, senderId: 'z', senderName: '同学z' }))
    }
    expect(feed).toHaveBeenCalledTimes(2)
    expect(feed.mock.calls).toEqual(bubbles.mock.calls)
  })

  it('keeps V2 poses current and redacts ghost speech from network:players and previously cached poses on respawn', async () => {
    const { host, guest } = await room()
    const bubble = { id: 'secret', text: '楼顶见', channel: 'all' as const, expiresAt: Date.now() + 5000 }
    const players = vi.fn()
    host.bus.on('network:players', players)
    guest.manager.sendPose({ ...pose(), lifeState: 'alive', hp: 100, maxHp: 100, speechBubble: bubble })
    expect(host.manager.getRemotePlayers()[0].pose.speechBubble).toEqual(bubble)
    guest.manager.sendPose({ ...pose(), lifeState: 'downed', hp: 0, maxHp: 100, downedTimeLeft: 19.8, speechBubble: null })
    expect(host.manager.getRemotePlayers()[0].pose).toMatchObject({
      lifeState: 'downed', hp: 0, maxHp: 100, downedTimeLeft: 19.8, speechBubble: null,
    })
    guest.manager.sendPose({ ...pose(), lifeState: 'ghost', speechBubble: bubble })
    expect(host.manager.getRemotePlayers()[0].pose).toMatchObject({ lifeState: 'ghost', speechBubble: null })
    expect(players.mock.calls.at(-1)![0][0].pose.speechBubble).toBeNull()
    expect(bubble.channel).toBe('all')
    host.bus.emit('gameplay:state', { ...round(), localLifeState: 'ghost' })
    host.manager.sendPose({ ...pose(), lifeState: 'ghost' })
    guest.manager.update(.1)
    guest.manager.sendPose({ ...pose(), lifeState: 'ghost', speechBubble: bubble })
    expect(host.manager.getRemotePlayers()[0].pose.speechBubble).toEqual({ ...bubble, channel: 'ghost' })
    host.manager.sendPose({ ...pose(), lifeState: 'alive' })
    expect(host.manager.getRemotePlayers()[0].pose.speechBubble).toBeNull()
    expect(players.mock.calls.at(-1)![0][0].pose.speechBubble).toBeNull()
    const raw = { ...profile, updatedAt: Date.now() + 100, pose: { ...pose(), speechBubble: { ...bubble, channel: 'ghost' as const } } }
    guest.transport.send({ type: 'pose', player: raw })
    expect(host.manager.getRemotePlayers()[0].pose.speechBubble).toBeNull()
  })

  it('replicates combat and tree requests, authoritative downed/SOS/revive and victory across successive migrations', async () => {
    const { host, guest, code, peer } = await room()
    const observer = await peer('c')
    await observer.manager.joinRoom(code)
    const match = brawl()
    const state = { ...round(), mode: 'demolition' as const, demolitionMatch: match, toppledTreeIds: [] as string[] }
    const requests: RoomAction[] = [
      { type: 'brawl-start', durationSec: 300, botsCount: 0 },
      { type: 'pvp-damage', targetPeerId: 'c', damage: 100, direction: [1, 0, 0], sourceId: 'b' },
      { type: 'pvp-sos', activeUntil: Date.now() + 5000 },
      { type: 'tree-topple', treeId: '树-1', origin: [1, 0, 0], impulse: [2, 3, 4] },
      { type: 'pvp-revive', targetPeerId: 'c', progress: 1 },
    ]
    const accepted = vi.fn()
    const stray = vi.fn()
    host.bus.on('network:action', accepted)
    observer.bus.on('network:action', stray)
    for (const request of requests) {
      const sender = request.type === 'pvp-sos' ? observer : guest
      sender.manager.sendAction(request)
      expect(accepted).toHaveBeenLastCalledWith({ actorId: sender.transport.id, action: request })
      expect(sender.transport.sent.at(-1)?.target).toBe('z')
      // Model host approval. Untrusted actions cannot write into the snapshot by themselves.
      const player = match.players.c
      if (request.type === 'pvp-damage') {
        player.hp = 0
        player.lifeState = 'downed'
        player.downedTimeLeft = 20
        match.players.b.damageDealt = request.damage
      } else if (request.type === 'pvp-sos') player.sosActiveUntil = request.activeUntil
      else if (request.type === 'tree-topple') {
        state.toppledTreeIds.push(request.treeId)
        match.treesToppled++
      } else if (request.type === 'pvp-revive') {
        Object.assign(player, { hp: 40, lifeState: 'alive', downedTimeLeft: 0, revivedBy: 'b' })
        match.players.b.revives++
      }
      host.manager.publishState(state, 'sunset')
      expect(observer.snapshots.at(-1)).toMatchObject(state)
      expect(guest.snapshots.at(-1)).toEqual(observer.snapshots.at(-1))
      if (request.type === 'pvp-sos') {
        observer.manager.sendPose(pose())
        expect(guest.manager.getRemotePlayers()[0].pose).toMatchObject({
          lifeState: 'downed', hp: 0, maxHp: 100, downedTimeLeft: 20,
        })
      }
    }
    expect(accepted).toHaveBeenCalledTimes(requests.length)
    expect(stray).not.toHaveBeenCalled()
    const previous = observer.snapshots.at(-1)!
    guest.snapshots.at(-1)!.demolitionMatch!.players.c.hp = 999
    guest.snapshots.at(-1)!.toppledTreeIds!.pop()
    await host.manager.leaveRoom()
    expect(observer.snapshots.at(-1)).toEqual({ ...previous, hostId: 'b', revision: previous.revision + 1 })
    Object.assign(match, { phase: 'victory', winnerId: 'b', winnerName: '玩家b', winnerReason: 'highest-hp' })
    match.players.c.lifeState = 'ghost'
    guest.manager.publishState({ ...round(), mode: 'demolition', demolitionMatch: match }, 'night')
    expect(observer.snapshots.at(-1)).toMatchObject({ demolitionMatch: match, toppledTreeIds: ['树-1'] })
    const delivered = vi.fn()
    observer.bus.on('chat:bubble', delivered)
    const sent = observer.transport.sent.length
    observer.manager.sendChat('胜利')
    expect(delivered).toHaveBeenCalledWith(expect.objectContaining({ channel: 'ghost', bubble: true }))
    expect(observer.transport.sent).toHaveLength(sent)
    await guest.manager.leaveRoom()
    const late = await peer('d')
    await late.manager.joinRoom(code)
    expect(late.snapshots.at(-1)).toMatchObject({ hostId: 'c', demolitionMatch: match, toppledTreeIds: ['树-1'] })
    observer.manager.publishState({ ...state, demolitionMatch: brawl(), toppledTreeIds: [], demolitionDamage: {} }, 'noon')
    expect(late.snapshots.at(-1)).toMatchObject({ demolitionMatch: brawl(), toppledTreeIds: [], demolitionDamage: {} })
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
    host.bus.on('chat:bubble', accepted)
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
      { type: 'action', action: { type: 'set-duration', preset: 'instant' } },
      { type: 'action', action: { type: 'brawl-start', durationSec: -10 } },
      { type: 'action', action: { type: 'brawl-start', botsCount: Infinity } },
      { type: 'action', action: { type: 'tree-topple', treeId: 'bad', impulse: [0, 1, Infinity] } },
      { type: 'action', action: { type: 'pvp-damage', targetPeerId: 'z', damage: -10 } },
      { type: 'action', action: { type: 'pvp-damage', targetPeerId: 'z', damage: 20, direction: [] } },
      { type: 'action', action: { type: 'pvp-revive', targetPeerId: 'z', progress: 2 } },
      { type: 'action', action: { type: 'pvp-sos', activeUntil: NaN } },
      { type: 'action', action: { type: 'chat-bubble', message: { ...chatMessage('x', 'all'), channel: 'other' } } },
      { type: 'chat', message: { ...chatMessage('x', 'all'), bubble: 'true' } },
      ...[{ hp: NaN }, { hp: 150, maxHp: 100 }, { lifeState: 'zombie' }, { downedTimeLeft: -1 },
        { speechBubble: { id: 'x', text: 'ok', channel: 'x', expiresAt: 1 } }].map(fields => ({
        type: 'pose', player: { ...profile, updatedAt: 5, pose: { ...pose(), ...fields } },
      })),
      { type: 'pose', player: { ...profile, updatedAt: 10, pose: { ...pose(), speed: Infinity } } },
    ]) receive('b', packet)
    expect(accepted).not.toHaveBeenCalled()
    expect(host.manager.getSession().peerIds).toEqual(['b'])
    const last = guest.snapshots.at(-1)!
    for (const extra of [
      { toppledTreeIds: ['constructor'] }, { toppledTreeIds: [1] }, { toppledTreeIds: 'x' },
      { demolitionMatch: { ...brawl(), phase: 'unknown' } },
      { demolitionMatch: { ...brawl(), players: { x: fighter('other') } } },
      { demolitionMatch: { ...brawl(), players: { x: { ...fighter('x'), damageDealt: Infinity } } } },
      { demolitionMatch: { ...brawl(), players: { x: { ...fighter('x'), lifeState: 'invulnerable' } } } },
    ]) guest.transport.handlers!.onMessage('z', { type: 'snapshot', snapshot: { ...last, revision: 99, ...extra } })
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
    expect(guest.manager.getSession().retry).toEqual({ roomCode: 'HNU2', creating: false })
    expect(guest.manager.getSession()).toMatchObject({ isHost: false, hostId: null })
    guest.transport.handlers!.onPeerJoin('z')
    expect(guest.manager.getSession().retry).toBeUndefined()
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

  it('validates and syncs Hide-and-Seek arenaId and compact 1000-tree toppledTreeIds across peers and host migration', async () => {
    const { host, guest, code, peer } = await room()
    const observer = await peer('c')
    await observer.manager.joinRoom(code)
    const actions = vi.fn()
    host.bus.on('network:action', actions)

    // Valid set-arena & start-round with arenaId are accepted and routed to host
    guest.manager.sendAction({ type: 'set-arena', arenaId: 'yuelu-hall' })
    guest.manager.sendAction({ type: 'start-round', arenaId: 'core-academic', hidingDurationSec: 90, seekingDurationSec: 600 })
    expect(actions.mock.calls.map(([e]) => e)).toEqual([
      { actorId: 'b', action: { type: 'set-arena', arenaId: 'yuelu-hall' } },
      { actorId: 'b', action: { type: 'start-round', arenaId: 'core-academic', hidingDurationSec: 90, seekingDurationSec: 600 } },
    ])

    // Invalid arenaId is rejected in both actions and snapshots
    host.transport.handlers!.onMessage('b', { type: 'action', action: { type: 'set-arena', arenaId: 'mars-base' } })
    host.transport.handlers!.onMessage('b', { type: 'action', action: { type: 'start-round', arenaId: 'invalid' } })
    expect(actions).toHaveBeenCalledTimes(2)

    // Large toppledTreeIds list with duplicates and > 1000 entries is deduplicated & capped cleanly to 1000
    const rawTrees = [
      'tree_0', 'tree_0', 'tree_1',
      ...Array.from({ length: 1150 }, (_, i) => 'tree_' + i),
    ]
    const v3State: GameplayState = {
      ...round(),
      hideSeek: {
        ...round().hideSeek,
        arenaId: 'yuelu-hall',
        durationPreset: 'standard',
        hidingDurationSec: 90,
        seekingDurationSec: 600,
      },
      toppledTreeIds: rawTrees,
    }
    host.manager.publishState(v3State, 'morning')
    const synced = guest.snapshots.at(-1)!
    expect(synced.hideSeek.arenaId).toBe('yuelu-hall')
    expect(synced.toppledTreeIds).toHaveLength(1000)
    expect(new Set(synced.toppledTreeIds).size).toBe(1000)
    expect(synced.toppledTreeIds![0]).toBe('tree_0')
    expect(synced.toppledTreeIds![999]).toBe('tree_999')

    // Untrusted snapshot with invalid arenaId or > 1000 tree IDs is rejected
    const countBefore = guest.snapshots.length
    guest.transport.handlers!.onMessage('z', {
      type: 'snapshot',
      snapshot: { ...synced, revision: synced.revision + 1, hideSeek: { ...synced.hideSeek, arenaId: 'bad-zone' } },
    })
    guest.transport.handlers!.onMessage('z', {
      type: 'snapshot',
      snapshot: { ...synced, revision: synced.revision + 2, toppledTreeIds: Array.from({ length: 1001 }, (_, i) => 't' + i) },
    })
    expect(guest.snapshots).toHaveLength(countBefore)

    // Host migration preserves arenaId and compact toppledTreeIds intact
    await host.manager.leaveRoom()
    expect(guest.manager.getSession()).toMatchObject({ hostId: 'b', isHost: true })
    const migrated = observer.snapshots.at(-1)!
    expect(migrated.hostId).toBe('b')
    expect(migrated.hideSeek.arenaId).toBe('yuelu-hall')
    expect(migrated.toppledTreeIds).toHaveLength(1000)
    expect(migrated.toppledTreeIds![0]).toBe('tree_0')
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
    await joining
    finish('late-peer')
    expect(disconnect).toHaveBeenCalledOnce()
    expect(manager.getSession().status).toBe('offline')
  })

  it('bounds stalled startup and retries the same creator code without accepting stale callbacks', async () => {
    vi.useRealTimers()
    vi.useFakeTimers()
    const connect = vi.fn<ITransport['connect']>()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce('new-host')
    const disconnect = vi.fn(async () => {})
    const manager = new NetworkManager(new EventBus(), { connect, disconnect, send: vi.fn() })
    const started = manager.createRoom()
    const { roomCode } = manager.getSession()
    const failed = expect(started).rejects.toThrow(/无法连接公共中继/)
    await vi.advanceTimersByTimeAsync(25_000)
    await failed
    expect(disconnect).toHaveBeenCalledOnce()
    expect(manager.getSession()).toMatchObject({ status: 'offline', retry: { roomCode, creating: true } })
    await manager.retryRoom()
    connect.mock.calls[0][1].onStatus('offline')
    expect(connect.mock.calls[1][0]).toBe(roomCode)
    expect(manager.getSession()).toMatchObject({ status: 'connected', roomCode, hostId: 'new-host', isHost: true })
    expect(manager.getSession().retry).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    manager.dispose()
  })

  it('accepts the full invite code through snapshot validation and never promotes a lone retrying guest', async () => {
    const { peer } = fixture()
    const guest = await peer('b')
    await guest.manager.joinRoom('https://miao224.github.io/3D-HNU/?room=hnu%20666')
    guest.manager.update(12)
    await guest.manager.retryRoom()
    expect(guest.manager.getSession()).toMatchObject({ roomCode: 'HNU666', isHost: false, hostId: null })
    guest.transport.handlers!.onPeerJoin('z')
    guest.transport.handlers!.onMessage('z', {
      type: 'snapshot', snapshot: { ...round(), roomCode: 'HNU666', timeOfDay: 'night', revision: 21, hostId: 'z' },
    })
    expect(guest.manager.getSession().hostId).toBe('z')
    guest.manager.dispose()
  })
})
