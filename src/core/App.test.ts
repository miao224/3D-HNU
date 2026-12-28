import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IEventBus } from '../types/events'
import type { GameplayAction, GameplayContext, GameplayState } from '../types/gameplay'
import type { HideSeekArenaSpec, IWorldSystem, LandmarkInfo, MinimapConfig, SolidBox } from '../types/world'
import { localFacing } from '../network/LocalFacing'
import { bootstrap, landmarkHeading } from './App'
import { arenaAllowsLandmark } from './Placement'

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

const floors = testLandmarks.map(({ id, position: [x, y, z] }): SolidBox => ({
  id: 'campus/core/' + id, position: [x, y - .53, z], halfExtents: [5, .5, 5], tag: 'stone',
}))
let overrides: Partial<IWorldSystem> = {}
const streaming = vi.fn()
const getPolicy = vi.fn(() => ({ allowed: true, cooldownRemainingSec: 0, cooldownTotalSec: 0 }))
const consume = vi.fn()
const showPolicy = vi.fn()
const showBuffs = vi.fn()
const getBuffs = vi.fn<() => { id: string; label: string; remainingSec: number }[]>(() => [])
const runLoop = vi.fn<(frame: (dt: number) => void) => void>()
const initControls = vi.fn()
const sensitivities = vi.fn()
const settingsChanged = vi.fn()
function start() {
  vi.stubGlobal('window', { performance, addEventListener: vi.fn(), matchMedia: () => ({ matches: false }) })
  return bootstrap({} as HTMLCanvasElement, {} as HTMLElement)
}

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
    prewarmScene = vi.fn(async () => {})
    start = runLoop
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
    getExtraSolidColliders: () => floors,
    getMinimapConfig: () => testMinimap,
    getHideSeekArenas: () => testArenas,
    setTreeVisible: captured.worldSetTreeVisible,
    restoreAllTreesVisual: captured.worldRestoreAllTreesVisual,
    setPlayerPositionForStreaming: streaming,
    update: vi.fn(),
    dispose: vi.fn(),
    ...overrides,
  }),
}))

vi.mock('../controls', () => ({
  createControls: () => ({
    init: initControls,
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
      getTeleportPolicy: getPolicy,
      consumeTeleportCooldown: consume,
      getActiveBuffs: getBuffs,
      getMovementModifiers: () => ({ speedMultiplier: 1, jumpMultiplier: 1 }),
    getDebrisMeshes: () => [],
    stepBike: () => undefined,
    modifyMovement: (input: unknown) => input,
    remotePlayers: () => [],
    update: vi.fn(),
    dispose: vi.fn(),
  }),
}))

const playZakouShout = vi.fn()
vi.mock('../audio', () => ({
  createSoundEngine: () => ({
    playZakouShout,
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
    bus.on('controls:sensitivity', sensitivities)
    bus.on('ui:settings-changed', settingsChanged)
    bus.on('world:ready', payload => uiWorldReadyEvents.push(payload))
    bus.on('physics:teleported', () => uiTeleportYawSnapshots.push(localFacing(bus).yaw))
    bus.on('physics:player', () => uiPlayerYawSnapshots.push(localFacing(bus).yaw))
    return {
      mount: uiMount,
        setTeleportPolicy: showPolicy,
        setActiveBuffs: showBuffs,
      dispose: vi.fn(),
    }
  },
}))

afterEach(() => {
  captured.gameplayInit.mock.calls[0]?.[0].physics.dispose()
  overrides = {}
  getPolicy.mockReset()
  getBuffs.mockReset()
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  uiWorldReadyEvents.length = 0
  uiTeleportYawSnapshots.length = 0
  uiPlayerYawSnapshots.length = 0
})

describe('live look sensitivity preferences', () => {
  const key = '3dhnu_look_sensitivity_v1'

  it.each([
    [null, 1], ['', 1], ['   ', 1], ['1.25x', 1], ['NaN', 1], ['Infinity', 1], ['-Infinity', 1],
    ['0', .2], ['-.1', .2], [' 1.273 ', 1.25], ['2.975', 3], ['99', 3],
  ] as const)('normalizes saved %j before mounting and publishes %s× after controls initialize', async (saved, value) => {
    const getItem = vi.fn(() => saved)
    vi.stubGlobal('localStorage', { getItem })
    await start()
    expect(getItem).toHaveBeenCalledWith(key)
    expect(uiMount.mock.calls[0][1].settings.lookSensitivity).toBe(value)
    expect(sensitivities).toHaveBeenCalledExactlyOnceWith({ value })
    expect(initControls.mock.invocationCallOrder[0]).toBeLessThan(sensitivities.mock.invocationCallOrder[0])
    expect(sensitivities.mock.invocationCallOrder[0]).toBeLessThan(settingsChanged.mock.invocationCallOrder[0])
    expect(settingsChanged).toHaveBeenCalledWith(expect.objectContaining({ lookSensitivity: value }))
  })

  it('writes the applied value immediately and keeps it across camera, quality and audio changes', async () => {
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => '1.35', setItem })
    await start()
    const bus = captured.bus!
    bus.emit('ui:settings', { lookSensitivity: 2.237 })
    expect(setItem).toHaveBeenCalledExactlyOnceWith(key, '2.25')
    expect(sensitivities).toHaveBeenLastCalledWith({ value: 2.25 })
    bus.emit('ui:settings', { lookSensitivity: 2.24, cameraMode: 'first-person', quality: 'low' })
    bus.emit('audio:bgm-volume', .8)
    expect(settingsChanged).toHaveBeenLastCalledWith(expect.objectContaining({
      lookSensitivity: 2.25, quality: 'low', bgmVolume: .8, cameraMode: 'first-person',
    }))
    expect(sensitivities).toHaveBeenCalledTimes(2)
    expect(setItem).toHaveBeenCalledOnce()
    bus.emit('ui:settings', { lookSensitivity: NaN })
    expect(setItem).toHaveBeenLastCalledWith(key, '1')
    expect(sensitivities).toHaveBeenLastCalledWith({ value: 1 })
  })

  it('keeps input and UI usable when storage reads and writes are denied', async () => {
    const denied = vi.fn(() => { throw new Error('Storage unavailable') })
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied })
    await start()
    expect(sensitivities).toHaveBeenCalledExactlyOnceWith({ value: 1 })
    captured.bus!.emit('ui:settings', { lookSensitivity: 5 })
    expect(denied).toHaveBeenCalledTimes(2)
    expect(sensitivities).toHaveBeenLastCalledWith({ value: 3 })
    expect(settingsChanged).toHaveBeenLastCalledWith(expect.objectContaining({ lookSensitivity: 3 }))
  })
})

describe('App V3 world:ready wiring & instant teleport heading sync', () => {
  it('forwards minimap and hideSeekArenas in world:ready and syncs yaw immediately on spawn & teleport', async () => {
    await start()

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

describe('App streamed arrivals, zones and local recovery', () => {
  it('starts at the plaza only after both readiness and registration, while three other chunks still stream', async () => {
    let ready = false, release!: () => void
    const loading = new Promise<void>(resolve => { release = resolve })
    const decoded = vi.fn(() => ready)
    overrides = {
      getChunkColliderReady: decoded, loadInitialChunks: () => loading,
      getExtraSolidColliders: () => [],
    }
    const boot = start()
    await vi.waitFor(() => expect(decoded).toHaveBeenCalled())
    expect(captured.gameplayInit).not.toHaveBeenCalled()
    ready = true
    decoded.mockClear()
    await vi.waitFor(() => expect(decoded).toHaveBeenCalled())
    expect(uiWorldReadyEvents).toHaveLength(0)
    expect(captured.networkSendPose).not.toHaveBeenCalled()
    captured.bus!.emit('world:solid-added', floors[0])
    await boot
    expect(captured.networkSendPose).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ position: testLandmarks[0].position, grounded: true }), 'spectator')
    const physics = captured.gameplayInit.mock.calls[0][0].physics
    expect(physics.raycast([-185, 4, -70], [0, -1, 0], 5)).toBeNull()
    captured.bus!.emit('world:solid-added', floors[1])
    release()
    await loading
    expect(physics.raycast([-185, 4, -70], [0, -1, 0], 5)?.entityId).toBe(floors[1].id)
    expect(uiWorldReadyEvents).toHaveLength(1)
  })

  it('keeps the old camera, position and facing until an asynchronous landing, then publishes once', async () => {
    let ready = false
    overrides = { getChunkColliderReady: x => x > 0 || ready }
    await start()
    const bus = captured.bus!
    bus.emit('controls:enabled', true)
    const frame = runLoop.mock.calls[0][0]
    bus.emit('world:teleport', 'yuelu_gate')
    expect(streaming).toHaveBeenLastCalledWith(testLandmarks[1].position)
    expect(captured.controlsSetLook).toHaveBeenCalledTimes(1)
    expect(captured.networkSendPose).toHaveBeenCalledTimes(1)
    frame(.2)
    expect(captured.networkSendPose.mock.calls.at(-1)?.[0]).toMatchObject({ position: testLandmarks[0].position })
    expect(uiTeleportYawSnapshots).toHaveLength(1)
    ready = true
    frame(.2)
    const gate = testLandmarks[1]
    const heading = landmarkHeading(gate.position, gate.lookAt)
    expect(captured.networkSendPose).toHaveBeenCalledTimes(3)
    expect(captured.networkSendPose.mock.calls.at(-1)?.[0]).toMatchObject({ position: gate.position, ...heading })
    expect(uiTeleportYawSnapshots).toHaveLength(2)
    expect(uiTeleportYawSnapshots[1]).toBe(heading.yaw)
    expect(streaming).toHaveBeenLastCalledWith(gate.position)
  })

  it('charges only verified manual arrivals and rechecks live policy after streaming', async () => {
    let ready = false
    overrides = { getChunkColliderReady: x => x > 0 || ready }
    await start()
    const bus = captured.bus!
    bus.emit('controls:enabled', true)
    const frame = runLoop.mock.calls[0][0]
    bus.emit('world:teleport', 'yuelu_gate')
    expect(consume).not.toHaveBeenCalled()
    const blocked = { allowed: false, cooldownRemainingSec: 18, cooldownTotalSec: 18 }
    getPolicy.mockReturnValue(blocked)
    getBuffs.mockReturnValue([{ id: 'shield', label: '护盾汽水', remainingSec: 12 }])
    ready = true
    frame(.1)
    expect(consume).not.toHaveBeenCalled()
    expect(showPolicy).toHaveBeenLastCalledWith(blocked)
    expect(showBuffs).toHaveBeenLastCalledWith(getBuffs())
    bus.emit('world:teleport', 'yuelu_gate')
    expect(uiTeleportYawSnapshots).toHaveLength(1)
    getPolicy.mockReturnValue({ ...blocked, allowed: true, cooldownRemainingSec: 0 })
    bus.emit('world:teleport', 'yuelu_gate')
    expect(consume).toHaveBeenCalledExactlyOnceWith(testLandmarks[1].position)
    bus.emit('physics:teleported', testLandmarks[0].position)
    expect(consume).toHaveBeenCalledTimes(1)
  })

  it('updates the UI zone and streaming position without broadcasting a rescue or synthesizing travel', async () => {
    await start()
    const bus = captured.bus!, state = uiMount.mock.calls[0][1]
    const zone = { buildingId: 'library', buildingName: '图书馆', floor: 3, roomLabel: '阅览室' }
    expect(state.interiorZone).toBeNull()
    bus.emit('world:interior-zone', zone)
    expect(state.interiorZone).toEqual(zone)
    bus.emit('world:interior-zone', null)
    expect(state.interiorZone).toBeNull()
    bus.emit('physics:void-rescue', { from: [82, -12, 0], to: [42, .03, 0], reason: 'void' })
    expect(streaming).toHaveBeenLastCalledWith([42, .03, 0])
    const { network } = captured.gameplayInit.mock.calls[0][0]
    expect(network.sendAction).not.toHaveBeenCalled()
    expect(network.publishState).not.toHaveBeenCalled()
    expect(network.broadcastDemolition).not.toHaveBeenCalled()
    expect(captured.networkSendPose).toHaveBeenCalledTimes(1)
    expect(uiTeleportYawSnapshots).toHaveLength(1)
  })

  it('blocks out-of-arena seeker pins even on a stale allowlist or during an in-flight transfer', async () => {
    let ready = false
    overrides = { getChunkColliderReady: x => x > 0 || ready }
    await start()
    const bus = captured.bus!, warning = vi.fn()
    bus.on('ui:toast', warning)
    const seek: GameplayState = {
      ...defaultGameplayState, mode: 'hide-and-seek',
      hideSeek: { ...defaultGameplayState.hideSeek, phase: 'seeking', seekerIds: ['local'] },
    }
    bus.emit('world:teleport', 'yuelu_gate')
    bus.emit('gameplay:state', seek)
    ready = true
    bus.emit('controls:enabled', true)
    runLoop.mock.calls[0][0](.1)
    expect(uiTeleportYawSnapshots).toHaveLength(1)
    bus.emit('world:teleport', 'yuelu_gate')
    expect(warning).toHaveBeenLastCalledWith(expect.objectContaining({ level: 'warning', text: expect.stringContaining('活动圈') }))
    expect(captured.controlsSetLook).toHaveBeenCalledTimes(1)
    bus.emit('world:teleport', 'dongfanghong_square')
    expect(uiTeleportYawSnapshots).toHaveLength(2)
    const arena = testArenas[0], square = testLandmarks[0]
    expect(arenaAllowsLandmark(arena, square, [224, 0, 55])).toBe(true)
    expect(arenaAllowsLandmark(arena, square, [224.01, 0, 55])).toBe(false)
    expect(arenaAllowsLandmark(arena, { ...square, id: 'new-pin' })).toBe(true)
    bus.emit('gameplay:state', { ...seek, hideSeek: { ...seek.hideSeek, arenaId: 'full-campus' } })
    bus.emit('world:teleport', 'yuelu_gate')
    expect(uiTeleportYawSnapshots).toHaveLength(3)
  })
})

it('shares a 3.5s cooldown between automatic and manual raccoon calls and blocks both at the statue', async () => {
  vi.useFakeTimers({toFake:['Date']})
  await start()
  const bus = captured.bus!
  const calls = vi.fn()
  bus.on('zakou:shout',calls)
  bus.emit('controls:enabled',true)
  bus.emit('avatar:emote','zakou')
  expect(calls).not.toHaveBeenCalled()
  bus.emit('avatar:select','raccoon')
  await Promise.resolve()
  bus.emit('avatar:emote','zakou')
  expect(calls).toHaveBeenCalledOnce()
  const frame = runLoop.mock.calls[0][0]
  frame(.02)
  expect(captured.networkSendPose.mock.calls.at(-1)?.[0]).toMatchObject({speechBubble:{text:'「杂口！！！」'}})
  const chance = vi.spyOn(Math,'random').mockReturnValue(.1)
  vi.setSystemTime(Date.now()+3499)
  bus.emit('zakou:auto')
  expect(calls).toHaveBeenCalledOnce()
  vi.setSystemTime(Date.now()+1)
  bus.emit('zakou:auto')
  frame(.02)
  expect(captured.networkSendPose.mock.calls.at(-1)?.[0]).toMatchObject({speechBubble:{text:'「杂口！」'}})
  vi.setSystemTime(Date.now()+3600)
  const toast = vi.fn()
  bus.on('ui:toast', toast)
  bus.emit('physics:player',{position:[5,50,5],grounded:false,velocity:[0,0,0]})
  bus.emit('avatar:emote','zakou')
  bus.emit('zakou:auto')
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('请保持庄重') }))
  expect(playZakouShout).toHaveBeenCalledTimes(2)
  chance.mockRestore()
  expect(calls).toHaveBeenCalledTimes(2)
})

it('spatializes each nearby remote raccoon bubble once and skips distant and protected sources', async () => {
  await start()
  const bus = captured.bus!
  bus.emit('controls:enabled', true)
  const send = (x: number) => bus.emit('network:players', [{
    peerId: 'peer', nickname: 'visitor', presetId: 'raccoon', updatedAt: Date.now(),
    pose: { position: [x, 0, 0], grounded: true, yaw: 0, pitch: 0, speed: 0, emote: 'zakou', morphedPropId: null,
      speechBubble: { id: 'zakou-' + x, text: '「杂口！」', channel: 'all', expiresAt: Date.now() + 3500 } },
  }])
  send(25)
  send(25)
  send(16)
  send(100)
  expect(playZakouShout).toHaveBeenCalledExactlyOnceWith([25, 0, 0])
})
