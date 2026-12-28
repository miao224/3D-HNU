import type { IEventBus } from '../types/events'
import { ModeManager } from './ModeManager'

export { ArenaBoundary, DEFAULT_HIDE_SEEK_ARENAS, resolveHideSeekArenas } from './ArenaBoundary'
export { DemolitionMode } from './DemolitionMode'
export { DebrisPool, ExplosionVfx, DESKTOP_DEBRIS_CAP, MOBILE_DEBRIS_CAP, MAX_ACTIVE_EXPLOSION_VFX, MAX_SCORCH_DECALS } from './ExplosionVfx'
export { HideAndSeekMode, HIDE_SEEK_PRESETS, DEFAULT_ARENA_ID } from './HideAndSeekMode'
export { WorstClassMode, LESSONS } from './WorstClassMode'
export { ModeManager } from './ModeManager'
export { SoloPropBots } from './SoloPropBots'
export { DestructibleTrees } from './DestructibleTrees'
export { DemolitionPvp } from './DemolitionPvp'
export { TrajectoryPreview, traceTrajectory } from './TrajectoryPreview'
export { worldLabel, disposeWorldLabel } from './WorldLabel'
export { Shotgun, pelletDirections, pelletSpread } from './Shotgun'
export { TeleportCooldown, teleportPolicyFor } from './TeleportCooldown'
export type { TeleportPolicy } from './TeleportCooldown'
export { PowerUps } from './PowerUps'
export { SportsBalls } from './SportsBalls'
export { RaccoonMascot, RACCOON_MASCOT_POSITION } from './RaccoonMascot'
export { ShotgunModel } from './ShotgunModel'
export type { ActiveBuff, MovementModifiers, PowerUpKind, PowerUpSnapshot, PowerUpSlotSnapshot } from './PowerUps'

export function createGameplaySystem(bus: IEventBus, source: 'pads' | 'chests' = 'chests'): ModeManager {
  return new ModeManager(bus, source)
}
