import type { IEventBus } from '../types/events'
import type { IPhysicsWorld } from '../types/physics'
import { PhysicsWorld } from './PhysicsWorld'

export { PhysicsWorld } from './PhysicsWorld'
export { DebrisPool } from './DebrisPool'
export { bakeTrimesh } from './bakeTrimesh'

export function createPhysicsWorld(bus: IEventBus): IPhysicsWorld {
  return new PhysicsWorld(bus)
}
