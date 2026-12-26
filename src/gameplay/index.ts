import type { IEventBus } from '../types/events'
import type { IGameplaySystem } from '../types/gameplay'
import { ModeManager } from './ModeManager'

export { ArenaBoundary, DEFAULT_HIDE_SEEK_ARENAS, resolveHideSeekArenas } from './ArenaBoundary'
export { DemolitionMode } from './DemolitionMode'
export { DebrisPool, ExplosionVfx, DESKTOP_DEBRIS_CAP, MOBILE_DEBRIS_CAP, MAX_ACTIVE_EXPLOSION_VFX, MAX_SCORCH_DECALS } from './ExplosionVfx'
export { HideAndSeekMode, HIDE_SEEK_PRESETS, DEFAULT_ARENA_ID } from './HideAndSeekMode'
export { ModeManager } from './ModeManager'
export { SoloPropBots } from './SoloPropBots'
export { DestructibleTrees } from './DestructibleTrees'
export { DemolitionPvp } from './DemolitionPvp'
export { TrajectoryPreview, traceTrajectory } from './TrajectoryPreview'
export { worldLabel, disposeWorldLabel } from './WorldLabel'

export function createGameplaySystem(bus: IEventBus): IGameplaySystem {
  return new ModeManager(bus)
}
