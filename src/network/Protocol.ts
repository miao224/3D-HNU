import type { AvatarPoseState, PlayerProfile } from '../types/avatar'
import type { DemolitionEvent, HideSeekState } from '../types/gameplay'
import type { NetworkMessage, RoomAction, RoomStateSnapshot } from '../types/network'
import type { Vec3 } from '../types/world'

export const EMOTES = ['none', 'wave', 'cheer', 'dance', 'sit'] as const
export const ROLES = ['spectator', 'hider', 'seeker'] as const
const PRESETS = ['hnu-sakura', 'yuelu-hanfu', 'tech-hoodie', 'lushan-photo']
const MODES = ['free-roam', 'demolition', 'hide-and-seek']
const WEAPONS = ['c4', 'firework-rpg', 'shock-grenade']
const TIMES = ['morning', 'noon', 'sunset', 'night']
const PHASES = ['lobby', 'hiding', 'seeking', 'round-end']

function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function choice<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === 'string' && options.some(option => value === option)
}

function finite(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max
}

function integer(n: unknown, max = Number.MAX_SAFE_INTEGER - 1): n is number {
  return finite(n, 0, max) && Number.isSafeInteger(n)
}

function text(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && !!value.trim()
    && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)
}

export function validId(value: unknown): value is string {
  return text(value, 128) && !Object.hasOwn(Object.prototype, value) && value !== 'prototype'
}

export function displayText(value: string, limit: number): string {
  return value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, limit)
}

function vector(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every(n => finite(n, -1e6, 1e6))
}

function profile(value: unknown): value is PlayerProfile {
  return record(value) && validId(value.peerId) && text(value.nickname, 32) && choice(value.presetId, PRESETS)
}

function pose(value: unknown): value is AvatarPoseState {
  return record(value) && vector(value.position) && finite(value.yaw, -1e6, 1e6)
    && finite(value.pitch, -Math.PI, Math.PI) && finite(value.speed, 0, 10000)
    && typeof value.grounded === 'boolean' && choice(value.emote, EMOTES)
    && (value.morphedPropId === null || validId(value.morphedPropId))
}

function idList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 512 && value.every(validId)
}

function hideSeek(value: unknown): value is HideSeekState {
  return record(value) && choice(value.phase, PHASES) && finite(value.timeLeft, 0, 86400)
    && (value.layoutSeed === undefined || integer(value.layoutSeed, 0xffffffff))
    && idList(value.seekerIds) && idList(value.caughtIds) && integer(value.soloBotsCount, 128)
    && (value.winner === undefined || value.winner === 'hiders' || value.winner === 'seekers')
    && record(value.scores) && Object.keys(value.scores).length <= 1024
    && Object.entries(value.scores).every(([id, score]) => validId(id) && finite(score, -1e9, 1e9))
}

function snapshot(value: unknown): value is RoomStateSnapshot {
  if (!record(value) || !text(value.roomCode, 4) || !integer(value.revision)
    || !validId(value.hostId) || !choice(value.mode, MODES) || !choice(value.timeOfDay, TIMES)
    || !hideSeek(value.hideSeek) || !record(value.demolitionDamage)) return false
  const targets = Object.entries(value.demolitionDamage)
  return targets.length <= 4096 && targets.every(([id, damage]) =>
    validId(id) && record(damage) && damage.targetId === id && finite(damage.maxHp, 0, 1e9)
    && finite(damage.hp, 0, damage.maxHp) && typeof damage.destroyed === 'boolean')
}

function demolition(value: unknown): value is DemolitionEvent {
  return record(value) && validId(value.id) && validId(value.actorId) && choice(value.weapon, WEAPONS)
    && vector(value.origin) && finite(value.radius, 0, 1000) && finite(value.power, 0, 1e6)
    && integer(value.timestamp)
}

/** An action is an intent, never a client-authored hit, score, identity or snapshot. */
export function validAction(value: unknown): value is RoomAction {
  if (!record(value) || 'actorId' in value || 'senderId' in value) return false
  switch (value.type) {
    case 'set-mode': return choice(value.mode, MODES)
    case 'set-time': return choice(value.timeOfDay, TIMES)
    case 'fire':
      return choice(value.weapon, WEAPONS) && vector(value.origin) && vector(value.direction)
        && Math.abs(Math.hypot(...value.direction) - 1) < 0.05
    case 'detonate':
    case 'reset-damage':
    case 'end-round': return true
    case 'start-round': return value.soloBotsCount === undefined || integer(value.soloBotsCount, 128)
    case 'morph': return value.propId === null || validId(value.propId)
    case 'tag': return validId(value.targetId)
    default: return false
  }
}

export function isNetworkMessage(data: unknown): data is NetworkMessage {
  if (!record(data)) return false
  switch (data.type) {
    case 'profile': return profile(data.profile)
    case 'pose':
      return profile(data.player) && 'pose' in data.player && pose(data.player.pose)
        && 'updatedAt' in data.player && integer(data.player.updatedAt)
        && (!('role' in data.player) || data.player.role === undefined || choice(data.player.role, ROLES))
    case 'chat':
      return record(data.message) && validId(data.message.id) && text(data.message.text, 240)
        && integer(data.message.timestamp) && text(data.message.senderName, 32) && validId(data.message.senderId)
    case 'heartbeat': return integer(data.timestamp)
    case 'host': return validId(data.hostId) && integer(data.revision)
    case 'action': return validAction(data.action)
    case 'demolition': return demolition(data.event)
    case 'snapshot': return snapshot(data.snapshot)
    case 'sync-request': return true
    default: return false
  }
}
