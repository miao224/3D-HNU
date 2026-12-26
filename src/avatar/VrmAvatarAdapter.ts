import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Box3, Group, Object3D, Vector3 } from 'three'
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm'
import type { AvatarPoseState, EmoteId } from '../types/avatar'

type AnyVRM = VRM & { scene?: Group; expressionManager?: { setValue(name: string, value: number): void } }

const BONE_NAMES = ['hips', 'spine', 'chest', 'head', 'leftUpperArm', 'rightUpperArm',
  'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg'] as const

export class VrmAvatarAdapter {
  private vrm?: AnyVRM
  private model?: Group
  private readonly loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  private readonly euler = new Vector3()
  private readonly bones = new Map<string, Object3D>()

  constructor() {
    this.loader.register(parser => new VRMLoaderPlugin(parser))
  }

  get root(): Group | undefined { return this.model }

  async loadCustomVrm(fileOrUrl: File | string): Promise<Group> {
    let url = typeof fileOrUrl === 'string' ? fileOrUrl : URL.createObjectURL(fileOrUrl)
    try {
      const gltf = await this.loader.loadAsync(url)
      const loaded = gltf.userData.vrm as AnyVRM | undefined
      if (!loaded) throw new Error('The selected file is not a VRM avatar')
      const scene = loaded.scene ?? gltf.scene
      const box = new Vector3()
      const bounds = new Box3().setFromObject(scene)
      bounds.getSize(box); bounds.getCenter(new Vector3())
      if (box.y > 0.001) {
        const scale = 1.62 / box.y
        scene.scale.multiplyScalar(scale)
      }
      // VRM0 models face +Z. VRMUtils makes their orientation compatible with VRM1.
      if (loaded.meta?.metaVersion === '0') VRMUtils.rotateVRM0(loaded)
      scene.updateMatrixWorld(true)
      this.dispose()
      this.vrm = loaded
      this.model = scene
      this.model.name = 'custom-vrm'
      this.model.userData.vrm = loaded
      this.bones.clear()
      for (const name of BONE_NAMES) {
        const bone = loaded.humanoid?.getNormalizedBoneNode(name)
        if (bone) this.bones.set(name, bone)
      }
      return scene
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
    rotate('leftUpperArm', -stride * 0.6); rotate('rightUpperArm', stride * 0.6)
    if (!pose.grounded) rotate('head', -0.12)
    if (emote === 'wave') rotate('rightUpperArm', -1.1, Math.sin(time * 8) * 0.35)
    if (emote === 'cheer') {
      rotate('leftUpperArm', -1.4, -0.3); rotate('rightUpperArm', -1.4, 0.3)
    }
    this.vrm.expressionManager?.setValue('blink', (Math.sin(time * 0.7) > 0.997) ? 1 : 0)
    this.vrm.update(dt)
  }

  dispose() {
    if (this.model) {
      this.model.traverse(object => {
        const mesh = object as { geometry?: { dispose(): void }; material?: unknown }
        mesh.geometry?.dispose()
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
        for (const material of materials) {
          const value = material as { dispose?: () => void } | undefined
          value?.dispose?.()
        }
      })
    }
    if (this.vrm) VRMUtils.deepDispose(this.vrm.scene)
    this.bones.clear()
    this.model = undefined
    this.vrm = undefined
  }
}
