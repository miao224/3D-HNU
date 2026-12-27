import { Vector3 } from 'three'
import type { AvatarPoseState } from '../types/avatar'
import type { IEventBus } from '../types/events'
import type {
  DemolitionEvent, DemolitionMatchState, GameplayAction, GameplayContext, GameplayState,
  PlayerCombatState, RevivePromptState,
} from '../types/gameplay'
import type { NetworkSession } from '../types/network'
import type { Vec3 } from '../types/world'
import { BlastRules } from './BlastRules'
import { PlayerLife } from './PlayerLife'
import { PvpEffects } from './PvpEffects'
import type { Aim } from './Scanner'
import { SoloBrawlBots } from './SoloBrawlBots'

export const DOWN_SECONDS = 20
export const REVIVE_SECONDS = 3
export const REVIVE_RANGE = 3.2

type Player = PlayerCombatState
type Match = DemolitionMatchState
type Hold = { target: string; elapsed: number; remaining: number }
type Hit = { damage: number; impulse: Vec3 }
type Hooks = {
  fire(id: string, aim: Aim): void
  targets(): Vec3[]
  stopWeapons(): void
  number(at: Vec3, damage: number): void
  absorbDamage?(id: string, damage: number): number
}

const fresh = (peerId: string, nickname: string): Player => ({
  peerId, nickname, hp: 100, maxHp: 100, lifeState: 'alive', downedTimeLeft: 0,
  eliminations: 0, damageDealt: 0, revives: 0, demolitions: 0,
})

function copyMatch(match: Match): Match {
  return { ...match, players: Object.fromEntries(Object.entries(match.players).map(([id, p]) => [id, { ...p }])) }
}

function sandbox(): Match {
  return {
    phase: 'sandbox', players: {}, timeLeft: 0, durationSec: 300, botsCount: 0,
    comboCount: 0, buildingsDestroyed: 0, treesToppled: 0,
  }
}

function comparePlayers(a: Player, b: Player): number {
  return b.hp - a.hp || b.eliminations - a.eliminations || b.damageDealt - a.damageDealt ||
    b.demolitions - a.demolitions || a.peerId.localeCompare(b.peerId)
}

/** Distance to the upright/crawling body segment, in metres. */
export function blastHit(event: DemolitionEvent, feet: Vec3, downed = false): Hit | undefined {
  const [x, y, z] = feet
  const dx = x - event.origin[0], dz = z - event.origin[2]
  const dy = Math.max(0, y - event.origin[1], event.origin[1] - y - (downed ? .64 : 1.65))
  const distance = Math.hypot(dx, dy, dz)
  if (distance > event.radius || !(event.radius > 0)) return
  const weight = 1 - distance / event.radius
  const horizontal = Math.hypot(dx, dz) || 1
  const force = 4.5 + 8.5 * weight
  return {
    damage: Math.round(18 + 50 * weight),
    impulse: [force * dx / horizontal, 4.1 + 5 * weight, force * dz / horizontal],
  }
}

/** Health and clocks live on the host. Peers predict only their own effects,
 * input progress and countdown displays; a snapshot settles every transition. */
export class DemolitionPvp {
  private state = sandbox()
  private readonly life: PlayerLife
  private readonly fx: PvpEffects
  private readonly holds = new Map<string, Hold>()
  private readonly downedBy = new Map<string, string>()
  private readonly sosDuration = new Map<string, number>()
  private bots?: SoloBrawlBots
  private localPose?: AvatarPoseState
  private nickname = '湖大学子'
  private comboLeft = 0
  private hitmarkerAt?: number
  private lastDamageDir?: number
  private previousPrompt = ''
  private clock?: number
  private lastTick = 0
  private wasHidden = false
  private held = false
  private heldTarget?: string
  private nextPulse = 0
  private announcing = false

  constructor(
    private readonly ctx: GameplayContext,
    private readonly bus: IEventBus,
    private readonly changed: () => void,
    private readonly rules: BlastRules,
    private readonly hooks: Hooks,
  ) {
    this.life = new PlayerLife(ctx, bus)
    this.fx = new PvpEffects(ctx, rules, bus)
    this.addParticipants()
  }

  private get session() { return this.ctx.network.getSession() }
  private get local() { return this.session.localId }
  get active(): boolean { return this.state.phase === 'brawl-active' }
  get phase() { return this.state.phase }
  get combo(): number { return this.state.comboCount }
  get lifeState() { return this.life.state }
  get sendingFact() { return this.announcing }
  getState(): Match { return copyMatch(this.state) }

  private addParticipants(): void {
    const players = this.state.players
    const local = this.local
    players[local] = fresh(local, this.nickname)
    const peers = this.ctx.network.getRemotePlayers()
    for (const id of this.session.peerIds) {
      if (id !== local) players[id] = fresh(id, peers.find(p => p.peerId === id)?.nickname ?? id)
    }
    for (const peer of peers) if (peer.peerId !== local) players[peer.peerId] = fresh(peer.peerId, peer.nickname)
  }

  setNickname(name: string): void {
    this.nickname = name
    const local = this.state.players[this.local]
    if (local) local.nickname = name
  }

  private readonly position = (id: string): Vec3 | undefined => {
    if (id === this.local) return this.localPose?.position
    return this.bots?.position(id) ?? this.ctx.network.getRemotePlayers().find(p => p.peerId === id)?.pose.position
  }

  private distance(a: string, b: string): number {
    const x = this.position(a), y = this.position(b)
    return x && y ? Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) : Infinity
  }

  private prompt(): RevivePromptState {
    if (!this.active || this.state.players[this.local]?.lifeState !== 'alive') return null
    const hold = this.holds.get(this.local)
    let closest: RevivePromptState = null
    for (const p of Object.values(this.state.players)) {
      if (p.lifeState !== 'downed') continue
      const distance = this.distance(this.local, p.peerId)
      if (distance > REVIVE_RANGE || (closest && closest.distance <= distance && p.peerId !== hold?.target)) continue
      closest = {
        targetPeerId: p.peerId, targetName: p.nickname, distance,
        progress: p.peerId === hold?.target ? Math.min(1, hold.elapsed / REVIVE_SECONDS) : 0,
      }
      if (p.peerId === hold?.target) break
    }
    return closest
  }

  hud(): Partial<GameplayState> {
    const p = this.state.players[this.local]
    return {
      demolitionMatch: this.getState(), localLifeState: this.life.state,
      localHp: p?.hp ?? (this.life.state === 'ghost' ? 0 : 100), localMaxHp: 100,
      downedTimeLeft: p?.downedTimeLeft ?? 0, revivePrompt: this.prompt(),
      hitmarkerAt: this.hitmarkerAt, lastDamageDir: this.lastDamageDir,
    }
  }

  webTargets() { return this.bots?.targets() }

  canFire(id: string): boolean {
    return this.phase === 'sandbox' || (this.active && this.state.players[id]?.lifeState === 'alive')
  }

  setPose(pose: AvatarPoseState): void {
    this.localPose = pose
    const p = this.state.players[this.local]
    this.life.pose(pose, p?.hp, p?.downedTimeLeft)
  }

  start(durationSec = 300, botsCount = 4): void {
    if (!this.session.isHost || this.active) return
    this.reset()
    const duration = [180, 300, 480].includes(durationSec) ? durationSec : 300
    this.state.phase = 'brawl-active'
    this.state.timeLeft = this.state.durationSec = duration
    if (this.session.status === 'offline' && Object.keys(this.state.players).length === 1) {
      const count = Number.isFinite(botsCount) && botsCount > 0 ? Math.min(4, Math.floor(botsCount)) : 4
      const anchor = this.localPose?.position ?? this.ctx.world.getLandmarks()[0]?.position ?? [24, 0, 0]
      this.bots = new SoloBrawlBots(this.ctx, this.rules, anchor, count)
      this.state.botsCount = count
      for (const { id, name } of this.bots.roster) this.state.players[id] = fresh(id, name)
    }
    this.startClock()
    this.ctx.sound.play('round-start')
    this.bus.emit('ui:toast', { level: 'info', text: '校园大乱斗 · 自由结盟，随时反击！倒地按 F 求救，长按 E 救援' })
    this.checkWinner()
    this.changed()
  }

  private reset(): void {
    this.stopClock()
    this.held = false
    this.heldTarget = undefined
    this.nextPulse = 0
    this.previousPrompt = ''
    this.holds.clear()
    this.sosDuration.clear()
    this.downedBy.clear()
    this.fx.clear()
    this.reviveRemoteViewers()
    this.bots?.dispose()
    this.bots = undefined
    this.hitmarkerAt = this.lastDamageDir = undefined
    this.comboLeft = 0
    this.state = sandbox()
    this.addParticipants()
    this.life.set('alive', this.localPose?.position)
    if (this.localPose) this.setPose(this.localPose)
  }

  private reviveRemoteViewers(): void {
    for (const p of Object.values(this.state.players)) {
      if (p.peerId !== this.local && p.lifeState !== 'alive' && !this.bots?.position(p.peerId)) {
        this.bus.emit('avatar:life-state', { peerId: p.peerId, state: 'alive' })
      }
    }
  }

  resetCampusStats(): void {
    this.state.buildingsDestroyed = this.state.treesToppled = this.state.comboCount = this.comboLeft = 0
    for (const p of Object.values(this.state.players)) p.demolitions = 0
  }

  private transition(p: Player): void {
    if (p.peerId === this.local) {
      this.life.set(p.lifeState, this.localPose?.position, this.active)
      if (this.localPose) this.setPose(this.localPose)
      this.held = false
      this.heldTarget = undefined
    } else if (!this.bots?.position(p.peerId)) this.bus.emit('avatar:life-state', { peerId: p.peerId, state: p.lifeState })
    this.bots?.syncLife(this.state.players, this.life.state === 'ghost')
    if (p.lifeState !== 'downed') {
      this.fx.stopSos(p.peerId)
      this.sosDuration.delete(p.peerId)
      delete p.sosActiveUntil
    }
    for (const [id, hold] of this.holds) {
      if (hold.target === p.peerId || id === p.peerId) this.holds.delete(id)
    }
  }

  private hitFeedback(id: string, actorId: string, hit: Hit, at: Vec3): void {
    if (id === this.local) {
      const dir = new Vector3(...hit.impulse).applyQuaternion(this.ctx.camera.quaternion.clone().invert())
      this.lastDamageDir = Math.atan2(-dir.x, dir.z)
      this.ctx.physics.applyPlayerImpulse?.(hit.impulse)
      this.ctx.sound.play('player-hurt')
    } else if (actorId === this.local) {
      this.hitmarkerAt = Date.now()
      this.ctx.sound.play('hitmarker')
      this.bus.emit('gameplay:hitmarker', { targetPeerId: id, damage: hit.damage })
      this.hooks.number(at, hit.damage)
    }
    this.bots?.impulse(id, hit.impulse)
  }

  heal(id: string, amount: number): void {
    const player = this.state.players[id]
    if (!this.session.isHost || !this.active || player?.lifeState !== 'alive') return
    player.hp = Math.min(player.maxHp, player.hp + amount)
  }

  private damage(p: Player, actorId: string, hit: Hit): void {
    if (!this.active || p.lifeState === 'ghost') return
    const attacker = this.state.players[actorId]
    if (attacker && p.peerId !== actorId) attacker.damageDealt += hit.damage
    if (p.lifeState === 'downed') {
      if (hit.damage >= 50) this.eliminate(p, actorId)
      return
    }
    p.hp = Math.max(0, p.hp - hit.damage)
    if (p.hp) return
    p.lifeState = 'downed'
    p.downedTimeLeft = DOWN_SECONDS
    delete p.revivedBy
    this.downedBy.set(p.peerId, actorId)
    this.transition(p)
    if (this.bots?.position(p.peerId)) this.sos(p)
  }

  private eliminate(p: Player, actorId = this.downedBy.get(p.peerId)): void {
    const killer = actorId && this.state.players[actorId]
    if (killer && actorId !== p.peerId) killer.eliminations++
    p.lifeState = 'ghost'
    p.downedTimeLeft = p.hp = 0
    this.downedBy.delete(p.peerId)
    this.transition(p)
  }

  blast(event: DemolitionEvent, buildings = 0, trees = 0, chain = false): void {
    if (this.rules.impact(event.origin, event.weapon, event.radius) || this.phase === 'victory') return
    if (this.session.isHost) {
      this.state.buildingsDestroyed += buildings
      this.state.treesToppled += trees
      const attacker = this.state.players[event.actorId]
      if (attacker) attacker.demolitions += buildings
      if (buildings || trees || chain) {
        this.state.comboCount += buildings + trees + (chain ? 2 : 0)
        this.comboLeft = 4
      }
    }
    if (!this.active) return
    for (const p of Object.values(this.state.players)) {
      const at = this.position(p.peerId)
      if (!at || p.lifeState === 'ghost') continue
      const hit = blastHit(event, at, p.lifeState === 'downed')
      if (!hit) continue
      if (this.session.isHost && p.lifeState === 'alive') {
        hit.damage = this.hooks.absorbDamage?.(p.peerId, hit.damage) ?? hit.damage
      }
      this.hitFeedback(p.peerId, event.actorId, hit, at)
      if (this.session.isHost) this.damage(p, event.actorId, hit)
    }
    if (this.session.isHost) this.checkWinner()
  }

  private showSos(p: Player): void {
    const at = this.position(p.peerId)
    if (at) this.fx.sos(p, at, 0, !!this.bots?.position(p.peerId))
    this.announcing = true
    try { this.bus.emit('gameplay:pvp-sos', { peerId: p.peerId, activeUntil: p.sosActiveUntil }) }
    finally { this.announcing = false }
  }

  private sos(p: Player): void {
    if (p.lifeState !== 'downed' || this.sosDuration.has(p.peerId)) return
    const duration = Math.min(6, p.downedTimeLeft)
    this.sosDuration.set(p.peerId, duration)
    p.sosActiveUntil = Date.now() + duration * 1000
    this.showSos(p)
  }

  private canRescue(id: string, target: string): boolean {
    return this.active && this.state.players[id]?.lifeState === 'alive' &&
      this.state.players[target]?.lifeState === 'downed' && this.distance(id, target) <= REVIVE_RANGE
  }

  private hold(id: string, target: string, progress?: number): void {
    if ((progress !== undefined && (!Number.isFinite(progress) || progress <= 0 || progress > 1)) || !this.canRescue(id, target)) {
      this.holds.delete(id)
      return
    }
    const old = this.holds.get(id)
    // A percentage is a heartbeat, never an amount of completed work. A
    // key-down without a percentage is paired with explicit release locally.
    const remaining = id === this.local && progress === undefined ? Infinity : .65
    if (old?.target === target) old.remaining = remaining
    else {
      this.holds.set(id, { target, elapsed: 0, remaining })
      if (id === this.local) this.ctx.sound.play('revive-tick')
    }
  }

  interact(held: boolean): void {
    if (!this.active || this.held === held || (held && this.life.state !== 'alive')) return
    this.held = held
    if (!held) {
      if (this.heldTarget) this.bus.emit('room:action', { type: 'pvp-revive', targetPeerId: this.heldTarget, progress: 0 })
      this.heldTarget = undefined
    } else this.pulse(0)
  }

  private pulse(dt: number): void {
    if (!this.held || !this.active) return
    this.nextPulse -= dt
    const prompt = this.prompt()
    if (this.heldTarget && this.heldTarget !== prompt?.targetPeerId) {
      this.bus.emit('room:action', { type: 'pvp-revive', targetPeerId: this.heldTarget, progress: 0 })
      this.heldTarget = undefined
    }
    if (!prompt || (this.heldTarget && this.nextPulse > 0)) return
    this.nextPulse = .15
    this.heldTarget = prompt.targetPeerId
    this.bus.emit('room:action', {
      type: 'pvp-revive', targetPeerId: this.heldTarget,
      progress: this.session.isHost ? undefined : Math.max(.001, prompt.progress),
    })
  }

  handleAction(action: GameplayAction, id: string): void {
    if (!this.active) return
    if (action.type === 'pvp-revive') {
      this.hold(id, action.targetPeerId, action.progress)
      return
    }
    if (!this.session.isHost) return
    const p = this.state.players[id]
    if (action.type === 'pvp-sos' && p?.lifeState === 'downed' && !this.sosDuration.has(id)) {
      this.sos(p)
      this.changed()
    }
    // Direct damage is reserved for the host's own physics integrations.
    // A peer cannot author damage, a source identity or a finisher.
    if (action.type === 'pvp-damage' && id === this.local && Number.isFinite(action.damage) && action.damage > 0) {
      const target = this.state.players[action.targetPeerId]
      if (!target || target.lifeState === 'ghost') return
      const actor = action.sourceId ?? id
      if (!this.state.players[actor]) return
      const hit: Hit = { damage: Math.min(68, Math.max(18, Math.round(action.damage))), impulse: [0, 5, 0] }
      if (action.direction?.every(Number.isFinite)) {
        const v = new Vector3(...action.direction).normalize().multiplyScalar(9)
        hit.impulse = [v.x, Math.max(5, v.y), v.z]
      }
      if (target.lifeState === 'alive') hit.damage = this.hooks.absorbDamage?.(target.peerId, hit.damage) ?? hit.damage
      this.hitFeedback(target.peerId, actor, hit, this.position(target.peerId) ?? [0, 0, 0])
      this.damage(target, actor, hit)
      this.checkWinner()
      this.changed()
    }
  }

  private advanceHolds(dt: number): void {
    for (const [id, hold] of this.holds) {
      if (!this.canRescue(id, hold.target) || hold.remaining + 1e-7 < dt) {
        this.holds.delete(id)
        continue
      }
      hold.remaining -= dt
      const old = hold.elapsed
      hold.elapsed = Math.min(REVIVE_SECONDS, old + dt)
      if (id === this.local && Math.floor(hold.elapsed * 2) > Math.floor(old * 2) && hold.elapsed < REVIVE_SECONDS) {
        this.ctx.sound.play('revive-tick')
      }
      if (Math.floor(old * 10) !== Math.floor(hold.elapsed * 10)) {
        this.announcing = true
        try {
          this.bus.emit('gameplay:pvp-revive', {
            reviverId: id, targetPeerId: hold.target, progress: hold.elapsed / REVIVE_SECONDS,
          })
        } finally { this.announcing = false }
      }
      if (!this.session.isHost || hold.elapsed < REVIVE_SECONDS - 1e-7) continue
      const p = this.state.players[hold.target]
      p.lifeState = 'alive'
      p.hp = 45
      p.downedTimeLeft = 0
      p.revivedBy = id
      this.state.players[id].revives++
      this.downedBy.delete(p.peerId)
      this.transition(p)
      this.fx.heal(this.position(p.peerId)!)
      this.changed()
    }
  }

  private checkWinner(): void {
    if (!this.active || !this.session.isHost) return
    const players = Object.values(this.state.players)
    const live = players.filter(p => p.lifeState !== 'ghost')
    if (live.length > 1 && this.state.timeLeft > 1e-7) return
    const winner = (live.length ? live : players).sort(comparePlayers)[0]
    if (!winner) return
    this.state.phase = 'victory'
    this.state.winnerId = winner.peerId
    this.state.winnerName = winner.nickname
    this.state.winnerReason = live.length <= 1 ? 'last-standing' : 'highest-hp'
    this.celebrate()
  }

  private celebrate(): void {
    this.stopClock()
    this.holds.clear()
    this.held = false
    this.hooks.stopWeapons()
    for (const id of Object.keys(this.state.players)) this.fx.stopSos(id)
    const { winnerId, winnerName, winnerReason } = this.state
    if (!winnerId || !winnerName || !winnerReason) return
    this.fx.victory(this.position(winnerId) ?? this.localPose?.position ?? this.ctx.camera.position.toArray())
    this.bus.emit('gameplay:victory', { winnerId, winnerName, reason: winnerReason })
  }

  hydrate(next: Match): void {
    const previous = this.state
    const starting = next.phase === 'brawl-active' && previous.phase !== 'brawl-active'
    if (starting || next.phase === 'sandbox' && previous.phase !== 'sandbox') this.reset()
    this.state = copyMatch(next)
    if (starting) {
      this.startClock()
      this.ctx.sound.play('round-start')
    }
    for (const p of Object.values(this.state.players)) {
      const old = previous.players[p.peerId]
      if (p.lifeState !== old?.lifeState || (p.peerId === this.local && this.life.state !== p.lifeState)) {
        this.transition(p)
        const at = this.position(p.peerId)
        if (at && !starting && old?.lifeState === 'downed' && p.lifeState === 'alive') this.fx.heal(at)
      }
      if (p.sosActiveUntil && p.lifeState === 'downed' && p.sosActiveUntil !== old?.sosActiveUntil) {
        const remaining = Math.min(6, (p.sosActiveUntil - Date.now()) / 1000)
        if (remaining > 0) {
          this.sosDuration.set(p.peerId, remaining)
          this.showSos(p)
        }
      }
    }
    if (this.active && !next.players[this.local]) this.life.set('ghost', this.localPose?.position)
    if (next.phase === 'victory' && previous.phase !== 'victory') this.celebrate()
    this.lastTick = performance.now()
  }

  removeActor(id: string): void {
    if (!this.session.isHost || !this.state.players[id] || this.phase === 'victory') return
    delete this.state.players[id]
    this.holds.delete(id)
    this.fx.stopSos(id)
    this.sosDuration.delete(id)
    this.checkWinner()
    this.changed()
  }

  sessionChanged(session: NetworkSession, differentRoom: boolean): void {
    if (differentRoom || (this.bots && session.status !== 'offline')) {
      this.hooks.stopWeapons()
      this.reset()
    }
    if (!session.isHost) return
    if (this.phase === 'sandbox') {
      this.state.players = {}
      this.addParticipants()
    } else if (this.active) {
      for (const id of Object.keys(this.state.players)) {
        if (id !== session.localId && !session.peerIds.includes(id) && !this.bots?.position(id)) this.removeActor(id)
      }
    }
  }

  private startClock(): void {
    if (typeof window === 'undefined' || this.session.status === 'offline') return
    this.lastTick = performance.now()
    this.clock = window.setInterval(() => {
      if (!document.hidden || !this.active || !this.session.isHost) return
      this.wasHidden = true
      this.interact(false)
      const now = performance.now()
      this.advance((now - this.lastTick) * .001)
      this.lastTick = now
    }, 500)
  }

  private stopClock(): void {
    if (this.clock !== undefined) window.clearInterval(this.clock)
    this.clock = undefined
    this.wasHidden = false
  }

  private advance(dt: number): void {
    if (!this.active) return
    const old = Math.ceil(this.state.timeLeft)
    const seconds = Math.min(dt, this.state.timeLeft)
    this.state.timeLeft = Math.max(0, this.state.timeLeft - seconds)
    if (this.state.timeLeft <= 1e-7) this.state.timeLeft = 0
    let changed = old !== Math.ceil(this.state.timeLeft)
    for (const p of Object.values(this.state.players)) {
      if (p.lifeState !== 'downed') continue
      const before = Math.ceil(p.downedTimeLeft)
      p.downedTimeLeft = Math.max(0, p.downedTimeLeft - seconds)
      changed ||= before !== Math.ceil(p.downedTimeLeft)
      if (p.downedTimeLeft <= 1e-7 && this.session.isHost) {
        this.eliminate(p)
        changed = true
        continue
      }
      const left = (this.sosDuration.get(p.peerId) ?? 0) - seconds
      const at = this.position(p.peerId)
      if (left > 0 && at) {
        this.sosDuration.set(p.peerId, left)
        this.fx.sos(p, at, seconds, !!this.bots?.position(p.peerId))
      } else if (this.sosDuration.delete(p.peerId)) {
        this.fx.stopSos(p.peerId)
        delete p.sosActiveUntil
        changed = true
      }
    }
    this.advanceHolds(seconds)
    this.checkWinner()
    const prompt = this.prompt()
    const key = prompt ? prompt.targetPeerId + ':' + Math.floor(prompt.progress * 30) : ''
    if (key !== this.previousPrompt) {
      this.previousPrompt = key
      changed = true
    }
    if (changed || !this.active) this.changed()
  }

  update(dt: number): void {
    this.fx.update(dt)
    if (this.comboLeft > 0 && this.session.isHost) {
      this.comboLeft -= dt
      if (this.comboLeft <= 0) {
        this.state.comboCount = 0
        this.changed()
      }
    }
    if (!this.active) return
    if (this.clock !== undefined) {
      const now = performance.now()
      if (this.wasHidden || now - this.lastTick > 250) dt = Math.max(dt, (now - this.lastTick) * .001)
      this.lastTick = now
      this.wasHidden = false
    }
    this.pulse(dt)
    this.bots?.update(dt, {
      players: this.state.players, position: this.position,
      throwBomb: this.hooks.fire, targets: this.hooks.targets,
      rescue: (id, target) => this.hold(id, target, 1),
    })
    this.advance(dt)
  }

  dispose(): void {
    this.stopClock()
    this.reviveRemoteViewers()
    this.bots?.dispose()
    this.fx.dispose()
    this.life.set('alive', this.localPose?.position)
    if (this.localPose) this.life.pose(this.localPose)
  }
}
