import type { ITransport, NetworkMessage, TransportHandlers } from '../types/network'
import { DirectPeer } from './DirectPeer'
import { MqttRelayTransport, randomId } from './MqttRelayTransport'
import { decodePose, encodePose } from './PoseCodec'
import { parseRoomCode, ROOM_CODE_ERROR } from './RoomCode'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const CHUNK = 15000
const MAX_STATE = 1024 * 1024
const WINDOW = 512
const ADDRESS = /^[a-f0-9]{16}$/
enum Kind { Hi = 1, Bye, Pose, Event, Signal, Fragment, Compressed }

interface Peer {
  gzip?: boolean
  lastSeen: number
  direct: DirectPeer
  lastPose?: { time: number; bytes: Uint8Array }
  assembly?: { id: number; chunks: Map<number, Uint8Array> }
}

// A high watermark prevents delayed duplicates from being accepted again after eviction.
class SequenceWindow {
  private retired = 0
  private latest = 0
  private readonly seen = new Uint32Array(WINDOW)
  accept(seq: number) {
    if (seq <= this.retired || seq <= this.latest - WINDOW || this.seen[seq % WINDOW] === seq) return false
    this.latest = Math.max(this.latest, seq)
    this.seen[seq % WINDOW] = seq
    return true
  }
  retire() {
    this.retired = this.latest
  }
}

function samePose(a: Uint8Array, b: Uint8Array) {
  // updatedAt alone (bytes 24-31) changes on every stationary frame.
  return a.length === b.length && a.every((v, i) => (i >= 24 && i < 32) || v === b[i])
}

async function transform(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    length += value.length
    if (length > MAX_STATE) {
      await reader.cancel()
      throw new Error('Oversized snapshot')
    }
    chunks.push(value)
  }
  const result = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.length
  }
  return result
}

class Room {
  readonly id = randomId()
  private readonly peers = new Map<string, Peer>()
  private readonly windows = new Map<string, SequenceWindow>()
  private readonly capabilities = Uint8Array.of(Number(typeof DecompressionStream !== 'undefined'))
  private readonly relay: MqttRelayTransport
  private readonly timer: ReturnType<typeof setInterval>
  private seq = 0
  private closed = false
  private online = false
  private reject?: (error: Error) => void
  readonly ready: Promise<string>

  constructor(code: string, private readonly handlers: TransportHandlers) {
    handlers.onStatus('connecting')
    let resolve!: (id: string) => void
    this.ready = new Promise((ok, fail) => { resolve = ok; this.reject = fail })
    this.relay = new MqttRelayTransport(code, bytes => this.receive(bytes), online => {
      // A local network outage is not evidence that the host left.
      if (online) for (const peer of this.peers.values()) peer.lastSeen = Date.now()
      this.online = online
      handlers.onStatus(online ? 'connected' : 'reconnecting')
      if (online) resolve(this.id)
    }, () => this.publish(Kind.Hi, this.capabilities))

    let ticks = 0
    this.timer = setInterval(() => {
      if (!this.online) return
      if (++ticks % 3 === 0) this.publish(Kind.Hi, this.capabilities)
      const expired: string[] = []
      for (const [id, peer] of this.peers) {
        if (Date.now() - peer.lastSeen >= 10000) expired.push(id)
      }
      if (expired.length) this.remove(expired)
    }, 1000)
    globalThis.addEventListener?.('pagehide', this.pageHide)
  }

  private readonly pageHide = (event: PageTransitionEvent) => {
    if (!event.persisted) this.close()
  }

  private remove(ids: string[]) {
    for (const id of ids) {
      const peer = this.peers.get(id)
      this.peers.delete(id)
      this.windows.get(id)?.retire()
      peer?.direct.close()
    }
    if (this.handlers.onPeersExpired) this.handlers.onPeersExpired(ids)
    else for (const id of ids) this.handlers.onPeerLeave(id)
  }

  // Shared binary envelope: kind + addressed bit, uint32 message ID, 16-byte
  // sender, optional 16-byte recipient. All broker copies share one ID.
  private publish(kind: Kind, data?: Uint8Array, target?: string) {
    if (this.closed || !this.online) return
    const offset = target ? 37 : 21
    const bytes = new Uint8Array(offset + (data?.length ?? 0))
    bytes[0] = kind | (target ? 128 : 0)
    new DataView(bytes.buffer).setUint32(1, ++this.seq)
    bytes.set(encoder.encode(this.id), 5)
    if (target) bytes.set(encoder.encode(target), 21)
    if (data) bytes.set(data, offset)
    this.relay.publish(bytes, kind !== Kind.Pose)
  }

  private pose(id: string, bytes: Uint8Array) {
    const player = decodePose(bytes, id)
    if (player) this.handlers.onMessage(id, { type: 'pose', player })
  }

  private join(id: string): Peer {
    const direct = new DirectPeer(this.id < id,
      signal => this.publish(Kind.Signal, encoder.encode(JSON.stringify(signal)), id),
      bytes => {
        const peer = this.peers.get(id)
        if (!peer) return
        peer.lastSeen = Date.now()
        this.pose(id, bytes)
      },
      open => {
        const peer = this.peers.get(id)
        if (!peer) return
        peer.lastPose = undefined
        this.handlers.onPath?.(id, open)
      })
    const peer = { lastSeen: Date.now(), direct }
    this.peers.set(id, peer)
    // Answer the first announcement immediately, even before the next heartbeat.
    this.publish(Kind.Hi, this.capabilities, id)
    this.handlers.onPeerJoin(id)
    return peer
  }

  private receive(bytes: Uint8Array) {
    if (this.closed || bytes.length < 21) return
    const kind = bytes[0] & 127
    const addressed = bytes[0] & 128
    if (kind < Kind.Hi || kind > Kind.Compressed || (addressed && bytes.length < 37)) return
    const seq = new DataView(bytes.buffer, bytes.byteOffset).getUint32(1)
    let id: string
    try {
      id = decoder.decode(bytes.subarray(5, 21))
      if (addressed && decoder.decode(bytes.subarray(21, 37)) !== this.id) return
    } catch { return }
    if (!ADDRESS.test(id) || id === this.id) return
    let window = this.windows.get(id)
    if (!window) {
      if (this.windows.size >= 256) {
        const retired = [...this.windows.keys()].find(key => !this.peers.has(key))
        if (!retired) return
        this.windows.delete(retired)
      }
      window = new SequenceWindow()
      this.windows.set(id, window)
    }
    if (!window.accept(seq)) return
    if (kind === Kind.Bye) {
      if (this.peers.has(id)) this.remove([id])
      else window.retire()
      return
    }
    if (!this.peers.has(id) && this.peers.size >= 64) return
    // A host reply can beat its next presence heartbeat on another broker.
    const peer = this.peers.get(id) ?? this.join(id)
    peer.lastSeen = Date.now()
    const data = bytes.subarray(addressed ? 37 : 21)
    if (kind === Kind.Hi) {
      peer.gzip = data[0] === 1
      return
    }
    if (kind === Kind.Pose) return this.pose(id, data)
    if (kind === Kind.Fragment) return this.fragment(id, peer, data)
    if (kind === Kind.Compressed) {
      if (typeof DecompressionStream !== 'undefined') {
        void transform(data.slice(), new DecompressionStream('gzip')).then(raw => {
          if (this.peers.get(id) === peer) this.json(id, peer, raw, false)
        }).catch(() => {})
      }
      return
    }
    this.json(id, peer, data, kind === Kind.Signal)
  }

  private json(id: string, peer: Peer, data: Uint8Array, signal: boolean) {
    let value: unknown
    try { value = JSON.parse(decoder.decode(data)) } catch { return }
    if (signal) void peer.direct.accept(value)
    else this.handlers.onMessage(id, value)
  }

  private fragment(id: string, peer: Peer, data: Uint8Array) {
    if (data.length < 7 || data.length > CHUNK + 6) return
    const key = new DataView(data.buffer, data.byteOffset).getUint32(0)
    const index = data[4], count = data[5]
    if (index >= count || count > Math.ceil(MAX_STATE / CHUNK)) return
    if (peer.assembly && peer.assembly.id > key) return
    if (peer.assembly?.id !== key) peer.assembly = { id: key, chunks: new Map() }
    const { chunks } = peer.assembly
    chunks.set(index, data.slice(6))
    if (chunks.size !== count) return
    const raw = new Uint8Array(CHUNK * count)
    let length = 0
    for (let i = 0; i < count; i++) {
      const chunk = chunks.get(i)
      if (!chunk) return
      raw.set(chunk, length)
      length += chunk.length
    }
    peer.assembly = undefined
    if (length <= MAX_STATE) this.json(id, peer, raw.subarray(0, length), false)
  }

  private sendEvent(bytes: Uint8Array, target?: string) {
    if (bytes.length <= CHUNK) return this.publish(Kind.Event, bytes, target)
    const count = Math.ceil(bytes.length / CHUNK)
    const key = this.seq + 1
    for (let i = 0; i < count; i++) {
      const data = bytes.subarray(i * CHUNK, (i + 1) * CHUNK)
      const part = new Uint8Array(data.length + 6)
      new DataView(part.buffer).setUint32(0, key)
      part.set([i, count], 4)
      part.set(data, 6)
      this.publish(Kind.Fragment, part, target)
    }
  }

  send(message: NetworkMessage, target?: string) {
    if (!this.peers.size || (target && !this.peers.has(target))) return
    if (message.type !== 'pose') {
      // Presence already keeps the broker session alive while the engine is paused.
      if (message.type === 'heartbeat') return
      const bytes = encoder.encode(JSON.stringify(message))
      if (bytes.length > MAX_STATE) return
      if (message.type === 'snapshot' && bytes.length > 4096 && typeof CompressionStream !== 'undefined'
        && (target ? this.peers.get(target)?.gzip : [...this.peers.values()].every(peer => peer.gzip))) {
        void transform(bytes, new CompressionStream('gzip')).then(compressed => {
          if (compressed.length <= CHUNK) this.publish(Kind.Compressed, compressed, target)
          else this.sendEvent(bytes, target)
        }).catch(() => this.sendEvent(bytes, target))
      } else this.sendEvent(bytes, target)
      return
    }
    const bytes = encodePose(message.player)
    const now = Date.now()
    const recipients: string[] = []
    for (const [id, peer] of this.peers) {
      if (target && id !== target) continue
      if (peer.direct.send(bytes)) continue
      const last = peer.lastPose
      if (last && now - last.time < (samePose(bytes, last.bytes) ? 1000 : 90)) continue
      peer.lastPose = { time: now, bytes }
      recipients.push(id)
    }
    if (recipients.length === this.peers.size && !target) this.publish(Kind.Pose, bytes)
    else for (const id of recipients) this.publish(Kind.Pose, bytes, id)
  }

  close() {
    if (this.closed) return
    this.publish(Kind.Bye)
    this.closed = true
    this.reject?.(new Error('已取消连接'))
    globalThis.removeEventListener?.('pagehide', this.pageHide)
    clearInterval(this.timer)
    this.relay.close()
    const peers = [...this.peers.values()]
    this.peers.clear()
    peers.forEach(peer => peer.direct.close())
    this.handlers.onStatus('offline')
  }
}

export class P2PTransport implements ITransport {
  readonly managesPresence = true
  private active?: Room

  async connect(roomCode: string, handlers: TransportHandlers) {
    const code = parseRoomCode(roomCode)
    if (!code) throw new Error(ROOM_CODE_ERROR)
    this.active?.close()
    this.active = new Room(code, handlers)
    return this.active.ready
  }

  send(message: NetworkMessage, peerId?: string) {
    this.active?.send(message, peerId)
  }

  async disconnect() {
    this.active?.close()
    this.active = undefined
  }
}
