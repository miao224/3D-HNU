import { Quaternion, Vector3, type Group, type Object3D } from 'three'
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

  private readonly previous = new Map<Group, { rotation: Quaternion; position: Vector3; scale: Vector3 }>()
  private outfit = ''
  private transition = 0

  update(root: Group, pose: AvatarPoseState, dt: number, borrowed?: SharedBikeMesh) {
    dt = Number.isFinite(dt) ? Math.max(0,Math.min(.05,dt)) : 0
    this.apply(root,pose,dt,borrowed)
    if (!root.userData.raccoon) return
    // Blend the final articulated pose after all gear overrides. Never mix
    // the previous frame's seated transform into the walking animation.
    const outfit = [!!pose.ridingBike,!!pose.hasBackwardsGun,!!pose.vomitStunned].join('/')
    if (this.outfit !== outfit) this.transition = .16
    this.outfit = outfit
    const amount = this.transition ? Math.min(1,dt/this.transition) : 1
    this.transition = Math.max(0,this.transition-dt)
    for (const [joint,prev] of this.previous) {
      if (amount < 1) {
        joint.position.lerp(prev.position,1-amount)
        joint.quaternion.slerp(prev.rotation,1-amount)
        joint.scale.lerp(prev.scale,1-amount)
      }
      // Keep the last pedal stroke continuous when mounting at speed.
      joint.quaternion.copy(prev.rotation.rotateTowards(joint.quaternion,7.5*dt))
      prev.position.copy(joint.position)
      prev.scale.copy(joint.scale)
    }
    if (!this.previous.size) {
      const parts = root.userData.parts as Record<string,Group>
      for (const joint of [...Object.values(parts),root.userData.tail as Group]) if (joint !== root)
        this.previous.set(joint,{ rotation:new Quaternion().copy(joint.quaternion),
          position:new Vector3().copy(joint.position),scale:new Vector3().copy(joint.scale) })
    }
  }

  private apply(root: Group, pose: AvatarPoseState, dt: number, borrowed?: SharedBikeMesh) {
    const parts = root.userData.parts as Record<string,Group> | undefined
    const bones = root.userData.vrm?.humanoid
    const head: Object3D | undefined = parts?.head ?? bones?.getNormalizedBoneNode('head')
    const torso: Object3D | undefined = parts?.torso ?? bones?.getNormalizedBoneNode('chest')
    const raccoon = !!root.userData.raccoon
    if (parts && raccoon) {
      for (const side of ['left','right']) {
        const arm = parts[side+'Arm']
        arm.position.set(side === 'left' ? -.302 : .302,.31,0)
        arm.scale.y = parts[side+'Leg'].scale.y = 1
      }
    }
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
      this.vomit ??= attachVomit(head,raccoon || pose.ridingBike ? undefined : torso,fat)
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
    const cadence = Number.isFinite(pose.speed) ? Math.abs(pose.speed)/.914 : 0
    this.pedal += dt*(raccoon ? Math.min(13,cadence) : cadence)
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
