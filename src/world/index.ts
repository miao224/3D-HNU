import type { IEventBus } from '../types/events'
import type { IWorldSystem, Vec3 } from '../types/world'
import { AnimeAtmosphere } from './AnimeAtmosphere'
import { CampusLoader } from './CampusLoader'
import { LandmarkMarkers } from './LandmarkMarkers'

export function createWorldSystem(bus: IEventBus): IWorldSystem {
  const atmosphere = new AnimeAtmosphere()
  const loader = new CampusLoader(bus)
  const markers = new LandmarkMarkers()
  const follow = (position: Vec3) => {
    atmosphere.follow(position)
    markers.follow(position)
    loader.follow(position)
  }
  const offPlayer = bus.on('physics:player', player => follow(player.position))
  const offTeleport = bus.on('physics:teleported', position => {
    follow(position)
    // A teleport may cross the streaming radius in a single frame.
    loader.setPlayerPositionForStreaming(position)
    loader.update(atmosphere.evening)
  })
  let disposed = false

  return {
    async init(scene, renderer) {
      atmosphere.init(scene, renderer)
      loader.init(scene)
      scene.add(markers.group)
    },
    async loadInitialChunks(onProgress) {
      await loader.loadInitialChunks(onProgress)
      if (disposed) return
      const landmarks = loader.getLandmarks()
      markers.setLandmarks(landmarks)
      const spawn = landmarks.find(item => item.id === 'dongfanghong_square') ?? landmarks[0]
      if (spawn) follow(spawn.position)
      loader.update(atmosphere.evening)
      markers.update(0)
    },
    setTimeOfDay: tod => atmosphere.setTimeOfDay(tod),
    setQuality(tier) {
      atmosphere.setQuality(tier)
      loader.setQuality(tier)
    },
    getLandmarks: () => loader.getLandmarks(),
    getDestructibleSpecs: () => loader.getDestructibles(),
    getPropCatalog: () => loader.getProps(),
    getInteriorZones: () => loader.getInteriorZones(),
    isInteriorActive: id => loader.isInteriorActive(id),
    getInteriorAt: pos => loader.getInteriorAt(pos),
    setPlayerPositionForStreaming: pos => loader.setPlayerPositionForStreaming(pos),
    getDestructibleTrees: () => loader.getDestructibleTrees(),
    getSurfaceAt: pos => loader.getSurfaceAt(pos),
    isInsideDongfanghongBgmQuietZone: pos => loader.isInsideDongfanghongBgmQuietZone(pos),
    getExtraSolidColliders: () => loader.getExtraSolidColliders(),
    getColliderMeshes: () => loader.getColliderMeshes(),
    update(dt) {
      if (disposed) return
      atmosphere.update(dt)
      markers.update(dt)
      loader.update(atmosphere.evening)
    },
    dispose() {
      if (disposed) return
      disposed = true
      offPlayer()
      offTeleport()
      markers.dispose()
      loader.dispose()
      atmosphere.dispose()
    },
  }
}
