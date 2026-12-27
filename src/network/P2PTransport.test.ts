import { afterEach, describe, expect, it, vi } from 'vitest'
import { getRelaySockets, joinRoom } from '@trystero-p2p/mqtt'
import type { Room } from '@trystero-p2p/mqtt'
import type { RemotePlayerState, TransportHandlers } from '../types/network'
import { P2PTransport, RELAY_URLS, RTC_CONFIG } from './P2PTransport'
import { decodePose, encodePose, MAX_POSE_BYTES } from './PoseCodec'
import { CHANNELS, EMOTES, isNetworkMessage, LIFE_STATES, ROLES } from './Protocol'

vi.mock('@trystero-p2p/mqtt', () => ({ joinRoom: vi.fn(), getRelaySockets: vi.fn() }))
afterEach(() => {
  vi.resetAllMocks()
  vi.useRealTimers()
})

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

  it('round trips every life state and channel, explicit bubble removals, sparse stats and long Unicode', () => {
    for (const lifeState of LIFE_STATES) {
      for (const channel of CHANNELS) {
        const speech = { channel, text: '救我！'.repeat(80), id: '麦'.repeat(128), expiresAt: Date.now() + 5500 }
        for (const speechBubble of [undefined, null, speech]) {
          const pose = {
            ...base.pose, lifeState, hp: 12.25, maxHp: 100, downedTimeLeft: 11.45, speechBubble,
            morphedPropId: '伪'.repeat(128),
          }
          const bytes = encodePose({ ...base, role: 'seeker', pose })
          expect(bytes.length).toBeLessThanOrEqual(MAX_POSE_BYTES)
          const framed = new Uint8Array(bytes.length + 3)
          framed.set(bytes, 3)
          const player = decodePose(framed.subarray(3), 'peer')
          expect(player?.pose).toEqual(pose)
          expect(player?.role).toBe('seeker')
          expect(isNetworkMessage({ type: 'pose', player })).toBe(true)
        }
      }
    }
    for (const fields of [{ hp: 0 }, { maxHp: 500 }, { downedTimeLeft: 0 }, { speechBubble: null }]) {
      const pose = { ...base.pose, ...fields }
      expect(decodePose(encodePose({ ...base, pose }), 'peer')?.pose).toEqual(pose)
    }
  })

  it('rejects truncated extension fields, unknown channels and malformed speech lengths', () => {
    const bytes = encodePose({
      ...base,
      pose: {
        ...base.pose, lifeState: 'ghost', hp: 0, maxHp: 100, downedTimeLeft: 0,
        speechBubble: { id: 'msg', text: '幽灵频道', expiresAt: Date.now(), channel: 'ghost' },
      },
    })
    for (let end = 33; end < bytes.length; end++) expect(decodePose(bytes.subarray(0, end), 'peer')).toBeNull()
    bytes[33] = 0xff
    expect(decodePose(bytes, 'peer')).toBeNull()
    bytes[33] = 0
    expect(decodePose(bytes, 'peer')).toBeNull()
    expect(decodePose(new Uint8Array(MAX_POSE_BYTES + 1), 'peer')).toBeNull()
  })
})

function mqtt(socket: EventTarget, ...bytes: number[]) {
  socket.dispatchEvent(new MessageEvent('message', { data: new Uint8Array(bytes).buffer }))
}

function fakeRoom(subscribe = true) {
  const socket = new EventTarget() as WebSocket
  vi.mocked(getRelaySockets).mockImplementationOnce(() => {
    if (subscribe) queueMicrotask(() => mqtt(socket, 0x90, 4, 0, 1, 0, 0))
    return { [RELAY_URLS[0]]: socket }
  })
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
  return { room, channels, socket }
}

function listeners(): TransportHandlers {
  return { onStatus: vi.fn(), onPeerJoin: vi.fn(), onPeerLeave: vi.fn(), onError: vi.fn(), onMessage: vi.fn() }
}

describe('P2PTransport', () => {
  it('waits beyond local identity and CONNACK until one healthy relay acknowledges discovery', async () => {
    vi.useFakeTimers()
    const { socket } = fakeRoom(false)
    const backup = new EventTarget() as WebSocket
    vi.mocked(getRelaySockets).mockReturnValue({ [RELAY_URLS[1]]: backup })
    const adapter = new P2PTransport()
    const handlers = listeners()
    const started = adapter.connect('HNU66', handlers)
    await vi.advanceTimersByTimeAsync(0)
    mqtt(socket, 0x20, 2, 0, 0)
    mqtt(socket, 0x90, 4, 0, 1, 0, 128)
    await vi.advanceTimersByTimeAsync(500)
    expect(handlers.onStatus).not.toHaveBeenCalledWith('connected')
    mqtt(backup, 0x90, 4, 0, 2, 0, 0)
    await expect(started).resolves.toBe('transport-id')
    expect(handlers.onStatus).toHaveBeenCalledWith('connected')
    expect(vi.getTimerCount()).toBe(0)
    await adapter.disconnect()
  })

  it('reports all-relay failure and cancels pending discovery on leave without leaking timers', async () => {
    vi.useFakeTimers()
    for (const failure of [true, false]) {
      const { room } = fakeRoom(false)
      const adapter = new P2PTransport()
      const handlers = listeners()
      const started = adapter.connect('HNU666', handlers)
      await vi.advanceTimersByTimeAsync(0)
      if (failure) {
        for (const [listener] of room.onError.mock.calls) listener({ code: 'relay-failed' })
      } else await adapter.disconnect()
      await expect(started).rejects.toThrow(failure ? /信令/ : /取消/)
      expect(handlers.onStatus).not.toHaveBeenCalledWith('connected')
      expect(room.leave).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    }
  })

  it('sends V2 pose, speech and combat fields over the bounded WebRTC channels', async () => {
    const { channels } = fakeRoom()
    const adapter = new P2PTransport()
    const handlers = listeners()
    await adapter.connect('HNU2', handlers)
    const speechBubble = { id: 'note', text: '悄'.repeat(240), channel: 'ghost' as const, expiresAt: Date.now() + 5000 }
    const pose = { ...base.pose, lifeState: 'ghost' as const, hp: 0, maxHp: 100, downedTimeLeft: 0, speechBubble }
    const message = { ...speechBubble, senderId: 'peer', senderName: '同学', timestamp: Date.now(), bubble: true }
    adapter.send({ type: 'pose', player: { ...base, pose } })
    adapter.send({ type: 'chat', message })
    adapter.send({ type: 'action', action: { type: 'pvp-sos', activeUntil: Date.now() + 5000 } }, 'host')
    for (const name of ['pose', 'chat', 'action']) {
      const channel = channels.get(name)!
      const [payload, options] = channel.send.mock.calls[0] as unknown as [Uint8Array, { target?: string }]
      if (name === 'pose') {
        expect(payload.byteLength).toBeGreaterThan(545)
        expect(channel.onReceive.mock.calls[0][0]({ byteLength: payload.byteLength })).toBe(true)
      }
      if (name === 'action') expect(options.target).toBe('host')
      channel.onMessage.mock.calls[0][0](payload, { peerId: 'peer' })
    }
    expect(handlers.onMessage).toHaveBeenNthCalledWith(1, 'peer', expect.objectContaining({
      type: 'pose', player: expect.objectContaining({ pose }),
    }))
    expect(handlers.onMessage).toHaveBeenNthCalledWith(2, 'peer', { type: 'chat', message })
    expect(handlers.onMessage).toHaveBeenNthCalledWith(3, 'peer', { type: 'action', action: expect.objectContaining({ type: 'pvp-sos' }) })
    await adapter.disconnect()
  })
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
