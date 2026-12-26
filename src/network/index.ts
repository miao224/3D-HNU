import type { IEventBus } from '../types/events'
import type { INetworkManager, ITransport } from '../types/network'
import { NetworkManager } from './NetworkManager'

export function createNetworkManager(bus: IEventBus, transport?: ITransport): INetworkManager {
  return new NetworkManager(bus, transport)
}
