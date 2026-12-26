import { Box3, PerspectiveCamera, Ray, Scene, Vector3 } from 'three'
import type { Object3D } from 'three'
import { vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import type { AvatarPoseState, CameraMode } from '../types/avatar'
import type { DemolitionEvent, GameplayContext, GameplayState } from '../types/gameplay'
import type { NetworkSession, RemotePlayerState, RoomAction, RoomStateSnapshot } from '../types/network'
import type { IPhysicsWorld, RaycastHit } from '../types/physics'
import type { DestructibleTargetSpec, LandmarkInfo, Vec3 } from '../types/world'
import { createGameplaySystem } from './index'
import { defaultProps } from './PropModels'

export const hall: DestructibleTargetSpec = {
  id: 'hall', name: '志学堂', landmarkId: 'dongfanghong_square', position: [100, 1.5, -6],
  size: [4, 3, 2], maxHp: 100, shardCount: 8, colorHex: '#d66b54',
}

export const campuses: LandmarkInfo[] = [
  { id: 'dongfanghong_square', name: '东方红广场', subtitle: '广场', position: [20.5, 0, -.5], lookAt: [0, 5.8, 0], chunkId: 'plaza' },
  { id: 'yuelu_gate', name: '岳麓书院', subtitle: '书院', position: [61, 0, 0], lookAt: [61, 0, -4], chunkId: 'gate' },
]

export function pose(position: Vec3 = [0, 0, 0]): AvatarPoseState {
  return { position, yaw: 0, pitch: 0, grounded: true, speed: 0, emote: 'none', morphedPropId: null }
}

export function player(id: string, location: Vec3 = [0, 0, -5]): RemotePlayerState {
  return { peerId: id, nickname: id, presetId: 'hnu-sakura', pose: pose(location), updatedAt: 1 }
}

export function snapshot(state: GameplayState, revision: number, hostId = 'host'): RoomStateSnapshot {
  return { ...state, hostId, roomCode: 'TEST', revision, timeOfDay: 'noon' }
}

/** Exercises the same synchronous intent / authority wiring as core/App. */
export async function fixture(
  specs = [hall], players: RemotePlayerState[] = [], host = true, landmarks = campuses, catalog = defaultProps,
) {
  const bus = new EventBus()
  const scene = new Scene()
  const camera = new PerspectiveCamera(60, 1.5, .05, 300)
  camera.position.set(0, 1.51, 0)
  const roots: Object3D[] = []
  const session: NetworkSession = {
    localId: 'local', status: players.length || !host ? 'connected' : 'offline',
    hostId: host ? 'local' : 'host', isHost: host, roomCode: players.length || !host ? 'TEST' : null,
    peerIds: players.map(p => p.peerId),
  }
  const boxes = new Map<string, Box3>()
  const physics = {
    init: vi.fn(), registerStaticTrimesh: vi.fn(), stepPlayer: vi.fn(), teleportPlayer: vi.fn(), step: vi.fn(), dispose: vi.fn(),
    registerStaticBox: vi.fn<IPhysicsWorld['registerStaticBox']>((id, centre, half) => {
      boxes.set(id, new Box3().setFromCenterAndSize(new Vector3(...centre), new Vector3(...half).multiplyScalar(2)))
    }),
    removeStaticBody: vi.fn((id: string) => { boxes.delete(id) }),
    spawnDebris: vi.fn<IPhysicsWorld['spawnDebris']>(), clearDebris: vi.fn(),
    raycast: vi.fn<IPhysicsWorld['raycast']>((origin, direction, maxDist) => {
      const ray = new Ray(new Vector3(...origin), new Vector3(...direction))
      let hit: RaycastHit | null = null
      if (direction[1] < 0 && origin[1] >= 0) {
        const distance = -origin[1] / direction[1]
        if (distance <= maxDist) hit = { point: ray.at(distance, new Vector3()).toArray(), distance, normal: [0, 1, 0] }
      }
      for (const [entityId, box] of boxes) {
        const point = ray.intersectBox(box, new Vector3())
        if (!point) continue
        const distance = ray.origin.distanceTo(point)
        if (distance > maxDist || (hit && distance >= hit.distance)) continue
        hit = { point: point.toArray(), distance, entityId, normal: [0, 0, 1] }
      }
      return hit
    }),
  } satisfies IPhysicsWorld
  let mode: CameraMode = 'third-person'
  const sound = {
    unlock: vi.fn(), setMuted: vi.fn(), setVolume: vi.fn(), play: vi.fn(), playCue: vi.fn(),
    updateListener: vi.fn(), dispose: vi.fn(),
  }

  const context = {
    scene, camera, physics, sound,
    world: {
      init: vi.fn(), loadInitialChunks: vi.fn(), setTimeOfDay: vi.fn(), setQuality: vi.fn(), update: vi.fn(), dispose: vi.fn(),
      getDestructibleSpecs: () => specs, getLandmarks: () => landmarks, getColliderMeshes: () => [], getPropCatalog: () => catalog,
    },
    avatar: {
      init: vi.fn(), setQuality: vi.fn(), setLocalPreset: vi.fn(), loadCustomVrm: vi.fn(), setLocalMorphProp: vi.fn(),
      getRemoteHitTargets: () => roots, updateLocal: vi.fn(), syncRemotePlayers: vi.fn(), removeRemotePlayer: vi.fn(),
      getCameraMode: () => mode, setCameraMode: (value: CameraMode) => { mode = value }, dispose: vi.fn(),
    },
    network: {
      init: vi.fn(), setProfile: vi.fn(), createRoom: vi.fn(), joinRoom: vi.fn(), leaveRoom: vi.fn(), update: vi.fn(), dispose: vi.fn(),
      sendChat: vi.fn(), sendPose: vi.fn(), sendAction: vi.fn(), broadcastDemolition: vi.fn(), publishState: vi.fn(),
      getSession: () => session, getRemotePlayers: () => players,
    },
  } satisfies GameplayContext
  const game = createGameplaySystem(bus)
  const actions: RoomAction[] = []
  const states: GameplayState[] = []
  const explosions: DemolitionEvent[] = []
  const controls: boolean[] = []
  const toasts: string[] = []
  bus.on('gameplay:state', state => states.push(state))
  bus.on('gameplay:demolition', effect => explosions.push(effect))
  bus.on('controls:enabled', enabled => controls.push(enabled))
  bus.on('ui:toast', ({ text }) => toasts.push(text))
  await game.init(context)
  bus.on('room:action', action => {
    actions.push(action)
    if (!session.isHost) context.network.sendAction(action)
    else if (action.type === 'set-mode') game.setMode(action.mode)
    else if (action.type !== 'set-time') game.handleAction(action, session.localId)
  })
  bus.on('avatar:morph', id => context.avatar.setLocalMorphProp(id))
  bus.on('ui:settings', settings => { if (settings.cameraMode) context.avatar.setCameraMode(settings.cameraMode) })
  const act = (action: RoomAction) => bus.emit('room:action', action)
  const advance = (seconds: number, local = pose()) => game.update(seconds, local)
  return { game, bus, boxes, roots, session, scene, camera, context, sound, physics, act, advance, actions, states, controls, toasts, explosions }
}
