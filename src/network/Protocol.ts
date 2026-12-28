import { grades, kinds, LESSONS } from '../gameplay/WorstClassMode'
import type { AvatarPoseState, PlayerProfile, SpeechBubbleData } from '../types/avatar'
import type { DemolitionEvent, DemolitionMatchState } from '../types/gameplay'
import type { ChatMessage, NetworkMessage, RoomAction, RoomStateSnapshot } from '../types/network'
import type { Vec3 } from '../types/world'
import { POWER_UP_KINDS } from '../types/powerups'
import type { HuntRound, HuntStanding } from './HuntRound'
import { isRoomCode } from './RoomCode'

export const EMOTES = ['none', 'wave', 'cheer', 'dance', 'sit', 'zakou'] as const
export const ROLES = ['spectator', 'hider', 'seeker'] as const
export const LIFE_STATES = ['alive', 'downed', 'ghost'] as const
export const CHANNELS = ['all', 'ghost', 'sos'] as const
export const ARENAS = ['core-academic', 'yuelu-hall', 'full-campus'] as const
export const MAX_TOPPLED_TREE_IDS = 1000
const PRESETS = ['hnu-sakura', 'yuelu-hanfu', 'tech-hoodie', 'lushan-photo', 'thunder-spider', 'raccoon']
const MODES = ['free-roam', 'demolition', 'hide-and-seek', 'bike-race', 'worst-class']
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
    && ['ridingBike','bikeBoosting','hasBackwardsGun','hasMiejianguoHood','vomitStunned'].every(k =>
      value[k] === undefined || typeof value[k] === 'boolean')
    && (value.ridingBike ? choice(value.bikeColor, COLORS) : !value.bikeColor && !value.bikeBoosting)
    && (value.bikeSteer === undefined || finite(value.bikeSteer,-1,1))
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

const COLORS = ['hello-blue','meituan-yellow','qingju-teal']

function race(value: unknown) {
  return record(value) && integer(value.round) && value.round > 0 && integer(value.tick)
    && choice(value.phase,['countdown','racing','finished']) && finite(value.countdownSec,0,3)
    && finite(value.elapsedSec,0,181) && Array.isArray(value.racers) && value.racers.length > 0 && value.racers.length <= 32
    && value.racers.every((r,i) => record(r) && validId(r.id) && text(r.name,32) && choice(r.bikeColor,COLORS)
      && typeof r.ai === 'boolean' && r.ai === /^bike-ai:[0-4]$/.test(r.id) && typeof r.boosting === 'boolean'
      && vector(r.position) && finite(r.speed,-5,22) && finite(r.steerAngle,-1,1) && finite(r.yaw,-1e6,1e6)
      && finite(r.cooldownSec,0,7) && integer(r.checkpointIndex,12) && r.rank === i+1 && r.lap === 1
      && (r.distance === undefined || finite(r.distance,-5000,5000))
      && (r.boostSec === undefined || finite(r.boostSec,0,3))
      && (r.finishedMs === null || integer(r.finishedMs,181000)))
}

function chests(s: unknown, mode: unknown) {
  return record(s) && s.mode === mode && integer(s.seed,0xffffffff) && finite(s.elapsed,0,1e9)
    && (mode === 'demolition' ? s.arenaId === undefined : mode === 'hide-and-seek' && choice(s.arenaId,ARENAS))
    && record(s.blastUntil) && Object.keys(s.blastUntil).length <= 128
    && Object.entries(s.blastUntil).every(([id,t]) => validId(id) && finite(t,0,1e9))
    && Array.isArray(s.slots) && s.slots.length === (mode === 'demolition' ? 31 : 16)
    && s.slots.every(slot => record(slot) && validId(slot.id) && vector(slot.position) && typeof slot.active === 'boolean'
      && (slot.openedBy === undefined || validId(slot.openedBy))
      && choice(slot.rarity,['common','rare','epic','mj-thunder']) && integer(slot.openings) && finite(slot.respawnInSec,0,28))
}

function memes(s: unknown, mode: unknown) {
  return record(s) && s.mode === mode && choice(mode,['demolition','hide-and-seek']) && integer(s.serial)
    && record(s.players) && Object.keys(s.players).length <= 128 && Object.entries(s.players).every(([id,p]) =>
      validId(id) && record(p) && finite(p.hoodHp,0,50) && typeof p.shotgunShield === 'boolean'
      && integer(p.shots) && integer(p.throws) && finite(p.cooldown,0,1) && finite(p.slow,0,2)
      && finite(p.stun,0,2.2) && finite(p.immune,0,8.2))
    && Array.isArray(s.fish) && s.fish.length <= 128 && s.fish.every(f => record(f) && integer(f.id)
      && validId(f.by) && vector(f.position) && vector(f.velocity) && finite(f.age,0,4)
      && (f.role === undefined || choice(f.role,ROLES)))
    && Array.isArray(s.effects) && s.effects.length <= 256 && s.effects.every(e => record(e) && integer(e.id)
      && finite(e.age,0,.5) && vector(e.at) && validId(e.actor)
      && (e.type === 'shot' ? vector(e.to) && vector(e.recoil) && (e.target === undefined ||
        validId(e.target) && vector(e.impulse)) : choice(e.type,['equip','break','block','splat','throw','stun'])))
}

const lessons = Object.keys(LESSONS) as (keyof typeof LESSONS)[]
function lesson(s: unknown) {
  if (!record(s) || !choice(s.preset, lessons) || !choice(s.phase,['ready','playing','finished'])
    || !integer(s.startedAt) || !integer(s.seed,0xffffffff) || !finite(s.elapsed,0,LESSONS[s.preset][1])
    || !Array.isArray(s.active) || s.active.length > 16 || !Array.isArray(s.teachers) || s.teachers.length > 128) return false
  return s.active.every(e => record(e) && integer(e.id,256) && integer(e.desk,15) && choice(e.kind,kinds)
    && finite(e.at,0,90000) && finite(e.until,e.at,94000))
    && s.teachers.every(t => {
      if (!record(t) || !record(t.busted)) return false
      const counts = t.busted
      return validId(t.id) && text(t.name,32) && integer(t.score,100000) && integer(t.combo,256)
        && integer(t.maxCombo,256) && integer(t.satisfaction,100) && integer(t.misses,256) && integer(t.mistakes)
        && choice(t.rank,grades) && kinds.every(k => integer(counts[k],256))
        && Array.isArray(t.caught) && t.caught.length <= 16 && t.caught.every(id => integer(id,256))
        && (t.last === undefined || (record(t.last) && integer(t.last.desk,15) && finite(t.last.at,0,90000)
          && finite(t.last.gain,-60,420)))
    })
}

function snapshot(value: unknown): value is RoomStateSnapshot {
  if (!record(value) || !isRoomCode(value.roomCode) || !integer(value.revision)
    || !validId(value.hostId) || !choice(value.mode, MODES) || !choice(value.timeOfDay, TIMES)
    || (value.demolitionMatch !== undefined && !match(value.demolitionMatch))
    || (value.mode === 'worst-class' ? !lesson(value.lesson) : value.lesson !== undefined)
    || (value.race !== undefined && (value.mode !== 'bike-race' || !race(value.race)))
    || (value.memes !== undefined && !memes(value.memes,value.mode))
    || (value.chests !== undefined && !chests(value.chests,value.mode))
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
    case 'lesson-start': case 'lesson-ready': return Object.keys(value).length === 1
    case 'lesson-select': return Object.keys(value).length === 2 && choice(value.preset,lessons)
    case 'lesson-tap': return Object.keys(value).length === 4 && integer(value.seed,0xffffffff)
      && integer(value.desk,15) && integer(value.incident,256)
    case 'bike-input': {
      const input = value.input
      return integer(value.round) && integer(value.sequence) && record(input) && finite(input.forward,-1,1)
        && finite(input.right,-1,1) && typeof input.sprint === 'boolean' && typeof input.bell === 'boolean'
    }
    case 'race-restart': case 'backward-gun': case 'throw-fish': case 'open-chest':
      return Object.keys(value).length === 1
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
    case 'race': return integer(data.revision) && race(data.race)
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
