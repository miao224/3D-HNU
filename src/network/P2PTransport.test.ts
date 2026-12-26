import { afterEach, describe, expect, it, vi } from 'vitest'
import { joinRoom } from '@trystero-p2p/mqtt'
import type { Room } from '@trystero-p2p/mqtt'
import type { RemotePlayerState, TransportHandlers } from '../types/network'
import { P2PTransport, RELAY_URLS, RTC_CONFIG } from './P2PTransport'
import { decodePose, encodePose } from './PoseCodec'
import { EMOTES, isNetworkMessage, ROLES } from './Protocol'

vi.mock('@trystero-p2p/mqtt', () => ({ joinRoom: vi.fn() }))
afterEach(() => vi.resetAllMocks())

const base: RemotePlayerState = {
  peerId: 'peer-A', nickname: 'private', presetId: 'tech-hoodie', updatedAt: 1_835_158_079_813,
  pose: { position: [-234.25, 0, 16.125], yaw: 1, pitch: -0.25, speed: 5.5, grounded: true, emote: 'none', morphedPropId: null },
}

describe('PoseCodec', () => {
  it('round trips all flags, non-ASCII morphs, subarrays and full millisecond timestamps', () => {
    expect(encodePose(base)).toHaveLength(33)
    for (const role of [...ROLES, undefined]) {
      for (const emote of EMOTES) {
        for (const grounded of [true, false]) {
          const pose = { ...base.pose, grounded, emote, morphedPropId: '长椅_2' }
          const bytes = encodePose({ ...base, role, pose })
          const larger = new Uint8Array(bytes.length + 7)
          larger.set(bytes, 7)
          const player = decodePose(larger.subarray(7), 'transport-id')
          expect(player).toMatchObject({ pose, role, peerId: 'transport-id', updatedAt: base.updatedAt })
          expect(player?.nickname).not.toBe(base.nickname)
          expect(isNetworkMessage({ type: 'pose', player })).toBe(true)
        }
      }
    }
  })

  it('drops invalid UTF-8, bad flags, truncated and non-finite packets', () => {
    expect(decodePose(new Uint8Array(31), 'peer')).toBeNull()
    const bytes = encodePose(base)
    bytes[32] = 255
    expect(decodePose(bytes, 'peer')).toBeNull()
    const malformed = new Uint8Array([...encodePose(base), 255])
    expect(decodePose(malformed, 'peer')).toBeNull()
    const bad = encodePose(base)
    new DataView(bad.buffer).setFloat32(0, Infinity, true)
    expect(isNetworkMessage({ type: 'pose', player: decodePose(bad, 'peer') })).toBe(false)
  })
})

function fakeRoom() {
  const channels = new Map<string, ReturnType<typeof channel>>()
  function channel() {
    return { send: vi.fn(async () => {}), onMessage: vi.fn(), onReceive: vi.fn() }
  }
  const room = {
    leave: vi.fn(async () => {}), getSelf: vi.fn(async () => ({ peerId: 'transport-id' })),
    onPeerJoin: vi.fn(), onPeerLeave: vi.fn(), onError: vi.fn(),
    makeAction: (name: string) => {
      const next = channel()
      channels.set(name, next)
      return next
    },
  }
  vi.mocked(joinRoom).mockReturnValueOnce(room as unknown as Room)
  return { room, channels }
}

function listeners(): TransportHandlers {
  return { onStatus: vi.fn(), onPeerJoin: vi.fn(), onPeerLeave: vi.fn(), onError: vi.fn(), onMessage: vi.fn() }
}

describe('P2PTransport', () => {
  it('uses the installed room API and routes targeted binary and typed data on five channels', async () => {
    const { channels } = fakeRoom()
    const handlers = listeners()
    const adapter = new P2PTransport()
    await expect(adapter.connect('ab2z', handlers)).resolves.toBe('transport-id')
    expect(joinRoom).toHaveBeenCalledWith(expect.objectContaining({
      appId: '3d-hnu-campus-v1', relayConfig: expect.objectContaining({ urls: RELAY_URLS }), rtcConfig: RTC_CONFIG,
    }), 'AB2Z')
    expect([...channels.keys()]).toEqual(['pose', 'profile', 'chat', 'state', 'action'])
    adapter.send({ type: 'pose', player: base }, 'target')
    adapter.send({ type: 'sync-request' })
    adapter.send({ type: 'action', action: { type: 'detonate' } })
    const pose = channels.get('pose')!
    expect(pose.send).toHaveBeenCalledWith(encodePose(base), expect.objectContaining({ target: 'target' }))
    expect(channels.get('state')?.send).toHaveBeenCalledWith({ type: 'sync-request' }, expect.anything())
    expect(channels.get('action')?.send).toHaveBeenCalledTimes(1)
    expect(pose.onReceive.mock.calls[0][0]({ byteLength: 60000 })).toBe(false)
    pose.onMessage.mock.calls[0][0](encodePose(base), { peerId: 'sender' })
    expect(handlers.onMessage).toHaveBeenCalledExactlyOnceWith('sender', expect.objectContaining({ type: 'pose' }))
    channels.get('state')!.onMessage.mock.calls[0][0]({ type: 'action' }, { peerId: 'sender' })
    expect(handlers.onMessage).toHaveBeenCalledOnce()
    await adapter.disconnect()
  })

  it('aborts every subscription and leaves each room once including partial setups', async () => {
    const first = fakeRoom()
    const second = fakeRoom()
    const adapter = new P2PTransport()
    const handlers = listeners()
    await adapter.connect('HNU2', handlers)
    await adapter.connect('HNU3', handlers)
    expect(first.room.leave).toHaveBeenCalledOnce()
    const channel = first.channels.get('pose')!
    expect(channel.onMessage.mock.calls[0][1].signal.aborted).toBe(true)
    channel.onMessage.mock.calls[0][0](encodePose(base), { peerId: 'late' })
    expect(handlers.onMessage).not.toHaveBeenCalled()
    await adapter.disconnect()
    await adapter.disconnect()
    expect(second.room.leave).toHaveBeenCalledOnce()

    const partial = fakeRoom()
    partial.room.getSelf.mockRejectedValueOnce(new Error('identity failed'))
    await expect(adapter.connect('HNU4', handlers)).rejects.toThrow('identity failed')
    expect(partial.room.leave).toHaveBeenCalledOnce()
  })

  it('coalesces congested poses and continues to send reliable actions', async () => {
    const { channels } = fakeRoom()
    const adapter = new P2PTransport()
    await adapter.connect('HNU2', listeners())
    const channel = channels.get('pose')!
    let resolve!: () => void
    const busy = new Promise<void>(done => { resolve = done })
    channel.send.mockReturnValueOnce(busy)
    for (let i = 0; i < 100; i++) {
      adapter.send({ type: 'pose', player: { ...base, updatedAt: base.updatedAt + i } })
    }
    adapter.send({ type: 'action', action: { type: 'detonate' } })
    expect(channels.get('action')?.send).toHaveBeenCalledTimes(1)
    expect(channel.send).toHaveBeenCalledOnce()
    resolve()
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledTimes(2))
    expect(channel.send).toHaveBeenLastCalledWith(encodePose({ ...base, updatedAt: base.updatedAt + 99 }), expect.anything())
    await adapter.disconnect()
  })
})
