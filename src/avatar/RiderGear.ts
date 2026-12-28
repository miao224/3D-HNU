import type { Group, Object3D } from 'three'
import { SharedBikeMesh } from '../gameplay/SharedBikeMesh'
import type { AvatarPoseState } from '../types/avatar'
import { attachBackwardGun, attachHood, attachVomit, type MemeVisual } from './MemeWearables'

/** Each rig owns its accessories. Race and parking-rack bikes are borrowed. */
export class RiderGear {
  private hood?: MemeVisual
  private gun?: MemeVisual
  private vomit?: MemeVisual
  private elapsed = 0
  private remoteBike?: SharedBikeMesh
  private pedal = 0
  private seated = false

  update(root: Group, pose: AvatarPoseState, dt: number, borrowed?: SharedBikeMesh) {
    const parts = root.userData.parts as Record<string,Group> | undefined
    const bones = root.userData.vrm?.humanoid
    const head: Object3D | undefined = parts?.head ?? bones?.getNormalizedBoneNode('head')
    const torso: Object3D | undefined = parts?.torso ?? bones?.getNormalizedBoneNode('chest')
    const raccoon = !!root.userData.raccoon
    const fat = root.userData.presetId === 'thunder-spider' || root.userData.presetId === 'raccoon'
    const show = !pose.morphedPropId && (pose.lifeState ?? 'alive') === 'alive'
    if (show && head && pose.hasMiejianguoHood) this.hood ??= attachHood(head,fat)
    else { this.hood?.dispose(); this.hood = undefined }
    if (show && torso && pose.hasBackwardsGun) {
      this.gun ??= attachBackwardGun(torso,fat)
      if (parts) {
        // Raise the hand to the grip, with the stock tucked under the arm.
        this.gun.root.position.y = raccoon ? .31 : fat ? .405 : .29
        if (raccoon) {
          this.gun.root.position.x = .562
          parts.rightArm.position.x = .382
        }
        parts.rightArm.rotation.set(.36,0,raccoon ? .89 : .31)
        parts.rightArm.scale.y = .58
      }
    } else {
      if (this.gun && parts) {
        parts.rightArm.scale.y = 1
        if (raccoon) parts.rightArm.position.x = .302
      }
      this.gun?.dispose()
      this.gun = undefined
    }
    if (show && head && pose.vomitStunned) {
      this.vomit ??= attachVomit(head,torso,fat)
      this.vomit.update(this.elapsed += dt)
    } else {
      this.vomit?.dispose()
      this.vomit = undefined
      this.elapsed = 0
    }
    const ride = show && pose.ridingBike
    if (this.remoteBike && (!ride || borrowed || this.remoteBike.bikeColor !== pose.bikeColor)) {
      this.remoteBike.dispose()
      this.remoteBike = undefined
    }
    if (!ride) {
      if (this.seated && parts) {
        parts.hips.position.x = parts.hips.position.z = parts.hips.rotation.z = 0
        parts.head.rotation.x = 0
        if (fat) for (const side of ['left','right']) {
          const arm = parts[side+'Arm']
          arm.position.y = raccoon ? .31 : .535
          arm.position.z = 0
          arm.scale.y = parts[side+'Leg'].scale.y = 1
        }
      }
      this.seated = false
      return
    }
    if (!borrowed) {
      if (!this.remoteBike) {
        this.remoteBike = new SharedBikeMesh(pose.bikeColor)
        root.add(this.remoteBike.root)
      }
      this.remoteBike.updateMotion(dt,pose.speed,pose.bikeSteer ?? 0,!!pose.bikeBoosting)
    }
    const bike = borrowed ?? this.remoteBike
    if (!parts || !bike) return
    this.seated = true
    this.pedal += dt*pose.speed/.914
    parts.hips.position.copy(bike.getSeatOffset())
    parts.hips.position.y += raccoon ? .294 : fat ? .03 : .045
    if (raccoon) {
      root.userData.tail.position.y = -.11
      root.userData.tail.rotation.x = -.42
    }
    parts.hips.rotation.set(0,0,bike.getRiderMount().parent!.rotation.z)
    parts.torso.rotation.set(fat ? -.23 : -.34,0,0)
    parts.head.rotation.x = fat ? .12 : .27
    for (const side of ['left','right']) {
      const sign = side === 'left' ? -1 : 1
      const bend = sign*Math.sin(this.pedal)*.26
      parts[side+'Leg'].position.y = raccoon ? -.25 : 0
      parts[side+'Leg'].rotation.x = (fat ? .74 : .93)+bend
      parts[side+'Knee'].rotation.x = (fat ? -.78 : -.98)-1.35*bend
      const arm = parts[side+'Arm']
      if (fat) {
        // The mascot has short limbs and a wide belly. Reach around it to the grips.
        arm.position.y = .426
        arm.position.z = -.10
        arm.scale.y = 1.42
        parts[side+'Leg'].scale.y = raccoon ? 1.93 : 1.33
        arm.rotation.set(.99,0,-sign*.25)
        if (raccoon) {
          arm.position.y = .30
          arm.scale.y = 1.96
          arm.rotation.set(.79,0,-sign*.08)
        }
      } else arm.rotation.set(1.37,0,sign*.09)
    }
  }

  dispose() {
    this.hood?.dispose()
    this.gun?.dispose()
    this.vomit?.dispose()
    this.remoteBike?.dispose()
  }
}
