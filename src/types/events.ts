import type { Mesh } from 'three'
import type { AvatarPresetId, CameraMode, EmoteId, PlayerProfile } from './avatar'
import type { LookSensitivityChange } from './controls'
import type { DemolitionEvent, GameplayState, SoundId, WeaponId } from './gameplay'
import type { ChatMessage, NetworkSession, RemotePlayerState, RoomAction, RoomStateSnapshot } from './network'
import type { PlayerPhysicsState } from './physics'
import type { Sport, SportsHud, ToastMessage, UISettings } from './ui'
import type { HideSeekArenaSpec, InteriorZoneStatus, LandmarkId, LandmarkInfo, MinimapConfig, PropCatalogItem, QualityTier, SolidBox, TimeOfDay, Vec3 } from './world'

/**
 * Local, synchronous event protocol. Only NetworkMessage crosses a transport.
 * A request is an intent. Consumers publish separate facts after applying it.
 */
export interface AppEventMap {
  'ui:toggle-guide': void
  'ui:open-solemn': void
  'app:progress': { fraction: number; label?: string }
  'app:ready': void
  'app:error': { source: string; message: string }
  'engine:quality': QualityTier
  'engine:resize': { width: number; height: number; pixelRatio: number }

  'world:ready': { landmarks: LandmarkInfo[]; propCatalog: PropCatalogItem[]; minimap?: MinimapConfig | null; hideSeekArenas?: HideSeekArenaSpec[] }
  'world:time': TimeOfDay
  'world:teleport': LandmarkId
  /** Local indoor HUD state. Clear on exit, unload or teardown. */
  'world:interior-zone': InteriorZoneStatus | null
  'world:chunks-complete': void
  /** Incremental collider changes after the initial getColliderMeshes() pass. */
  'world:collider-added': { id: string; mesh: Mesh }
  'world:solid-added': SolidBox
  'world:collider-removed': string
  'physics:player': PlayerPhysicsState
  'physics:teleported': Vec3
  /** Local notification after a validated recovery. Never a teleport request. */
  'physics:void-rescue': {
    from: Vec3
    to: Vec3
    reason: 'void' | 'out-of-bounds' | 'unloaded' | 'unsafe-teleport'
  }

  'controls:enabled': boolean
  'controls:primary': void
  'controls:secondary': void
  'controls:interact': void
  'bike:boost': void
  'lesson:open': void
  'lesson:bell': void
  'lesson:hit': void
  'zakou:auto': void
  'zakou:near': boolean
  'zakou:shout': void
  'wave8:prompt': string | null
  'wave8:gear': { hoodHp: number; shotgunShield: boolean; shots: number; throws: number; stun: number } | null
  'network:race': NonNullable<GameplayState['race']>
  'wave8:race': import('../gameplay/BikeRaceMode').BikeRaceSnapshot | null
  'controls:toggle-camera': void
  'controls:move': { forward: number; right: number }
  'controls:look': { yawDelta: number; pitchDelta: number }
  'controls:sensitivity': LookSensitivityChange
  'controls:jump': void
  'controls:sprint': boolean
  'controls:hold': { control: 'fly-up' | 'fly-down' | 'revive'; held: boolean }
  'controls:sos': void
  'controls:pointer-lock': boolean
  'avatar:select': AvatarPresetId
  'avatar:load-vrm': File | string
  'avatar:emote': EmoteId
  'avatar:morph': string | null
  'avatar:profile': PlayerProfile
  'avatar:camera': CameraMode

  /** Contextual local action. Gameplay validates the player, mode and ball. */
  'sports:interact': void
  /** Publish changes only. Null clears the local prompt and score. */
  'sports:hud': SportsHud | null
  'sports:score': { sport: Sport; label: string; score: number }

  'gameplay:weapon': WeaponId
  /** Confirmed local disguise heading, or null when the camera turns the prop. */
  'gameplay:prop-lock': number | null
  'gameplay:state': GameplayState
  'gear:fire': void
  'gear:hud': { fuel: number; time: number; web: string; root: number; immune: number; blocked: boolean }
  'gameplay:demolition': DemolitionEvent
  'gameplay:pvp-start': { durationSec?: number; botsCount?: number }
  'gameplay:pvp-sos': { peerId: string; activeUntil?: number }
  'gameplay:pvp-revive': { reviverId: string; targetPeerId: string; progress: number }
  'gameplay:hitmarker': { targetPeerId?: string; damage?: number }
  'gameplay:victory': { winnerId: string; winnerName: string; reason: 'last-standing' | 'highest-hp' }
  'avatar:life-state': { peerId: string | 'local'; state: import('./avatar').LifeState }
  'camera:shake': { intensity: number }
  'audio:play': { id: SoundId; position?: Vec3 }
  'audio:bgm-zone': 'campus' | 'quiet-dongfanghong' | 'action' | 'ghost' | 'interior'
  'audio:bgm-volume': number
  'audio:sfx-volume': number

  /** Local room intents from controls, gameplay or the UI. */
  'room:action': RoomAction
  'room:create': void
  'room:join': string
  'room:retry': void
  'room:claim': void
  'room:leave': void
  'chat:send': string
  'chat:message': ChatMessage
  'chat:open-input': void
  'chat:typing': boolean
  'chat:bubble': ChatMessage
  /** Validated inbound events emitted by the network manager. */
  'network:session': NetworkSession
  'network:players': RemotePlayerState[]
  'network:peer-left': string
  'network:action': { actorId: string; action: RoomAction }
  'network:snapshot': RoomStateSnapshot
  'network:demolition': DemolitionEvent

  'ui:settings': Partial<UISettings>
  'ui:settings-changed': UISettings
  'ui:nickname': string
  'ui:toast': ToastMessage
  'ui:toggle-menu': void
  'ui:toggle-chat': void
}

export type Unsubscribe = () => void
export type EventArgs<T> = [T] extends [void] ? [] : [payload: T]
export type EventHandler<T> = (...args: EventArgs<T>) => void

export interface IEventBus<Events = AppEventMap> {
  on<K extends keyof Events>(type: K, handler: EventHandler<Events[K]>): Unsubscribe
  once<K extends keyof Events>(type: K, handler: EventHandler<Events[K]>): Unsubscribe
  off<K extends keyof Events>(type: K, handler: EventHandler<Events[K]>): void
  emit<K extends keyof Events>(type: K, ...args: EventArgs<Events[K]>): void
  clear(): void
}
