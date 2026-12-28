import type { AvatarPoseState, AvatarPresetId, PlayerProfile } from './avatar'
import type {
  RoundExtras, BuildingDamageState, DemolitionEvent, GameModeId, GameplayAction, GameplayState,
  DemolitionMatchState, HideSeekRole, HideSeekState,
} from './gameplay'
import type { TimeOfDay } from './world'
import type { PowerUpSnapshot } from './powerups'

export type ConnectionStatus = 'offline' | 'connecting' | 'connected' | 'reconnecting'

export interface RemotePlayerState {
  peerId: string
  nickname: string
  presetId: AvatarPresetId
  pose: AvatarPoseState
  role?: HideSeekRole
  updatedAt: number
}

export interface ChatMessage {
  id: string
  senderId: string
  senderName: string
  text: string
  timestamp: number
  system?: boolean
  channel?: 'all' | 'ghost' | 'sos'
  bubble?: boolean
}

export interface RoomStateSnapshot extends RoundExtras {
  roomCode: string
  hostId: string
  mode: GameModeId
  timeOfDay: TimeOfDay
  demolitionDamage: Record<string, BuildingDamageState>
  hideSeek: HideSeekState
  demolitionMatch?: DemolitionMatchState
  toppledTreeIds?: string[]
  gear?: import('./gameplay').GearSnapshot
  powerUps?: PowerUpSnapshot
  /** Monotonic within a room, including after host migration. */
  revision: number
}

export interface NetworkSession {
  status: ConnectionStatus
  localId: string
  roomCode: string | null
  hostId: string | null
  /** True for the local solo simulation and the elected room host. */
  isHost: boolean
  peerIds: string[]
  path?: 'relay' | 'direct' | 'mixed'
  /** Preserve the original invite and role without granting host authority. */
  retry?: Readonly<{ roomCode: string; creating: boolean }>
}

export type RoomAction =
  | { type: 'set-mode'; mode: GameModeId }
  | { type: 'set-time'; timeOfDay: TimeOfDay }
  | GameplayAction

/** Serializable protocol. Sender identity comes from the transport. */
export type NetworkMessage =
  | { type:'race'; race: NonNullable<GameplayState['race']>; revision: number }
  | { type: 'profile'; profile: PlayerProfile }
  | { type: 'pose'; player: RemotePlayerState }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'action'; action: RoomAction }
  | { type: 'demolition'; event: DemolitionEvent }
  | { type: 'snapshot'; snapshot: RoomStateSnapshot }
  | { type: 'sync-request' }
  | { type: 'host'; hostId: string; revision: number }
  | { type: 'heartbeat'; timestamp: number }

export interface TransportHandlers {
  onPeerJoin(peerId: string): void
  onPeerLeave(peerId: string): void
  onPeersExpired?(peerIds: string[]): void
  onPath?(peerId: string, direct: boolean): void
  /** Validate untrusted data before treating it as a NetworkMessage. */
  onMessage(senderId: string, data: unknown): void
  onStatus(status: ConnectionStatus): void
  onError(error: Error): void
}

/** The same interface serves browser P2P and a future server-backed adapter. */
export interface ITransport {
  readonly managesPresence?: boolean
  /** Resolves to the transport-assigned local peer ID. */
  connect(roomCode: string, handlers: TransportHandlers): Promise<string>
  /** Omit peerId to broadcast. */
  send(message: NetworkMessage, peerId?: string): void
  disconnect(): Promise<void>
}

export interface INetworkManager {
  /** Start in solo mode. Joining a room is always explicit. */
  init(profile: PlayerProfile): Promise<void>
  setProfile(profile: PlayerProfile): void
  createRoom(): Promise<string>
  joinRoom(roomCode: string): Promise<void>
  retryRoom(): Promise<void>
  leaveRoom(): Promise<void>
  getSession(): NetworkSession
  getRemotePlayers(): RemotePlayerState[]
  sendChat(text: string): void
  /** Called each frame. The manager throttles and drops stale poses. */
  sendPose(pose: AvatarPoseState, role?: HideSeekRole): void
  sendAction(action: RoomAction): void
  broadcastRace?(race: NonNullable<GameplayState['race']>): void
  broadcastDemolition(event: DemolitionEvent): void
  /** Host assigns revision, roomCode and hostId, caching the latest state for late joins. */
  publishState(state: GameplayState, timeOfDay: TimeOfDay): void
  update(dt: number): void
  dispose(): void
}
