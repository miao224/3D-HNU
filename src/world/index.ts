import type { IEventBus } from '../types/events'
import type { IWorldSystem } from '../types/world'

export function createWorldSystem(_bus: IEventBus): IWorldSystem {
  return {
    async init() {},
    async loadInitialChunks(onProgress) { onProgress(1) },
    setTimeOfDay() {},
    setQuality() {},
    getLandmarks: () => [],
    getDestructibleSpecs: () => [],
    getPropCatalog: () => [],
    getColliderMeshes: () => [],
    update() {},
    dispose() {},
  }
}
