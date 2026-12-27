const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{
    urls: [
      'stun:stun.chat.bilibili.com:3478',
      'stun:stun.hitv.com:3478',
      'stun:stun.douyucdn.cn:18000',
      'stun:stun.miwifi.com:3478',
    ],
  }],
}

type Signal = RTCSessionDescriptionInit | RTCIceCandidateInit

/** One optional, pose-only DataChannel. MQTT remains authoritative for membership. */
export class DirectPeer {
  private pc?: RTCPeerConnection
  private channel?: RTCDataChannel
  private candidates: RTCIceCandidateInit[] = []
  private timer?: ReturnType<typeof setTimeout>
  private open = false

  constructor(
    private readonly initiator: boolean,
    private readonly signal: (data: Signal) => void,
    private readonly receive: (bytes: Uint8Array) => void,
    private readonly changed: (direct: boolean) => void,
  ) {
    if (!globalThis.RTCPeerConnection) return
    try {
      const pc = this.pc = new RTCPeerConnection(RTC_CONFIG)
      this.timer = setTimeout(() => this.close(), 15000)
      pc.onicecandidate = ({ candidate }) => {
        if (candidate && this.pc) this.signal(candidate.toJSON())
      }
      pc.onconnectionstatechange = () => {
        if (['closed', 'failed', 'disconnected'].includes(pc.connectionState)) this.close()
      }
      pc.oniceconnectionstatechange = () => {
        if (['failed', 'disconnected'].includes(pc.iceConnectionState)) this.close()
      }
      if (initiator) {
        this.attach(pc.createDataChannel('pose', { ordered: false, maxRetransmits: 0 }))
        void this.describe(pc).catch(() => this.close())
      } else pc.ondatachannel = event => this.attach(event.channel)
    } catch {
      this.close()
    }
  }

  private async describe(pc: RTCPeerConnection) {
    await pc.setLocalDescription()
    if (this.pc && pc.localDescription) this.signal(pc.localDescription.toJSON())
  }

  private attach(channel: RTCDataChannel) {
    if (!this.pc || this.channel || channel.label !== 'pose') return channel.close()
    this.channel = channel
    channel.binaryType = 'arraybuffer'
    channel.onopen = () => {
      if (!this.pc) return
      clearTimeout(this.timer)
      this.open = true
      this.changed(true)
    }
    channel.onmessage = ({ data }) => {
      if (this.pc && data instanceof ArrayBuffer) this.receive(new Uint8Array(data))
    }
    channel.onclose = channel.onerror = () => this.close()
  }

  async accept(data: unknown) {
    const pc = this.pc
    if (!pc || !data || typeof data !== 'object') return
    try {
      const type = this.initiator ? 'answer' : 'offer'
      if ('type' in data && data.type === type
        && 'sdp' in data && typeof data.sdp === 'string' && !pc.remoteDescription) {
        await pc.setRemoteDescription({ type, sdp: data.sdp })
        // The fastest broker may deliver trickled ICE before the SDP.
        for (const candidate of this.candidates.splice(0)) await pc.addIceCandidate(candidate)
        if (!this.initiator && this.pc) await this.describe(pc)
      } else if ('candidate' in data && typeof data.candidate === 'string') {
        const candidate: RTCIceCandidateInit = { ...data, candidate: data.candidate }
        if (pc.remoteDescription) await pc.addIceCandidate(candidate)
        else if (this.candidates.length < 64) this.candidates.push(candidate)
      }
    } catch {
      this.close()
    }
  }

  send(bytes: Uint8Array<ArrayBuffer>) {
    if (!this.open || this.channel?.readyState !== 'open' || this.channel.bufferedAmount > 4096) return false
    try {
      this.channel.send(bytes)
      return true
    } catch {
      this.close()
      return false
    }
  }

  close() {
    const pc = this.pc
    this.pc = undefined
    clearTimeout(this.timer)
    if (!pc) return
    this.channel?.close()
    pc.close()
    this.candidates = []
    if (this.open) {
      this.open = false
      this.changed(false)
    }
  }
}
