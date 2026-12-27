import type { AvatarPoseState } from '../types/avatar'
import type { RemotePlayerState } from '../types/network'
import { CHANNELS, EMOTES, LIFE_STATES, ROLES } from './Protocol'

// Six little-endian floats, Unix milliseconds, and one byte of flags. A prop ID
// only occupies space while morphed. Profiles travel on their own reliable action.
const BASE_BYTES = 33
const EXTENDED = 0x40
const STATS = ['hp', 'maxHp', 'downedTimeLeft'] as const
// 33-byte header, optional vitals, bubble and prop (up to 496 UTF-16 units in total).
export const MAX_POSE_BYTES = 2048
const utf8 = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

export function encodePose({ pose, role, updatedAt }: RemotePlayerState): Uint8Array<ArrayBuffer> {
  const prop = pose.morphedPropId ? utf8.encode(pose.morphedPropId) : null
  const bubble = pose.speechBubble
  const id = bubble && utf8.encode(bubble.id)
  const text = bubble && utf8.encode(bubble.text)
  // Bits 0-1 life, 2-4 optional doubles, bit 5 explicit bubble clear,
  // bits 6-7 channel (1 = all, 2 = ghost, 3 = SOS).
  // Old poses without any V2 fields keep their original 33-byte format.
  let extras = (pose.lifeState ? LIFE_STATES.indexOf(pose.lifeState) + 1 : 0)
    | (bubble === null ? 0x20 : bubble ? (CHANNELS.indexOf(bubble.channel) + 1) << 6 : 0)
  let size = BASE_BYTES + (pose.jetpackEquipped ? 1 : 0) + (prop?.length ?? 0)
  for (const [i, key] of STATS.entries()) {
    if (pose[key] === undefined) continue
    extras |= 4 << i
    size += 8
  }
  if (extras) size++
  if (id && text) size += 12 + id.length + text.length
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  view.setFloat32(0, pose.position[0], true)
  view.setFloat32(4, pose.position[1], true)
  view.setFloat32(8, pose.position[2], true)
  view.setFloat32(12, pose.yaw, true)
  view.setFloat32(16, pose.pitch, true)
  view.setFloat32(20, pose.speed, true)
  view.setFloat64(24, updatedAt, true)
  bytes[32] = Number(pose.grounded) | (EMOTES.indexOf(pose.emote) << 1)
    | ((role ? ROLES.indexOf(role) + 1 : 0) << 4) | (extras ? EXTENDED : 0) | (pose.jetpackEquipped ? 0x80 : 0)
  let offset = BASE_BYTES
  if (extras) {
    bytes[offset++] = extras
    for (const key of STATS) {
      const n = pose[key]
      if (n === undefined) continue
      view.setFloat64(offset, n, true)
      offset += 8
    }
    if (bubble && id && text) {
      view.setFloat64(offset, bubble.expiresAt, true)
      view.setUint16(offset + 8, id.length, true)
      view.setUint16(offset + 10, text.length, true)
      offset += 12
      bytes.set(id, offset)
      offset += id.length
      bytes.set(text, offset)
      offset += text.length
    }
  }
  if (pose.jetpackEquipped) bytes[offset++] = pose.jetpackThrusting ? 2 : 1
  if (prop) bytes.set(prop, offset)
  return bytes
}

export function decodePose(bytes: Uint8Array, peerId: string): RemotePlayerState | null {
  if (!(bytes instanceof Uint8Array) || bytes.length < BASE_BYTES || bytes.length > MAX_POSE_BYTES) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const flags = bytes[32]
  const emote = EMOTES[(flags >> 1) & 7]
  if (!emote) return null
  let prop: string | null = null
  let offset = BASE_BYTES
  const vitals: Partial<AvatarPoseState> = {}
  try {
    if (flags & EXTENDED) {
      const extras = view.getUint8(offset++)
      const channel = (extras >> 6) - 1
      if (!extras || channel >= CHANNELS.length) return null
      if ((extras & 0x20) && channel >= 0) return null
      if (extras & 3) vitals.lifeState = LIFE_STATES[(extras & 3) - 1]
      for (const [i, key] of STATS.entries()) {
        if (!(extras & (4 << i))) continue
        vitals[key] = view.getFloat64(offset, true)
        offset += 8
      }
      if (extras & 0x20) vitals.speechBubble = null
      if (channel >= 0) {
        const expiresAt = view.getFloat64(offset, true)
        const idLength = view.getUint16(offset + 8, true)
        const textLength = view.getUint16(offset + 10, true)
        offset += 12
        if (!idLength || !textLength || offset + idLength + textLength > bytes.length) return null
        const id = decoder.decode(bytes.subarray(offset, offset + idLength))
        offset += idLength
        const text = decoder.decode(bytes.subarray(offset, offset + textLength))
        offset += textLength
        vitals.speechBubble = { id, text, expiresAt, channel: CHANNELS[channel] }
      }
    }
    if (flags & 0x80) {
      const state = bytes[offset++]
      if (state !== 1 && state !== 2) return null
      vitals.jetpackEquipped = true
      vitals.jetpackThrusting = state === 2
    }
    if (bytes.length - offset > 512) return null
    if (bytes.length > offset) prop = decoder.decode(bytes.subarray(offset))
  } catch {
    return null
  }
  return {
    peerId,
    nickname: '湖大学子',
    presetId: 'hnu-sakura',
    role: ROLES[((flags >> 4) & 3) - 1],
    updatedAt: view.getFloat64(24, true),
    pose: {
      ...vitals,
      position: [view.getFloat32(0, true), view.getFloat32(4, true), view.getFloat32(8, true)],
      yaw: view.getFloat32(12, true),
      pitch: view.getFloat32(16, true),
      speed: view.getFloat32(20, true),
      grounded: !!(flags & 1),
      emote,
      morphedPropId: prop,
    },
  }
}
