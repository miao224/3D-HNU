import { MathUtils, PerspectiveCamera, Vector3, type Group } from 'three'
import type { AvatarPoseState, CameraMode } from '../types/avatar'
import type { RaycastHit } from '../types/physics'

export type CameraRaycast = (origin: [number, number, number], direction: [number, number, number], maxDist: number) => RaycastHit | null

// Keep pigtails clear of the centre reticle even on a narrow phone.
export const shoulderOffset = (aspect: number) => Math.min(.72, 1.31 * aspect)

export class CameraRig {
  /** Lens-only shake, applied after following the player. Zero restores the
   * projection for the current aspect, zoom and near/far planes. */
  static setLensOffset(camera: PerspectiveCamera, x = 0, y = 0) {
    camera.updateProjectionMatrix()
    if (!x && !y) return
    camera.projectionMatrix.elements[8] += x
    camera.projectionMatrix.elements[9] += y
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  }

  private mode: CameraMode = 'third-person'
  private yaw = 0
  private pitch = 0
  private distance = 4.4
  private targetDistance = 4.4
  private elapsed = 0
  private avatar?: Group
  private raycast?: CameraRaycast
  private readonly target = new Vector3()
  private readonly direction = new Vector3()
  private readonly right = new Vector3()
  private readonly nearCorner = new Vector3()
  private readonly up = new Vector3()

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
      this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
      return
    }
    if (this.avatar) this.avatar.visible = true
    const smoothing = 1 - Math.exp(-12 * Math.max(0, Math.min(0.05, dt)))
    this.distance += (this.targetDistance - this.distance) * smoothing
    // Orbit around the player's eyes. Both modes use the exact same forward
    // vector as movement and the scanner, including when yaw is near ±π/2.
    this.target.set(pose.position[0], pose.position[1] + 1.54, pose.position[2])
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
    this.right.set(1, 0, 0).applyQuaternion(this.camera.quaternion)
    this.up.set(0, 1, 0).applyQuaternion(this.camera.quaternion)
    const shoulder = shoulderOffset(this.camera.aspect)
    this.direction.set(0, 0, this.distance).applyQuaternion(this.camera.quaternion)
      .addScaledVector(this.right, shoulder)
    const desiredLength = this.direction.length()
    this.direction.normalize()
    let allowed = desiredLength
    if (this.raycast) {
      // Test the arm and the four corners of the near plane so grazing a
      // wall can't expose the interior through the edge of the viewport.
      const height = this.camera.near * Math.tan(this.camera.fov * Math.PI / 360)
      const width = height * this.camera.aspect
      const direction = this.direction.toArray()
      for (let i = 0; i < 5; i++) {
        this.nearCorner.copy(this.target)
        if (i) this.nearCorner.addScaledVector(this.right, i % 2 ? width : -width)
          .addScaledVector(this.up, i <= 2 ? height : -height)
        const hit = this.raycast(this.nearCorner.toArray(), direction, desiredLength)
        if (hit) allowed = Math.min(allowed, Math.max(.01, hit.distance - .16))
      }
    }
    this.camera.position.copy(this.target).addScaledVector(this.direction, allowed)
  }
}
