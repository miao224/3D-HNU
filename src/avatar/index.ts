import { Group, Mesh, PerspectiveCamera, Scene, Texture, Vector3, type Material, type MeshBasicMaterial, type Object3D } from 'three'
import type { IAvatarSystem, AvatarPoseState, AvatarPresetId, CameraMode, LifeState, SpeechBubbleData } from '../types/avatar'
import type { RemotePlayerState } from '../types/network'
import type { GameplayState } from '../types/gameplay'
import { peerVisibility, type SightCheck } from '../core/PlayerVisibility'
import type { IEventBus } from '../types/events'
import { AnimeCharacterBuilder, resetSkirtPose, setCharacterAnimation } from './AnimeCharacterBuilder'
import { Nameplate, attachNameplate } from './Nameplate'
import { showSpeechBubble, type SpeechBubble } from './SpeechBubble'
import { GhostVisual, createDownedRing } from './GhostVisual'
import { RiderGear } from './RiderGear'
import type { SharedBikeMesh } from '../gameplay/SharedBikeMesh'
import { equip } from './Jetpack'
import { releaseSpider } from './ThunderSpider'
import { CameraRig } from './CameraRig'
import { PropMorphVisuals } from './PropMorphVisuals'
import { VrmAvatarAdapter } from './VrmAvatarAdapter'
import { releaseRightHandSocket } from './RightHandSocket'
import { sanctuaryId } from '../core/Monuments'
import type { PropCatalogItem, QualityTier } from '../types/world'

interface RemoteAvatar {
  root: Group
  plate: Nameplate
  state: RemotePlayerState
}

function bubbleOn(root: Group): SpeechBubble | undefined { return root.userData.speechBubble }

function ghostOn(root: Group): GhostVisual | undefined { return root.userData.ghost }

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
  private localLifeState: LifeState = 'alive'
  private localViewerGhost = false
  private localId = 'local'
  private hostId: string | null = null
  private gameplay?: GameplayState
  private readonly builder = new AnimeCharacterBuilder()
  private readonly vrm = new VrmAvatarAdapter()
  private readonly props = new PropMorphVisuals(root => this.applyQuality(root))
  private readonly hiddenByGhost = new WeakMap<Group, Object3D[]>()
  private readonly accessories = new WeakMap<Group,RiderGear>()
  private readonly bikes = new Map<string,SharedBikeMesh>()
  private readonly remote = new Map<string, RemoteAvatar>()
  private readonly off: (() => void)[] = []

  constructor(private readonly bus: IEventBus, private readonly sight?: SightCheck) {
    this.off.push(
      bus.on('world:ready', ({ propCatalog }) => this.setPropCatalog(propCatalog)),
      bus.on('avatar:life-state', ({ peerId, state }) => peerId === 'local' ? this.setLocalLifeState(state) : this.setRemoteLifeState(peerId, state)),
      bus.on('network:session', session => {
        this.localId = session.localId
        this.hostId = session.hostId
      }),
      bus.on('gameplay:state', state => { this.gameplay = state }),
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
      // Inverted ink shells duplicate the silhouette. Only the underlying
      // face, clothes and limbs need to render into the directional shadow.
      item.castShadow = this.quality !== 'low' && !/^(ink|skirt-ink|irises)$/.test(item.name) &&
        (root.userData.isLocal || this.quality === 'high')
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
    this.applyLife(root, this.localLifeState, this.localMorph)
  }

  async loadCustomVrm(fileOrUrl: File | string): Promise<void> {
    if (!this.scene) throw new Error('Avatar system is not initialized')
    const model = await this.vrm.loadCustomVrm(fileOrUrl)
    this.releaseLocal()
    this.attachLocal(model)
  }

  private releaseLocal() {
    if (!this.localRoot) return
    this.clearVisuals(this.localRoot)
    this.localRoot.removeFromParent()
    if (!this.localRoot.userData.vrm) this.disposeObject(this.localRoot)
    this.localRoot = undefined
  }

  setPropCatalog(items: PropCatalogItem[]): void { this.props.registerCatalog(items) }

  setLocalLifeState(state: LifeState): void {
    if (state === this.localLifeState) return
    this.localLifeState = state
    if (this.localRoot) this.applyLife(this.localRoot, state, this.localMorph)
  }

  setLocalViewerGhost(isGhost: boolean): void {
    this.localViewerGhost = isGhost
    this.applyRemoteVisibility()
  }

  // Save only the visible parts of the model. Forcing all children visible
  // every frame would reveal the human inside a disguise and stale bubbles.
  private applyLife(root: Group, life: LifeState, morph: string | null) {
    if (root.userData.lifeState !== life) {
      resetSkirtPose(root)
      this.props.set(root, null)
      bubbleOn(root)?.dispose()
      for (const child of this.hiddenByGhost.get(root) ?? []) child.visible = true
      this.hiddenByGhost.delete(root)
      root.userData.lifeState = life
      if (life === 'ghost' && !ghostOn(root)) {
        const ghost = new GhostVisual()
        root.userData.ghost = ghost
        root.add(ghost.root)
      }
      if (life === 'downed' && !root.userData.downedRing) {
        root.userData.downedRing = createDownedRing()
        root.add(root.userData.downedRing)
      }
      const ghost = ghostOn(root)
      if (ghost) ghost.root.visible = life === 'ghost'
      const ring = root.userData.downedRing as Mesh | undefined
      if (ring) ring.visible = life === 'downed'
      if (life === 'ghost') {
        const body = root.children.filter(c => c.visible && c !== ghost?.root && c.name !== 'nameplate')
        this.hiddenByGhost.set(root, body)
        for (const part of body) part.visible = false
      }
    }
    const next = life === 'alive' ? morph : null
    if (root.userData.morphPropId !== next) {
      resetSkirtPose(root)
      this.props.set(root, next)
    }
  }

  private updateVisuals(root: Group, pose: AvatarPoseState, dt: number) {
    equip(root, !!pose.jetpackEquipped && !pose.morphedPropId && (pose.lifeState ?? 'alive') === 'alive', !!pose.jetpackThrusting, dt)
    const bubble = pose.speechBubble
    if (bubble && bubble.id !== bubbleOn(root)?.id) this.showSpeechBubble(root.userData.peerId, bubble)
    const active = bubbleOn(root)
    if (active?.id.startsWith('zakou-') && !bubble) active.dispose()
    if (active && (!active.update() || (active.channel === 'ghost' && !this.localViewerGhost))) active.dispose()
    if (pose.lifeState === 'ghost') ghostOn(root)?.update(dt)
    const ring = root.userData.downedRing as Mesh | undefined
    if (ring?.visible) (ring.material as MeshBasicMaterial).opacity = .5 + Math.sin(performance.now() * .008) * .25
  }

  setBike(id: string, bike?: SharedBikeMesh) {
    if (bike) this.bikes.set(id,bike)
    else this.bikes.delete(id)
  }

  private dress(root: Group, pose: AvatarPoseState, dt: number, id: string) {
    let gear = this.accessories.get(root)
    if (!gear) this.accessories.set(root,gear = new RiderGear())
    gear.update(root,pose,dt,this.bikes.get(id))
    if (pose.bikeTumble || root.userData.tumbling) {
      root.rotation.set(0,pose.yaw+(pose.bikeTumble?.spin ?? 0),pose.bikeTumble?.tilt ?? 0,'YXZ')
      root.userData.tumbling = !!pose.bikeTumble
    }
  }

  private clearVisuals(root: Group) {
    this.accessories.get(root)?.dispose()
    this.accessories.delete(root)
    root.userData.pack?.dispose()
    releaseSpider(root)
    releaseRightHandSocket(root)
    this.props.set(root, null)
    bubbleOn(root)?.dispose()
    delete root.userData.speechBubble
    ghostOn(root)?.dispose()
    delete root.userData.ghost
    const ring = root.userData.downedRing as Mesh | undefined
    if (ring) {
      ring.removeFromParent()
      ring.geometry.dispose()
      ;(ring.material as MeshBasicMaterial).dispose()
      delete root.userData.downedRing
    }
    this.hiddenByGhost.delete(root)
  }

  private setRemoteLifeState(peerId: string, state: LifeState) {
    const current = this.remote.get(peerId)
    if (!current) return
    current.state = { ...current.state, pose: { ...current.state.pose, lifeState: state } }
    this.applyLife(current.root, state, current.state.pose.morphedPropId)
    this.applyRemoteVisibility()
  }

  private applyRemoteVisibility() {
    for (const { root, state, plate } of this.remote.values()) {
      const viewer = this.localViewerGhost ? 'ghost' : this.localLifeState === 'downed' ? 'downed' : 'alive'
      const visibility = peerVisibility(this.gameplay, this.localId, viewer,
        this.localRoot?.position.toArray() ?? [0, 0, 0], state, this.sight)
      root.visible = visibility.avatar
      plate.update(state.nickname, this.hostId === state.peerId, visibility)
      const bubble = bubbleOn(root)
      if (bubble && (!visibility.bubble || (bubble.channel === 'ghost' && !this.localViewerGhost))) bubble.sprite.visible = false
    }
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
    if (this.localRoot) this.applyLife(this.localRoot, this.localLifeState, propId)
  }

  updateLocal(pose: AvatarPoseState, dt: number): void {
    if (!this.localRoot) return
    this.target.set(...pose.position)
    if (this.localRoot.position.distanceToSquared(this.target) > 9 ** 2) resetSkirtPose(this.localRoot)
    this.localRoot.position.copy(this.target)
    this.localRoot.rotation.y = pose.yaw
    this.setLocalLifeState(pose.lifeState ?? this.localLifeState)
    this.updateVisuals(this.localRoot, pose, dt)
    const speech = bubbleOn(this.localRoot)
    if (speech && this.camera) {
      speech.sprite.position.y = pose.ridingBike ? 2.97 : pose.hasMiejianguoHood ? 2.65 : 2.23
      speech.fitLocal(this.camera)
    }
    const eye = this.target.copy(this.localRoot.position)
    eye.y += 1.54
    this.localRoot.visible = this.cameraMode === 'third-person' &&
      (!this.camera || this.camera.position.distanceToSquared(eye) > .38 ** 2)
    if (!this.localMorph && this.localLifeState !== 'ghost') {
      if (this.vrm.root === this.localRoot) this.vrm.update(pose, dt, pose.emote)
      else setCharacterAnimation(this.localRoot, pose.speed, pose.grounded, pose.emote, dt)
    }
    this.dress(this.localRoot,pose,dt,this.localId)
  }

  syncRemotePlayers(players: readonly RemotePlayerState[], dt: number): void {
    if (!this.scene) return
    const seen = new Set<string>()
    for (const original of players) {
      if (original.peerId === 'local') continue
      const state = sanctuaryId(original.pose.position) === 'dongfanghong_mao_statue'
        ? { ...original, pose: { ...original.pose, emote: 'none' as const, morphedPropId: null, speechBubble: null } }
        : original
      seen.add(state.peerId)
      let current = this.remote.get(state.peerId)
      if (current && current.root.userData.presetId !== state.presetId) {
        this.removeRemotePlayer(state.peerId)
        current = undefined
      }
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
        }
        this.remote.set(state.peerId, current)
      }
      const target = state.pose.position
      const alpha = 1 - Math.exp(-Math.max(0, Math.min(0.05, dt)) * 14)
      this.target.set(...target)
      const raceBike = state.pose.ridingBike && this.bikes.has(state.peerId)
      if (raceBike) current.root.position.copy(this.target)
      else if (current.root.position.distanceToSquared(this.target) > 9 ** 2) {
        resetSkirtPose(current.root)
        current.root.position.copy(this.target)
      } else current.root.position.lerp(this.target, alpha)
      const delta = state.pose.yaw - current.root.rotation.y
      current.root.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * (raceBike ? 1 : alpha)
      current.state = state
      this.applyLife(current.root, state.pose.lifeState ?? 'alive', state.pose.morphedPropId)
      this.updateVisuals(current.root, state.pose, dt)
      if (!state.pose.morphedPropId && state.pose.lifeState !== 'ghost') setCharacterAnimation(current.root, state.pose.speed, state.pose.grounded, state.pose.emote, dt)
      this.dress(current.root,state.pose,dt,state.peerId)
    }
    this.applyRemoteVisibility()
    for (const [peerId] of this.remote) if (!seen.has(peerId)) this.removeRemotePlayer(peerId)
  }

  removeRemotePlayer(peerId: string): void {
    const current = this.remote.get(peerId)
    if (!current) return
    this.clearVisuals(current.root)
    current.plate.dispose()
    delete current.root.userData.nameplate
    current.root.removeFromParent()
    this.disposeObject(current.root)
    this.remote.delete(peerId)
  }

  showSpeechBubble(peerId: string | 'local', bubble: SpeechBubbleData): void {
    const root = peerId === 'local' ? this.localRoot : this.remote.get(peerId)?.root
    if (!root || (bubble.expiresAt > 0 && bubble.expiresAt <= Date.now())) return
    if ((bubble.channel === 'ghost' || root.userData.lifeState === 'ghost') && !this.localViewerGhost) return
    if (bubble.id === bubbleOn(root)?.id) return
    showSpeechBubble(root, bubble)
  }

  getRemoteHitTargets(): Group[] { return [...this.remote.values()].filter(item => item.root.visible && !(item.state.pose.lifeState === 'ghost' && !this.localViewerGhost)).map(item => item.root) }

  dispose(): void {
    for (const unsubscribe of this.off) unsubscribe()
    this.off.length = 0
    for (const peerId of [...this.remote.keys()]) this.removeRemotePlayer(peerId)
    this.releaseLocal()
    this.vrm.dispose()
    this.bikes.clear()
    this.props.dispose()
    this.cameraRig = undefined
    this.camera = undefined
    this.scene = undefined
  }

  private disposeObject(root: Group) {
    const geometries = new Set<{ dispose(): void }>()
    const materials = new Set<Material>()
    const textures = new Set<Texture>()
    root.traverse(object => {
      const item = object as { geometry?: { dispose(): void }; material?: Material | Material[] }
      if (item.geometry) geometries.add(item.geometry)
      const list = Array.isArray(item.material) ? item.material : item.material ? [item.material] : []
      for (const material of list) {
        materials.add(material)
        for (const value of Object.values(material)) {
          if (value instanceof Texture && !value.userData?.shared) {
            textures.add(value)
          }
        }
      }
    })
    for (const geometry of geometries) geometry.dispose()
    for (const texture of textures) texture.dispose()
    for (const material of materials) material.dispose()
    root.clear()
  }
}

export function createAvatarSystem(bus: IEventBus, sight?: SightCheck): IAvatarSystem {
  return new AvatarSystem(bus, sight)
}
export { AnimeCharacterBuilder, setCharacterAnimation } from './AnimeCharacterBuilder'
export { VrmAvatarAdapter } from './VrmAvatarAdapter'
export { PropMorphVisuals } from './PropMorphVisuals'
export { Nameplate, attachNameplate } from './Nameplate'
export { CameraRig } from './CameraRig'
export { SpeechBubble } from './SpeechBubble'
export { buildRaccoon, animateRaccoon, raccoonFitsEquipment } from './Raccoon'
export { GhostVisual } from './GhostVisual'
