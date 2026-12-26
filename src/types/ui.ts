import type { CameraMode, PlayerProfile } from './avatar'
import type { GameplayState, WeaponId } from './gameplay'
import type { NetworkSession } from './network'
import type { LandmarkInfo, PropCatalogItem, QualityTier, TimeOfDay } from './world'

export interface UISettings {
  quality: QualityTier
  timeOfDay: TimeOfDay
  cameraMode: CameraMode
  muted: boolean
  volume: number
  bgmVolume?: number
  sfxVolume?: number
}

export interface UIState {
  profile: PlayerProfile
  settings: UISettings
  session: NetworkSession
  gameplay: GameplayState
  weapon: WeaponId
  landmarks: LandmarkInfo[]
  propCatalog: PropCatalogItem[]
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
