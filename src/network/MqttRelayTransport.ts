export const RELAY_URLS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
]

const utf8 = new TextEncoder()
const MAX_PACKET = 16383
const CONNECT_TIMEOUT = 22000
const word = (n: number) => [n >> 8, n & 255]

function packet(header: number, prefix: number[], data = new Uint8Array()) {
  const n = prefix.length + data.length
  const size = n < 128 ? [n] : [(n & 127) | 128, n >> 7]
  const bytes = new Uint8Array(1 + size.length + n)
  bytes.set([header, ...size, ...prefix])
  bytes.set(data, bytes.length - data.length)
  return bytes
}

interface Subscription {
  topic: number[]
  ready(): void
  lost(): void
  receive(bytes: Uint8Array): void
}

/** One clean MQTT 3.1.1 session. A broker failure only restarts its own socket. */
class Broker {
  private socket?: WebSocket
  private subscription?: Subscription
  private phase: 'opening' | 'connected' | 'subscribing' | 'ready' = 'opening'
  private timer?: ReturnType<typeof setTimeout>
  private backoff = 1000
  private pending = new Uint8Array()
  private nextId = 1
  private lastReceived = 0

  constructor(private readonly url: string) {
    this.open()
  }

  private open() {
    this.phase = 'opening'
    this.pending = new Uint8Array()
    try {
      const ws = this.socket = new WebSocket(this.url, 'mqtt')
      ws.binaryType = 'arraybuffer'
      ws.onopen = () => {
        // Protocol level 4, clean session, 30 s keepalive. No room data in CONNECT.
        const id = utf8.encode('hnu' + randomId())
        ws.send(packet(16, [0, 4, 77, 81, 84, 84, 4, 2, 0, 30, ...word(id.length)], id))
      }
      ws.onmessage = event => this.read(event.data)
      ws.onclose = ws.onerror = () => this.restart()
      this.timer = setTimeout(() => this.restart(), CONNECT_TIMEOUT)
    } catch {
      this.restart()
    }
  }

  subscribe(subscription: Subscription) {
    this.subscription = subscription
    if (this.phase !== 'connected') return
    this.phase = 'subscribing'
    this.socket!.send(packet(0x82, [0, 1, ...subscription.topic, 1]))
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.restart(), 7000)
  }

  publish(data: Uint8Array<ArrayBuffer>, reliable: boolean) {
    const ws = this.socket
    if (this.phase !== 'ready' || !ws || ws.readyState !== 1) return
    if (!reliable && ws.bufferedAmount > 16384) return
    if (ws.bufferedAmount > 512 * 1024) return this.restart()
    const topic = this.subscription!.topic
    // Clean sessions, QoS 1 for events and QoS 0 for disposable poses.
    const id = this.nextId = this.nextId % 65535 + 1
    const bytes = reliable ? packet(0x32, [...topic, ...word(id)], data) : packet(0x30, topic, data)
    if (bytes.length <= MAX_PACKET) ws.send(bytes)
  }

  // WebSocket message boundaries need not coincide with MQTT packet boundaries.
  private read(data: unknown) {
    if (!(data instanceof ArrayBuffer) || data.byteLength > 256 * 1024) return this.restart()
    const bytes = new Uint8Array(this.pending.length + data.byteLength)
    bytes.set(this.pending)
    bytes.set(new Uint8Array(data), this.pending.length)
    let i = 0
    while (i + 2 <= bytes.length) {
      const first = bytes[i + 1]
      const start = i + (first < 128 ? 2 : 3)
      if (start > bytes.length) break
      const n = first < 128 ? first : (first & 127) + 128 * bytes[i + 2]
      if (start - i + n > MAX_PACKET) return this.restart()
      if (start + n > bytes.length) break
      const socket = this.socket
      this.handle(bytes[i], bytes.subarray(start, start + n))
      if (socket !== this.socket) return
      i = start + n
    }
    this.pending = bytes.slice(i)
  }

  private handle(header: number, body: Uint8Array) {
    this.lastReceived = Date.now()
    const sub = this.subscription
    if (header === 0x20 && this.phase === 'opening') {
      if (body.length !== 2 || body[1] !== 0) return this.restart()
      this.phase = 'connected'
      this.keepAlive()
      if (sub) this.subscribe(sub)
    } else if (header === 0x90 && sub && this.phase === 'subscribing') {
      if (body.length !== 3 || body[0] !== 0 || body[1] !== 1 || body[2] > 1) return this.restart()
      this.phase = 'ready'
      this.backoff = 1000
      this.keepAlive()
      sub.ready()
    } else if (header >> 4 === 3 && sub && this.phase === 'ready') {
      if (!sub.topic.every((v, i) => v === body[i])) return
      let offset = sub.topic.length
      const qos = (header >> 1) & 3
      if (qos > 1) return
      if (qos) {
        if (body.length < offset + 2) return
        this.socket!.send(packet(0x40, [body[offset++], body[offset++]]))
      }
      if (!(header & 1)) sub.receive(body.subarray(offset)) // ignore retained history
    }
  }

  private keepAlive() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      if (Date.now() - this.lastReceived > 20000 || this.socket?.readyState !== 1) return this.restart()
      this.socket.send(packet(0xc0, []))
      this.keepAlive()
    }, 8000)
  }

  private restart() {
    const lost = this.phase === 'ready'
    this.close()
    this.phase = 'opening'
    this.timer = setTimeout(() => this.open(), this.backoff)
    this.backoff = Math.min(30000, this.backoff * 2)
    if (lost) this.subscription?.lost()
  }

  close() {
    clearTimeout(this.timer)
    const ws = this.socket
    this.socket = undefined
    if (!ws) return
    ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null
    if (ws.readyState === 1) ws.send(packet(0xe0, []))
    ws.close()
  }
}

export function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join('')
}

const pool = () => RELAY_URLS.map(url => new Broker(url))
let warm: Broker[] | undefined
let expiry: ReturnType<typeof setTimeout> | undefined

/** Overlap slow TLS handshakes with the lobby. No subscriptions until explicit entry. */
export function prepareRelay() {
  warm ??= pool()
  clearTimeout(expiry)
  expiry = setTimeout(cancelPreparation, 60000)
}

export function cancelPreparation() {
  clearTimeout(expiry)
  warm?.forEach(broker => broker.close())
  warm = undefined
}

export class MqttRelayTransport {
  private readonly brokers = warm ?? pool()
  private ready = 0

  constructor(code: string, receive: Subscription['receive'], status: (online: boolean) => void, announce: () => void) {
    warm = undefined
    clearTimeout(expiry)
    // First eight hex digits of SHA-256("3d-hnu-campus-v1").
    const topic = utf8.encode('3dhnu/v2/7f75b75e/' + code)
    for (const broker of this.brokers) broker.subscribe({
      topic: [...word(topic.length), ...topic], receive,
      ready: () => {
        if (++this.ready === 1) status(true)
        announce()
      },
      lost: () => { if (--this.ready === 0) status(false) },
    })
  }

  publish(bytes: Uint8Array<ArrayBuffer>, reliable = true) {
    for (const broker of this.brokers) broker.publish(bytes, reliable)
  }

  close() {
    this.brokers.forEach(broker => broker.close())
  }
}
