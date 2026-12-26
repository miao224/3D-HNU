import { Group, MathUtils, PerspectiveCamera, Scene, Vector3 } from 'three'
import type { IAvatarSystem, AvatarPoseState, AvatarPresetId, CameraMode, EmoteId } from '../types/avatar'
import type { RemotePlayerState } from '../types/network'
import type { IEventBus } from '../types/events'
import { AnimeCharacterBuilder, setCharacterAnimation } from './AnimeCharacterBuilder'
import { CameraRig } from './CameraRig'
import { Nameplate, attachNameplate } from './Nameplate'
import { PropMorphVisuals } from './PropMorphVisuals'
import { VrmAvatarAdapter } from './VrmAvatarAdapter'
import type { IPhysicsWorld } from '../types/physics'

interface RemoteAvatar {
  root: Group
  plate: Nameplate
  state: RemotePlayerState
  propId: string | null
}

export class AvatarSystem implements IAvatarSystem {
  private scene?: Scene
  private localRoot?: Group
  private localPreset: AvatarPresetId = 'hnu-sakura'
  private localEmote: EmoteId = 'none'
  private localMorph: string | null = null
  private cameraMode: CameraMode = 'third-person'
  private readonly builder = new AnimeCharacterBuilder()
  private readonly vrm = new VrmAvatarAdapter()
  private readonly props = new PropMorphVisuals()
  private readonly remote = new Map<string, RemoteAvatar>()
  private readonly off: (() => void)[] = []

  constructor(private readonly bus: IEventBus) {
    this.off.push(
      bus.on('avatar:emote', emote => { this.localEmote = emote }),
      bus.on('avatar:morph', propId => { this.setLocalMorphProp(propId) }),
      bus.on('avatar:camera', mode => { this.setCameraMode(mode) }),
      bus.on('world:ready', ({ propCatalog }) => this.props.registerCatalog(propCatalog)),
    )
  }

  async init(scene: Scene, _camera: PerspectiveCamera): Promise<void> {
    this.scene = scene
    await this.setLocalPreset(this.localPreset)
  }

  async setLocalPreset(presetId: AvatarPresetId): Promise<void> {
    this.localPreset = presetId
    this.vrm.dispose()
    if (this.localRoot) {
      this.localRoot.removeFromParent()
      this.disposeObject(this.localRoot)
    }
    const root = this.builder.build(presetId)
    root.userData.peerId = 'local'
    root.userData.isLocal = true
    root.visible = this.cameraMode === 'third-person'
    this.localRoot = root
    this.scene?.add(root)
    if (this.localMorph) this.props.set(root, this.localMorph)
  }

  async loadCustomVrm(fileOrUrl: File | string): Promise<void> {
    if (!this.scene) throw new Error('Avatar system is not initialized')
    const oldRoot = this.localRoot
    const model = await this.vrm.loadCustomVrm(fileOrUrl)
    model.userData.peerId = 'local'
    model.userData.isLocal = true
    model.visible = this.cameraMode === 'third-person'
    if (oldRoot) {
      oldRoot.removeFromParent()
      this.disposeObject(oldRoot)
    }
    this.localRoot = model
    this.scene.add(model)
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode
    if (this.localRoot) this.localRoot.visible = mode === 'third-person'
  }
  getCameraMode(): CameraMode { return this.cameraMode }

  setLocalMorphProp(propId: string | null): void {
    this.localMorph = propId
    if (this.localRoot) this.props.set(this.localRoot, propId)
  }

  updateLocal(pose: AvatarPoseState, dt: number): void {
    if (!this.localRoot) return
    this.localRoot.position.set(...pose.position)
    this.localRoot.rotation.y = pose.yaw
    if (this.vrm.root === this.localRoot) this.vrm.update(pose, dt, this.localEmote)
    else setCharacterAnimation(this.localRoot, pose.speed, pose.grounded, this.localEmote, dt)
  }

  syncRemotePlayers(players: readonly RemotePlayerState[], dt: number): void {
    if (!this.scene) return
    const seen = new Set<string>()
    for (const state of players) {
      if (state.peerId === 'local') continue
      seen.add(state.peerId)
      let current = this.remote.get(state.peerId)
      if (!current) {
        const root = this.builder.build(state.presetId)
        root.userData.peerId = state.peerId
        root.userData.remote = true
        this.scene.add(root)
        current = {
          root,
          plate: attachNameplate(root, state.nickname, state.role),
          state,
          propId: null,
        }
        this.remote.set(state.peerId, current)
      } else if (current.root.userData.presetId !== state.presetId) {
        current.plate.dispose()
        current.root.removeFromParent()
        this.disposeObject(current.root)
        const root = this.builder.build(state.presetId)
        root.userData.peerId = state.peerId
        root.userData.remote = true
        this.scene.add(root)
        current.root = root
        current.plate = attachNameplate(root, state.nickname, state.role)
        current.propId = null
      }
      if (current.state.nickname !== state.nickname || current.state.role !== state.role) {
        current.plate.dispose()
        current.plate = attachNameplate(current.root, state.nickname, state.role)
      }
      const target = state.pose.position
      const alpha = 1 - Math.exp(-Math.max(0, Math.min(0.05, dt)) * 14)
      current.root.position.lerp(new Vector3(...target), alpha)
      current.root.rotation.y = MathUtils.damp(current.root.rotation.y, state.pose.yaw, 14, dt)
      current.state = state
      current.plate.setVisible(!(state.role === 'hider' && !!state.pose.morphedPropId))
      if (current.propId !== state.pose.morphedPropId) {
        current.propId = state.pose.morphedPropId
        this.props.set(current.root, current.propId)
      }
      setCharacterAnimation(current.root, state.pose.speed, state.pose.grounded, state.pose.emote, dt)
    }
    for (const [peerId] of this.remote) if (!seen.has(peerId)) this.removeRemotePlayer(peerId)
  }

  removeRemotePlayer(peerId: string): void {
    const current = this.remote.get(peerId)
    if (!current) return
    current.plate.dispose()
    current.root.removeFromParent()
    this.disposeObject(current.root)
    this.remote.delete(peerId)
  }

  getRemoteHitTargets(): Group[] { return [...this.remote.values()].map(item => item.root) }

  dispose(): void {
    for (const unsubscribe of this.off) unsubscribe()
    this.off.length = 0
    for (const peerId of [...this.remote.keys()]) this.removeRemotePlayer(peerId)
    if (this.localRoot) {
      this.localRoot.removeFromParent()
      this.disposeObject(this.localRoot)
    }
    this.vrm.dispose()
    this.props.dispose()
    this.localRoot = undefined
    this.scene = undefined
  }

  private disposeObject(root: Group) {
    root.traverse(object => {
      const item = object as { geometry?: { dispose(): void }; material?: unknown }
      item.geometry?.dispose()
      const materials = Array.isArray(item.material) ? item.material : [item.material]
      for (const value of materials) (value as { dispose?: () => void } | undefined)?.dispose?.()
    })
  }
}

export function createAvatarSystem(bus: IEventBus): IAvatarSystem {
  return new AvatarSystem(bus)
}
export { AnimeCharacterBuilder, setCharacterAnimation } from './AnimeCharacterBuilder'
export { VrmAvatarAdapter } from './VrmAvatarAdapter'
export { PropMorphVisuals } from './PropMorphVisuals'
export { Nameplate, attachNameplate } from './Nameplate'
export { CameraRig } from './CameraRig'
