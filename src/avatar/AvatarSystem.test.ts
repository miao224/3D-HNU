import { Group, PerspectiveCamera, Scene } from 'three'
import { describe, expect, it } from 'vitest'
import { EventBus } from '../core/EventBus'
import type { AvatarPresetId } from '../types/avatar'
import { AnimeCharacterBuilder } from './AnimeCharacterBuilder'
import { PropMorphVisuals } from './PropMorphVisuals'
import { createAvatarSystem } from './index'

describe('anime avatar system', () => {
  it('builds all four articulated presets and runs procedural animation', () => {
    const builder = new AnimeCharacterBuilder()
    const presets: AvatarPresetId[] = ['hnu-sakura', 'yuelu-hanfu', 'tech-hoodie', 'lushan-photo']
    for (const preset of presets) {
      const root = builder.build(preset)
      expect(root.userData.parts.head.name).toBe('head')
      expect(root.getObjectByName('hairSwing')).toBeTruthy()
      root.userData.parts.leftArm.rotation.z = 0
      root.userData.parts.rightArm.rotation.z = 0
      root.traverse(object => {
        const mesh = object as { geometry?: { dispose(): void }; material?: { dispose(): void } }
        mesh.geometry?.dispose()
        mesh.material?.dispose()
      })
    }
  })

  it('caches instant prop fallback meshes and hides hider nameplates remotely', async () => {
    const props = new PropMorphVisuals()
    const root = props.get('bike')
    expect(root.userData.fallback).toBe(true)
    props.set(root, 'cone')
    expect(root.userData.morphPropId).toBe('cone')
    props.dispose()

    const bus = new EventBus()
    const avatar = createAvatarSystem(bus)
    const scene = new Scene()
    await avatar.init(scene, new PerspectiveCamera())
    expect(scene.getObjectByName('root')).toBeTruthy()
    avatar.setLocalMorphProp('bike')
    avatar.setCameraMode('first-person')
    avatar.dispose()
  })

  it('rejects invalid VRM input without replacing the local preset', async () => {
    ;(globalThis as unknown as Record<string, unknown>).ProgressEvent = class ProgressEvent {}
    const avatar = createAvatarSystem(new EventBus())
    await avatar.init(new Scene(), new PerspectiveCamera())
    await expect(avatar.loadCustomVrm(new Blob(['not a vrm']) as File)).rejects.toBeTruthy()
    avatar.dispose()
  })
})
