import type { ITransport, NetworkMessage, TransportHandlers } from '../types/network'

/** No signaling, sockets, timers or self echoes. */
export class OfflineTransport implements ITransport {
  constructor(private readonly localId = 'local') {}

  async connect(_code: string, handlers: TransportHandlers): Promise<string> {
    handlers.onStatus('offline')
    return this.localId
  }

  send(_message: NetworkMessage, _peerId?: string): void {}
  async disconnect(): Promise<void> {}
}
