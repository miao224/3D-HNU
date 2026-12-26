import type { IEventBus } from '../types/events'
import type { IPhysicsWorld } from '../types/physics'
import type { IWorldSystem, SolidBox } from '../types/world'

/** Bind before loading. Initial terrain and all later streamed interiors use the
 * same IDs, so unloading an interior removes its floors and stairs together. */
export function connectWorldPhysics(bus: IEventBus, physics: IPhysicsWorld) {
  function register({ id, position, halfExtents, rotationY = 0, tag }: SolidBox) {
    if (physics.registerStaticOrientedBox) {
      physics.registerStaticOrientedBox(id, position, halfExtents, rotationY, tag)
    } else {
      physics.registerStaticBox(id, position, halfExtents, tag)
    }
  }
  bus.on('world:collider-added', ({ id, mesh }) => physics.registerStaticTrimesh(id, mesh))
  bus.on('world:solid-added', register)
  bus.on('world:collider-removed', id => physics.removeStaticBody(id))
  return (world: Pick<IWorldSystem, 'getColliderMeshes' | 'getExtraSolidColliders'>) => {
    for (const mesh of world.getColliderMeshes()) physics.registerStaticTrimesh(mesh.name, mesh)
    for (const solid of world.getExtraSolidColliders?.() ?? []) register(solid)
  }
}
