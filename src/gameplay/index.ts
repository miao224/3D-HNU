import type { IEventBus } from '../types/events'
import type { IGameplaySystem } from '../types/gameplay'
import { ModeManager } from './ModeManager'

export { DemolitionMode } from './DemolitionMode'
export { ExplosionVfx } from './ExplosionVfx'
export { HideAndSeekMode } from './HideAndSeekMode'
export { ModeManager } from './ModeManager'
export { SoloPropBots } from './SoloPropBots'
export { DestructibleTrees } from './DestructibleTrees'
export { DemolitionPvp } from './DemolitionPvp'
export { TrajectoryPreview, traceTrajectory } from './TrajectoryPreview'

export function createGameplaySystem(bus: IEventBus): IGameplaySystem {
  return new ModeManager(bus)
}
