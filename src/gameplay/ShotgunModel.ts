import { Group, MathUtils, Object3D } from 'three'
import type { AvatarPoseState } from '../types/avatar'
import type { GameModeId, GameplayContext, HideSeekPhase, HideSeekRole } from '../types/gameplay'
import type { RemotePlayerState } from '../types/network'
import { SHOTGUN_COOLDOWN_SEC } from './Shotgun'
import { MUZZLE_Z, ShotgunParts } from './ShotgunParts'

/** The grip is the origin. Only transforms belong to a copy. */
class Gun {
  readonly root = new Group()
  readonly muzzlePoint = new Object3D()
  private readonly pump
  private cycle = 1
  private period = SHOTGUN_COOLDOWN_SEC
  private owner?: Object3D
  private baseZ = 0
  private readonly removed = () => this.detach()
  peerId?: string
  active = false

  constructor(parts: ShotgunParts, name: string) {
    this.root.name = name
    this.root.visible = false
    this.pump = parts.forend.clone()
    this.muzzlePoint.name = 'muzzlePoint'
    this.muzzlePoint.position.set(0, .099, MUZZLE_Z)
    this.root.add(parts.action.clone(), parts.stock.clone(), this.pump, this.muzzlePoint)
    this.root.userData.muzzlePoint = this.muzzlePoint
  }

  get avatar() { return this.owner }

  mount(root: Object3D, id: string): void {
    if (root !== this.owner) {
      this.detach()
      this.owner = root
      this.peerId = id
      // A preset/VRM replacement can dispose the old skeleton between frames.
      root.addEventListener('removed', this.removed)
    }
    const socket = root.userData.rightHandSocket
    const arm = root.userData.parts?.rightArm
    const mount = socket instanceof Object3D ? socket : arm instanceof Object3D ? arm : root
    if (mount !== this.root.parent) mount.add(this.root)
    if (mount === socket) this.root.position.set(0, 0, 0)
    else if (mount === arm) this.root.position.set(0, -.457, -.02)
    else this.root.position.set(.274, .74, -.02)
    this.baseZ = this.root.position.z
    this.root.visible = this.active = true
  }

  detach(): void {
    this.owner?.removeEventListener('removed', this.removed)
    this.owner = undefined
    this.peerId = undefined
    this.root.removeFromParent()
    this.root.visible = this.active = false
    this.cycle = 1
    this.pump.position.z = 0
  }

  fire(rate: number): void {
    this.period = SHOTGUN_COOLDOWN_SEC * rate
    this.cycle = 0
  }

  advance(dt: number): number {
    const t = this.cycle = Math.min(1, this.cycle + dt / this.period)
    const back = MathUtils.smoothstep(t, .21, .46)
    const forward = MathUtils.smoothstep(t, .54, .84)
    this.pump.position.z = .107 * (back - forward)
    return MathUtils.smoothstep(t, 0, .042) * (1 - MathUtils.smoothstep(t, .042, .31))
  }

  aim(dt: number, pitch: number): void {
    const kick = this.advance(dt)
    this.root.position.z = this.baseZ + .031 * kick
    this.root.rotation.set(.105 + .63 * pitch + .145 * kick, .06, -.045, 'YXZ')
  }
}

/** Pooled across camera switches and avatar changes. No mesh, vector or
 * collection construction on the animation path. */
export class ShotgunModel {
  private readonly parts = new ShotgunParts()
  private readonly view = new Gun(this.parts, 'seeker-shotgun-1p')
  private readonly hand = new Gun(this.parts, 'seeker-shotgun-3p')
  private readonly peers: Gun[] = []
  readonly firstPerson = this.view.root
  readonly thirdPerson = this.hand.root
  private addedCamera = false
  private equipped = false
  private disposed = false
  private local?: Object3D
  private readonly replaced = () => this.hide()
  private stride = 0
  private speed = 0
  private yaw = 0
  private pitch = 0
  private swayX = 0
  private swayY = 0

  constructor(private readonly ctx: GameplayContext) {
    // The same camera-space proportions at a shorter physical distance
    // keep the barrel clear of most walls at touching distance.
    this.firstPerson.scale.setScalar(.47)
  }

  private unmountView(): void {
    this.firstPerson.visible = false
    this.firstPerson.removeFromParent()
    if (this.addedCamera && this.ctx.camera.parent === this.ctx.scene) this.ctx.camera.removeFromParent()
    this.addedCamera = false
  }

  hide(): void {
    if (!this.equipped) return
    this.equipped = false
    this.local?.removeEventListener('removed', this.replaced)
    this.local = undefined
    this.unmountView()
    this.view.detach()
    this.hand.detach()
    for (let i = 0; i < this.peers.length; i++) this.peers[i].detach()
    this.swayX = this.swayY = this.speed = this.stride = 0
  }

  /** Only called after the existing fire/cooldown checks. The scanner still
   * casts from the authoritative eye ray, independently of this socket. */
  fire(local: boolean, actorId: string, rate = 1): Object3D | undefined {
    if (!this.equipped) return
    if (local) {
      this.view.fire(rate)
      this.hand.fire(rate)
      if (this.firstPerson.visible) return this.view.muzzlePoint
      if (this.thirdPerson.visible) return this.hand.muzzlePoint
    } else {
      for (let i = 0; i < this.peers.length; i++) {
        const gun = this.peers[i]
        if (gun.peerId !== actorId || !gun.active) continue
        gun.fire(rate)
        return gun.muzzlePoint
      }
    }
  }

  update(dt: number, pose: AvatarPoseState, mode: GameModeId, phase: HideSeekPhase, role: HideSeekRole,
    seekers: readonly string[], players: readonly RemotePlayerState[]): void {
    if (this.disposed || mode !== 'hide-and-seek' || phase !== 'seeking' || role !== 'seeker' ||
      (pose.lifeState ?? 'alive') !== 'alive') {
      this.hide()
      return
    }
    if (!this.equipped) {
      this.equipped = true
      this.yaw = pose.yaw
      this.pitch = pose.pitch
    }
    if (!this.local) {
      const children = this.ctx.scene.children
      for (let i = 0; i < children.length; i++) {
        if (!children[i].userData.isLocal) continue
        this.local = children[i]
        this.local.addEventListener('removed', this.replaced)
        break
      }
    }
    const first = this.ctx.avatar.getCameraMode() === 'first-person'
    if (first && !this.firstPerson.visible) {
      // Core normally renders with a standalone camera. Only parent it while
      // we need the renderer to traverse its children, respecting existing rigs.
      if (!this.ctx.camera.parent) {
        this.ctx.scene.add(this.ctx.camera)
        this.addedCamera = true
      }
      this.ctx.camera.add(this.firstPerson)
      this.firstPerson.visible = true
    } else if (!first && this.firstPerson.visible) this.unmountView()
    this.animateView(dt, pose)
    if (this.local) {
      this.hand.mount(this.local, 'local')
      this.hand.aim(dt, pose.pitch)
      this.thirdPerson.visible = !first && this.local.visible
    }
    this.updatePeers(dt, seekers, players)
  }

  private animateView(dt: number, pose: AvatarPoseState): void {
    const kick = this.view.advance(dt)
    const delta = pose.yaw - this.yaw
    this.swayX = MathUtils.damp(MathUtils.clamp(this.swayX + Math.sin(delta) * .14, -.035, .035), 0, 10, dt)
    this.swayY = MathUtils.damp(MathUtils.clamp(this.swayY + (this.pitch - pose.pitch) * .12, -.026, .026), 0, 10, dt)
    this.yaw = pose.yaw
    this.pitch = pose.pitch
    this.speed = MathUtils.damp(this.speed, pose.grounded ? Math.min(1, pose.speed / 6) : 0, 11, dt)
    this.stride += dt * (8 + 5 * this.speed)
    const bob = Math.sin(this.stride) * this.speed
    const aspect = Math.min(1, this.ctx.camera.aspect / 1.18)
    this.firstPerson.position.set(
      .203 * aspect + Math.cos(.5 * this.stride) * .009 * this.speed + this.swayX,
      -.263 + bob * .009 + this.swayY + .012 * kick,
      -.406 + .066 * kick,
    ).multiplyScalar(this.firstPerson.scale.x)
    this.firstPerson.rotation.set(.049 + .135 * kick - this.swayY, .123 * aspect - this.swayX,
      -.058 + .012 * bob + .6 * this.swayX, 'YXZ')
  }

  private updatePeers(dt: number, seekers: readonly string[], players: readonly RemotePlayerState[]): void {
    for (let i = 0; i < this.peers.length; i++) this.peers[i].active = false
    let roots: Object3D[] | undefined
    for (let i = 0; i < players.length; i++) {
      const { peerId, pose } = players[i]
      if (!seekers.includes(peerId) || (pose.lifeState ?? 'alive') !== 'alive') continue
      let gun: Gun | undefined
      for (let j = 0; j < this.peers.length; j++) {
        if (this.peers[j].peerId === peerId) gun = this.peers[j]
      }
      // getRemoteHitTargets builds a snapshot. Cache an attached root until
      // removal, so a stationary multiplayer roster costs no snapshots.
      let root = gun?.avatar
      if (!root?.parent) {
        roots ??= this.ctx.avatar.getRemoteHitTargets()
        root = undefined
        for (let j = 0; j < roots.length; j++) {
          if (roots[j].userData.peerId === peerId) root = roots[j]
        }
      }
      if (!root?.visible || (root.userData.lifeState ?? 'alive') !== 'alive') continue
      if (!gun) {
        for (let j = 0; j < this.peers.length; j++) {
          if (!this.peers[j].avatar) { gun = this.peers[j]; break }
        }
        if (!gun) {
          gun = new Gun(this.parts, 'seeker-shotgun-3p-remote')
          this.peers.push(gun)
        }
      }
      gun.mount(root, peerId)
      gun.aim(dt, pose.pitch)
    }
    for (let i = 0; i < this.peers.length; i++) {
      const gun = this.peers[i]
      if (!gun.active && gun.avatar) gun.detach()
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.hide()
    this.parts.dispose()
    this.peers.length = 0
  }
}
