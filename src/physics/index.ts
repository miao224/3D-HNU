import type { IEventBus } from '../types/events'
import type { IPhysicsWorld } from '../types/physics'
import type { Vec3 } from '../types/world'

export function createPhysicsWorld(_bus: IEventBus): IPhysicsWorld {
  let position: Vec3 = [0, 0, 0]
  return {
    async init() {},
    registerStaticTrimesh() {},
    registerStaticBox() {},
    removeStaticBody() {},
    stepPlayer: () => ({ position, velocity: [0, 0, 0], grounded: true }),
    teleportPlayer(pos) { position = [...pos] },
    raycast: () => null,
    spawnDebris() {},
    clearDebris() {},
    step() {},
    dispose() {},
  }
}
