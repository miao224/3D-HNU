import { Group, Mesh, PerspectiveCamera, Scene, Vector3 } from 'three'
import type { IAvatarSystem, AvatarPoseState, AvatarPresetId, CameraMode } from '../types/avatar'
import type { RemotePlayerState } from '../types/network'
import type { IEventBus } from '../types/events'
import { AnimeCharacterBuilder, setCharacterAnimation } from './AnimeCharacterBuilder'
import { Nameplate, attachNameplate } from './Nameplate'
import { showSpeechBubble, type SpeechBubble } from './SpeechBubble'
import { GhostVisual, createDownedRing } from './GhostVisual'
import { CameraRig } from './CameraRig'
import { PropMorphVisuals } from './PropMorphVisuals'
import { VrmAvatarAdapter } from './VrmAvatarAdapter'
import { sanctuaryId } from '../core/Monuments'
import type { QualityTier } from '../types/world'

interface RemoteAvatar {
  root: Group
  plate: Nameplate
  state: RemotePlayerState
  propId: string | null
  bubble?: SpeechBubble
  ghost?: GhostVisual
  downedRing?: Mesh
}

export class AvatarSystem implements IAvatarSystem {
  private scene?: Scene
  private localRoot?: Group
  private localPreset: AvatarPresetId = 'hnu-sakura'
  private camera?: PerspectiveCamera
  private cameraRig?: CameraRig
  private quality: QualityTier = 'medium'
  private readonly target = new Vector3()
  private localMorph: string | null = null
  private cameraMode: CameraMode = 'third-person'
  private localLifeState: import('../types/avatar').LifeState = 'alive'
  private localViewerGhost = false
  private readonly builder = new AnimeCharacterBuilder()
  private readonly vrm = new VrmAvatarAdapter()
  private readonly props = new PropMorphVisuals(root => this.applyQuality(root))
  private readonly remote = new Map<string, RemoteAvatar>()
  private readonly off: (() => void)[] = []

  constructor(private readonly bus: IEventBus) {
    this.off.push(
      bus.on('world:ready', ({ propCatalog }) => this.props.registerCatalog(propCatalog)),
      bus.on('avatar:life-state', ({ peerId, state }) => peerId === 'local' ? this.setLocalLifeState(state) : this.setRemoteLifeState(peerId, state)),
      bus.on('camera:shake', ({ intensity }) => this.triggerCameraShake(intensity)),
    )
  }

  async init(scene: Scene, camera: PerspectiveCamera): Promise<void> {
    this.scene = scene
    this.camera = camera
    this.cameraRig = new CameraRig(camera)
    await this.setLocalPreset(this.localPreset)
  }

  setQuality(tier: QualityTier): void {
    this.quality = tier
    if (this.localRoot) this.applyQuality(this.localRoot)
    for (const { root } of this.remote.values()) this.applyQuality(root)
  }

  private applyQuality(root: Group) {
    root.traverse(item => {
      if (!(item instanceof Mesh)) return
      item.castShadow = this.quality !== 'low' && (root.userData.isLocal || this.quality === 'high')
      item.receiveShadow = this.quality !== 'low'
    })
  }

  async setLocalPreset(presetId: AvatarPresetId): Promise<void> {
    this.localPreset = presetId
    this.releaseLocal()
    this.vrm.dispose()
    const root = this.builder.build(presetId)
    this.attachLocal(root)
  }

  private attachLocal(root: Group) {
    root.userData.peerId = 'local'
    root.userData.isLocal = true
    root.visible = this.cameraMode === 'third-person'
    this.localRoot = root
    this.applyQuality(root)
    this.scene?.add(root)
    if (this.localMorph) this.props.set(root, this.localMorph)
    this.applyLocalLifeState()
  }

  async loadCustomVrm(fileOrUrl: File | string): Promise<void> {
    if (!this.scene) throw new Error('Avatar system is not initialized')
    const model = await this.vrm.loadCustomVrm(fileOrUrl)
    this.releaseLocal()
    this.attachLocal(model)
  }

  private releaseLocal() {
    if (!this.localRoot) return
    this.props.set(this.localRoot, null)
    this.localRoot.removeFromParent()
    if (!this.localRoot.userData.vrm) this.disposeObject(this.localRoot)
    this.localRoot = undefined
  }

  setLocalLifeState(state: import('../types/avatar').LifeState): void {
    this.localLifeState = state
    this.applyLocalLifeState()
  }

  setLocalViewerGhost(isGhost: boolean): void {
    this.localViewerGhost = !!isGhost
    this.applyRemoteVisibility()
  }

  private applyLocalLifeState() {
    if (!this.localRoot) return
    this.localRoot.userData.lifeState = this.localLifeState
    const downed = this.localLifeState === 'downed'
    if (this.localLifeState === 'ghost') {
      if (!this.localRoot.userData.ghost) this.localRoot.userData.ghost = new GhostVisual()
      const ghost = this.localRoot.userData.ghost as GhostVisual
      if (!ghost.root.parent) this.localRoot.add(ghost.root)
      this.localRoot.children.forEach(child => {
        if (child !== ghost.root && child.name !== 'nameplate' && child.name !== 'speech-bubble') child.visible = false
      })
      ghost.root.traverse(node => { node.visible = true })
      ghost.root.visible = true
    } else {
      const ghost = this.localRoot.userData.ghost as GhostVisual | undefined
      if (ghost) ghost.root.visible = false
      this.localRoot.children.forEach(child => { if (child !== ghost?.root) child.visible = true })
      this.localRoot.userData.downedRing ??= createDownedRing()
      const ring = this.localRoot.userData.downedRing as Mesh
      if (downed && !ring.parent) this.localRoot.add(ring)
      ring.visible = downed
    }
  }

  private setRemoteLifeState(peerId: string, state: import('../types/avatar').LifeState) {
    const current = this.remote.get(peerId)
    if (!current) return
    current.state = { ...current.state, pose: { ...current.state.pose, lifeState: state } }
    current.root.userData.lifeState = state
    this.applyRemoteVisibility()
  }

  private applyRemoteVisibility() {
    for (const current of this.remote.values()) {
      const ghost = current.state.pose.lifeState === 'ghost'
      const visible = !ghost || this.localViewerGhost
      current.root.visible = visible
      if (current.ghost) current.ghost.root.visible = visible && ghost
      if (current.downedRing) current.downedRing.visible = visible && current.state.pose.lifeState === 'downed'
      current.plate.setVisible(visible && !(current.state.role === 'hider' && !!current.state.pose.morphedPropId))
      const bubble = current.root.userData.speechBubble as SpeechBubble | undefined
      if (bubble) bubble.sprite.visible = visible && (current.state.pose.speechBubble?.channel !== 'ghost' || this.localViewerGhost)
    }
  }

  private ensureRemoteLifeVisual(current: RemoteAvatar, state: RemotePlayerState) {
    const life = state.pose.lifeState ?? 'alive'
    current.root.userData.lifeState = life
    if (life === 'ghost' && !current.ghost) {
      current.ghost = new GhostVisual()
      current.root.add(current.ghost.root)
    }
    if (life !== 'ghost' && current.ghost) current.ghost.root.visible = false
    if (life === 'downed' && !current.downedRing) {
      current.downedRing = createDownedRing()
      current.root.add(current.downedRing)
    }
    if (life !== 'downed' && current.downedRing) current.downedRing.visible = false
  }

  triggerCameraShake(intensity: number): void {
    this.cameraRig?.triggerCameraShake(intensity)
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
    this.localLifeState = pose.lifeState ?? this.localLifeState
    this.localRoot.userData.lifeState = this.localLifeState
    this.applyLocalLifeState()
    const ghost = this.localRoot.userData.ghost as GhostVisual | undefined
    ghost?.update(dt, pose.lifeState === 'downed')
    const localBubble = this.localRoot.userData.speechBubble as SpeechBubble | undefined
    if (pose.speechBubble && localBubble?.id !== pose.speechBubble.id) showSpeechBubble(this.localRoot, pose.speechBubble)
    ;(this.localRoot.userData.speechBubble as SpeechBubble | undefined)?.update()
    const eye = this.target.copy(this.localRoot.position)
    eye.y += 1.54
    this.localRoot.visible = this.cameraMode === 'third-person' &&
      (!this.camera || this.camera.position.distanceToSquared(eye) > .38 ** 2)
    if (this.localMorph) return
    if (this.vrm.root === this.localRoot) this.vrm.update(pose, dt, pose.emote)
    else setCharacterAnimation(this.localRoot, pose.speed, pose.grounded, pose.emote, dt)
  }

  syncRemotePlayers(players: readonly RemotePlayerState[], dt: number): void {
    if (!this.scene) return
    const seen = new Set<string>()
    for (const original of players) {
      if (original.peerId === 'local') continue
      const state = sanctuaryId(original.pose.position) === 'dongfanghong_mao_statue'
        ? { ...original, pose: { ...original.pose, emote: 'none' as const, morphedPropId: null } }
        : original
      seen.add(state.peerId)
      let current = this.remote.get(state.peerId)
      if (!current) {
        const root = this.builder.build(state.presetId)
        root.userData.peerId = state.peerId
        root.userData.remote = true
        root.position.set(...state.pose.position)
        root.rotation.y = state.pose.yaw
        this.applyQuality(root)
        this.scene.add(root)
        current = {
          root,
          plate: attachNameplate(root, state.nickname, state.role),
          state,
          propId: null,
        }
        root.userData.lifeState = state.pose.lifeState ?? 'alive'
        if (state.pose.lifeState === 'ghost') {
          current.ghost = new GhostVisual()
          root.add(current.ghost.root)
        } else if (state.pose.lifeState === 'downed') {
          current.downedRing = createDownedRing()
          root.add(current.downedRing)
        }
        this.remote.set(state.peerId, current)
      } else if (current.root.userData.presetId !== state.presetId) {
        this.props.set(current.root, null)
        current.bubble?.dispose()
        current.ghost?.dispose()
        current.plate.dispose()
        current.root.removeFromParent()
        this.disposeObject(current.root)
        const root = this.builder.build(state.presetId)
        root.userData.peerId = state.peerId
        root.userData.remote = true
        root.position.set(...state.pose.position)
        root.rotation.y = state.pose.yaw
        this.applyQuality(root)
        this.scene.add(root)
        current.root = root
        current.plate = attachNameplate(root, state.nickname, state.role)
        current.propId = null
        current.ghost = undefined
        current.downedRing = undefined
      }
      if (current.state.nickname !== state.nickname || current.state.role !== state.role) {
        current.plate.dispose()
        current.plate = attachNameplate(current.root, state.nickname, state.role)
      }
      const target = state.pose.position
      const alpha = 1 - Math.exp(-Math.max(0, Math.min(0.05, dt)) * 14)
      this.target.set(...target)
      if (current.root.position.distanceToSquared(this.target) > 9 ** 2) current.root.position.copy(this.target)
      else current.root.position.lerp(this.target, alpha)
      const delta = state.pose.yaw - current.root.rotation.y
      current.root.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * alpha
      current.state = state
      this.ensureRemoteLifeVisual(current, state)
      current.plate.setVisible(!(state.role === 'hider' && !!state.pose.morphedPropId))
      current.root.userData.lifeState = state.pose.lifeState ?? 'alive'
      if (state.pose.speechBubble && current.bubble?.id !== state.pose.speechBubble.id) {
        current.bubble = showSpeechBubble(current.root, state.pose.speechBubble)
      }
      current.bubble?.update()
      current.ghost?.update(dt, state.pose.lifeState === 'downed')
      if (current.downedRing) (current.downedRing.material as import('three').MeshBasicMaterial).opacity =
        .5 + Math.sin(performance.now() * .008) * .25
      if (current.propId !== state.pose.morphedPropId) {
        current.propId = state.pose.morphedPropId
        this.props.set(current.root, current.propId)
      }
      if (!current.propId) setCharacterAnimation(current.root, state.pose.speed, state.pose.grounded, state.pose.emote, dt)
    }
    this.applyRemoteVisibility()
    for (const [peerId] of this.remote) if (!seen.has(peerId)) this.removeRemotePlayer(peerId)
  }

  removeRemotePlayer(peerId: string): void {
    const current = this.remote.get(peerId)
    if (!current) return
    this.props.set(current.root, null)
    current.bubble?.dispose()
    current.ghost?.dispose()
    current.downedRing?.geometry.dispose()
    ;(current.downedRing?.material as { dispose?: () => void } | undefined)?.dispose?.()
    current.plate.dispose()
    current.root.removeFromParent()
    this.disposeObject(current.root)
    this.remote.delete(peerId)
  }

  showSpeechBubble(peerId: string | 'local', bubble: import('../types/avatar').SpeechBubbleData): void {
    const root = peerId === 'local' ? this.localRoot : this.remote.get(peerId)?.root
    if (!root || (peerId !== 'local' && root.userData.lifeState === 'ghost' && !this.localViewerGhost)) return
    showSpeechBubble(root, bubble)
  }

  getRemoteHitTargets(): Group[] { return [...this.remote.values()].filter(item => item.root.visible && !(item.state.pose.lifeState === 'ghost' && !this.localViewerGhost)).map(item => item.root) }

  dispose(): void {
    for (const unsubscribe of this.off) unsubscribe()
    this.off.length = 0
    for (const peerId of [...this.remote.keys()]) this.removeRemotePlayer(peerId)
    this.releaseLocal()
    this.vrm.dispose()
    this.props.dispose()
    this.cameraRig = undefined
    this.camera = undefined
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
export { SpeechBubble } from './SpeechBubble'
export { GhostVisual } from './GhostVisual'
