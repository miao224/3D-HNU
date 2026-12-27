import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NetworkMessage, RemotePlayerState, TransportHandlers } from '../types/network'
import { prepareRelay, RELAY_URLS } from './MqttRelayTransport'
import { flushRelay, relayFixture } from './relayFixture'
import { P2PTransport } from './P2PTransport'
import { decodePose, encodePose, MAX_POSE_BYTES } from './PoseCodec'
import { CHANNELS, EMOTES, isNetworkMessage, LIFE_STATES, ROLES } from './Protocol'

afterEach(() => {
  vi.unstubAllGlobals()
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
function listeners(): TransportHandlers {
  return { onStatus: vi.fn(), onPath: vi.fn(), onPeerJoin: vi.fn(), onPeerLeave: vi.fn(), onError: vi.fn(), onMessage: vi.fn() }
}

async function pair() {
  const a = new P2PTransport(), b = new P2PTransport()
  const left = listeners(), right = listeners()
  const id = await a.connect('hnu2', left)
  const other = await b.connect('HNU2', right)
  await flushRelay()
  return { a, b, left, right, id, other }
}

describe('hybrid transport', () => {
  it('uses parallel anonymous sockets, waits for a matching SUBACK, parses split frames and retries failed brokers', async () => {
    vi.useFakeTimers()
    const sockets = relayFixture(false)
    prepareRelay()
    await flushRelay()
    expect(sockets.map(s => s.url)).toEqual(RELAY_URLS)
    for (const socket of sockets) expect(socket.sent.map(p => p[0])).toEqual([16])
    const transport = new P2PTransport(), handlers = listeners()
    const ready = transport.connect('hnu2', handlers)
    for (const socket of sockets) socket.receive(32, 2, 0, 0)
    expect(new TextDecoder().decode(sockets[0].sent[1].subarray(6, -1))).toBe('3dhnu/v2/7f75b75e/HNU2')
    sockets[0].receive(144, 3, 0, 1, 128)
    sockets[1].receive(144, 3, 0, 2, 0)
    sockets[2].receive(144, 3, 0)
    expect(handlers.onStatus).not.toHaveBeenCalledWith('connected')
    sockets[2].receive(1, 1, 208, 0)
    await ready
    expect(handlers.onStatus).toHaveBeenCalledWith('connected')
    expect(sockets[2].sent.at(-1)![0]).toBe(0x32)
    sockets[2].onclose?.()
    expect(handlers.onStatus).toHaveBeenLastCalledWith('reconnecting')
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets.length).toBe(6)
    sockets[3].receive(32, 2, 0, 0, 144, 3, 0, 1, 0)
    expect(handlers.onStatus).toHaveBeenLastCalledWith('connected')
    await transport.disconnect()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels stalled startup and never reuses an old subscription', async () => {
    vi.useFakeTimers()
    const sockets = relayFixture(false)
    const transport = new P2PTransport()
    const failed = expect(transport.connect('HNU2', listeners())).rejects.toThrow(/取消/)
    await vi.advanceTimersByTimeAsync(22000)
    await transport.disconnect()
    await failed
    expect(sockets.every(s => s.readyState === 3)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('deduplicates announcements, targeted events, and bye across brokers including delayed copies', async () => {
    const sockets = relayFixture()
    const { a, b, left, right, other } = await pair()
    expect(left.onPeerJoin).toHaveBeenCalledExactlyOnceWith(other)
    expect(right.onPeerJoin).toHaveBeenCalledOnce()
    const third = new P2PTransport(), observer = listeners()
    const id = await third.connect('HNU2', observer)
    await flushRelay()
    a.send({ type: 'sync-request' })
    await flushRelay()
    b.send({ type: 'action', action: { type: 'detonate' } })
    third.send({ type: 'action', action: { type: 'detonate' } })
    await flushRelay()
    expect(left.onMessage).toHaveBeenCalledTimes(2)
    expect(left.onMessage).toHaveBeenCalledWith(id, { type: 'action', action: { type: 'detonate' } })
    const previous = sockets[3].sent.at(-1)!
    const message = { id: 'chat', text: '你好', senderId: 'a', senderName: '甲', timestamp: 123 }
    a.send({ type: 'chat', message }, other)
    await flushRelay()
    expect(right.onMessage).toHaveBeenCalledWith(expect.any(String), { type: 'chat', message })
    expect(observer.onMessage).not.toHaveBeenCalledWith(expect.any(String), { type: 'chat', message })
    await b.disconnect()
    sockets[0].receive(...previous)
    expect(left.onPeerLeave).toHaveBeenCalledExactlyOnceWith(other)
    expect(left.onPeerJoin).toHaveBeenCalledTimes(2)
    expect(left.onMessage).toHaveBeenCalledTimes(2)
    await a.disconnect()
    await third.disconnect()
  })

  it('refreshes every 3 seconds and expires a silent peer after 10 seconds', async () => {
    vi.useFakeTimers()
    const sockets = relayFixture()
    const { a, b, left, other } = await pair()
    await vi.advanceTimersByTimeAsync(12000)
    expect(left.onPeerLeave).not.toHaveBeenCalled()
    for (const s of sockets.slice(3)) s.silent = true
    await vi.advanceTimersByTimeAsync(9999)
    expect(left.onPeerLeave).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(left.onPeerLeave).toHaveBeenCalledExactlyOnceWith(other)
    await a.disconnect()
    await b.disconnect()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('caps moving relay poses at 10 Hz, idles at 1 Hz, preserves extended poses and never delays events', async () => {
    vi.useFakeTimers()
    const sockets = relayFixture()
    const { a, b, right, id } = await pair()
    for (let i = 0; i < 40; i++) {
      a.send({ type: 'pose', player: { ...base, pose: { ...base.pose, yaw: Math.min(18, i) }, updatedAt: base.updatedAt + i } })
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(right.onMessage).toHaveBeenCalledTimes(11)
    const frames = sockets[0].sent.filter(p => p[0] === 0x30)
    expect(frames).toHaveLength(11)
    expect(frames[0].length).toBeLessThan(100)
    const pose = { ...base.pose, hp: 0, lifeState: 'ghost' as const, speechBubble: {
      id: 'msg', text: '幽灵', channel: 'ghost' as const, expiresAt: Date.now() + 5000,
    } }
    a.send({ type: 'pose', player: { ...base, pose } })
    a.send({ type: 'action', action: { type: 'detonate' } })
    await flushRelay()
    expect(right.onMessage).toHaveBeenNthCalledWith(12, id, expect.objectContaining({ player: expect.objectContaining({ pose }) }))
    expect(right.onMessage).toHaveBeenLastCalledWith(id, { type: 'action', action: { type: 'detonate' } })
    await a.disconnect()
    await b.disconnect()
  })

  it('fragments large snapshots below 16 KiB and assembles the event only once without CompressionStream', async () => {
    const sockets = relayFixture()
    vi.stubGlobal('CompressionStream', undefined)
    const { a, b, right, id } = await pair()
    const snapshot = { toppledTreeIds: Array.from({ length: 1000 }, (_, n) => 'campus-tree-very-long-id-' + n) }
    a.send({ type: 'snapshot', snapshot } as NetworkMessage)
    await flushRelay()
    expect(sockets[0].sent.length).toBeGreaterThan(5)
    expect(sockets.every(s => s.sent.every(p => p.length < 16384))).toBe(true)
    expect(right.onMessage).toHaveBeenCalledExactlyOnceWith(id, { type: 'snapshot', snapshot })
    await a.disconnect()
    await b.disconnect()
  })

  it('compresses large snapshots when supported and decodes the original state once', async () => {
    const sockets = relayFixture()
    const { a, b, right, id } = await pair()
    const snapshot = { toppledTreeIds: Array.from({ length: 1000 }, (_, n) => 'tree-' + n) }
    const before = sockets[0].sent.length
    a.send({ type: 'snapshot', snapshot } as NetworkMessage)
    await vi.waitFor(() => expect(right.onMessage).toHaveBeenCalledExactlyOnceWith(id, { type: 'snapshot', snapshot }))
    const published = sockets[0].sent.slice(before).filter(packet => packet[0] === 0x32)
    expect(published).toHaveLength(1)
    expect(published[0].length).toBeLessThan(4096)
    await a.disconnect()
    await b.disconnect()
  })

  it('keeps the relay usable through an ICE setup error and skips old replays beyond the dedup window', async () => {
    const sockets = relayFixture()
    vi.stubGlobal('RTCPeerConnection', class {
      constructor() { throw new Error('blocked') }
    })
    const { a, b, right } = await pair()
    a.send({ type: 'action', action: { type: 'detonate' } })
    const delayed = sockets[0].sent.at(-1)!
    for (let i = 0; i < 512; i++) a.send({ type: 'sync-request' })
    await flushRelay()
    sockets[3].receive(...delayed)
    expect(right.onMessage).toHaveBeenCalledTimes(513)
    expect(right.onError).not.toHaveBeenCalled()
    expect(right.onPeerLeave).not.toHaveBeenCalled()
    await a.disconnect()
    await b.disconnect()
  })

  it('upgrades only movement and immediately restores relay poses on channel failure', async () => {
    relayFixture()
    const channel = { label: 'pose', readyState: 'open', bufferedAmount: 0, send: vi.fn(), close: vi.fn(), onopen: () => {}, onclose: () => {} }
    vi.stubGlobal('RTCPeerConnection', class {
      createDataChannel() { return channel }
      async setLocalDescription() {}
      close() {}
    })
    const { a, b, left, right, id, other } = await pair()
    const [out, sender, receiver] = id < other ? [a, left, right] as const : [b, right, left] as const
    channel.onopen()
    expect(sender.onPath).toHaveBeenCalledWith(expect.any(String), true)
    out.send({ type: 'pose', player: base })
    out.send({ type: 'pose', player: base })
    out.send({ type: 'action', action: { type: 'detonate' } })
    await flushRelay()
    expect(channel.send).toHaveBeenCalledTimes(2)
    expect(receiver.onMessage).toHaveBeenCalledOnce()
    channel.onclose()
    expect(sender.onPath).toHaveBeenLastCalledWith(expect.any(String), false)
    out.send({ type: 'pose', player: base })
    await flushRelay()
    expect(receiver.onMessage).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ type: 'pose' }))
    expect(sender.onError).not.toHaveBeenCalled()
    await a.disconnect()
    await b.disconnect()
  })
})
