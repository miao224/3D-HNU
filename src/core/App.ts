import { createSoundEngine } from '../audio'
import { createAvatarSystem } from '../avatar'
import { createControls } from '../controls'
import { Engine } from './Engine'
import { EventBus } from './EventBus'
import { createGameplaySystem } from '../gameplay'
import { createNetworkManager } from '../network'
import { createPhysicsWorld } from '../physics'
import { createUI } from '../ui'
import { createWorldSystem } from '../world'
import type { AvatarPoseState, EmoteId, PlayerProfile } from '../types/avatar'
import type { RoomAction } from '../types/network'
import type { UISettings } from '../types/ui'
import type { LandmarkInfo, TimeOfDay } from '../types/world'

/** The single composition root. Feature modules communicate through contracts and this bus. */
export async function bootstrap(canvas: HTMLCanvasElement, root: HTMLElement): Promise<void> {
  const bus = new EventBus()
  const engine = new Engine(canvas, bus)
  const { scene, camera, renderer } = engine
  const world = createWorldSystem(bus)
  const physics = createPhysicsWorld(bus)
  const avatar = createAvatarSystem(bus)
  const controls = createControls(bus)
  const gameplay = createGameplaySystem(bus)
  const sound = createSoundEngine(bus)
  const network = createNetworkManager(bus)
  const ui = createUI(bus)
  const listeners = new AbortController()
  const profile: PlayerProfile = { peerId: 'local', nickname: '湖大学子', presetId: 'hnu-sakura' }
  const settings: UISettings = {
    quality: engine.quality, timeOfDay: 'noon', cameraMode: 'third-person', muted: false, volume: 0.7,
  }
  let emote: EmoteId = 'none'
  let morphedPropId: string | null = null

  function dispose() {
    if (listeners.signal.aborted) return
    listeners.abort()
    engine.stop()
    bus.clear()
    for (const system of [ui, controls, gameplay, network, sound, avatar, physics, world, engine]) {
      system.dispose()
    }
  }
  import.meta.hot?.dispose(dispose)

  function run(source: string, task: Promise<unknown>) {
    void task.catch((error: unknown) => {
      bus.emit('app:error', { source, message: error instanceof Error ? error.message : String(error) })
    })
  }

  const unlock = () => run('audio', sound.unlock())
  for (const name of ['pointerdown', 'keydown']) {
    window.addEventListener(name, unlock, { once: true, signal: listeners.signal })
  }

  try {
    ui.mount(root, {
      profile: { ...profile }, settings: { ...settings }, weapon: 'c4',
      session: network.getSession(), gameplay: gameplay.getState(), landmarks: [], propCatalog: [],
    })
    await Promise.all([physics.init(), network.init(profile), world.init(scene, renderer), avatar.init(scene, camera)])
    if (listeners.signal.aborted) return
    world.setQuality(settings.quality)
    world.setTimeOfDay(settings.timeOfDay)
    await world.loadInitialChunks((fraction, label) => bus.emit('app:progress', { fraction, label }))
    if (listeners.signal.aborted) return
    for (const mesh of world.getColliderMeshes()) physics.registerStaticTrimesh(mesh.name, mesh)
    controls.init(canvas, camera, physics)
    controls.setEnabled(true)
    controls.setCameraMode(settings.cameraMode)
    avatar.setCameraMode(settings.cameraMode)
    sound.setVolume(settings.volume)
    await avatar.setLocalPreset(profile.presetId)
    if (listeners.signal.aborted) return
    await gameplay.init({ scene, camera, world, physics, avatar, sound, network })
    if (listeners.signal.aborted) return
  } catch (error) {
    if (listeners.signal.aborted) return
    dispose()
    throw error
  }

  function teleport({ position, lookAt }: LandmarkInfo) {
    physics.teleportPlayer(position)
    controls.setLook(Math.atan2(position[0] - lookAt[0], position[2] - lookAt[2]), 0)
    bus.emit('physics:teleported', position)
  }

  function updateProfile(patch: Partial<PlayerProfile>) {
    Object.assign(profile, patch)
    network.setProfile({ ...profile })
    bus.emit('avatar:profile', { ...profile })
  }

  function publishState() {
    const session = network.getSession()
    if (session.isHost && session.status === 'connected') {
      network.publishState(gameplay.getState(), settings.timeOfDay)
    }
  }

  function setTime(time: TimeOfDay) {
    settings.timeOfDay = time
    world.setTimeOfDay(time)
    bus.emit('world:time', time)
    bus.emit('ui:settings-changed', { ...settings })
  }

  function applyAction(action: RoomAction, actorId: string) {
    if (!network.getSession().isHost) return
    if (action.type === 'set-mode') gameplay.setMode(action.mode)
    else if (action.type === 'set-time') {
      setTime(action.timeOfDay)
      publishState()
    } else gameplay.handleAction(action, actorId)
  }

  bus.on('room:action', action => {
    const { isHost, localId } = network.getSession()
    if (isHost) applyAction(action, localId)
    else network.sendAction(action)
  })
  bus.on('room:create', () => run('network', network.createRoom()))
  bus.on('room:join', code => run('network', network.joinRoom(code)))
  bus.on('room:leave', () => run('network', network.leaveRoom()))
  bus.on('chat:send', text => network.sendChat(text))
  bus.on('network:session', session => {
    if (session.localId !== profile.peerId) updateProfile({ peerId: session.localId })
    publishState()
  })
  bus.on('network:action', ({ action, actorId }) => applyAction(action, actorId))
  bus.on('network:snapshot', snapshot => {
    setTime(snapshot.timeOfDay)
    gameplay.applySnapshot(snapshot)
  })
  bus.on('network:demolition', event => gameplay.applyDemolitionEvent(event))
  bus.on('network:peer-left', id => avatar.removeRemotePlayer(id))
  bus.on('gameplay:state', publishState)
  bus.on('gameplay:demolition', event => {
    const session = network.getSession()
    if (session.isHost && session.status === 'connected') network.broadcastDemolition(event)
  })
  bus.on('audio:play', ({ id, position }) => sound.play(id, position))
  bus.on('world:collider-added', ({ id, mesh }) => physics.registerStaticTrimesh(id, mesh))
  bus.on('world:collider-removed', id => physics.removeStaticBody(id))
  bus.on('world:teleport', id => {
    const destination = world.getLandmarks().find(item => item.id === id)
    if (destination) teleport(destination)
  })
  bus.on('controls:enabled', enabled => controls.setEnabled(enabled))
  bus.on('controls:toggle-camera', () => {
    bus.emit('ui:settings', { cameraMode: settings.cameraMode === 'first-person' ? 'third-person' : 'first-person' })
  })
  bus.on('ui:settings', patch => {
    if (patch.quality) {
      settings.quality = patch.quality
      engine.setQuality(patch.quality)
      world.setQuality(patch.quality)
    }
    if (patch.cameraMode) {
      settings.cameraMode = patch.cameraMode
      controls.setCameraMode(patch.cameraMode)
      avatar.setCameraMode(patch.cameraMode)
      bus.emit('avatar:camera', patch.cameraMode)
    }
    if (patch.volume !== undefined) {
      settings.volume = Math.max(0, Math.min(1, patch.volume))
      sound.setVolume(settings.volume)
    }
    if (patch.muted !== undefined) {
      settings.muted = patch.muted
      sound.setMuted(settings.muted)
    }
    if (patch.quality || patch.cameraMode || patch.volume !== undefined || patch.muted !== undefined) {
      bus.emit('ui:settings-changed', { ...settings })
    }
    if (patch.timeOfDay) bus.emit('room:action', { type: 'set-time', timeOfDay: patch.timeOfDay })
  })
  bus.on('ui:nickname', nickname => updateProfile({ nickname }))
  bus.on('avatar:select', presetId => run('avatar', avatar.setLocalPreset(presetId).then(() => {
    updateProfile({ presetId, customVrmName: undefined })
  })))
  bus.on('avatar:load-vrm', file => run('avatar', avatar.loadCustomVrm(file).then(() => {
    updateProfile({ customVrmName: typeof file === 'string' ? '自定义 VRM' : file.name })
  })))
  bus.on('avatar:emote', id => { emote = id })
  bus.on('avatar:morph', id => {
    morphedPropId = id
    avatar.setLocalMorphProp(id)
  })

  const landmarks = world.getLandmarks()
  bus.emit('world:ready', { landmarks, propCatalog: world.getPropCatalog() })
  const spawn = landmarks.find(item => item.id === 'dongfanghong_square') ?? landmarks[0]
  if (spawn) teleport(spawn)
  bus.emit('app:ready')

  engine.start(dt => {
    network.update(dt)
    const input = controls.sample(dt)
    const player = physics.stepPlayer(input, dt)
    const pose: AvatarPoseState = {
      position: player.position, grounded: player.grounded, yaw: input.yaw, pitch: input.pitch,
      speed: Math.hypot(player.velocity[0], player.velocity[2]), emote, morphedPropId,
    }
    bus.emit('physics:player', player)
    controls.updateCamera(pose, dt)
    avatar.updateLocal(pose, dt)
    avatar.syncRemotePlayers(network.getRemotePlayers(), dt)
    gameplay.update(dt, pose)
    physics.step(dt, gameplay.getDebrisMeshes())
    world.update(dt)
    sound.updateListener(camera)
    network.sendPose(pose, gameplay.getRole(network.getSession().localId))
  })
}
