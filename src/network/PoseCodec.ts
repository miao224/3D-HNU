import type { RemotePlayerState } from '../types/network'
import { EMOTES, ROLES } from './Protocol'

// Six little-endian floats, Unix milliseconds, and one byte of flags. A prop ID
// only occupies space while morphed. Profiles travel on their own reliable action.
const BASE_BYTES = 33
const utf8 = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

export function encodePose({ pose, role, updatedAt }: RemotePlayerState): Uint8Array {
  const prop = pose.morphedPropId ? utf8.encode(pose.morphedPropId) : null
  const bytes = new Uint8Array(BASE_BYTES + (prop?.length ?? 0))
  const view = new DataView(bytes.buffer)
  view.setFloat32(0, pose.position[0], true)
  view.setFloat32(4, pose.position[1], true)
  view.setFloat32(8, pose.position[2], true)
  view.setFloat32(12, pose.yaw, true)
  view.setFloat32(16, pose.pitch, true)
  view.setFloat32(20, pose.speed, true)
  view.setFloat64(24, updatedAt, true)
  bytes[32] = Number(pose.grounded) | (EMOTES.indexOf(pose.emote) << 1)
    | ((role ? ROLES.indexOf(role) + 1 : 0) << 4)
  if (prop) bytes.set(prop, BASE_BYTES)
  return bytes
}

export function decodePose(bytes: Uint8Array, peerId: string): RemotePlayerState | null {
  if (!(bytes instanceof Uint8Array) || bytes.length < BASE_BYTES || bytes.length > 545) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const flags = bytes[32]
  const emote = EMOTES[(flags >> 1) & 7]
  if (!emote || flags >= 64) return null
  let prop: string | null = null
  try {
    if (bytes.length > BASE_BYTES) prop = decoder.decode(bytes.subarray(BASE_BYTES))
  } catch {
    return null
  }
  return {
    peerId,
    nickname: '湖大学子',
    presetId: 'hnu-sakura',
    role: ROLES[(flags >> 4) - 1],
    updatedAt: view.getFloat64(24, true),
    pose: {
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
