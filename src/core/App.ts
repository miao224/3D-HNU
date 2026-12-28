import { Vector3 } from 'three'
import { RaccoonMascot, RACCOON_MASCOT_POSITION } from '../gameplay/RaccoonMascot'
import { MECHANICAL_PLAZA } from '../gameplay/WorstClassMode'
import { createSoundEngine } from '../audio'
import { createAvatarSystem } from '../avatar'
import { createControls } from '../controls'
import { normalizeLookSensitivity } from '../controls/LookSensitivity'
import { campusNickname } from './Nickname'
import { sightCheck } from './PlayerVisibility'
import { connectChat } from './Chat'
import { Engine } from './Engine'
import { EventBus } from './EventBus'
import { activeHuntArena, arenaAllowsLandmark, demolitionView, guestArrival } from './Placement'
import { loadPlayableCampus } from './WorldPhysics'
import { createGameplaySystem } from '../gameplay'
import { createNetworkManager } from '../network'
import { cancelPreparation, prepareRelay } from '../network/MqttRelayTransport'
import { localFacing } from '../network/LocalFacing'
import { sanctuaryId } from './Monuments'
import { createPhysicsWorld } from '../physics'
import { createUI } from '../ui'
import { createWorldSystem } from '../world'
import type { AvatarPoseState, EmoteId, LifeState, PlayerProfile } from '../types/avatar'
import type { ControlFrame } from '../types/controls'
import type { GameplayState } from '../types/gameplay'
import type { RoomAction } from '../types/network'
import type { UISettings, UIState } from '../types/ui'
import type { LandmarkInfo, TimeOfDay, Vec3 } from '../types/world'

const LOOK_SENSITIVITY_KEY = '3dhnu_look_sensitivity_v1'

function readLookSensitivity(): number {
  try {
    return normalizeLookSensitivity(localStorage.getItem(LOOK_SENSITIVITY_KEY))
  } catch {
    return 1
  }
}

export function landmarkHeading(position: Vec3, lookAt: Vec3): { yaw: number; pitch: number } {
  const dx = position[0] - lookAt[0]
  const dz = position[2] - lookAt[2]
  return {
    yaw: Math.atan2(dx, dz),
    pitch: Math.atan2(lookAt[1] - position[1] - 1.54, Math.hypot(dx, dz)),
  }
}

/** The single composition root. Feature modules communicate through contracts and this bus. */
export async function bootstrap(canvas: HTMLCanvasElement, root: HTMLElement): Promise<void> {
  const bus = new EventBus()
  const engine = new Engine(canvas, bus)
  const { scene, camera, renderer } = engine
  const world = createWorldSystem(bus)
  const physics = createPhysicsWorld(bus)
  const hasLineOfSight = sightCheck(physics)
  const avatar = createAvatarSystem(bus, hasLineOfSight)
  const controls = createControls(bus)
  const gameplay = createGameplaySystem(bus)
  const sound = createSoundEngine(bus)
  const network = createNetworkManager(bus)
  const ui = createUI(bus, world.getChunkColliderReady?.bind(world))
  const listeners = new AbortController()
  const profile: PlayerProfile = { peerId: 'local', nickname: '湖大学子', presetId: 'hnu-sakura' }
  const settings: UISettings & { lookSensitivity: number } = {
    quality: engine.quality, timeOfDay: 'noon', cameraMode: 'third-person', muted: false, volume: 0.7,
    bgmVolume: .35, sfxVolume: 1, lookSensitivity: readLookSensitivity(),
  }
  let emote: EmoteId = 'none'
  let emoteTime = 0
  let zakouBubble: AvatarPoseState['speechBubble'] = null
  let zakouNext = 0
  let mascot: RaccoonMascot | undefined
  let nearMascot = false
  let wearingHood = false
  let campusEnabled = false
  let wasGrounded = false
  const mascotVisitor = new Vector3()
  let morphedPropId: string | null = null
  let avatarRequest = 0
  let started = false
  let position: Vec3 = [0, 0, 0]
  let joining = false
  let lastMode: GameplayState['mode'] = 'free-roam'
  let lifeState: LifeState = 'alive'
  let spawn: LandmarkInfo | undefined
  let arriving: (ReturnType<typeof landmarkHeading> & { manual: boolean }) | undefined
  let sampling: ControlFrame | undefined
  let arena: ReturnType<typeof activeHuntArena>

  function dispose() {
    if (listeners.signal.aborted) return
    listeners.abort()
    engine.stop()
    mascot?.dispose()
    bus.clear()
    if (typeof window !== 'undefined' && '__HNU_QA__' in window) {
      delete (window as unknown as Record<string, unknown>).__HNU_QA__
    }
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
    const uiState: UIState = {
      hasLineOfSight, profile: { ...profile }, settings: { ...settings }, weapon: 'c4',
      session: network.getSession(), gameplay: gameplay.getState(), landmarks: [], propCatalog: [],
      minimap: null, hideSeekArenas: [], interiorZone: null,
    }
    bus.on('world:interior-zone', status => { uiState.interiorZone = status })
    ui.mount(root, uiState)
    prepareRelay()
    listeners.signal.addEventListener('abort', cancelPreparation)
    bus.on('controls:enabled', enabled => {
      if (enabled) queueMicrotask(() => {
        if (network.getSession().status === 'offline') cancelPreparation()
      })
    })
    await Promise.all([physics.init(), network.init(profile), world.init(scene, renderer), avatar.init(scene, camera)])
    physics.registerStaticBox('protected-monument-plinth', [0, 120, 0], [3.26, 120, 3.26], 'protected')
    if (listeners.signal.aborted) return
    world.setQuality(settings.quality)
    avatar.setQuality(settings.quality)
    world.setTimeOfDay(settings.timeOfDay)
    spawn = await loadPlayableCampus(bus, world, physics, listeners.signal)
    if (!spawn || listeners.signal.aborted) return
    const { x, y, z } = RACCOON_MASCOT_POSITION
    const floor = world.getGroundHeightAt?.(x,z,y+.5)
    if (floor != null && Math.abs(floor-y) < .2) {
      mascot = new RaccoonMascot(floor)
      scene.add(mascot.root)
    }
    controls.init(canvas, camera, physics)
    bus.emit('controls:sensitivity', { value: settings.lookSensitivity })
    bus.emit('ui:settings-changed', { ...settings })
    controls.setEnabled(false)
    controls.setCameraMode(settings.cameraMode)
    avatar.setCameraMode(settings.cameraMode)
    sound.setVolume(settings.volume)
    sound.setBgmVolume?.(settings.bgmVolume!)
    sound.setSfxVolume?.(settings.sfxVolume!)
    sound.setBgmZone?.('quiet-dongfanghong')
    await gameplay.init({ scene, camera, world, physics, avatar, sound, network })
    if (listeners.signal.aborted) return
    await engine.prewarmScene(scene, camera)
    if (listeners.signal.aborted) return
  } catch (error) {
    if (listeners.signal.aborted) return
    dispose()
    throw error
  }

  function guideDemolition(state: GameplayState) {
    const view = demolitionView(physics, position, settings.cameraMode, camera.aspect,
      world.getDestructibleSpecs(), state.demolitionDamage)
    if (view) {
      controls.setLook(view.yaw, view.pitch)
      localFacing(bus).yaw = view.yaw
    }
    bus.emit('ui:toast', {
      level: 'info', durationMs: 2700,
      text: view ? view.name + ' · 主动作发射或放置，副动作引爆 C4' : '前往东方红广场、书院门前、牌坊或校名石寻找绿条目标',
    })
    return view
  }

  let lastPolicy = '', lastBuffs = ''
  function syncGameplayHud(force = false) {
    const policy = gameplay.getTeleportPolicy()
    const buffs = gameplay.getActiveBuffs()
    // The UI interpolates the seconds between changes. Avoid rebuilding the
    // map and restarting all countdown timers on every animation frame.
    const key = [policy.allowed, policy.reason, policy.cooldownTotalSec, Math.ceil(policy.cooldownRemainingSec)].join('/')
    const buffKey = buffs.map(b => b.id + '/' + Math.ceil(b.remainingSec)).join('|')
    if (force || key !== lastPolicy) ui.setTeleportPolicy(policy)
    if (force || buffKey !== lastBuffs) ui.setActiveBuffs(buffs)
    lastPolicy = key
    lastBuffs = buffKey
  }

  function permitsTravel(landmark: LandmarkInfo, at = landmark.position) {
    const policy = gameplay.getTeleportPolicy(at)
    const inside = lifeState === 'ghost' || arenaAllowsLandmark(arena, landmark, at)
    if (inside && policy.allowed) return true
    const text = !inside ? '只能传送到当前躲猫猫活动圈内的可用地标'
      : policy.reason ?? '传送冷却中 · ' + Math.ceil(policy.cooldownRemainingSec) + ' 秒'
    bus.emit('ui:toast', { level: 'warning', text })
    return false
  }

  function teleport(landmark: LandmarkInfo, manual = true) {
    if (manual && !permitsTravel(landmark)) return
    physics.teleportPlayer(landmark.position, feet => {
      // An arena or role can change while another region loads. Recheck the
      // final coordinates before changing either the motor or the map heading.
      if (manual && !permitsTravel(landmark, feet)) return false
      arriving = { ...landmarkHeading(feet, landmark.lookAt), manual }
      controls.setLook(arriving.yaw, arriving.pitch)
      localFacing(bus).yaw = arriving.yaw
      return true
    })
  }

  function onArrival(feet: Vec3) {
    position = feet
    if (!arriving) return
    let { yaw, pitch, manual } = arriving
    arriving = undefined
    if (manual) {
      gameplay.consumeTeleportCooldown(feet)
      syncGameplayHud()
    }
    world.setPlayerPositionForStreaming?.(feet)
    if (lastMode === 'demolition') {
      const view = guideDemolition(gameplay.getState())
      if (view) {
        yaw = view.yaw
        pitch = view.pitch
      }
    }
    localFacing(bus).yaw = yaw
    if (sampling) {
      // Delayed arrival inside stepPlayer. The current frame will publish it.
      sampling.yaw = yaw
      sampling.pitch = pitch
      return
    }
    const pose: AvatarPoseState = {
      position: [...feet], grounded: lifeState !== 'ghost', yaw, pitch,
      speed: 0, emote, morphedPropId, lifeState,
    }
    controls.updateCamera(pose, 0)
    bus.emit('physics:player', { position: [...feet], velocity: [0, 0, 0], grounded: pose.grounded })
    network.sendPose(pose, gameplay.getRole(network.getSession().localId))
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
    if (action.type === 'tree-topple') return gameplay.handleAction(action, actorId)
    if (!network.getSession().isHost) return
    if (action.type === 'set-mode') gameplay.setMode(action.mode)
    else if (action.type === 'set-time') {
      setTime(action.timeOfDay)
      publishState()
    } else gameplay.handleAction(action, actorId)
  }

  bus.on('room:action', action => {
    const { isHost, localId } = network.getSession()
    if (action.type === 'chat-bubble') return network.sendAction(action)
    if (isHost) applyAction(action, localId)
    else network.sendAction(action)
  })
  bus.on('room:create', () => run('network', network.createRoom()))
  bus.on('room:join', code => {
    joining = true
    run('network', network.joinRoom(code))
  })
  bus.on('room:leave', () => run('network', network.leaveRoom()))
  bus.on('room:retry', () => {
    const retry = network.getSession().retry
    if (!retry) return
    joining = !retry.creating
    run('network', network.retryRoom())
  })
  connectChat(bus, network, avatar, sound, () => lifeState)
  bus.on('chat:typing', typing => controls.setChatTyping?.(typing))
  bus.on('avatar:life-state', ({ peerId, state }) => {
    if (peerId !== 'local' && peerId !== profile.peerId) return
    lifeState = state
    if (state !== 'alive') {
      emote = 'none'
      if (morphedPropId) bus.emit('avatar:morph', null)
    }
  })
  bus.on('network:session', session => {
    if (session.isHost || !session.roomCode) joining = false
    if (session.localId !== profile.peerId) updateProfile({ peerId: session.localId })
    publishState()
  })
  bus.on('network:players', players => {
    if (!joining || lastMode === 'worst-class') return
    const { hostId, peerIds } = network.getSession()
    if (!hostId || players.length < peerIds.length || !players.length) return
    joining = false
    const available = guestArrival(physics, position, players)
    if (available) {
      physics.teleportPlayer(available)
      if (lastMode === 'demolition') guideDemolition(gameplay.getState())
    }
  })
  bus.on('network:action', ({ action, actorId }) => applyAction(action, actorId))
  bus.on('network:snapshot', snapshot => {
    if (snapshot.timeOfDay !== settings.timeOfDay) setTime(snapshot.timeOfDay)
    gameplay.applySnapshot(snapshot)
  })
  bus.on('network:demolition', event => gameplay.applyDemolitionEvent(event))
  bus.on('network:peer-left', id => avatar.removeRemotePlayer(id))
  bus.on('physics:player', player => { position = player.position })
  bus.on('physics:teleported', onArrival)
  bus.on('physics:void-rescue', ({ to }) => {
    position = to
    world.setPlayerPositionForStreaming?.(to)
    // The HUD announces recovery. Normal frame poses already carry the move.
  })
  bus.on('gameplay:state', state => {
    arena = activeHuntArena(world, state)
    lifeState = state.localLifeState ?? 'alive'
    const previousMode = lastMode
    lastMode = state.mode
    syncGameplayHud(state.mode !== previousMode)
    if (state.mode !== previousMode && state.mode === 'demolition') guideDemolition(state)
    if (previousMode === 'worst-class' && state.mode !== previousMode) {
      // Leave the physical lectern clear after restoring the campus scene.
      const entrance = landmarks.find(p => p.id === 'mechanical')
      if (entrance && state.mode === 'free-roam') teleport(entrance,false)
      if (campusEnabled && !window.matchMedia('(pointer: coarse)').matches) controls.setPointerLockEnabled?.(true)
    }
    if (state.mode === 'worst-class' && previousMode !== state.mode) {
      const place = world.getLandmarks().find(p => p.id === 'mechanical')
      if (place) teleport({...place, position:MECHANICAL_PLAZA},false)
      joining = false
    }
    publishState()
  })
  bus.on('gameplay:demolition', event => {
    const session = network.getSession()
    if (session.isHost && session.status === 'connected') network.broadcastDemolition(event)
  })
  bus.on('lesson:bell', () => sound.playClassBell?.())
  bus.on('lesson:hit', () => sound.playDeskSlam?.())
  bus.on('audio:play', ({ id, position }) => sound.play(id, position))
  bus.on('world:teleport', id => {
    const destination = landmarks.find(item => item.id === id)
    if (destination) teleport(destination)
  })
  bus.on('controls:enabled', enabled => {
    campusEnabled = enabled
    controls.setEnabled(enabled)
    // Avoid running the simulation and announcing discoveries behind the lobby.
    if (enabled && !started) {
      started = true
      if (!window.matchMedia('(pointer: coarse)').matches) controls.setPointerLockEnabled?.(true)
      engine.start(frame)
    }
  })
  bus.on('controls:toggle-camera', () => {
    bus.emit('ui:settings', { cameraMode: settings.cameraMode === 'first-person' ? 'third-person' : 'first-person' })
  })
  // SoundEngine listens to the same channel events. Persist the two independent
  // gains in UI state so later quality or camera changes cannot reset them.
  function saveGain(key: 'bgmVolume' | 'sfxVolume', value: number) {
    settings[key] = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
    bus.emit('ui:settings-changed', { ...settings })
  }
  bus.on('audio:bgm-volume', value => saveGain('bgmVolume', value))
  bus.on('audio:sfx-volume', value => saveGain('sfxVolume', value))
  bus.on('ui:settings', patch => {
    if (patch.lookSensitivity !== undefined) {
      const value = normalizeLookSensitivity(patch.lookSensitivity)
      if (value !== settings.lookSensitivity) {
        settings.lookSensitivity = value
        try {
          localStorage.setItem(LOOK_SENSITIVITY_KEY, String(value))
        } catch {
          // Private browsing can deny storage. Keep the live setting for this session.
        }
        bus.emit('controls:sensitivity', { value })
      }
    }
    if (patch.bgmVolume !== undefined) saveGain('bgmVolume', patch.bgmVolume)
    if (patch.sfxVolume !== undefined) saveGain('sfxVolume', patch.sfxVolume)
    if (patch.quality) {
      settings.quality = patch.quality
      engine.setQuality(patch.quality)
      world.setQuality(patch.quality)
      avatar.setQuality(patch.quality)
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
    if (patch.quality || patch.cameraMode || patch.volume !== undefined || patch.muted !== undefined ||
        patch.lookSensitivity !== undefined) {
      bus.emit('ui:settings-changed', { ...settings })
    }
    if (patch.timeOfDay) bus.emit('room:action', { type: 'set-time', timeOfDay: patch.timeOfDay })
  })
  bus.on('ui:nickname', nickname => {
    if (!started) updateProfile({ nickname: campusNickname(nickname) })
  })
  bus.on('avatar:select', presetId => {
    const request = ++avatarRequest
    run('avatar', avatar.setLocalPreset(presetId).then(() => {
      if (request === avatarRequest) updateProfile({ presetId, customVrmName: undefined })
    }))
  })
  bus.on('avatar:load-vrm', async file => {
    const request = ++avatarRequest
    const name = typeof file === 'string' ? '自定义 VRM' : file.name
    try {
      await avatar.loadCustomVrm(file)
      if (request !== avatarRequest || listeners.signal.aborted) return
      updateProfile({ customVrmName: name, presetId: 'hnu-sakura' })
      bus.emit('ui:toast', { level: 'success', text: '角色已导入 · ' + name + '（仅本机可见）' })
    } catch {
      if (request === avatarRequest) {
        bus.emit('app:error', { source: 'avatar', message: 'VRM 角色导入失败，请检查文件是否完整。已保留原角色。' })
      }
    }
  })
  function shout(auto: boolean) {
    const now = Date.now()
    if ((!campusEnabled && lastMode !== 'worst-class') || now < zakouNext || lifeState !== 'alive' || profile.presetId !== 'raccoon'
      || sanctuaryId(position) === 'dongfanghong_mao_statue' || (auto && Math.random() >= .45)) return
    zakouNext = now + 3500
    zakouBubble = {id:'zakou-'+now,text:auto ? '「杂口！」' : '「杂口！！！」',channel:'all',expiresAt:zakouNext}
    sound.playZakouShout?.(position)
    bus.emit('zakou:shout')
  }
  bus.on('zakou:auto', () => shout(true))
  bus.on('controls:interact', () => {
    if (campusEnabled && nearMascot && mascot?.canInteract(mascotVisitor.set(...position)))
      mascot.interact(profile.presetId,wearingHood,sound)
  })
  bus.on('avatar:emote', id => {
    if (lifeState !== 'alive') return
    if (sanctuaryId(position) === 'dongfanghong_mao_statue') {
      emote = 'none'
      bus.emit('ui:toast', { level: 'info', text: '毛主席雕像瞻仰区域请保持庄重，暂不支持娱乐动作或道具变身', durationMs: 2200 })
      return
    }
    if (id === 'zakou' && profile.presetId !== 'raccoon') return
    emote = emote === id ? 'none' : id
    if (id === 'zakou') shout(false)
    emoteTime = 0
  })
  bus.on('avatar:morph', id => {
    if (id && lifeState !== 'alive') return
    if (id && sanctuaryId(position) === 'dongfanghong_mao_statue') {
      morphedPropId = null
      avatar.setLocalMorphProp(null)
      bus.emit('ui:toast', { level: 'info', text: '毛主席雕像瞻仰区域请保持庄重，暂不支持娱乐动作或道具变身', durationMs: 2200 })
      return
    }
    morphedPropId = id
    avatar.setLocalMorphProp(id)
  })

  const landmarks: LandmarkInfo[] = world.getLandmarks().map(place => place.id === 'mechanical'
    ? { ...place, subtitle:'🎓 机械院 · 《带过最差的一届》', position:[293.4,-4.89,146.3], lookAt:[295.5,-3.7,144.25] }
    : place)
  if (landmarks.some(p => p.id === 'mechanical')) landmarks.push({ id:'bike_start', category:'sports-lake', name:'🚲 单车大赛起点', subtitle:'共享单车大赛 · 南校区操场',
    position:[176,-3.1,12], lookAt:[170,-1.2,12], chunkId:'core_plaza' })
  if (mascot) landmarks.push({id:'zakou', category:'sports-lake', name:'🦝 杂口小浣熊',
    subtitle:'南校区操场 · 靠近按 E 互动', position:[mascot.position.x,mascot.position.y+.03,mascot.position.z+3],
    lookAt:[mascot.position.x,mascot.position.y+1.28,mascot.position.z],chunkId:'core_plaza'})
  bus.emit('world:ready', {
    landmarks,
    propCatalog: world.getPropCatalog(),
    minimap: world.getMinimapConfig?.() ?? null,
    hideSeekArenas: world.getHideSeekArenas?.() ?? [],
  })
  teleport(spawn, false)
  syncGameplayHud(true)
  if (typeof window !== 'undefined' && new URLSearchParams(window.location?.search ?? '').has('qa')) {
    ;(window as unknown as Record<string, unknown>).__HNU_QA__ = {
      engine, world, physics, gameplay, controls, avatar, bus, sound, network,
      getFrameTelemetry: () => engine.getFrameTelemetry(),
      renderOnce: () => renderer.render(scene, camera),
    }
  }
  prepareRelay()
  bus.emit('app:ready')

  function frame(dt: number) {
    network.update(dt)
    const input = controls.sample(dt)
    input.ghostMode = lifeState === 'ghost'
    input.downed = lifeState === 'downed'
    Object.assign(input, gameplay.getMovementModifiers(), gameplay.gearMovement?.((input.flyUp ?? 0)>0, dt))
    if (morphedPropId) input.jetpack = undefined
    sampling = input
    const bike = gameplay.stepBike(input, dt)
    if (bike) {
      input.yaw = bike.yaw
      input.pitch = -.19
      controls.setLook(input.yaw,input.pitch)
    }
    const player = bike ?? physics.stepPlayer(gameplay.modifyMovement(input), dt)
    sampling = undefined
    world.setPlayerPositionForStreaming?.(physics.streamingTarget ?? player.position)
    world.update(dt)
    if (sanctuaryId(player.position) === 'dongfanghong_mao_statue' && (emote !== 'none' || morphedPropId || zakouBubble)) {
      emote = 'none'
      morphedPropId = null
      zakouBubble = null
      avatar.setLocalMorphProp(null)
    }
    emoteTime += dt
    if (wasGrounded && !player.grounded && player.velocity[1] > 0 && input.jump) shout(true)
    wasGrounded = player.grounded
    if (profile.presetId !== 'raccoon') {
      zakouBubble = null
      if (emote === 'zakou') emote = 'none'
    }
    if (zakouBubble && zakouBubble.expiresAt <= Date.now()) zakouBubble = null
    if ((emote === 'sit' && (input.jump || input.forward || input.right)) ||
        ((emote === 'wave' || emote === 'cheer' || emote === 'zakou') && emoteTime > 3)) emote = 'none'
    const pose: AvatarPoseState = {
      position: player.position, grounded: player.grounded, yaw: input.yaw, pitch: input.pitch,
      speed: Math.hypot(player.velocity[0], player.velocity[2]), emote, morphedPropId, lifeState, speechBubble: zakouBubble,
    }
    controls.updateCamera(pose, dt)
    gameplay.update(dt, pose, input)
    if (mascot) {
      mascot.update(dt,mascotVisitor.set(...player.position))
      wearingHood = !!pose.hasMiejianguoHood
      const near = lifeState === 'alive' && !pose.ridingBike && !pose.morphedPropId &&
        lastMode !== 'bike-race' && lastMode !== 'worst-class' && mascot.canInteract(mascotVisitor)
      if (near !== nearMascot) bus.emit('zakou:near',nearMascot = near)
    }
    syncGameplayHud()
    avatar.updateLocal(pose, dt)
    avatar.syncRemotePlayers(gameplay.remotePlayers(), dt)
    physics.step(dt, gameplay.getDebrisMeshes())
    sound.updateListener(camera)
    network.sendPose(pose, gameplay.getRole(network.getSession().localId))
  }
}
