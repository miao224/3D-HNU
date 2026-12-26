import type { IEventBus } from '../types/events'
import type { INetworkManager, ITransport, NetworkSession } from '../types/network'

export function createNetworkManager(_bus: IEventBus, _transport?: ITransport): INetworkManager {
  const session: NetworkSession = {
    status: 'offline', localId: 'local', roomCode: null, hostId: null, isHost: true, peerIds: [],
  }
  return {
    async init(profile) { session.localId = profile.peerId },
    setProfile() {},
    async createRoom() { throw new Error('联机模块尚未加载') },
    async joinRoom() { throw new Error('联机模块尚未加载') },
    async leaveRoom() {},
    getSession: () => session,
    getRemotePlayers: () => [],
    sendChat() {},
    sendPose() {},
    sendAction() {},
    broadcastDemolition() {},
    publishState() {},
    update() {},
    dispose() {},
  }
}
