import type { AvatarPoseState, PlayerProfile, SpeechBubbleData } from '../types/avatar'
import type { DemolitionEvent, DemolitionMatchState } from '../types/gameplay'
import type { ChatMessage, NetworkMessage, RoomAction, RoomStateSnapshot } from '../types/network'
import type { Vec3 } from '../types/world'
import { POWER_UP_KINDS } from '../types/powerups'
import type { HuntRound, HuntStanding } from './HuntRound'
import { isRoomCode } from './RoomCode'

export const EMOTES = ['none', 'wave', 'cheer', 'dance', 'sit'] as const
export const ROLES = ['spectator', 'hider', 'seeker'] as const
export const LIFE_STATES = ['alive', 'downed', 'ghost'] as const
export const CHANNELS = ['all', 'ghost', 'sos'] as const
export const ARENAS = ['core-academic', 'yuelu-hall', 'full-campus'] as const
export const MAX_TOPPLED_TREE_IDS = 1000
const PRESETS = ['hnu-sakura', 'yuelu-hanfu', 'tech-hoodie', 'lushan-photo', 'thunder-spider']
const MODES = ['free-roam', 'demolition', 'hide-and-seek']
const WEAPONS = ['c4', 'firework-rpg', 'shock-grenade']
const TIMES = ['morning', 'noon', 'sunset', 'night']
const PHASES = ['lobby', 'hiding', 'seeking', 'round-end']
const DURATIONS = ['quick', 'standard', 'long']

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
  return Array.isArray(value) && value.length === 3 && [0, 1, 2].every(i => finite(value[i], -1e6, 1e6))
}

function profile(value: unknown): value is PlayerProfile {
  return record(value) && validId(value.peerId) && text(value.nickname, 32) && choice(value.presetId, PRESETS)
}

function chat(value: unknown): value is ChatMessage {
  return record(value) && validId(value.id) && validId(value.senderId) && text(value.senderName, 32)
    && text(value.text, 240) && integer(value.timestamp)
    && (value.channel === undefined || choice(value.channel, CHANNELS))
    && (value.bubble === undefined || typeof value.bubble === 'boolean')
    && (value.system === undefined || typeof value.system === 'boolean')
}

function bubble(value: unknown): value is SpeechBubbleData {
  return record(value) && validId(value.id) && text(value.text, 240)
    && choice(value.channel, CHANNELS) && finite(value.expiresAt, 0, Number.MAX_SAFE_INTEGER)
}

function pose(value: unknown): value is AvatarPoseState {
  return record(value) && vector(value.position) && finite(value.yaw, -1e6, 1e6)
    && finite(value.pitch, -Math.PI, Math.PI) && finite(value.speed, 0, 10000)
    && typeof value.grounded === 'boolean' && choice(value.emote, EMOTES)
    && (value.jetpackEquipped === undefined || typeof value.jetpackEquipped === 'boolean')
    && (value.jetpackThrusting === undefined || typeof value.jetpackThrusting === 'boolean' && (!value.jetpackThrusting || value.jetpackEquipped === true))
    && (value.morphedPropId === null || validId(value.morphedPropId))
    && (value.lifeState === undefined || choice(value.lifeState, LIFE_STATES))
    && (value.maxHp === undefined || finite(value.maxHp, 1, 1e9))
    && (value.hp === undefined || finite(value.hp, 0, value.maxHp ?? 1e9))
    && (value.downedTimeLeft === undefined || finite(value.downedTimeLeft, 0, 86400))
    && (value.speechBubble == null || bubble(value.speechBubble))
}

function idList(value: unknown, max = 512): value is string[] {
  if (!Array.isArray(value) || value.length > max) return false
  for (const id of value) if (!validId(id)) return false
  return true
}

function roundTiming(value: Record<string, unknown>) {
  return (value.hidingDurationSec === undefined || finite(value.hidingDurationSec, 0, 86400))
    && (value.seekingDurationSec === undefined || finite(value.seekingDurationSec, 0, 86400))
}

function hasLocalState(value: Record<string, unknown>): boolean {
  return 'interiorZone' in value || 'voidRescue' in value || 'world:interior-zone' in value || 'physics:void-rescue' in value
}

const standingFields = new Set<keyof HuntStanding>([
  'peerId', 'nickname', 'team', 'caught', 'sightSeconds', 'kiteScore', 'kiteRate', 'catches',
])

function validStandings(rows: unknown, seekers: Set<string>, caught: Set<string>, phase: string): boolean {
  if (rows === undefined) return true
  if (!Array.isArray(rows) || rows.length > 512) return false
  const seen = new Set<string>()
  for (const row of rows) {
    if (!record(row) || !validId(row.peerId) || seen.has(row.peerId) || !text(row.nickname, 32)
      || Object.keys(row).some(key => !standingFields.has(key as keyof HuntStanding))
      || row.team !== (seekers.has(row.peerId) ? 'seeker' : 'hider') || row.caught !== caught.has(row.peerId)
      || !finite(row.sightSeconds, 0, 86400) || !finite(row.kiteScore, 0, 86400 * 22.5)
      || !integer(row.catches, 512) || (row.kiteRate !== 0 && !finite(row.kiteRate, 10, 22.5))
      || (row.kiteRate && (phase !== 'seeking' || row.team !== 'hider' || row.caught))) return false
    seen.add(row.peerId)
  }
  return true
}

export function validHunt(value: unknown): value is HuntRound {
  if (!record(value) || hasLocalState(value) || !idList(value.seekerIds) || !idList(value.caughtIds)) return false
  const seekers = new Set(value.seekerIds), caught = new Set(value.caughtIds)
  return choice(value.phase, PHASES) && finite(value.timeLeft, 0, 86400)
    && roundTiming(value) && (value.durationPreset === undefined || choice(value.durationPreset, DURATIONS))
    && (value.arenaId === undefined || choice(value.arenaId, ARENAS))
    && (value.layoutSeed === undefined || integer(value.layoutSeed, 0xffffffff))
    && seekers.size === value.seekerIds.length && caught.size === value.caughtIds.length
    && value.seekerIds.every(id => !caught.has(id))
    && (value.seekerId === undefined || value.seekerId === value.seekerIds[0])
    && validStandings(value.leaderboard, seekers, caught, value.phase) && integer(value.soloBotsCount, 128)
    && (value.winner === undefined || value.winner === 'hiders' || value.winner === 'seekers')
    && record(value.scores) && Object.keys(value.scores).length <= 1024
    && Object.entries(value.scores).every(([id, score]) => validId(id) && finite(score, -1e9, 1e9))
}

function match(value: unknown): value is DemolitionMatchState {
  if (!record(value) || !choice(value.phase, ['sandbox', 'brawl-active', 'victory'])
    || !finite(value.timeLeft, 0, 86400) || !finite(value.durationSec, 0, 86400)
    || !integer(value.botsCount, 128) || !integer(value.comboCount)
    || !integer(value.treesToppled) || !integer(value.buildingsDestroyed)
    || (value.winnerId !== undefined && !validId(value.winnerId))
    || (value.winnerName !== undefined && !text(value.winnerName, 32))
    || (value.winnerReason !== undefined && !choice(value.winnerReason, ['last-standing', 'highest-hp']))
    || !record(value.players)) return false
  const players = Object.entries(value.players)
  return players.length <= 512 && players.every(([id, p]) =>
    validId(id) && record(p) && p.peerId === id && text(p.nickname, 32)
    && finite(p.maxHp, 1, 1e9) && finite(p.hp, 0, p.maxHp)
    && choice(p.lifeState, LIFE_STATES) && finite(p.downedTimeLeft, 0, 86400)
    && integer(p.eliminations) && finite(p.damageDealt, 0, 1e12) && integer(p.revives)
    && finite(p.demolitions, 0, 1e12)
    && (p.revivedBy === undefined || validId(p.revivedBy))
    && (p.sosActiveUntil === undefined || finite(p.sosActiveUntil, 0, Number.MAX_SAFE_INTEGER)))
}

function powerUps(value: unknown): boolean {
  if (!record(value) || !integer(value.seed, 0xffffffff) || !finite(value.elapsed, 0, 1e9)
    || !Array.isArray(value.slots) || value.slots.length > 48 || !record(value.buffs) || !record(value.health)
    || Object.keys(value.buffs).length > 64 || Object.keys(value.health).length > 64) return false
  const ids = new Set<string>()
  for (const slot of value.slots) {
    if (!record(slot) || !validId(slot.id) || ids.has(slot.id) || !vector(slot.position)
      || !choice(slot.kind, POWER_UP_KINDS) || typeof slot.active !== 'boolean'
      || !finite(slot.respawnInSec, 0, 60)) return false
    ids.add(slot.id)
  }
  const elapsed = value.elapsed
  if (!Object.entries(value.buffs).every(([id, entries]) => validId(id) && Array.isArray(entries)
    && entries.length <= POWER_UP_KINDS.length && entries.every(item => record(item)
      && choice(item.kind, POWER_UP_KINDS) && finite(item.expiresAt, 0, elapsed + 20)
      && (item.value === undefined || finite(item.value, 0, 100))))) return false
  if (!Object.entries(value.health).every(([id, hp]) => validId(id) && finite(hp, 0, 100))) return false
  return value.receipts === undefined || (record(value.receipts) && Object.keys(value.receipts).length <= 64
    && Object.entries(value.receipts).every(([id, r]) => validId(id) && record(r)
      && integer(r.count, 1000000) && integer(r.charges, r.count) && choice(r.kind, POWER_UP_KINDS)))
}

function gear(value: unknown) {
  if (!record(value) || !finite(value.pad, 0, 60) || !record(value.players) || Object.keys(value.players).length > 128) return false
  const shot = value.shot
  if (shot !== undefined && (!record(shot) || !validId(shot.id) || !validId(shot.by) ||
    (shot.hit !== undefined && !validId(shot.hit)) || !vector(shot.from) || !vector(shot.to))) return false
  return Object.entries(value.players).every(([id, p]) => validId(id) && record(p) &&
    finite(p.pack, -1, 40) && integer(p.ammo, 2) && finite(p.cooldown, 0, 5) &&
    finite(p.root, 0, 2.5) && finite(p.immune, 0, 8.5))
}

function snapshot(value: unknown): value is RoomStateSnapshot {
  if (!record(value) || !isRoomCode(value.roomCode) || !integer(value.revision)
    || !validId(value.hostId) || !choice(value.mode, MODES) || !choice(value.timeOfDay, TIMES)
    || (value.demolitionMatch !== undefined && !match(value.demolitionMatch))
    || (value.gear !== undefined && !gear(value.gear))
    || (value.powerUps !== undefined && !powerUps(value.powerUps))
    || (value.toppledTreeIds !== undefined && !idList(value.toppledTreeIds, MAX_TOPPLED_TREE_IDS))
    || hasLocalState(value) || !validHunt(value.hideSeek) || !record(value.demolitionDamage)) return false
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

/** These are requests. Gameplay still resolves hits, timing, range and scores on the host. */
export function validAction(value: unknown): value is RoomAction {
  if (!record(value) || 'actorId' in value || 'senderId' in value || hasLocalState(value)
    || 'leaderboard' in value || 'seekerIds' in value || 'seekerId' in value) return false
  switch (value.type) {
    case 'set-mode': return choice(value.mode, MODES)
    case 'set-time': return choice(value.timeOfDay, TIMES)
    case 'web-shot': return vector(value.origin) && vector(value.direction) && Math.abs(Math.hypot(...value.direction) - 1) <= .01
    case 'fire':
      return choice(value.weapon, WEAPONS) && vector(value.origin) && vector(value.direction)
        && Math.abs(Math.hypot(...value.direction) - 1) < 0.05
    case 'detonate':
    case 'reset-damage':
    case 'end-round': return true
    case 'start-round':
      return roundTiming(value)
        && (value.soloBotsCount === undefined || integer(value.soloBotsCount, 128))
        && (value.arenaId === undefined || choice(value.arenaId, ARENAS))
    case 'set-duration': return choice(value.preset, DURATIONS)
    case 'set-arena': return choice(value.arenaId, ARENAS)
    case 'morph': return value.propId === null || validId(value.propId)
    case 'tag': return validId(value.targetId)
    case 'pvp-damage':
      return validId(value.targetPeerId) && finite(value.damage, 0, 1e6) && value.damage > 0
        && (value.direction === undefined || vector(value.direction))
        && (value.sourceId === undefined || validId(value.sourceId))
    case 'pvp-sos': return value.activeUntil === undefined || finite(value.activeUntil, 0, Number.MAX_SAFE_INTEGER)
    case 'pvp-revive':
      return validId(value.targetPeerId) && (value.progress === undefined || finite(value.progress, 0, 1))
    case 'brawl-start':
      return (value.durationSec === undefined || (integer(value.durationSec, 86400) && value.durationSec > 0))
        && (value.botsCount === undefined || integer(value.botsCount, 128))
    case 'tree-topple':
      return validId(value.treeId) && (value.origin === undefined || vector(value.origin))
        && (value.impulse === undefined || vector(value.impulse))
        && (value.revision === undefined || integer(value.revision, Number.MAX_SAFE_INTEGER))
    case 'chat-bubble': return chat(value.message)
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
    case 'chat': return chat(data.message)
    case 'heartbeat': return integer(data.timestamp)
    case 'host': return validId(data.hostId) && integer(data.revision)
    case 'action': return validAction(data.action)
    case 'demolition': return demolition(data.event)
    case 'snapshot': return snapshot(data.snapshot)
    case 'sync-request': return true
    default: return false
  }
}
