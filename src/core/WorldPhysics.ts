import type { Mesh } from 'three'
import type { PhysicsWorld } from '../physics/PhysicsWorld'
import type { CampusSupport } from '../physics/Walkability'
import type { IEventBus } from '../types/events'
import type { IPhysicsWorld } from '../types/physics'
import type { IWorldSystem, LandmarkInfo, SolidBox } from '../types/world'
import { activeHuntArena } from './Placement'

type Source = CampusSupport & Pick<IWorldSystem, 'getColliderMeshes' | 'getExtraSolidColliders' |
  'getHideSeekArenas'> & Partial<Pick<IWorldSystem, 'getLandmarks'>>
type Registration = IPhysicsWorld & Partial<Pick<PhysicsWorld, 'hasStaticBody' | 'bindCampus' | 'setArena'>>
type CylinderSolid = SolidBox & { shape?: 'cylinder' | 'box'; radius?: number; halfHeight?: number; cylinder?: { radius: number; halfHeight: number } }
type FixturePhysics = Registration & Partial<Pick<PhysicsWorld, 'addStaticCylinder' | 'setStaticColliderEnabled'>>

/** Snapshot delivery can overlap the live stream. IDs share one namespace
 * across meshes, facilities and rooms until the matching removal arrives. */
export function connectWorldPhysics(bus: IEventBus, physics: FixturePhysics) {
  const registered = new Set<string>()
  let campus: Source | undefined
  function accept(id: string) {
    if (physics.hasStaticBody?.(id) !== false) registered.add(id)
  }
  function mesh(id: string, value: Mesh) {
    if (!id || registered.has(id)) return
    physics.registerStaticTrimesh(id, value)
    accept(id)
  }
  function solid(value: SolidBox) {
    const { id, position, halfExtents, rotationY = 0, tag } = value
    if (!id || registered.has(id)) return
    const candidate = value as CylinderSolid
    // Fixture exports use both the explicit `/cylinder/` namespace and the
    // source-indexed `campus/<chunk>/tree/<treeId>` namespace. Tree trunks are
    // intentionally represented by tight vertical cylinders so their canopy
    // never becomes an invisible wall. Keep the tag check for callers that
    // provide a tree id without the canonical path.
    const cylinder = candidate.shape === 'cylinder' || id.includes('/cylinder/') || id.includes('/tree/') || tag === 'tree-trunk'
    const dimensions = candidate.cylinder
    const radius = candidate.radius ?? dimensions?.radius ?? Math.max(halfExtents[0], halfExtents[2])
    const halfHeight = candidate.halfHeight ?? dimensions?.halfHeight ?? halfExtents[1]
    if (cylinder && physics.addStaticCylinder) {
      physics.addStaticCylinder(id, position, radius, halfHeight, tag)
    } else if (physics.registerStaticOrientedBox) {
      physics.registerStaticOrientedBox(id, position, halfExtents, rotationY, tag)
    } else {
      physics.registerStaticBox(id, position, halfExtents, tag)
    }
    accept(id)
  }
  bus.on('world:collider-added', event => mesh(event.id, event.mesh))
  bus.on('world:solid-added', solid)
  bus.on('world:collider-removed', id => {
    if (registered.delete(id)) physics.removeStaticBody(id)
  })
  // Tree destruction keeps the visual instance and matching trunk fixture in
  // lockstep. Callers without a dedicated tree event can use PhysicsWorld's
  // setTreeVisible helper directly, while this stream handles live additions.
  bus.on('gameplay:state', state => {
    if (campus) physics.setArena?.(activeHuntArena(campus, state))
  })
  return (world: Source) => {
    if (campus !== world) {
      campus = world
      physics.bindCampus?.(world, world.getLandmarks?.().find(item => item.id === 'dongfanghong_square')?.position)
    }
    for (const value of world.getColliderMeshes()) mesh(value.name, value)
    for (const value of world.getExtraSolidColliders?.() ?? []) solid(value)
  }
}

/** The world owns decoding and fetch priority. A V4 loader can keep its other
 * regions in flight after the plaza is ready. Old loaders signal completion
 * with the initial promise alone. Neither signal substitutes for a Rapier hit. */
export async function loadPlayableCampus(
  bus: IEventBus, world: IWorldSystem, physics: PhysicsWorld, signal: AbortSignal,
): Promise<LandmarkInfo | undefined> {
  const register = connectWorldPhysics(bus, physics)
  let finished = false, playable = false
  let failure: Error | undefined
  const loading = world.loadInitialChunks((fraction, label) => {
    if (!playable && !signal.aborted) bus.emit('app:progress', { fraction, label })
  }).then(() => {
    if (!signal.aborted) register(world)
  }).catch((error: unknown) => {
    failure = error instanceof Error ? error : new Error(String(error))
    if (playable && !signal.aborted) bus.emit('app:error', { source: 'world', message: failure.message })
  }).finally(() => { finished = true })
  if (!world.getChunkColliderReady) await loading

  let retries = 0
  while (!signal.aborted) {
    if (failure) throw failure
    const landmarks = world.getLandmarks()
    const spawn = landmarks.find(item => item.id === 'dongfanghong_square') ?? landmarks[0]
    if (spawn) {
      const [x, , z] = spawn.position
      if (world.getChunkColliderReady?.(x, z) !== false) {
        register(world)
        const landing = physics.findLanding(spawn.position)
        if (landing) {
          playable = true
          bus.emit('app:progress', { fraction: 1, label: '广场就绪' })
          return { ...spawn, position: landing }
        }
      }
    }
    // A queued collider batch can arrive after the world promise. If the
    // loader has finished without a walkable plaza, fail closed in the lobby.
    if (finished && ++retries > 160) throw new Error('东方红广场没有可用的安全落点')
    await new Promise<void>(resolve => setTimeout(resolve, 50))
  }
}
