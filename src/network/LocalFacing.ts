import type { IEventBus } from '../types/events'

// physics:player has position and velocity but no yaw. Core submits the full
// pose to the manager even in solo mode. Share only the heading, per app, so
// looking around while standing still also rotates the map's player arrow.
interface Facing { yaw: number; lockedYaw: number | null }
const byApp = new WeakMap<IEventBus, Facing>()

export function localFacing(bus: IEventBus): Facing {
  let facing = byApp.get(bus)
  if (!facing) {
    facing = { yaw: 0, lockedYaw: null }
    byApp.set(bus, facing)
  }
  return facing
}
