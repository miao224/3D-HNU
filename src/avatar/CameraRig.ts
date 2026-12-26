import { MathUtils, PerspectiveCamera, Vector3, type Group } from 'three'
import type { AvatarPoseState, CameraMode } from '../types/avatar'
import type { RaycastHit } from '../types/physics'

export type CameraRaycast = (origin: [number, number, number], direction: [number, number, number], maxDist: number) => RaycastHit | null

export class CameraRig {
  private mode: CameraMode = 'third-person'
  private yaw = 0
  private pitch = 0
  private distance = 3.8
  private targetDistance = 3.8
  private elapsed = 0
  private avatar?: Group
  private raycast?: CameraRaycast
  private readonly desired = new Vector3()
  private readonly target = new Vector3()
  private readonly direction = new Vector3()

  constructor(private readonly camera: PerspectiveCamera, raycast?: CameraRaycast) {
    this.raycast = raycast
  }

  setRaycast(raycast?: CameraRaycast) { this.raycast = raycast }
  setAvatar(avatar?: Group) { this.avatar = avatar }
  setMode(mode: CameraMode) { this.mode = mode }
  getMode() { return this.mode }
  getPitch() { return this.pitch }
  getYaw() { return this.yaw }
  setLook(yaw: number, pitch: number) {
    this.yaw = Number.isFinite(yaw) ? yaw : this.yaw
    this.pitch = MathUtils.clamp(Number.isFinite(pitch) ? pitch : this.pitch, -1.38, 1.38)
  }
  addLook(yawDelta: number, pitchDelta: number) {
    this.setLook(this.yaw + yawDelta, this.pitch + pitchDelta)
  }
  setZoom(distance: number) { this.targetDistance = MathUtils.clamp(distance, 2.2, 6.5) }
  zoom(delta: number) { this.setZoom(this.targetDistance + delta) }

  update(pose: AvatarPoseState, dt: number) {
    this.elapsed += Math.max(0, Math.min(0.05, dt))
    this.yaw = pose.yaw
    this.pitch = MathUtils.clamp(pose.pitch, -1.38, 1.38)
    if (this.mode === 'first-person') {
      if (this.avatar) this.avatar.visible = false
      const speedFactor = pose.grounded ? Math.min(1, pose.speed / 5.8) : 0
      const frequency = 8 + speedFactor * 5
      const bob = Math.sin(this.elapsed * frequency) * 0.018 * speedFactor
      const sway = Math.cos(this.elapsed * frequency * 0.5) * 0.009 * speedFactor
      this.camera.position.set(pose.position[0] + sway, pose.position[1] + 1.58 + bob, pose.position[2])
      this.camera.rotation.set(-this.pitch, this.yaw, 0, 'YXZ')
      return
    }
    if (this.avatar) this.avatar.visible = true
    const smoothing = 1 - Math.exp(-12 * Math.max(0, Math.min(0.05, dt)))
    this.distance += (this.targetDistance - this.distance) * smoothing
    this.target.set(pose.position[0], pose.position[1] + 1.1, pose.position[2])
    const rightX = Math.cos(this.yaw) * 0.5
    const rightZ = Math.sin(this.yaw) * 0.5
    const backX = Math.sin(this.yaw) * this.distance
    const backZ = Math.cos(this.yaw) * this.distance
    this.desired.set(this.target.x + rightX + backX, this.target.y + 0.15, this.target.z + rightZ + backZ)
    this.direction.copy(this.desired).sub(this.target)
    const desiredLength = this.direction.length()
    this.direction.normalize()
    let allowed = desiredLength
    const hit = this.raycast?.(
      [this.target.x, this.target.y, this.target.z],
      [this.direction.x, this.direction.y, this.direction.z],
      desiredLength,
    )
    if (hit && hit.distance > 0.08) allowed = Math.max(0.35, hit.distance - 0.18)
    this.camera.position.copy(this.target).addScaledVector(this.direction, allowed)
    const lookDistance = Math.max(2, this.distance)
    this.camera.lookAt(
      this.target.x + Math.sin(this.yaw) * Math.cos(this.pitch) * lookDistance,
      this.target.y + Math.sin(this.pitch) * lookDistance,
      this.target.z - Math.cos(this.yaw) * Math.cos(this.pitch) * lookDistance,
    )
  }
}
