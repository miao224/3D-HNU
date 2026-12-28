import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Box3, Group, Object3D, Vector3 } from 'three'
import { VRMHumanBoneName, VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm'
import type { AvatarPoseState, EmoteId } from '../types/avatar'
import { bindRightHandSocket, releaseRightHandSocket } from './RightHandSocket'

type AnyVRM = VRM & { scene?: Group; expressionManager?: { setValue(name: string, value: number): void } }

const BONE_NAMES = ['hips', 'spine', 'chest', 'head', 'leftUpperArm', 'rightUpperArm',
  'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg'] as const
const ARM_REST = 1.27

export class VrmAvatarAdapter {
  private vrm?: AnyVRM
  private model?: Group
  private readonly loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  private request = 0
  private readonly bones = new Map<string, Object3D>()

  constructor() {
    this.loader.register(parser => new VRMLoaderPlugin(parser))
  }

  get root(): Group | undefined { return this.model }

  async loadCustomVrm(fileOrUrl: File | string): Promise<Group> {
    const request = ++this.request
    const url = typeof fileOrUrl === 'string' ? fileOrUrl : URL.createObjectURL(fileOrUrl)
    try {
      const gltf = await this.loader.loadAsync(url)
      const loaded = gltf.userData.vrm as AnyVRM | undefined
      if (!loaded || request !== this.request) {
        VRMUtils.deepDispose(gltf.scene)
        throw new Error('Invalid or superseded VRM')
      }
      const scene = loaded.scene ?? gltf.scene
      // Keep normalization below a unit-scale player group. This preserves
      // the VRM0 axis correction and the world-space size of any disguise.
      if (loaded.meta?.metaVersion === '0') VRMUtils.rotateVRM0(loaded)
      // VRM 1 faces +Z. Our player, camera and movement all face -Z at yaw 0.
      scene.rotateY(Math.PI)
      const bounds = new Box3().setFromObject(scene)
      const box = bounds.getSize(new Vector3())
      if (box.y > 0.001) {
        const scale = 1.62 / box.y
        scene.scale.multiplyScalar(scale)
        scene.position.y -= bounds.min.y * scale
      }
      scene.updateMatrixWorld(true)
      this.dispose()
      this.vrm = loaded
      this.model = new Group()
      this.model.add(scene)
      this.model.name = 'custom-vrm'
      this.model.userData.vrm = loaded
      this.bones.clear()
      for (const name of BONE_NAMES) {
        const bone = loaded.humanoid?.getNormalizedBoneNode(name)
        if (bone) this.bones.set(name, bone)
      }
      const arm = this.bones.get(VRMHumanBoneName.RightUpperArm)
      if (arm) arm.rotation.z = ARM_REST
      const hand = loaded.humanoid?.getNormalizedBoneNode(VRMHumanBoneName.RightHand)
        ?? loaded.humanoid?.getRawBoneNode?.(VRMHumanBoneName.RightHand)
        ?? loaded.humanoid?.getNormalizedBoneNode(VRMHumanBoneName.RightLowerArm)
      const socket = bindRightHandSocket(this.model, hand ?? arm ?? this.model)
      if (!hand) socket.position.set(arm ? -.45 : .27, arm ? 0 : .68, -.02)
      return this.model
    } finally {
      if (typeof fileOrUrl !== 'string') URL.revokeObjectURL(url)
    }
  }

  update(pose: AvatarPoseState, dt: number, emote: EmoteId): void {
    if (!this.model || !this.vrm) return
    const speed = Math.min(1, pose.speed / 9.6)
    const time = (this.model.userData.animationTime = (this.model.userData.animationTime ?? 0) + dt)
    const stride = pose.grounded ? Math.sin(time * (4 + speed * 8)) * speed * 0.5 : 0
    const rotate = (name: string, x: number, z = 0) => {
      const bone = this.bones.get(name)
      if (!bone) return
      bone.rotation.x = x
      bone.rotation.z = z
    }
    rotate('hips', Math.sin(time * 2.2) * 0.015)
    rotate('spine', Math.sin(time * 2.2) * 0.01)
    rotate('chest', Math.sin(time * 2.2) * 0.012)
    rotate('leftUpperLeg', stride); rotate('rightUpperLeg', -stride)
    rotate('leftLowerLeg', Math.max(0, -stride) * 0.45); rotate('rightLowerLeg', Math.max(0, stride) * 0.45)
    // The normalized humanoid starts in a T-pose. Rest the arms by the sides.
    rotate('leftUpperArm', -stride * 0.6, -ARM_REST)
    rotate('rightUpperArm', stride * 0.6, ARM_REST)
    rotate('head', pose.grounded ? 0 : -.12)
    if (emote === 'wave') rotate('rightUpperArm', -1.1, -.95 + Math.sin(time * 8) * 0.35)
    if (emote === 'cheer') {
      rotate('leftUpperArm', .15, 1.08)
      rotate('rightUpperArm', .15, -1.08)
    } else if (emote === 'dance') {
      const beat = Math.sin(time * 6)
      rotate('leftUpperArm', .2, beat * .8)
      rotate('rightUpperArm', .2, beat * .8)
      rotate('spine', 0, beat * .16)
    } else if (emote === 'sit') {
      rotate('leftUpperLeg', -1.48)
      rotate('rightUpperLeg', -1.48)
    }
    const hips = this.bones.get('hips')
    if (hips) {
      hips.userData.restHeight ??= hips.position.y
      hips.position.y = pose.ridingBike ? .99 : hips.userData.restHeight * (emote === 'sit' ? .23 : 1)
    }
    if (pose.ridingBike) {
      rotate('leftUpperLeg',-1.1+stride*.5)
      rotate('rightUpperLeg',-1.1-stride*.5)
      rotate('leftLowerLeg',1-stride*.6)
      rotate('rightLowerLeg',1+stride*.6)
      rotate('spine',.25)
    }
    this.vrm.expressionManager?.setValue('blink', (Math.sin(time * 0.7) > 0.997) ? 1 : 0)
    this.vrm.update(dt)
  }

  dispose() {
    this.request++
    if (this.model) releaseRightHandSocket(this.model)
    if (this.vrm) VRMUtils.deepDispose(this.vrm.scene)
    this.model?.removeFromParent()
    this.model?.clear()
    this.bones.clear()
    this.model = undefined
    this.vrm = undefined
  }
}
