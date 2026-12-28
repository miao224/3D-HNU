import { campusNickname } from '../core/Nickname'
import type { AvatarPoseState, LifeState, PlayerProfile } from '../types/avatar'
import type { IEventBus, Unsubscribe } from '../types/events'
import type { DemolitionEvent, GameplayState, HideSeekRole } from '../types/gameplay'
import type {
  ChatMessage, INetworkManager, ITransport, NetworkMessage, NetworkSession, RemotePlayerState,
  RoomAction, RoomStateSnapshot, TransportHandlers,
} from '../types/network'
import type { TimeOfDay } from '../types/world'
import { electHost, migrateHost, MIGRATION_NOTICE } from './HostElection'
import { localFacing } from './LocalFacing'
import { P2PTransport } from './P2PTransport'
import { OfflineTransport } from './OfflineTransport'
import { localLife, roundLife } from './PlayerState'
import { displayText, isNetworkMessage, MAX_TOPPLED_TREE_IDS, validAction, validHunt, validId } from './Protocol'
import { generateRoomCode, parseRoomCode, ROOM_CODE_ERROR, updateRoomUrl } from './RoomCode'

const POSE_INTERVAL = 1000 / 20
const HEARTBEAT_MS = 2500
const STALE_MS = 15_000
const DISCOVERY_MS = 5000
const CONNECT_TIMEOUT_MS = 25_000

interface Peer {
  direct?: boolean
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

// Deduplicate and cap synced tree IDs so large instanced campus groves replicate compactly.
function compactTreeIds(ids: readonly string[] | undefined): string[] | undefined {
  if (!ids) return undefined
  const unique: string[] = []
  const seen = new Set<string>()
  for (const id of ids) {
    if (!validId(id) || seen.has(id)) continue
    seen.add(id)
    unique.push(id)
    if (unique.length >= MAX_TOPPLED_TREE_IDS) break
  }
  return unique
}

// Never serialize a File, URL or custom avatar filename.
function publicProfile(profile: PlayerProfile, peerId: string): PlayerProfile {
  return { peerId, nickname: campusNickname(profile.nickname), presetId: profile.presetId }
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
  private cancelOpen?: () => void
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
  private readonly subscriptions: Unsubscribe[]
  private lifeState?: LifeState
  private vitals: Pick<AvatarPoseState, 'hp' | 'maxHp' | 'downedTimeLeft'> = {}

  constructor(private readonly bus: IEventBus, private readonly adapter?: ITransport) {
    super()
    this.facing = localFacing(bus)
    this.subscriptions = [
      bus.on('room:claim', () => {
        if (!this.connected || this.session.hostId || this.peers.size || !this.session.retry) return
        delete this.session.retry
        this.elect()
      }),
      bus.on('gameplay:state', state => this.updateVitals(state)),
      bus.on('avatar:life-state', ({ peerId, state }) => {
        if (peerId === 'local' || peerId === this.session.localId) this.setLife(state)
      }),
    ]
  }

  private updateVitals(state: GameplayState): void {
    const { localId } = this.session
    const player = state.mode === 'demolition' ? state.demolitionMatch?.players[localId] : undefined
    this.vitals = {
      hp: state.localHp ?? player?.hp,
      maxHp: state.localMaxHp ?? player?.maxHp,
      downedTimeLeft: state.downedTimeLeft ?? player?.downedTimeLeft,
    }
    this.setLife(localLife(state, localId))
  }

  private setLife(next: LifeState): void {
    const wasGhost = this.lifeState === 'ghost'
    this.lifeState = next
    if (!wasGhost || next === 'ghost') return
    // A replica may still be displaying a bubble from a previous round.
    let changed = false
    for (const peer of this.peers.values()) {
      const player = peer.player
      if (player?.pose.speechBubble?.channel !== 'ghost') continue
      peer.player = { ...player, pose: { ...player.pose, speechBubble: null } }
      changed = true
    }
    if (changed) this.emitPlayers()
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
    // A room member can change outfit, never identity mid-match.
    const nickname = this.session.status === 'offline' ? profile.nickname : this.profile.nickname
    this.profile = publicProfile({ ...profile, nickname }, this.session.localId)
    if (this.connected) this.send({ type: 'profile', profile: this.profile })
  }

  getSession(): NetworkSession {
    const peerIds = [...this.peers.keys()].sort()
    const direct = peerIds.filter(id => this.peers.get(id)?.direct).length
    const path = !direct ? 'relay' : direct === peerIds.length ? 'direct' : 'mixed'
    return { ...this.session, peerIds, ...(peerIds.length && { path }) }
  }

  /** Public profile names are available before a peer sends their first pose. */
  nicknameFor(id: string): string | undefined {
    if (id === this.session.localId) return this.profile.nickname
    const peer = this.peers.get(id)
    return peer?.profile?.nickname ?? peer?.player?.nickname
  }

  getRemotePlayers(): RemotePlayerState[] {
    const players: RemotePlayerState[] = []
    for (const { player } of this.peers.values()) {
      if (!player) continue
      // A capture or elimination snapshot can arrive between two poses.
      // Apply it immediately so a stale pose cannot reveal a ghost for a frame.
      const lifeState = player.pose.lifeState === 'ghost' ? 'ghost' : roundLife(this.snapshot, player.peerId)
      players.push(lifeState && lifeState !== player.pose.lifeState
        ? { ...player, pose: { ...player.pose, lifeState, speechBubble: null } }
        : player)
    }
    return players
  }

  async createRoom(): Promise<string> {
    const code = generateRoomCode()
    await this.open(code, true)
    return code
  }

  async joinRoom(roomCode: string): Promise<void> {
    const code = parseRoomCode(roomCode)
    if (!code) throw new Error(ROOM_CODE_ERROR)
    await this.open(code, false)
  }

  async retryRoom(): Promise<void> {
    const retry = this.session.retry
    if (retry) await this.open(retry.roomCode, retry.creating)
  }

  private async open(code: string, creating: boolean): Promise<void> {
    if (this.disposed) throw new Error('联机模块已关闭')
    const generation = ++this.generation
    const current = () => !this.disposed && generation === this.generation
    const closed = this.reset()
    this.session = { ...this.session, roomCode: code, status: 'connecting', isHost: false }
    this.emitSession()
    let pending: Array<() => void> | null = []
    const connect = async () => {
      await closed
      if (!current()) return
      // A room subscription always requires explicit entry.
      const transport = this.adapter ?? new P2PTransport()
      this.transport = transport

      // Some transports fire peer callbacks synchronously inside connect().
      // Stage them until we have our real ID. A superseded room can never
      // deliver its events to the next one, even when the codes match.
      const deliver = (callback: () => void) => {
        if (!current()) return
        if (!pending) callback()
        else if (pending.length < 512) pending.push(callback)
      }
      const handlers: TransportHandlers = {
        onPeerJoin: id => deliver(() => this.addPeer(id)),
        onPeerLeave: id => deliver(() => this.removePeers([id])),
        onPeersExpired: ids => deliver(() => this.removePeers(ids)),
        onPath: (id, direct) => deliver(() => {
          const peer = this.peers.get(id)
          if (!peer || peer.direct === direct) return
          peer.direct = direct
          this.emitSession()
        }),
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
      return transport.connect(code, handlers)
    }

    // Bound the entire startup, including chunk loading and identity setup.
    // Leave/supersede also settles the caller if an adapter never resolves.
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('无法连接公共中继，请检查网络后点「重试」。')), CONNECT_TIMEOUT_MS)
      this.cancelOpen = () => reject(new Error('已取消连接'))
    })
    try {
      const id = await Promise.race([connect(), deadline])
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
      if (!this.transport.managesPresence) this.watchVisibility()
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
      this.generation++
      void this.reset()
      this.session.retry = { roomCode: code, creating }
      updateRoomUrl(null)
      this.emitSession()
      throw error
    } finally {
      clearTimeout(timer)
      if (current()) this.cancelOpen = undefined
    }
  }

  private reset(): Promise<void> {
    this.cancelOpen?.()
    this.cancelOpen = undefined
    this.stopBackgroundHeartbeat?.()
    this.stopBackgroundHeartbeat = undefined
    const previous = this.transport
    this.transport = this.offline
    const ids = [...this.peers.keys()]
    this.peers.clear()
    this.seen.clear()
    this.snapshot = undefined
    this.lastPose = undefined
    this.lifeState = undefined
    this.vitals = {}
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
    for (const off of this.subscriptions) off()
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
    delete this.session.retry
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
    if (!this.transport.managesPresence) {
      const stale: string[] = []
      for (const [id, peer] of this.peers) {
        if (this.clock - peer.lastSeen >= STALE_MS) stale.push(id)
      }
      if (stale.length) this.removePeers(stale)
      this.send({ type: 'heartbeat', timestamp: Date.now() })
    }
    if (!this.session.hostId) {
      // Give an existing creator time to answer before electing among guests.
      // An isolated invitee keeps looking for the room instead of taking it over.
      if (this.clock >= this.discoveryDue && this.peers.size) this.elect()
      else {
        this.send({ type: 'sync-request' })
        if (!this.peers.size && this.session.roomCode && this.clock >= this.discoveryDue + 5000) {
          this.discoveryDue = Infinity
          this.session.retry = { roomCode: this.session.roomCode, creating: false }
          this.emitSession()
          this.bus.emit('ui:toast', { level: 'warning', text: '暂未发现该房间房主，请核对房间号或点「开房」作为新房主。', durationMs: 6000 })
        }
      }
    } else if (!this.session.isHost && this.snapshot?.hostId !== this.session.hostId) {
      this.send({ type: 'sync-request' }, this.session.hostId)
    }
  }

  sendPose(pose: AvatarPoseState, role?: HideSeekRole): void {
    if (this.disposed) return
    this.facing.yaw = pose.yaw
    if (pose.lifeState) this.setLife(pose.lifeState)
    if (!this.connected) return
    const hp = pose.hp ?? this.vitals.hp
    const maxHp = pose.maxHp ?? this.vitals.maxHp
    const bubble = pose.speechBubble
    const last = this.lastPose
    const immediate = !last || last.pose.emote !== pose.emote
      || last.pose.hasMiejianguoHood !== pose.hasMiejianguoHood || last.pose.hasBackwardsGun !== pose.hasBackwardsGun
      || last.pose.vomitStunned !== pose.vomitStunned || last.pose.bikeColor !== pose.bikeColor
      || last.pose.jetpackEquipped !== pose.jetpackEquipped || last.pose.jetpackThrusting !== pose.jetpackThrusting
      || last.pose.morphedPropId !== pose.morphedPropId || last.role !== role
      || last.pose.lifeState !== this.lifeState || last.pose.hp !== hp || last.pose.maxHp !== maxHp
      || last.pose.speechBubble?.id !== bubble?.id
    const now = this.now()
    if (!immediate && now + 0.01 < this.poseDue) return
    this.poseDue = (immediate || now - this.poseDue >= POSE_INTERVAL ? now : this.poseDue) + POSE_INTERVAL
    const yaw = pose.morphedPropId ? (this.facing.lockedYaw ?? pose.yaw) : pose.yaw
    const speechBubble = !bubble ? bubble : this.lifeState === 'ghost'
      ? { ...bubble, channel: 'ghost' as const } : bubble.channel === 'ghost' ? null : { ...bubble }
    const player: RemotePlayerState = {
      ...this.profile, role,
      pose: {
        position: [...pose.position], yaw, pitch: pose.pitch, speed: pose.speed, grounded: pose.grounded,
        hasMiejianguoHood:pose.hasMiejianguoHood, hasBackwardsGun:pose.hasBackwardsGun, vomitStunned:pose.vomitStunned,
        ridingBike:pose.ridingBike, bikeColor:pose.bikeColor, bikeBoosting:pose.bikeBoosting, bikeSteer:pose.bikeSteer,
        jetpackEquipped: pose.jetpackEquipped, jetpackThrusting: pose.jetpackThrusting,
        emote: pose.emote, morphedPropId: pose.morphedPropId, lifeState: this.lifeState, hp, maxHp,
        downedTimeLeft: pose.downedTimeLeft ?? this.vitals.downedTimeLeft, speechBubble,
      },
      updatedAt: Math.max(Date.now(), (last?.updatedAt ?? 0) + 1),
    }
    this.lastPose = player
    if (player.pose.speechBubble?.channel === 'ghost') {
      const redacted = { ...player, pose: { ...player.pose, speechBubble: null } }
      for (const [id, peer] of this.peers) {
        this.send({ type: 'pose', player: this.isGhostPeer(id, peer) ? player : redacted }, id)
      }
    } else this.send({ type: 'pose', player })
  }

  private isGhostPeer(id: string, peer: Peer): boolean {
    return (roundLife(this.snapshot, id) ?? peer.player?.pose.lifeState) === 'ghost'
  }

  sendChat(text: string): void {
    const clean = displayText(text, 240)
    if (this.disposed || !clean) return
    const timestamp = Date.now()
    this.sendMessage({
      id: timestamp.toString(36) + '-' + (++this.serial).toString(36),
      senderId: this.session.localId, senderName: this.profile.nickname, text: clean, timestamp,
    }, false)
  }

  private sendMessage(input: ChatMessage, action: boolean): void {
    const ghost = this.lifeState === 'ghost'
    if (!ghost && input.channel === 'ghost') return
    const message: ChatMessage = {
      id: input.id, senderId: this.session.localId, senderName: this.profile.nickname,
      timestamp: Date.now(), text: input.text, bubble: true, channel: ghost ? 'ghost' : input.channel ?? 'all',
    }
    if (!this.fresh('chat:' + message.senderId + ':' + message.id)) return
    this.deliverChat(message)
    // Address ghost speech only to other ghosts. A living host never forwards it.
    const packet: NetworkMessage = action
      ? { type: 'action', action: { type: 'chat-bubble', message } }
      : { type: 'chat', message }
    if (!ghost) this.send(packet)
    else for (const [id, peer] of this.peers) if (this.isGhostPeer(id, peer)) this.send(packet, id)
  }

  private receiveChat(id: string, peer: Peer, input: ChatMessage): void {
    if (!this.fresh('chat:' + id + ':' + input.id)) return
    const ghost = roundLife(this.snapshot, id) === 'ghost' || peer.player?.pose.lifeState === 'ghost'
    this.deliverChat({
      id: id + ':' + input.id, senderId: id, senderName: peer.profile?.nickname ?? '湖大学子',
      text: input.text, timestamp: Date.now(), bubble: true, channel: ghost ? 'ghost' : input.channel ?? 'all',
    })
  }

  private deliverChat(message: ChatMessage): void {
    if (message.channel === 'ghost' && this.lifeState !== 'ghost') return
    this.bus.emit('chat:message', message)
    this.bus.emit('chat:bubble', message)
  }

  sendAction(action: RoomAction): void {
    if (this.disposed || !validAction(action)) return
    if (action.type === 'chat-bubble') return this.sendMessage(action.message, true)
    // Online restoration is part of the host's brawl-start transaction only.
    if (action.type === 'reset-damage' && this.session.status !== 'offline') return
    if (this.session.isHost) {
      if (action.type === 'tree-topple') {
        // Send the direction before the durable snapshot. Delayed effects
        // must never knock over a tree restored in a subsequent round.
        if (this.connected) this.send({ type: 'action', action: { ...action, revision: (this.snapshot?.revision ?? 0) + 1 } })
        return
      }
      this.bus.emit('network:action', { actorId: this.session.localId, action })
    } else if (this.session.hostId) {
      this.send({ type: 'action', action }, this.session.hostId)
    }
  }

  publishState(state: GameplayState, timeOfDay: TimeOfDay): void {
    const { isHost, roomCode, localId } = this.session
    if (this.disposed || this.migrating || !isHost) return
    this.updateVitals(state)
    if (!this.connected || !roomCode) return
    const { mode, demolitionDamage, hideSeek, demolitionMatch } = state
    if (!validHunt(hideSeek)) return
    const rawTreeIds = state.toppledTreeIds
      ?? (demolitionMatch?.treesToppled === 0 ? [] : this.snapshot?.toppledTreeIds)
    const toppledTreeIds = compactTreeIds(rawTreeIds)
    this.snapshot = structuredClone({
      roomCode, hostId: localId, mode, timeOfDay, demolitionDamage, hideSeek,
      ...(state.chests && {chests:state.chests}),
      ...(state.memes && {memes:state.memes}),
      ...(state.bikeHits && {bikeHits:state.bikeHits}),
      ...(state.race && {race:state.race}),
      ...(state.gear && { gear: state.gear }),
      ...(state.powerUps && { powerUps: state.powerUps }),
      ...(demolitionMatch && { demolitionMatch }),
      ...(toppledTreeIds && { toppledTreeIds }),
      revision: (this.snapshot?.revision ?? 0) + 1,
    })
    this.send({ type: 'snapshot', snapshot: this.snapshot })
  }

  broadcastRace(race: NonNullable<GameplayState['race']>) {
    const room = this.snapshot
    if (!this.connected || !this.session.isHost || !room || room.mode !== 'bike-race') return
    room.race = race
    this.send({ type:'race', race, revision:room.revision })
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
        // Binary movement can arrive before the reliable lobby profile. Its
        // placeholder name must never become the player's locked nickname.
        const nickname = peer.profile?.nickname ?? data.profile.nickname
        peer.profile = publicProfile({ ...data.profile, nickname }, id)
        if (peer.player) {
          peer.player = { ...peer.player, ...peer.profile }
          this.emitPlayers()
        }
        break
      }
      case 'pose': {
        if (data.player.updatedAt <= peer.lastPose) return
        peer.lastPose = data.player.updatedAt
        const pose = { ...data.player.pose }
        const bubble = pose.speechBubble
        if (roundLife(this.snapshot, id) === 'ghost') pose.lifeState = 'ghost'
        if (bubble && (bubble.channel === 'ghost' || pose.lifeState === 'ghost')) {
          pose.speechBubble = this.lifeState === 'ghost' ? { ...bubble, channel: 'ghost' } : null
        }
        peer.player = {
          ...(peer.profile ?? publicProfile(data.player, id)), role: data.player.role,
          pose, updatedAt: Date.now(),
        }
        this.emitPlayers()
        break
      }
      case 'chat': return this.receiveChat(id, peer, data.message)
      case 'action':
        if (data.action.type === 'chat-bubble') return this.receiveChat(id, peer, data.action.message)
        if (data.action.type === 'reset-damage') return
        if (!isHost && id === hostId && data.action.type === 'tree-topple'
          && (data.action.revision ?? -1) > (this.snapshot?.revision ?? -1)) {
          this.bus.emit('network:action', { actorId: id, action: data.action })
        }
        if (isHost) this.bus.emit('network:action', { actorId: id, action: data.action })
        break
      case 'race': {
        const room = this.snapshot
        if (isHost || id !== hostId || !room || room.mode !== 'bike-race' || room.revision !== data.revision ||
          !room.race || room.race.round !== data.race.round || room.race.tick >= data.race.tick) return
        room.race = data.race
        this.bus.emit('network:race',data.race)
        break
      }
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
        this.updateVitals(this.snapshot)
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
