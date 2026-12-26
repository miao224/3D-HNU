import { MathUtils, PerspectiveCamera, Vector3, type Group } from 'three'
import type { AvatarPoseState, CameraMode } from '../types/avatar'
import type { RaycastHit } from '../types/physics'

export type CameraRaycast = (origin: [number, number, number], direction: [number, number, number], maxDist: number) => RaycastHit | null

// Keep pigtails clear of the centre reticle even on a narrow phone.
export const shoulderOffset = (aspect: number) => Math.min(.72, 1.31 * aspect)

// The avatar receives game events, while controls alone write camera transforms.
// Sharing the impulse by camera keeps independent app instances isolated.
const trauma = new WeakMap<PerspectiveCamera, number>()

export class CameraRig {
  static addShake(camera: PerspectiveCamera, intensity: number) {
    if (Number.isFinite(intensity) && intensity > 0) {
      trauma.set(camera, Math.min(1, (trauma.get(camera) ?? 0) + intensity))
    }
  }

  triggerCameraShake(intensity: number) { CameraRig.addShake(this.camera, intensity) }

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
  private stride = 0
  private speedFactor = 0
  private armLength = 0
  private extendDelay = 0
  private following = false
  private ghost = false
  private readonly goal = new Vector3()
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
  setMode(mode: CameraMode) {
    if (this.mode !== mode) this.resetFollow()
    this.mode = mode
  }

  resetFollow() {
    this.following = false
    this.armLength = this.extendDelay = this.speedFactor = 0
  }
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
    dt = Number.isFinite(dt) ? MathUtils.clamp(dt, 0, .1) : 0
    this.elapsed += dt
    this.setLook(pose.yaw, pose.pitch)
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
    const firstPerson = this.mode === 'first-person'
    if (this.avatar) this.avatar.visible = !firstPerson
    const ghost = pose.lifeState === 'ghost'
    if (ghost !== this.ghost) this.resetFollow()
    this.ghost = ghost

    this.goal.set(...pose.position)
    this.goal.y += pose.lifeState === 'downed' ? .83 : firstPerson ? 1.58 : 1.54
    if (!this.following || this.target.distanceToSquared(this.goal) > 16) {
      this.resetFollow()
      this.target.copy(this.goal)
      this.following = true
    } else {
      // Only the follow pivot is damped. Mouse look and aim always share an
      // exact heading, even while stepping off a kerb or up a flight of stairs.
      const horizontal = firstPerson ? 1 : 1 - Math.exp(-38 * dt)
      this.target.x += (this.goal.x - this.target.x) * horizontal
      this.target.z += (this.goal.z - this.target.z) * horizontal
      this.target.y = MathUtils.damp(this.target.y, this.goal.y, pose.grounded ? 17 : 32, dt)
    }
    if (firstPerson) {
      const speed = pose.grounded && pose.speed >= .12 ? Math.min(1, pose.speed / 5.8) : 0
      this.speedFactor = MathUtils.damp(this.speedFactor, speed, 14, dt)
      this.stride += dt * (8 + this.speedFactor * 5)
      this.camera.position.copy(this.target)
      this.camera.translateX(Math.cos(this.stride * .5) * .009 * this.speedFactor)
      this.camera.position.y += Math.sin(this.stride) * .018 * this.speedFactor
    } else this.orbit(dt)
    this.shake(dt)
  }

  private orbit(dt: number) {
    this.distance = MathUtils.damp(this.distance, this.targetDistance, 12, dt)
    this.right.set(1, 0, 0).applyQuaternion(this.camera.quaternion)
    this.up.set(0, 1, 0).applyQuaternion(this.camera.quaternion)
    this.direction.set(0, 0, this.distance).applyQuaternion(this.camera.quaternion)
      .addScaledVector(this.right, shoulderOffset(this.camera.aspect))
    const desiredLength = this.direction.length()
    this.direction.normalize()
    let allowed = desiredLength
    if (this.raycast && !this.ghost) {
      // Test the arm and all four near-plane corners.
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
    if (!this.armLength) this.armLength = allowed
    if (allowed <= this.armLength) {
      // Pull in fast, with a hard safety stop even on a sudden obstruction.
      this.armLength = Math.min(allowed + .09, MathUtils.damp(this.armLength, allowed, 52, dt))
      if (allowed < desiredLength) this.extendDelay = .07
    } else if (this.extendDelay > 0) {
      // Ignore a few clear frames between adjacent railing posts.
      this.extendDelay = Math.max(0, this.extendDelay - dt)
    } else this.armLength = MathUtils.damp(this.armLength, allowed, 7.5, dt)
    this.camera.position.copy(this.target).addScaledVector(this.direction, this.armLength)
  }

  private shake(dt: number) {
    const amount = trauma.get(this.camera)
    if (!amount) return
    const t = this.elapsed
    const strength = amount * amount
    const lateral = Math.sin(49 * t) * .7 + Math.cos(73 * t) * .3
    const vertical = Math.cos(61 * t) * .75 + Math.sin(33 * t) * .25
    this.camera.translateX(lateral * strength * .033)
    this.camera.translateY(vertical * strength * .028)
    this.camera.rotateX(vertical * strength * .019)
    this.camera.rotateY(lateral * strength * .014)
    this.camera.rotateZ(Math.sin(39 * t) * strength * .012)
    const remaining = amount - dt * 1.6
    if (remaining > 0) trauma.set(this.camera, remaining)
    else trauma.delete(this.camera)
  }
}
