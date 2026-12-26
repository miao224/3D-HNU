import type { IAvatarSystem, LifeState } from '../types/avatar'
import type { IEventBus } from '../types/events'
import type { ISoundEngine } from '../types/gameplay'
import type { INetworkManager } from '../types/network'

/** Chat and authoritative SOS announcements use one viewer and audio policy. */
export function connectChat(
  bus: IEventBus, network: INetworkManager, avatar: IAvatarSystem, sound: ISoundEngine, viewer: () => LifeState,
) {
  bus.on('chat:send', text => network.sendChat(text))
  bus.on('chat:bubble', message => {
    if (message.system || message.bubble === false || (message.channel === 'ghost' && viewer() !== 'ghost')) return
    const peerId = message.senderId === network.getSession().localId ? 'local' : message.senderId
    const channel = message.channel ?? 'all'
    const expiresAt = Date.now() + (channel === 'sos' ? 1100 : 5500)
    avatar.showSpeechBubble?.(peerId, { id: message.id, text: message.text, channel, expiresAt })
    sound.play('chat-bubble')
  })
}
