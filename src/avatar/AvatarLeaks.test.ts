import { BufferGeometry, CanvasTexture, Group, Material, Mesh, PerspectiveCamera, Scene, SpriteMaterial, Texture } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import type { RemotePlayerState } from '../types/network'
import { createAvatarSystem, Nameplate, SpeechBubble } from './index'
import { showSpeechBubble } from './SpeechBubble'

function createCanvasEnv() {
  let canvasCreates = 0
  const createContext = () => ({
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 24 })),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    textAlign: '',
    textBaseline: '',
  })
  const previous = (globalThis as Record<string, unknown>).document
  const mockDoc = {
    createElement: vi.fn((tag: string) => {
      if (tag === 'canvas') {
        canvasCreates++
        return { width: 0, height: 0, getContext: () => createContext() }
      }
      return { style: {} }
    }),
  }
  ;(globalThis as Record<string, unknown>).document = mockDoc
  return {
    getCanvasCreates: () => canvasCreates,
    restore: () => {
      ;(globalThis as Record<string, unknown>).document = previous
    },
  }
}

function remotePlayer(peerId: string, lifeState: 'alive' | 'downed' | 'ghost' = 'alive'): RemotePlayerState {
  return {
    peerId,
    nickname: '同学-' + peerId,
    presetId: 'hnu-sakura',
    role: 'spectator',
    updatedAt: Date.now(),
    pose: {
      position: [10, 0, 10],
      yaw: 0,
      pitch: 0,
      speed: 0,
      grounded: true,
      emote: 'none',
      morphedPropId: null,
      lifeState,
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Avatar GPU texture & sprite leak elimination', () => {
  it('disposes every CanvasTexture and SpriteMaterial across 50 SpeechBubble replacement & expiration cycles', () => {
    const env = createCanvasEnv()
    const textureDispose = vi.spyOn(CanvasTexture.prototype, 'dispose')
    const materialDispose = vi.spyOn(SpriteMaterial.prototype, 'dispose')
    const root = new Group()
    const now = Date.now()

    try {
      // 25 replacement cycles (each new bubble disposes the prior one)
      for (let i = 0; i < 25; i++) {
        showSpeechBubble(root, {
          id: 'replace-' + i,
          text: '聊天消息 #' + i,
          channel: 'all',
          expiresAt: now + 5000,
        })
      }
      // 24 replaced so far; expire the 25th cleanly via update()
      const lastReplaced = root.userData.speechBubble as SpeechBubble
      expect(lastReplaced.update(now + 6000)).toBe(false)
      expect(root.userData.speechBubble).toBeUndefined()
      expect(textureDispose).toHaveBeenCalledTimes(25)
      expect(materialDispose).toHaveBeenCalledTimes(25)

      // 25 expiration cycles (each bubble expires on update and immediately disposes)
      for (let i = 0; i < 25; i++) {
        const bubble = showSpeechBubble(root, {
          id: 'expire-' + i,
          text: '到期消息 #' + i,
          channel: i % 2 === 0 ? 'sos' : 'all',
          expiresAt: now + 1000,
        })
        expect(bubble.update(now + 1500)).toBe(false)
        // Double-dispose after expiration must be a safe no-op
        bubble.dispose()
      }

      expect(textureDispose).toHaveBeenCalledTimes(50)
      expect(materialDispose).toHaveBeenCalledTimes(50)
      expect(root.children).toHaveLength(0)
    } finally {
      env.restore()
    }
  })

  it('disposes previous CanvasTexture on every Nameplate redraw and reuses canvas across 50 cycles', () => {
    const env = createCanvasEnv()
    const textureDispose = vi.spyOn(CanvasTexture.prototype, 'dispose')
    const materialDispose = vi.spyOn(SpriteMaterial.prototype, 'dispose')

    try {
      const plate = new Nameplate('初始昵称', 'spectator', false)
      expect(env.getCanvasCreates()).toBe(1)

      // 50 HP / role / style redraws on the same Nameplate
      for (let i = 1; i <= 50; i++) {
        plate.update('战友', false, {
          avatar: true,
          mapDot: true,
          bubble: true,
          nameplate: true,
          opacity: 1,
          depthTest: i % 2 === 0,
          style: i % 2 === 0 ? 'combat' : 'downed',
          lifeState: i % 2 === 0 ? 'alive' : 'downed',
          hp: 100 - i,
          downedTimeLeft: i,
        })
      }

      // 1 initial texture + 50 redraws => 50 previous textures disposed immediately
      expect(textureDispose).toHaveBeenCalledTimes(50)
      // Same single DOM <canvas> element reused across all 50 redraws!
      expect(env.getCanvasCreates()).toBe(1)

      plate.dispose()
      // Final active texture + sprite material disposed cleanly
      expect(textureDispose).toHaveBeenCalledTimes(51)
      expect(materialDispose).toHaveBeenCalledTimes(1)

      // Creating a new Nameplate in the same document reuses the pooled canvas
      const second = new Nameplate('复用画布', 'seeker', false)
      expect(env.getCanvasCreates()).toBe(1)
      second.dispose()
      expect(textureDispose).toHaveBeenCalledTimes(52)
      expect(materialDispose).toHaveBeenCalledTimes(2)
    } finally {
      env.restore()
    }
  })

  it('frees every geometry, material, texture, nameplate, ghost visual and speech bubble on removeRemotePlayer & dispose', async () => {
    const env = createCanvasEnv()
    const geoDispose = vi.spyOn(BufferGeometry.prototype, 'dispose')
    const matDispose = vi.spyOn(Material.prototype, 'dispose')
    const texDispose = vi.spyOn(Texture.prototype, 'dispose')
    const bus = new EventBus()
    const avatar = createAvatarSystem(bus)
    const scene = new Scene()

    try {
      await avatar.init(scene, new PerspectiveCamera())
      const peer = remotePlayer('p1', 'alive')
      avatar.syncRemotePlayers([peer], 0.016)
      avatar.showSpeechBubble!('p1', { id: 'm1', text: '测试释放', channel: 'all', expiresAt: Date.now() + 5000 })

      // Transition remote player through downed + ghost so downed ring and ghost visual are also allocated
      avatar.syncRemotePlayers([remotePlayer('p1', 'downed')], 0.016)
      avatar.syncRemotePlayers([remotePlayer('p1', 'ghost')], 0.016)

      const beforeGeo = geoDispose.mock.calls.length
      const beforeMat = matDispose.mock.calls.length
      const beforeTex = texDispose.mock.calls.length

      avatar.removeRemotePlayer('p1')
      expect(geoDispose.mock.calls.length).toBeGreaterThan(beforeGeo)
      expect(matDispose.mock.calls.length).toBeGreaterThan(beforeMat)
      expect(texDispose.mock.calls.length).toBeGreaterThan(beforeTex)
      expect(scene.children.some(c => c.userData.peerId === 'p1')).toBe(false)

      // Shared toon ramp texture must remain alive for the local avatar
      const localRoot = scene.children.find(c => c.userData.isLocal) as Group
      expect(localRoot).toBeTruthy()
      let foundSharedRamp = false
      localRoot.traverse(obj => {
        const mesh = obj as Mesh
        const mat = mesh.material as { gradientMap?: Texture } | undefined
        if (mat?.gradientMap?.userData?.shared) foundSharedRamp = true
      })
      expect(foundSharedRamp).toBe(true)

      avatar.dispose()
      expect(scene.children).toHaveLength(0)
    } finally {
      env.restore()
    }
  })
})
