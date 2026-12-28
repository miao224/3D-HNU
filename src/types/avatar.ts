import type { Object3D, PerspectiveCamera, Scene } from 'three'
import type { RemotePlayerState } from './network'
import type { PropCatalogItem, QualityTier, Vec3 } from './world'

export type AvatarPresetId = 'hnu-sakura' | 'yuelu-hanfu' | 'tech-hoodie' | 'lushan-photo' | 'thunder-spider' | 'raccoon'
export type CameraMode = 'first-person' | 'third-person'
export type EmoteId = 'none' | 'wave' | 'cheer' | 'dance' | 'sit' | 'zakou'
export type LifeState = 'alive' | 'downed' | 'ghost'

export interface SpeechBubbleData {
  id: string
  text: string
  channel: 'all' | 'ghost' | 'sos'
  expiresAt: number
}

export interface AvatarPoseState {
  /** Feet in world space. Angles are in radians, speed is horizontal metres per second. */
  position: Vec3
  yaw: number
  pitch: number
  speed: number
  grounded: boolean
  emote: EmoteId
  morphedPropId: string | null
  hasMiejianguoHood?: boolean
  hasBackwardsGun?: boolean
  vomitStunned?: boolean
  ridingBike?: boolean
  bikeColor?: import('../gameplay/SharedBikeMesh').BikeColor
  bikeBoosting?: boolean
  bikeSteer?: number
  bikeTumble?: { spin: number; tilt: number }
  jetpackEquipped?: boolean
  jetpackThrusting?: boolean
  lifeState?: LifeState
  hp?: number
  maxHp?: number
  downedTimeLeft?: number
  speechBubble?: SpeechBubbleData | null
}

export interface PlayerProfile {
  peerId: string
  nickname: string
  presetId: AvatarPresetId
  /** Display metadata only. A local VRM and its source URL stay on the device. */
  customVrmName?: string
}

export interface IAvatarSystem {
  init(scene: Scene, camera: PerspectiveCamera): Promise<void>
  setQuality(tier: QualityTier): void
  setBike?(id: string, bike?: import('../gameplay/SharedBikeMesh').SharedBikeMesh): void
  setLocalPreset(presetId: AvatarPresetId): Promise<void>
  loadCustomVrm(fileOrUrl: File | string): Promise<void>
  setCameraMode(mode: CameraMode): void
  getCameraMode(): CameraMode
  setLocalMorphProp(propId: string | null): void
  setLocalLifeState?(state: LifeState): void
  showSpeechBubble?(peerId: string | 'local', bubble: SpeechBubbleData): void
  setLocalViewerGhost?(isGhost: boolean): void
  setPropCatalog?(items: PropCatalogItem[]): void
  triggerCameraShake?(intensity: number): void
  updateLocal(pose: AvatarPoseState, dt: number): void
  syncRemotePlayers(players: readonly RemotePlayerState[], dt: number): void
  removeRemotePlayer(peerId: string): void
  /** Raycast recursively. Each root carries userData.peerId. */
  getRemoteHitTargets(): Object3D[]
  dispose(): void
}
