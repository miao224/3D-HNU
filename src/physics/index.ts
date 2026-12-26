import type { IEventBus } from '../types/events'
import type { IPhysicsWorld } from '../types/physics'
import { PhysicsWorld } from './PhysicsWorld'

export { PhysicsWorld, type ColliderStats } from './PhysicsWorld'
export { DebrisPool } from './DebrisPool'
export { bakeTrimesh, MAX_TRIMESH_TRIANGLES, type BakedTrimesh } from './bakeTrimesh'

export function createPhysicsWorld(bus: IEventBus): IPhysicsWorld {
  return new PhysicsWorld(bus)
}
