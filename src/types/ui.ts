import type { CameraMode, PlayerProfile } from './avatar'
import type { GameplayState, WeaponId } from './gameplay'
import type { NetworkSession } from './network'
import type { HideSeekArenaSpec, InteriorZoneStatus, LandmarkInfo, MinimapConfig, PropCatalogItem, QualityTier, TimeOfDay, Vec3 } from './world'

export interface UISettings {
  quality: QualityTier
  timeOfDay: TimeOfDay
  cameraMode: CameraMode
  muted: boolean
  volume: number
  bgmVolume?: number
  sfxVolume?: number
  /** Absent on older saves. Treat as 1×. */
  lookSensitivity?: number
}

export type Sport = 'football' | 'basketball'

export interface SportsHud {
  prompt?: string
  sport?: Sport
  score?: number
  holdingBall?: boolean
}

export interface UIState {
  hasLineOfSight?: (from: Vec3, to: Vec3) => boolean
  profile: PlayerProfile
  settings: UISettings
  session: NetworkSession
  gameplay: GameplayState
  weapon: WeaponId
  landmarks: LandmarkInfo[]
  propCatalog: PropCatalogItem[]
  interiorZone?: InteriorZoneStatus | null
  minimap?: MinimapConfig | null
  hideSeekArenas?: HideSeekArenaSpec[]
}

export interface ToastMessage {
  text: string
  level: 'info' | 'success' | 'warning' | 'error'
  durationMs?: number
}

/** Mount inside #ui-root. Subsequent updates and user intents travel on the shared bus. */
export interface IUI {
  mount(root: HTMLElement, initialState: UIState): void
  dispose(): void
}
