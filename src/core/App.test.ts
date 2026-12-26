import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IEventBus } from '../types/events'
import type { GameplayAction, GameplayContext, GameplayState } from '../types/gameplay'
import type { HideSeekArenaSpec, LandmarkInfo, MinimapConfig, Vec3 } from '../types/world'
import { localFacing } from '../network/LocalFacing'
import { landmarkHeading } from './App'

const testMinimap: MinimapConfig = {
  url: 'assets/campus/minimap.webp',
  bounds: { minX: -420, maxX: 1010, minZ: -470, maxZ: 440 },
  northUp: true,
}

const testArenas: HideSeekArenaSpec[] = [
  {
    id: 'core-academic',
    name: '核心教学广场圈',
    subtitle: '东方红广场 · 图书馆 · 复临舍',
    center: [95, 0, 55],
    radius: 135,
    spawnPosition: [20.5, 0.024, -0.5],
    landmarkIds: ['dongfanghong_square', 'yuelu_gate'],
  },
]

const testLandmarks: LandmarkInfo[] = [
  {
    id: 'dongfanghong_square',
    name: '东方红广场',
    subtitle: '中轴广场',
    position: [20.5, 0.024, -0.5],
    lookAt: [0, 2, 0],
    chunkId: 'core_plaza',
  },
  {
    id: 'yuelu_gate',
    name: '岳麓书院外坪',
    subtitle: '千年学府',
    position: [-185, 3.5, -70],
    lookAt: [-195, 4, -85],
    chunkId: 'yuelu_academy',
  },
]

const captured: {
  bus?: IEventBus
  controlsSetLook: ReturnType<typeof vi.fn<(yaw: number, pitch: number) => void>>
  controlsUpdateCamera: ReturnType<typeof vi.fn<(pose: unknown, dt: number) => void>>
  gameplayInit: ReturnType<typeof vi.fn<(context: GameplayContext) => Promise<void>>>
  gameplayHandleAction: ReturnType<typeof vi.fn<(action: GameplayAction, actorId: string) => void>>
  worldSetTreeVisible: ReturnType<typeof vi.fn<(treeId: string, visible: boolean) => void>>
  worldRestoreAllTreesVisual: ReturnType<typeof vi.fn<() => void>>
  networkSendPose: ReturnType<typeof vi.fn<(pose: { yaw: number }, role?: string) => void>>
} = {
  controlsSetLook: vi.fn<(yaw: number, pitch: number) => void>(),
  controlsUpdateCamera: vi.fn<(pose: unknown, dt: number) => void>(),
  gameplayInit: vi.fn<(context: GameplayContext) => Promise<void>>(async () => {}),
  gameplayHandleAction: vi.fn<(action: GameplayAction, actorId: string) => void>(),
  worldSetTreeVisible: vi.fn<(treeId: string, visible: boolean) => void>(),
  worldRestoreAllTreesVisual: vi.fn<() => void>(),
  networkSendPose: vi.fn<(pose: { yaw: number }, role?: string) => void>(),
}

vi.mock('./Engine', () => ({
  Engine: class MockEngine {
    scene = {} as unknown
    camera = { aspect: 16 / 9 } as unknown
    renderer = {} as unknown
    quality = 'medium' as const
    constructor(_canvas: HTMLCanvasElement, bus: IEventBus) {
      captured.bus = bus
    }
    setQuality = vi.fn()
    start = vi.fn()
    stop = vi.fn()
    dispose = vi.fn()
  },
}))

vi.mock('../world', () => ({
  createWorldSystem: () => ({
    init: vi.fn(async () => {}),
    loadInitialChunks: vi.fn(async () => {}),
    setTimeOfDay: vi.fn(),
    setQuality: vi.fn(),
    getLandmarks: () => testLandmarks,
    getDestructibleSpecs: () => [],
    getPropCatalog: () => [],
    getColliderMeshes: () => [],
    getExtraSolidColliders: () => [],
    getMinimapConfig: () => testMinimap,
    getHideSeekArenas: () => testArenas,
    setTreeVisible: captured.worldSetTreeVisible,
    restoreAllTreesVisual: captured.worldRestoreAllTreesVisual,
    setPlayerPositionForStreaming: vi.fn(),
    update: vi.fn(),
    dispose: vi.fn(),
  }),
}))

vi.mock('../physics', () => ({
  createPhysicsWorld: (bus: IEventBus) => ({
    init: vi.fn(async () => {}),
    registerStaticTrimesh: vi.fn(),
    registerStaticBox: vi.fn(),
    registerStaticOrientedBox: vi.fn(),
    removeStaticBody: vi.fn(),
    stepPlayer: vi.fn(() => ({ position: [0, 0, 0] as Vec3, velocity: [0, 0, 0] as Vec3, grounded: true })),
    teleportPlayer: vi.fn((pos: Vec3) => bus.emit('physics:teleported', [...pos])),
    raycast: vi.fn(() => null),
    spawnDebris: vi.fn(),
    clearDebris: vi.fn(),
    step: vi.fn(),
    dispose: vi.fn(),
  }),
}))

vi.mock('../controls', () => ({
  createControls: () => ({
    init: vi.fn(),
    setEnabled: vi.fn(),
    setCameraMode: vi.fn(),
    setLook: captured.controlsSetLook,
    setPointerLockEnabled: vi.fn(),
    sample: vi.fn(() => ({ forward: 0, right: 0, jump: false, sprint: false, yaw: 0, pitch: 0 })),
    updateCamera: captured.controlsUpdateCamera,
    dispose: vi.fn(),
  }),
}))

vi.mock('../avatar', () => ({
  createAvatarSystem: () => ({
    init: vi.fn(async () => {}),
    setQuality: vi.fn(),
    setLocalPreset: vi.fn(async () => {}),
    loadCustomVrm: vi.fn(async () => {}),
    setCameraMode: vi.fn(),
    getCameraMode: () => 'third-person',
    setLocalMorphProp: vi.fn(),
    updateLocal: vi.fn(),
    syncRemotePlayers: vi.fn(),
    removeRemotePlayer: vi.fn(),
    getRemoteHitTargets: () => [],
    dispose: vi.fn(),
  }),
}))

const defaultGameplayState: GameplayState = {
  mode: 'free-roam',
  demolitionDamage: {},
  hideSeek: { phase: 'lobby', timeLeft: 90, seekerIds: [], caughtIds: [], scores: {}, soloBotsCount: 0, arenaId: 'core-academic' },
}

vi.mock('../gameplay', () => ({
  createGameplaySystem: () => ({
    init: captured.gameplayInit,
    setMode: vi.fn(),
    handleAction: captured.gameplayHandleAction,
    applyDemolitionEvent: vi.fn(),
    applySnapshot: vi.fn(),
    getState: () => defaultGameplayState,
    getRole: () => 'spectator',
    getDebrisMeshes: () => [],
    update: vi.fn(),
    dispose: vi.fn(),
  }),
}))

vi.mock('../audio', () => ({
  createSoundEngine: () => ({
    unlock: vi.fn(async () => {}),
    setMuted: vi.fn(),
    setVolume: vi.fn(),
    setBgmVolume: vi.fn(),
    setSfxVolume: vi.fn(),
    setBgmZone: vi.fn(),
    play: vi.fn(),
    updateListener: vi.fn(),
    dispose: vi.fn(),
  }),
}))

vi.mock('../network', () => ({
  createNetworkManager: (bus: IEventBus) => ({
    init: vi.fn(async () => {}),
    getSession: () => ({ status: 'offline' as const, roomCode: null, localId: 'local', hostId: 'local', isHost: true, peerIds: [] }),
    setProfile: vi.fn(),
    createRoom: vi.fn(async () => 'HNU001'),
    joinRoom: vi.fn(async () => {}),
    leaveRoom: vi.fn(async () => {}),
    sendPose: vi.fn((pose: { yaw: number }, role?: string) => {
      localFacing(bus).yaw = pose.yaw
      captured.networkSendPose(pose, role)
    }),
    sendChat: vi.fn(),
    sendAction: vi.fn(),
    publishState: vi.fn(),
    broadcastDemolition: vi.fn(),
    getRemotePlayers: () => [],
    update: vi.fn(),
    dispose: vi.fn(),
  }),
}))

const uiMount = vi.fn()
const uiWorldReadyEvents: unknown[] = []
const uiTeleportYawSnapshots: number[] = []
const uiPlayerYawSnapshots: number[] = []

vi.mock('../ui', () => ({
  createUI: (bus: IEventBus) => {
    bus.on('world:ready', payload => uiWorldReadyEvents.push(payload))
    bus.on('physics:teleported', () => uiTeleportYawSnapshots.push(localFacing(bus).yaw))
    bus.on('physics:player', () => uiPlayerYawSnapshots.push(localFacing(bus).yaw))
    return {
      mount: uiMount,
      dispose: vi.fn(),
    }
  },
}))

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  uiWorldReadyEvents.length = 0
  uiTeleportYawSnapshots.length = 0
  uiPlayerYawSnapshots.length = 0
})

describe('App V3 world:ready wiring & instant teleport heading sync', () => {
  it('forwards minimap and hideSeekArenas in world:ready and syncs yaw immediately on spawn & teleport', async () => {
    const win = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      matchMedia: () => ({ matches: false }),
    }
    vi.stubGlobal('window', win)

    const { bootstrap } = await import('./App')
    await bootstrap({} as HTMLCanvasElement, {} as HTMLElement)

    // 1. world:ready forwards minimap and hideSeekArenas
    expect(uiWorldReadyEvents).toHaveLength(1)
    expect(uiWorldReadyEvents[0]).toEqual({
      landmarks: testLandmarks,
      propCatalog: [],
      minimap: testMinimap,
      hideSeekArenas: testArenas,
    })

    // 2. GameplayContext receives world with V3 instanced tree helpers
    const ctx = captured.gameplayInit.mock.calls[0][0] as GameplayContext
    expect(ctx.world.setTreeVisible).toBe(captured.worldSetTreeVisible)
    expect(ctx.world.restoreAllTreesVisual).toBe(captured.worldRestoreAllTreesVisual)

    // 3. Initial spawn on Dongfanghong Square synced yaw BEFORE physics:teleported fired!
    const spawnHeading = landmarkHeading(testLandmarks[0].position, testLandmarks[0].lookAt)
    expect(uiTeleportYawSnapshots[0]).toBeCloseTo(spawnHeading.yaw, 8)
    expect(uiPlayerYawSnapshots[0]).toBeCloseTo(spawnHeading.yaw, 8)
    expect(localFacing(captured.bus!).yaw).toBeCloseTo(spawnHeading.yaw, 8)
    expect(captured.controlsSetLook).toHaveBeenCalledWith(spawnHeading.yaw, spawnHeading.pitch)

    // 4. Explicit world:teleport immediately updates yaw before any render frame runs
    captured.bus!.emit('world:teleport', 'yuelu_gate')
    const gateHeading = landmarkHeading(testLandmarks[1].position, testLandmarks[1].lookAt)
    expect(uiTeleportYawSnapshots[1]).toBeCloseTo(gateHeading.yaw, 8)
    expect(uiPlayerYawSnapshots[1]).toBeCloseTo(gateHeading.yaw, 8)
    expect(localFacing(captured.bus!).yaw).toBeCloseTo(gateHeading.yaw, 8)
    expect(captured.controlsSetLook).toHaveBeenLastCalledWith(gateHeading.yaw, gateHeading.pitch)
    expect(captured.controlsUpdateCamera).toHaveBeenLastCalledWith(
      expect.objectContaining({ position: testLandmarks[1].position, yaw: gateHeading.yaw, pitch: gateHeading.pitch }),
      0,
    )

    // 5. hide-seek set-arena action forwards cleanly to gameplay.handleAction
    const arenaAction: GameplayAction = { type: 'set-arena', arenaId: 'yuelu-hall' }
    captured.bus!.emit('room:action', arenaAction)
    expect(captured.gameplayHandleAction).toHaveBeenCalledWith(arenaAction, 'local')
  })
})
