import { getRelaySockets, joinRoom } from '@trystero-p2p/mqtt'
import type { MessageAction, Room } from '@trystero-p2p/mqtt'
import type { PlayerProfile } from '../types/avatar'
import type { ChatMessage, ITransport, NetworkMessage, TransportHandlers } from '../types/network'
import { decodePose, encodePose, MAX_POSE_BYTES } from './PoseCodec'
import { parseRoomCode, ROOM_CODE_ERROR } from './RoomCode'

export const P2P_APP_ID = '3d-hnu-campus-v1'
export const RELAY_URLS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
]
export const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{
    urls: [
      'stun:stun.chat.bilibili.com:3478',
      'stun:stun.hitv.com:3478',
      'stun:stun.douyucdn.cn:18000',
      'stun:stun.miwifi.com:3478',
    ],
  }],
}

type StatePacket = Extract<NetworkMessage, { type: 'host' | 'snapshot' | 'heartbeat' | 'sync-request' }>
type ActionPacket = Extract<NetworkMessage, { type: 'action' | 'demolition' }>
const MAX_STATE_BYTES = 1024 * 1024

function channels(room: Room, handlers: TransportHandlers, signal: AbortSignal) {
  // Trystero's TypeScript generics describe senders. Incoming data is still
  // untrusted and must pass the manager's schema and authority checks.
  const pose = room.makeAction<Uint8Array>('pose')
  const profile = room.makeAction<PlayerProfile>('profile')
  const chat = room.makeAction<ChatMessage>('chat')
  const state = room.makeAction<StatePacket>('state')
  const action = room.makeAction<ActionPacket>('action')

  function receive<T>(
    channel: MessageAction<T>, limit: number, decode: (data: T, id: string) => NetworkMessage | null,
  ) {
    channel.onReceive(({ byteLength }) => byteLength <= limit, { signal })
    channel.onMessage((data, { peerId }) => {
      if (signal.aborted) return
      const packet = decode(data, peerId)
      if (packet) handlers.onMessage(peerId, packet)
    }, { signal })
  }
  receive(pose, MAX_POSE_BYTES, (bytes, id) => {
    const player = decodePose(bytes, id)
    return player && { type: 'pose', player }
  })
  receive(profile, 1024, profile => ({ type: 'profile', profile }))
  receive(chat, 2048, message => ({ type: 'chat', message }))
  receive(state, MAX_STATE_BYTES, packet => {
    switch (packet?.type) {
      case 'host':
      case 'snapshot':
      case 'sync-request':
      case 'heartbeat': return packet
      default: return null
    }
  })
  receive(action, 4096, packet => packet?.type === 'action' || packet?.type === 'demolition' ? packet : null)

  return async (message: NetworkMessage, target?: string) => {
    const options = { signal, target }
    switch (message.type) {
      case 'pose': return pose.send(encodePose(message.player), options)
      case 'profile': return profile.send(message.profile, options)
      case 'chat': return chat.send(message.message, options)
      case 'action':
      case 'demolition': return action.send(message, options)
      default: return state.send(message, options)
    }
  }
}

interface Connection {
  room: Room
  abort: AbortController
  handlers: TransportHandlers
  send?: ReturnType<typeof channels>
  poseInFlight?: boolean
  nextPose?: Extract<NetworkMessage, { type: 'pose' }>
}

const errors = {
  'relay-failed': '无法连接公共信令服务，请检查网络后点「重试」。',
  'peer-connect-failed': '未能建立直连。可以切换 Wi-Fi 或手机热点后重试。',
  'handshake-failed': '联机握手失败，请双方刷新页面后重试。',
  'identity-failed': '无法创建联机身份，请使用新版浏览器重试。',
}

// getSelf() only confirms local identity. MQTT.js uses binary MQTT 3.1.1
// frames. Wait for a successful SUBACK (or a delivered announcement), never
// just an open WebSocket. One working relay is sufficient for discovery.
function waitForSignaling(room: Room, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const watching = new AbortController()
    const options = { signal: watching.signal }
    const sockets = new WeakSet<WebSocket>()
    function finish(error?: Error) {
      watching.abort()
      clearInterval(timer)
      if (error) reject(error)
      else resolve()
    }
    function onMessage({ data }: MessageEvent) {
      if (!(data instanceof ArrayBuffer)) return
      const packet = new Uint8Array(data)
      if ((packet[0] >> 4) === 3 || (packet[0] === 0x90 && packet[1] >= 3
        && packet.length >= packet[1] + 2 && packet.subarray(4, packet[1] + 2).every(qos => qos <= 2))) finish()
    }
    function watch() {
      const current = getRelaySockets()
      for (const url of RELAY_URLS) {
        const socket = current[url]
        if (!socket || sockets.has(socket)) continue
        sockets.add(socket)
        socket.addEventListener('message', onMessage, options)
      }
    }
    // A broker can reconnect with a new socket while others are pending.
    const timer = setInterval(watch, 250)
    signal.addEventListener('abort', () => finish(new Error('已取消连接')), options)
    room.onError(error => {
      if (error.code === 'relay-failed' || error.code === 'identity-failed') finish(new Error(errors[error.code]))
    }, options)
    room.onPeerJoin(() => finish(), options)
    watch()
  })
}

/** MQTT handles discovery only. Every game message uses a WebRTC data channel. */
export class P2PTransport implements ITransport {
  private active?: Connection
  private generation = 0
  private closing = Promise.resolve()

  async connect(roomCode: string, handlers: TransportHandlers): Promise<string> {
    const code = parseRoomCode(roomCode)
    if (!code) throw new Error(ROOM_CODE_ERROR)
    if (typeof window !== 'undefined' && (!window.isSecureContext || !globalThis.RTCPeerConnection)) {
      throw new Error('联机需要在支持 WebRTC 的浏览器中使用 HTTPS 或 localhost。')
    }
    const generation = ++this.generation
    await this.close()
    if (generation !== this.generation) throw new Error('已取消连接')
    handlers.onStatus('connecting')
    const room = joinRoom({
      appId: P2P_APP_ID,
      // Trystero 0.27 uses every explicit URL in parallel. Redundancy only
      // limits its built-in list when no URLs are supplied.
      relayConfig: { urls: [...RELAY_URLS], warnOnRelayFailure: false },
      rtcConfig: RTC_CONFIG,
      maxReceiveBytes: MAX_STATE_BYTES,
    }, code)
    const abort = new AbortController()
    const { signal } = abort
    const connection: Connection = { room, abort, handlers }
    this.active = connection
    try {
      room.onError(error => {
        if (signal.aborted) return
        const friendly = error.code === 'relay-failed' || error.code === 'peer-connect-failed'
          || error.code === 'identity-failed' || error.code === 'handshake-failed'
          ? errors[error.code] : error.message
        handlers.onError(new Error(friendly))
      }, { signal })
      connection.send = channels(room, handlers, signal)
      room.onPeerJoin(({ peerId }) => handlers.onPeerJoin(peerId), { signal, replay: true })
      room.onPeerLeave(({ peerId }) => handlers.onPeerLeave(peerId), { signal })
      // In @trystero-p2p/mqtt 0.27 the old module-level selfId is per room.
      const [{ peerId: selfId }] = await Promise.all([room.getSelf(), waitForSignaling(room, signal)])
      if (signal.aborted) throw new Error('已取消连接')
      handlers.onStatus('connected')
      return selfId
    } catch (error) {
      if (this.active === connection) await this.close()
      throw error
    }
  }

  send(message: NetworkMessage, peerId?: string): void {
    const active = this.active
    if (!active?.send) return
    // Under backpressure keep at most one pending pose. Do not delay chat,
    // authority changes, or other reliable packets behind old movement frames.
    const movement = message.type === 'pose' && peerId === undefined
    if (movement && active.poseInFlight) {
      active.nextPose = message
      return
    }
    const sent = active.send(message, peerId).catch((error: unknown) => {
      if (!active.abort.signal.aborted) {
        active.handlers.onError(error instanceof Error ? error : new Error(String(error)))
      }
    })
    if (movement) {
      active.poseInFlight = true
      void sent.then(() => {
        active.poseInFlight = false
        if (this.active !== active || !active.nextPose) return
        const next = active.nextPose
        active.nextPose = undefined
        this.send(next)
      })
    }
  }

  disconnect(): Promise<void> {
    this.generation++
    return this.close()
  }

  private close(): Promise<void> {
    const previous = this.active
    if (!previous) return this.closing
    this.active = undefined
    previous.abort.abort()
    this.closing = previous.room.leave().catch((error: unknown) => {
      previous.handlers.onError(error instanceof Error ? error : new Error(String(error)))
    })
    previous.handlers.onStatus('offline')
    return this.closing
  }
}
