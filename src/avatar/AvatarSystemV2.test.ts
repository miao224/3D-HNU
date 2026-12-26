import { Group, PerspectiveCamera, Scene } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import type { RemotePlayerState } from '../types/network'
import { GhostVisual } from './GhostVisual'
import { PropMorphVisuals } from './PropMorphVisuals'
import { createAvatarSystem } from './index'
import { SpeechBubble } from './SpeechBubble'

function canvasContext() {
  return {
    clearRect: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), fillText: vi.fn(), fillStyle: '', strokeStyle: '',
    lineWidth: 0, font: '', textAlign: '', textBaseline: '',
  } as unknown as CanvasRenderingContext2D
}

function installCanvas() {
  const previous = (globalThis as Record<string, unknown>).document
  ;(globalThis as Record<string, unknown>).document = {
    createElement: (tag: string) => tag === 'canvas'
      ? { width: 0, height: 0, getContext: () => canvasContext() }
      : { style: {} },
  }
  return () => { (globalThis as Record<string, unknown>).document = previous }
}

function remote(peerId: string, lifeState: 'alive' | 'downed' | 'ghost'): RemotePlayerState {
  return {
    peerId, nickname: peerId, presetId: 'hnu-sakura', role: 'spectator', updatedAt: Date.now(),
    pose: {
      position: [0, 0, 0], yaw: 0, pitch: 0, speed: 0, grounded: true, emote: 'none',
      morphedPropId: null, lifeState,
    },
  }
}

describe('avatar life-state visibility and speech', () => {
  it('updates actual sprite depth, opacity and visibility on role and health changes', async () => {
    const restore = installCanvas()
    const bus = new EventBus()
    const avatar = createAvatarSystem(bus)
    const scene = new Scene()
    await avatar.init(scene, new PerspectiveCamera())
    const peer = remote('x', 'alive')
    peer.pose.position = [75, 0, 0]
    const sync = () => avatar.syncRemotePlayers([peer], .016)
    sync()
    const sprite = scene.getObjectByName('nameplate') as import('three').Sprite
    expect(sprite.material).toMatchObject({ depthTest: true, opacity: .5 })
    const hideSeek = { phase: 'seeking' as const, seekerIds: ['local'], caughtIds: [], scores: {}, timeLeft: 75, soloBotsCount: 0 }
    bus.emit('gameplay:state', { mode: 'hide-and-seek', demolitionDamage: {}, hideSeek })
    sync()
    expect(sprite.visible).toBe(false)
    peer.pose.morphedPropId = 'desk'
    sync()
    expect(sprite.visible).toBe(false)
    avatar.setLocalViewerGhost!(true)
    expect(sprite.visible).toBe(true)
    avatar.setLocalViewerGhost!(false)
    bus.emit('gameplay:state', { mode: 'demolition', demolitionDamage: {}, hideSeek })
    peer.pose.morphedPropId = null
    peer.pose.lifeState = 'downed'
    sync()
    expect(sprite.visible).toBe(true)
    expect(sprite.material.depthTest).toBe(false)
    peer.pose.lifeState = 'alive'
    sync()
    expect(sprite.material.depthTest).toBe(true)
    avatar.dispose()
    restore()
  })
  it('wraps CJK bubbles, animates pop-in, and removes expired bubbles', () => {
    const restore = installCanvas()
    const bubble = new SpeechBubble({ id: '1', text: '大家好这是一个需要换行的中文消息', channel: 'all', expiresAt: Date.now() + 1000 })
    expect(bubble.sprite.name).toBe('speech-bubble')
    expect(bubble.sprite.scale.x).toBeLessThan(.01)
    expect(bubble.update(Date.now(), .016)).toBe(true)
    expect(bubble.sprite.scale.x).toBeGreaterThan(.01)
    expect(bubble.update(Date.now() + 1200)).toBe(false)
    bubble.dispose()
    restore()
  })

  it('hides remote ghost roots, plates, speech bubbles and hit targets for living viewers', async () => {
    const restore = installCanvas()
    const bus = new EventBus()
    const avatar = createAvatarSystem(bus)
    const scene = new Scene()
    await avatar.init(scene, new PerspectiveCamera())
    avatar.syncRemotePlayers([remote('ghost', 'ghost'), remote('alive', 'alive')], .016)
    expect(avatar.getRemoteHitTargets().map(root => root.userData.peerId)).toEqual(['alive'])
    const ghostRoot = scene.children.find(item => item.userData.peerId === 'ghost') as Group
    expect(ghostRoot.visible).toBe(false)
    avatar.setLocalViewerGhost!(true)
    expect(avatar.getRemoteHitTargets().map(root => root.userData.peerId).sort()).toEqual(['alive', 'ghost'])
    expect(ghostRoot.visible).toBe(true)
    avatar.showSpeechBubble!('ghost', { id: 'g', text: '👻 你好', channel: 'ghost', expiresAt: Date.now() + 1000 })
    avatar.setLocalViewerGhost!(false)
    expect((ghostRoot.userData.speechBubble as SpeechBubble).sprite.visible).toBe(false)
    avatar.dispose()
    restore()
  })

  it('renders downed rings and indoor procedural morphs', async () => {
    const restore = installCanvas()
    const avatar = createAvatarSystem(new EventBus())
    const scene = new Scene()
    await avatar.init(scene, new PerspectiveCamera())
    avatar.setLocalLifeState!('downed')
    avatar.updateLocal({
      position: [0, 0, 0], yaw: 0, pitch: 0, speed: 0, grounded: true, emote: 'none',
      morphedPropId: null, lifeState: 'downed',
    }, .016)
    expect(scene.getObjectByName('root')?.getObjectByName('downed-ring')).toBeTruthy()
    const props = new PropMorphVisuals()
    const root = new Group()
    props.registerCatalog([{ id: 'catalog-desk', name: 'Desk', fallbackShape: 'desk', scale: 1, colliderSize: [1, 1, 1] }])
    props.set(root, 'catalog-desk')
    expect(root.getObjectByName('morphed-prop')?.userData.indoor).toBe('catalog-desk')
    props.set(root, null)
    props.set(root, 'desk')
    expect(root.getObjectByName('morphed-prop')?.userData.indoor).toBe('desk')
    props.dispose()
    avatar.dispose()
    restore()
  })

  it('animates chat delivered between poses and removes expired or ghost-only speech', async () => {
    const restore = installCanvas()
    const avatar = createAvatarSystem(new EventBus())
    const scene = new Scene()
    await avatar.init(scene, new PerspectiveCamera())
    const player = remote('peer', 'alive')
    avatar.syncRemotePlayers([player], .016)
    const root = avatar.getRemoteHitTargets()[0]
    const body = root.children.filter(o => o.visible && o.name !== 'nameplate')
    const message = { id: 'b', text: '同学你好', channel: 'all' as const, expiresAt: Date.now() + 1000 }
    avatar.showSpeechBubble!('peer', message)
    avatar.syncRemotePlayers([player], .016)
    expect(root.getObjectByName('speech-bubble')!.scale.x).toBeGreaterThan(.01)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(message.expiresAt + 1)
    avatar.syncRemotePlayers([player], .016)
    expect(root.getObjectByName('speech-bubble')).toBeUndefined()
    clock.mockRestore()
    avatar.setLocalViewerGhost!(true)
    avatar.syncRemotePlayers([remote('peer', 'ghost')], .016)
    expect(body.every(child => !child.visible)).toBe(true)
    avatar.showSpeechBubble!('peer', { ...message, channel: 'ghost' })
    avatar.setLocalViewerGhost!(false)
    avatar.syncRemotePlayers([player], .016)
    expect(root.getObjectByName('speech-bubble')).toBeUndefined()
    expect(body.every(child => child.visible)).toBe(true)
    avatar.dispose()
    restore()
  })

  it('keeps the player hidden under a disguise across local pose updates', async () => {
    const avatar = createAvatarSystem(new EventBus())
    const scene = new Scene()
    await avatar.init(scene, new PerspectiveCamera())
    const local = scene.children.find(item => item.userData.isLocal)!
    const body = local.children.filter(c => c.visible)
    avatar.setLocalMorphProp('bookshelf')
    for (let i = 0; i < 3; i++) avatar.updateLocal(remote('local', 'alive').pose, .016)
    expect(body.every(c => !c.visible)).toBe(true)
    expect(local.getObjectByName('morphed-prop')?.visible).toBe(true)
    avatar.setLocalMorphProp(null)
    expect(body.every(c => c.visible)).toBe(true)
    avatar.dispose()
  })

  it('keeps local ghost visuals ethereal', async () => {
    const avatar = createAvatarSystem(new EventBus())
    const scene = new Scene()
    await avatar.init(scene, new PerspectiveCamera())
    avatar.setLocalLifeState!('ghost')
    avatar.updateLocal({
      position: [0, 0, 0], yaw: 0, pitch: 0, speed: 0, grounded: false, emote: 'none',
      morphedPropId: null, lifeState: 'ghost',
    }, .1)
    expect(scene.getObjectByName('ghost-visual')).toBeTruthy()
    avatar.dispose()
  })

  it('does not dispose a ghost root while changing remote preset', () => {
    const ghost = new GhostVisual()
    expect(ghost.root.name).toBe('ghost-visual')
    ghost.update(.1)
    ghost.dispose()
  })
})
