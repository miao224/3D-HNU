import type { AvatarPoseState, PlayerProfile } from '../types/avatar'
import type { IEventBus } from '../types/events'
import type { DemolitionEvent, GameplayState, HideSeekRole } from '../types/gameplay'
import type {
  INetworkManager, ITransport, NetworkMessage, NetworkSession, RemotePlayerState,
  RoomAction, RoomStateSnapshot, TransportHandlers,
} from '../types/network'
import type { TimeOfDay } from '../types/world'
import { electHost, migrateHost, MIGRATION_NOTICE } from './HostElection'
import { localFacing } from './LocalFacing'
import { OfflineTransport } from './OfflineTransport'
import { displayText, isNetworkMessage, validAction, validId } from './Protocol'
import { generateRoomCode, parseRoomCode, updateRoomUrl } from './RoomCode'

const POSE_INTERVAL = 1000 / 20
const HEARTBEAT_MS = 2500
const STALE_MS = 15_000
const DISCOVERY_MS = 5000

interface Peer {
  lastSeen: number
  lastPose: number
  lastSync: number
  profile?: PlayerProfile
  player?: RemotePlayerState
}

function solo(localId: string): NetworkSession {
  return { status: 'offline', localId, hostId: null, roomCode: null, isHost: true, peerIds: [] }
}

function initialSnapshot(roomCode: string, hostId: string): RoomStateSnapshot {
  return {
    roomCode, hostId, revision: 0, timeOfDay: 'noon', mode: 'free-roam', demolitionDamage: {},
    hideSeek: { phase: 'lobby', timeLeft: 0, seekerIds: [], caughtIds: [], scores: {}, soloBotsCount: 0 },
  }
}

// Never serialize a File, URL or custom avatar filename.
function publicProfile(profile: PlayerProfile, peerId: string): PlayerProfile {
  return { peerId, nickname: displayText(profile.nickname, 32) || '湖大学子', presetId: profile.presetId }
}

/** Room state, authority and replication stay independent from WebRTC. */
export class NetworkManager extends EventTarget implements INetworkManager {
  private soloId = 'local'
  private session = solo(this.soloId)
  private profile: PlayerProfile = { peerId: this.soloId, nickname: '湖大学子', presetId: 'hnu-sakura' }
  private readonly peers = new Map<string, Peer>()
  private readonly seen = new Set<string>()
  private readonly offline = new OfflineTransport()
  private readonly facing: ReturnType<typeof localFacing>
  private transport: ITransport = this.offline
  private closing = Promise.resolve()
  private generation = 0
  private disposed = false
  private snapshot?: RoomStateSnapshot
  private migrating = false
  private clock = 0
  private heartbeatDue = 0
  private discoveryDue = 0
  private stopBackgroundHeartbeat?: () => void
  private lastError = -Infinity
  private poseDue = 0
  private lastPose?: RemotePlayerState
  private serial = 0

  constructor(private readonly bus: IEventBus, private readonly adapter?: ITransport) {
    super()
    this.facing = localFacing(bus)
  }

  async init(profile: PlayerProfile): Promise<void> {
    if (this.disposed) return
    this.soloId = profile.peerId || 'local'
    this.session = solo(this.soloId)
    this.setProfile(profile)
    this.emitSession()
  }

  setProfile(profile: PlayerProfile): void {
    if (this.disposed) return
    this.profile = publicProfile(profile, this.session.localId)
    if (this.connected) this.send({ type: 'profile', profile: this.profile })
  }

  getSession(): NetworkSession {
    return { ...this.session, peerIds: [...this.peers.keys()].sort() }
  }

  getRemotePlayers(): RemotePlayerState[] {
    const players: RemotePlayerState[] = []
    for (const peer of this.peers.values()) if (peer.player) players.push(peer.player)
    return players
  }

  async createRoom(): Promise<string> {
    const code = generateRoomCode()
    await this.open(code, true)
    return code
  }

  async joinRoom(roomCode: string): Promise<void> {
    const code = parseRoomCode(roomCode)
    if (!code) throw new Error('请输入有效的 4 位房间码')
    await this.open(code, false)
  }

  private async open(code: string, creating: boolean): Promise<void> {
    if (this.disposed) throw new Error('联机模块已关闭')
    const generation = ++this.generation
    const current = () => !this.disposed && generation === this.generation
    const closed = this.reset()
    this.session = { ...this.session, roomCode: code, status: 'connecting', isHost: false }
    this.emitSession()
    try {
      await closed
      if (!current()) return
      // The MQTT library and its sockets are never loaded by a solo player.
      const transport = this.adapter ?? new (await import('./P2PTransport')).P2PTransport()
      if (!current()) return
      this.transport = transport

      // Some transports fire peer callbacks synchronously inside connect().
      // Stage them until we have our real ID. A superseded room can never
      // deliver its events to the next one, even when the codes match.
      let pending: Array<() => void> | null = []
      const deliver = (callback: () => void) => {
        if (!current()) return
        if (!pending) callback()
        else if (pending.length < 512) pending.push(callback)
      }
      const handlers: TransportHandlers = {
        onPeerJoin: id => deliver(() => this.addPeer(id)),
        onPeerLeave: id => deliver(() => this.removePeers([id])),
        onMessage: (id, data) => deliver(() => this.receive(id, data)),
        onError: error => deliver(() => this.warn(error)),
        onStatus: status => deliver(() => {
          if (status === 'offline') void this.leaveRoom()
          else if (status !== 'connecting' && status !== this.session.status) {
            this.session.status = status
            this.emitSession()
            if (this.connected) this.sync()
          }
        }),
      }
      const id = await transport.connect(code, handlers)
      if (!current()) return
      if (!validId(id)) throw new Error('未能获取联机身份，请重试')
      this.clock = Date.now()
      this.heartbeatDue = this.clock + HEARTBEAT_MS
      this.discoveryDue = this.clock + DISCOVERY_MS
      this.session = {
        status: 'connected', localId: id, roomCode: code, peerIds: [],
        isHost: creating, hostId: creating ? id : null,
      }
      this.profile = publicProfile(this.profile, id)
      if (creating) this.snapshot = initialSnapshot(code, id)
      this.watchVisibility()
      updateRoomUrl(code)
      this.emitSession()
      const callbacks = pending
      pending = null
      for (const callback of callbacks) {
        if (!current()) return
        callback()
      }
      if (current() && !this.peers.size) this.sync()
    } catch (error) {
      if (!current()) return
      await this.leaveRoom()
      throw error
    }
  }

  private reset(): Promise<void> {
    this.stopBackgroundHeartbeat?.()
    this.stopBackgroundHeartbeat = undefined
    const previous = this.transport
    this.transport = this.offline
    const ids = [...this.peers.keys()]
    this.peers.clear()
    this.seen.clear()
    this.snapshot = undefined
    this.lastPose = undefined
    this.poseDue = 0
    this.lastError = -Infinity
    this.session = solo(this.soloId)
    this.profile = publicProfile(this.profile, this.soloId)
    if (!this.disposed && ids.length) {
      for (const id of ids) this.bus.emit('network:peer-left', id)
      this.emitPlayers()
    }
    if (previous !== this.offline) {
      this.closing = previous.disconnect().catch(() => {
        if (!this.disposed) this.warn(new Error('上一个房间未能正常断开。'))
      })
    }
    return this.closing
  }

  leaveRoom(): Promise<void> {
    this.generation++
    const closed = this.reset()
    updateRoomUrl(null)
    if (!this.disposed) this.emitSession()
    return closed
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.generation++
    void this.reset()
  }

  private get connected(): boolean {
    return !this.disposed && this.session.status === 'connected'
  }

  private now(): number {
    return Math.max(this.clock, Date.now())
  }

  private emitSession(): void {
    this.bus.emit('network:session', this.getSession())
  }

  private emitPlayers(): void {
    this.bus.emit('network:players', this.getRemotePlayers())
  }

  private warn(error: Error): void {
    if (this.now() - this.lastError < 5000) return
    this.lastError = this.now()
    this.bus.emit('app:error', { source: 'network', message: error.message })
  }

  private send(message: NetworkMessage, target?: string): void {
    if (!this.connected) return
    try {
      this.transport.send(message, target)
    } catch (error) {
      this.warn(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private sync(target?: string): void {
    this.send({ type: 'profile', profile: this.profile }, target)
    if (this.session.isHost && this.snapshot) {
      const { hostId, revision } = this.snapshot
      this.send({ type: 'host', hostId, revision }, target)
      this.send({ type: 'snapshot', snapshot: this.snapshot }, target)
    } else {
      this.send({ type: 'sync-request' }, target)
    }
  }

  private addPeer(id: string): void {
    if (!validId(id) || id === this.session.localId || this.peers.has(id)) return
    if (!this.session.hostId && !this.peers.size) this.discoveryDue = this.now() + DISCOVERY_MS
    this.peers.set(id, { lastSeen: this.now(), lastPose: -1, lastSync: -Infinity })
    this.emitSession()
    this.sync(id)
  }

  private removePeers(ids: string[]): void {
    const removed = ids.filter(id => this.peers.delete(id))
    if (!removed.length) return
    // Drop a whole expired cohort before deciding who succeeds the host.
    if (this.session.hostId && removed.includes(this.session.hostId)) this.elect()
    else this.emitSession()
    for (const id of removed) this.bus.emit('network:peer-left', id)
    this.emitPlayers()
  }

  private elect(): void {
    const { hostId: previous, localId, roomCode } = this.session
    if (!roomCode) return
    const next = electHost(previous, localId, this.peers.keys())
    this.session.hostId = next
    this.session.isHost = next === localId
    if (next !== localId) {
      this.emitSession()
      // The successor may have broadcast before we observed the disconnect.
      this.send({ type: 'sync-request' }, next)
      return
    }

    // A profile reply during discovery must not suppress the first state
    // request we receive as the new authority.
    for (const peer of this.peers.values()) peer.lastSync = -Infinity
    if (!previous) {
      this.snapshot = initialSnapshot(roomCode, localId)
      this.emitSession()
      this.sync()
      return
    }

    const latest = this.snapshot ?? initialSnapshot(roomCode, previous)
    this.snapshot = migrateHost({ ...latest, hostId: previous }, localId, this.peers.keys()).snapshot
    const { revision } = this.snapshot
    this.send({ type: 'host', hostId: next, revision })
    this.send({ type: 'snapshot', snapshot: this.snapshot })

    // App.ts publishes gameplay synchronously in response to network:session.
    // A migration must consume exactly one revision and retain the cached round.
    this.migrating = true
    try {
      this.emitSession()
    } finally {
      this.migrating = false
    }
    this.dispatchEvent(new CustomEvent('host-migration', { detail: { previous, hostId: next, revision } }))
    this.bus.emit('ui:toast', { text: MIGRATION_NOTICE, level: 'success', durationMs: 5000 })
    this.bus.emit('chat:message', {
      id: 'migration-' + revision, senderId: 'system', senderName: '系统',
      text: MIGRATION_NOTICE, timestamp: Date.now(), system: true,
    })
  }

  // Engine.frame pauses on a hidden tab. Switching tabs to copy an invitation
  // should not by itself cause a second host to take authority.
  private watchVisibility(): void {
    if (typeof document === 'undefined') return
    let timer: number | undefined
    const heartbeat = () => this.send({ type: 'heartbeat', timestamp: Date.now() })
    const refresh = () => {
      clearInterval(timer)
      if (document.hidden) {
        heartbeat()
        timer = window.setInterval(heartbeat, HEARTBEAT_MS)
      }
    }
    document.addEventListener('visibilitychange', refresh)
    refresh()
    this.stopBackgroundHeartbeat = () => {
      document.removeEventListener('visibilitychange', refresh)
      clearInterval(timer)
    }
  }

  update(dt: number): void {
    if (!this.connected) return
    this.clock = Math.max(Date.now(), this.clock + (Number.isFinite(dt) && dt > 0 ? dt * 1000 : 0))
    if (this.clock < this.heartbeatDue) return
    this.heartbeatDue = this.clock + HEARTBEAT_MS
    const stale: string[] = []
    for (const [id, peer] of this.peers) {
      if (this.clock - peer.lastSeen >= STALE_MS) stale.push(id)
    }
    if (stale.length) this.removePeers(stale)
    this.send({ type: 'heartbeat', timestamp: Date.now() })
    if (!this.session.hostId) {
      // Give an existing creator time to answer before electing among guests.
      // An isolated invitee keeps looking for the room instead of taking it over.
      if (this.clock >= this.discoveryDue && this.peers.size) this.elect()
      else {
        this.send({ type: 'sync-request' })
        if (!this.peers.size && this.clock >= this.discoveryDue + 5000) {
          this.discoveryDue = Infinity
          this.bus.emit('ui:toast', { level: 'warning', text: '还没找到房主，请核对邀请码或换个网络重试。' })
        }
      }
    } else if (!this.session.isHost && this.snapshot?.hostId !== this.session.hostId) {
      this.send({ type: 'sync-request' }, this.session.hostId)
    }
  }

  sendPose(pose: AvatarPoseState, role?: HideSeekRole): void {
    this.facing.yaw = pose.yaw
    if (!this.connected) return
    const last = this.lastPose
    const immediate = !last || last.pose.emote !== pose.emote
      || last.pose.morphedPropId !== pose.morphedPropId || last.role !== role
    const now = this.now()
    if (!immediate && now + 0.01 < this.poseDue) return
    this.poseDue = (immediate || now - this.poseDue >= POSE_INTERVAL ? now : this.poseDue) + POSE_INTERVAL
    const yaw = pose.morphedPropId ? (this.facing.lockedYaw ?? pose.yaw) : pose.yaw
    const player: RemotePlayerState = {
      ...this.profile, pose: { ...pose, position: [...pose.position], yaw }, role,
      updatedAt: Math.max(Date.now(), (last?.updatedAt ?? 0) + 1),
    }
    this.lastPose = player
    this.send({ type: 'pose', player })
  }

  sendChat(text: string): void {
    const clean = displayText(text, 240)
    if (this.disposed || !clean) return
    const timestamp = Date.now()
    const message = {
      id: timestamp.toString(36) + '-' + (++this.serial).toString(36),
      senderId: this.session.localId, senderName: this.profile.nickname, text: clean, timestamp,
    }
    this.bus.emit('chat:message', message)
    this.send({ type: 'chat', message })
  }

  sendAction(action: RoomAction): void {
    if (this.disposed || !validAction(action)) return
    if (this.session.isHost) {
      this.bus.emit('network:action', { actorId: this.session.localId, action })
    } else if (this.session.hostId) {
      this.send({ type: 'action', action }, this.session.hostId)
    }
  }

  publishState(state: GameplayState, timeOfDay: TimeOfDay): void {
    const { isHost, roomCode, localId } = this.session
    if (!this.connected || !isHost || !roomCode || this.migrating) return
    const { mode, demolitionDamage, hideSeek } = state
    this.snapshot = structuredClone({
      roomCode, hostId: localId, mode, timeOfDay, demolitionDamage, hideSeek,
      revision: (this.snapshot?.revision ?? 0) + 1,
    })
    this.send({ type: 'snapshot', snapshot: this.snapshot })
  }

  broadcastDemolition(event: DemolitionEvent): void {
    if (this.connected && this.session.isHost && this.fresh('fx:' + event.id)) {
      this.send({ type: 'demolition', event })
    }
  }

  private fresh(key: string): boolean {
    if (this.seen.has(key)) return false
    this.seen.add(key)
    if (this.seen.size > 1024) this.seen.delete(this.seen.values().next().value!)
    return true
  }

  private receive(id: string, data: unknown): void {
    const peer = this.peers.get(id)
    if (!peer || !isNetworkMessage(data)) return
    const { isHost, hostId, roomCode } = this.session
    peer.lastSeen = this.now()
    switch (data.type) {
      case 'heartbeat': break
      case 'profile': {
        peer.profile = publicProfile(data.profile, id)
        if (peer.player) {
          peer.player = { ...peer.player, ...peer.profile }
          this.emitPlayers()
        }
        break
      }
      case 'pose': {
        if (data.player.updatedAt <= peer.lastPose) return
        peer.lastPose = data.player.updatedAt
        peer.player = {
          ...(peer.profile ?? publicProfile(data.player, id)), role: data.player.role,
          pose: data.player.pose, updatedAt: Date.now(),
        }
        this.emitPlayers()
        break
      }
      case 'chat': {
        const message = data.message
        if (!this.fresh('chat:' + id + ':' + message.id)) return
        this.bus.emit('chat:message', {
          id: id + ':' + message.id, senderId: id, senderName: peer.profile?.nickname ?? '湖大学子',
          text: message.text, timestamp: Date.now(),
        })
        break
      }
      case 'action':
        if (isHost) this.bus.emit('network:action', { actorId: id, action: data.action })
        break
      case 'demolition':
        if (!isHost && hostId === id && this.fresh('fx:' + data.event.id)) {
          this.bus.emit('network:demolition', data.event)
        }
        break
      case 'sync-request':
        if (peer.lastSeen - peer.lastSync >= 250) {
          peer.lastSync = peer.lastSeen
          // A peer may have missed our first profile if its join callback ran
          // after ours. Binary pose packets don't carry names or presets.
          this.send({ type: 'profile', profile: this.profile }, id)
          if (isHost && this.snapshot) this.send({ type: 'snapshot', snapshot: this.snapshot }, id)
        }
        break
      case 'host':
        // A hint can solicit a missing snapshot. It cannot replace a live host.
        if (!isHost && (!hostId || hostId === id) && data.hostId === id
          && data.revision > (this.snapshot?.revision ?? -1)) {
          this.send({ type: 'sync-request' }, id)
        }
        break
      case 'snapshot': {
        const snapshot = data.snapshot
        if (isHost || (hostId && id !== hostId) || snapshot.hostId !== id
          || snapshot.roomCode !== roomCode || snapshot.revision <= (this.snapshot?.revision ?? -1)) return
        this.snapshot = structuredClone(snapshot)
        if (hostId !== id) {
          this.session.hostId = id
          this.emitSession()
        }
        // Gameplay may mutate its own copy. Keep an independent migration cache.
        this.bus.emit('network:snapshot', structuredClone(this.snapshot))
        break
      }
    }
  }
}
