import { vi } from 'vitest'

/** In-memory MQTT brokers. Clients still encode, parse and filter actual wire bytes. */
export function relayFixture(auto = true) {
  const sockets: Socket[] = []
  class Socket {
    readyState = 1
    bufferedAmount = 0
    silent = false
    onopen?: () => void
    onmessage?: (message: { data: ArrayBuffer }) => void
    onclose?: () => void
    sent: Uint8Array[] = []
    topic = ''
    constructor(readonly url: string) {
      sockets.push(this)
      queueMicrotask(() => this.onopen?.())
    }
    receive(...bytes: number[]) {
      this.onmessage?.({ data: new Uint8Array(bytes).buffer })
    }
    send(packet: Uint8Array) {
      this.sent.push(packet)
      if (!auto) return
      if (packet[0] === 16) queueMicrotask(() => this.receive(32, 2, 0, 0))
      if (packet[0] === 0x82) {
        this.topic = new TextDecoder().decode(packet.subarray(6, -1))
        queueMicrotask(() => this.receive(0x90, 3, 0, 1, 1))
      }
      if (!this.silent && packet[0] >> 4 === 3) {
        for (const other of sockets) {
          if (other.url === this.url && other.topic === this.topic) {
            queueMicrotask(() => other.receive(...packet))
          }
        }
      }
      if (packet[0] === 0xc0) queueMicrotask(() => this.receive(0xd0, 0))
    }
    close() { this.readyState = 3 }
  }
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal('RTCPeerConnection', undefined)
  return sockets
}

export async function flushRelay() {
  for (let i = 0; i < 15; i++) await Promise.resolve()
}
