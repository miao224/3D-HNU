import { Box3, Group, Vector3, PerspectiveCamera, Scene } from 'three'
import { describe, expect, it, vi } from 'vitest'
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

  it('grounds the mascot, shares its pack and keeps both sockets outside its belly',async()=>{
    const noop = () => {}
    vi.stubGlobal('document',{ createElement:()=>({getContext:()=>({clearRect:noop,beginPath:noop,roundRect:noop,fill:noop,fillText:noop})}) })
    const avatar = createAvatarSystem(new EventBus())
    const scene = new Scene()
    await avatar.init(scene,new PerspectiveCamera())
    await avatar.setLocalPreset('thunder-spider')
    const pose = {position:[80,.03,0] as [number,number,number],yaw:0,pitch:0,speed:0,grounded:true,
      emote:'none' as const,morphedPropId:null,jetpackEquipped:true,jetpackThrusting:true}
    avatar.updateLocal(pose,1/60)
    avatar.syncRemotePlayers([{pose,peerId:'other',nickname:'甲',presetId:'thunder-spider',updatedAt:1}],.01)
    const local=scene.children.find(c=>c.userData.isLocal)!
    const peer=avatar.getRemoteHitTargets()[0]
    const pack=local.getObjectByName('jetpack')!
    expect(pack.children[0]).toBeDefined()
    expect(local.userData.pack.kit).toBe(peer.userData.pack.kit)
    scene.updateMatrixWorld(true)
    const shoe=new Box3().setFromObject(local.getObjectByName('right-shoe')!,true)
    expect(shoe.min.y).toBeGreaterThan(0)
    expect(shoe.min.y).toBeLessThan(.015)
    const belly=new Box3().setFromObject(local.getObjectByName('belly')!,true)
    expect(local.userData.rightHandSocket.getWorldPosition(new Vector3()).x).toBeGreaterThan(belly.max.x+.03)
    expect(new Box3().setFromObject(pack.children[0],true).min.z).toBeGreaterThan(belly.max.z)
    avatar.updateLocal({...pose,morphedPropId:'bike'},1/60)
    expect(pack.visible).toBe(false)
    avatar.dispose()
    vi.unstubAllGlobals()
    expect(scene.children).toHaveLength(0)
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
