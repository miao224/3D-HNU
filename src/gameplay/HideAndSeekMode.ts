import type { AvatarPoseState } from '../types/avatar'
import type { IEventBus } from '../types/events'
import type { GameplayAction, GameplayContext, HideSeekRole, HideSeekState } from '../types/gameplay'
import type { NetworkSession } from '../types/network'
import type { Vec3 } from '../types/world'
import { playCue } from '../audio/cues'
import { Blindfold } from './Blindfold'
import { Effects } from './Effects'
import { PlayerLife } from './PlayerLife'
import { defaultProps } from './PropModels'
import { nextLayoutSeed, PropLayout } from './PropLayout'
import { RoundProps } from './RoundProps'
import { cameraRay, eyeRay, scan } from './Scanner'
import type { Aim } from './Scanner'
import { botId, SoloPropBots } from './SoloPropBots'

export function lobby(scores: Record<string, number> = {}): HideSeekState {
  return { phase: 'lobby', timeLeft: 0, scores: { ...scores }, seekerIds: [], caughtIds: [], soloBotsCount: 0, hidingDurationSec: 60, seekingDurationSec: 420, durationPreset: 'standard' }
}

function copyState(state: HideSeekState): HideSeekState {
  return { ...state, seekerIds: [...state.seekerIds], caughtIds: [...state.caughtIds], scores: { ...state.scores } }
}

export function participants(ctx: GameplayContext, session = ctx.network.getSession()): Set<string> {
  return new Set([session.localId, ...session.peerIds, ...ctx.network.getRemotePlayers().map(player => player.peerId)])
}

export class HideAndSeekMode {
  private state: HideSeekState
  private readonly blindfold: Blindfold
  private readonly vfx: Effects
  private readonly life: PlayerLife
  private readonly ghosts = new Set<string>()
  private readonly catalog
  private bots?: SoloPropBots
  private roster = new Set<string>()
  private layout?: PropLayout
  private readonly props: RoundProps
  private time = 0
  private lastTick = 0
  private backgroundTimer?: number
  private readonly whistleAt = new Map<string, number>()
  private readonly scanAt = new Map<string, number>()
  private readonly remoteMorph = new Map<string, string | null>()
  private localPose?: AvatarPoseState
  private propId: string | null = null
  private lockedYaw?: number
  private restoreFirstPerson = false

  constructor(
    private readonly ctx: GameplayContext,
    private readonly bus: IEventBus,
    private readonly changed: () => void,
    scores?: Record<string, number>,
  ) {
    this.state = lobby(scores)
    this.blindfold = new Blindfold(ctx, bus)
    this.vfx = new Effects(ctx.scene, 'prop-hunt-effects')
    this.life = new PlayerLife(ctx, bus)
    const items = ctx.world.getPropCatalog()
    this.catalog = items.length ? [...items, ...defaultProps.filter(item => !items.some(
      other => item.id === other.id || item.fallbackShape === other.fallbackShape,
    ))] : defaultProps
    ctx.avatar.setPropCatalog?.(this.catalog)
    this.props = new RoundProps(ctx.scene, ctx.world.isInteriorActive?.bind(ctx.world))
    if (ctx.network.getSession().isHost) this.setLayout(nextLayoutSeed())
  }

  private setLayout(seed: number): void {
    this.state.layoutSeed = seed
    if (this.layout?.seed === seed) return
    this.layout = new PropLayout(this.ctx.physics, this.ctx.world.getLandmarks(), this.catalog, seed, this.ctx.world.getInteriorZones?.() ?? [])
    this.props.show(this.layout)
  }

  private get localId(): string { return this.ctx.network.getSession().localId }
  get lifeState() { return this.life.state }
  get endgame(): boolean { return this.state.phase === 'seeking' && this.state.timeLeft <= 60 }

  private get playing(): boolean {
    return this.state.phase === 'hiding' || this.state.phase === 'seeking'
  }

  getState(): HideSeekState { return copyState(this.state) }

  getRole(id: string): HideSeekRole {
    if (!this.playing || this.state.caughtIds.includes(id)) return 'spectator'
    if (this.state.seekerIds.includes(id)) return 'seeker'
    return this.roster.has(id) ? 'hider' : 'spectator'
  }

  private pose(id: string): AvatarPoseState | undefined {
    if (id === this.localId) return this.localPose
    return this.ctx.network.getRemotePlayers().find(player => player.peerId === id)?.pose
  }

  private position(id: string): Vec3 | undefined {
    return this.bots?.position(id) ?? this.pose(id)?.position
  }

  private hint(text: string, level: 'info' | 'success' = 'info'): void {
    this.bus.emit('ui:toast', { text, level, durationMs: 2600 })
  }

  /** Local inputs are requests. Core forwards them to the current authority. */
  primary(): void {
    const role = this.getRole(this.localId)
    if (role === 'hider') {
      const next = this.catalog.findIndex(prop => prop.id === this.propId) + 1
      this.bus.emit('room:action', { type: 'morph', propId: this.catalog[next % this.catalog.length].id })
    } else if (role === 'seeker' && this.state.phase === 'seeking' && this.localPose) {
      if ((this.scanAt.get(this.localId) ?? 0) > this.time) return
      // Fire carries the centre ray on the shared protocol. In prop hunt the
      // host uses it only for the scanner and ignores the weapon selector.
      this.bus.emit('room:action', { type: 'fire', weapon: 'c4', ...cameraRay(this.ctx, this.localPose) })
    }
  }

  secondary(): void {
    if (this.getRole(this.localId) !== 'hider') return
    if (this.state.phase !== 'seeking') {
      this.hint('搜寻开始后可吹哨，勇气值 +25')
      return
    }
    const left = (this.whistleAt.get(this.localId) ?? 0) - this.time
    if (left > 1e-6) {
      this.hint('再等 ' + Math.ceil(left) + ' 秒就能吹哨')
      return
    }
    // Self-tag from a hider is an unambiguous taunt on the frozen protocol.
    this.bus.emit('room:action', { type: 'tag', targetId: this.localId })
  }

  interact(): void {
    if (!this.playing) this.bus.emit('room:action', { type: 'start-round' })
    else if (this.getRole(this.localId) === 'hider') this.togglePropLock()
  }

  handleAction(action: GameplayAction, actorId: string): void {
    const session = this.ctx.network.getSession()
    // Try on disguises before a solo round. Starting a round always removes
    // the preview, so a seeker cannot retain a prop while scanning.
    if (!this.playing && session.status === 'offline' && action.type === 'morph' && actorId === session.localId) {
      this.morph(action.propId)
      return
    }
    if (action.type === 'set-duration' && session.isHost && !this.playing) {
      const presets = { quick: [30, 240], standard: [60, 420], long: [90, 600] } as const
      const [hidingDurationSec, seekingDurationSec] = presets[action.preset]
      this.state = { ...this.state, hidingDurationSec, seekingDurationSec, durationPreset: action.preset }
      this.changed()
      return
    }
    if (action.type === 'start-round' && session.isHost && !this.playing) {
      this.startRound(actorId)
      return
    }
    if (!this.playing) return
    const role = this.getRole(actorId)
    if (action.type === 'end-round' && session.isHost && actorId === session.localId) this.finish()
    if (role === 'hider') {
      if (action.type === 'morph' && actorId === session.localId) this.morph(action.propId)
      if (action.type === 'tag' && action.targetId === actorId) this.whistle(actorId)
    }
    if (role !== 'seeker' || this.state.phase !== 'seeking') return
    if (action.type === 'fire') this.scan(actorId, action)
    if (action.type === 'tag') {
      const pose = this.pose(actorId)
      if (pose) this.scan(actorId, actorId === session.localId ? cameraRay(this.ctx, pose) : eyeRay(pose), action.targetId)
    }
  }

  private startRound(actorId: string): void {
    const players = [...participants(this.ctx)]
    const solo = players.length === 1
    const previous = players.indexOf(this.state.seekerIds[0])
    const seeker = previous < 0 ? actorId : players[(previous + 1) % players.length]
    const scores = { ...this.state.scores }
    for (const id of players) if (!Object.hasOwn(scores, id)) scores[id] = 0
    const layoutSeed = nextLayoutSeed(this.state.layoutSeed)
    this.state = { ...lobby(scores), layoutSeed, phase: 'hiding', timeLeft: this.state.hidingDurationSec ?? 60, hidingDurationSec: this.state.hidingDurationSec ?? 60, seekingDurationSec: this.state.seekingDurationSec ?? 420, durationPreset: this.state.durationPreset, seekerIds: [seeker], soloBotsCount: solo ? 5 : 0 }
    this.setLayout(layoutSeed)
    this.prepareRound()
    this.changed()
  }

  private prepareRound(): void {
    this.clearRound()
    this.startClock()
    this.roster = participants(this.ctx)
    if (this.state.soloBotsCount > 0 && this.layout) {
      const count = this.state.soloBotsCount
      this.roster = new Set(this.state.seekerIds)
      this.bots = new SoloPropBots(this.ctx, this.vfx, this.layout, count, this.localPose)
      if (this.bots.count < count) {
        this.clearRound()
        this.state = { ...lobby(this.state.scores), layoutSeed: this.layout.seed }
        this.hint('这里没有足够的安全空地，请传送到附近地标再开局')
        return
      }
      for (let i = 0; i < count; i++) this.roster.add(botId(i))
      this.bots.sync(this.state.caughtIds)
    }
    for (const peer of this.state.caughtIds) this.ghost(peer)
    this.ctx.sound.play('round-start')
    if (this.getRole(this.localId) === 'hider') this.hint((this.state.hidingDurationSec ?? 60) + ' 秒躲藏 · 点击切换伪装，交互键锁定朝向')
    this.updateBlindfold()
  }

  private beginSeeking(): void {
    this.blindfold.hide()
    this.ctx.sound.play('round-start')
    if (this.getRole(this.localId) === 'seeker') {
      this.hint(this.bots ? '找出附近的 5 件伪装道具 · 瞄准后按主动作扫描' : '开始搜寻！点击扫描 16 米内的可疑道具')
    } else if (this.getRole(this.localId) === 'hider') this.hint('搜寻开始！按 R 吹哨可获得 25 点勇气值')
  }

  private updateBlindfold(): void {
    if (this.state.phase === 'hiding' && this.getRole(this.localId) === 'seeker') this.blindfold.show(this.state.timeLeft)
    else this.blindfold.hide()
  }

  private morph(propId: string | null): void {
    if (propId !== null && !this.catalog.some(item => item.id === propId)) return
    if (this.propId === propId) return
    // Core's avatar:morph handler both sets the avatar and retains the ID in
    // the next outgoing pose. Do not change the host's model for a guest.
    this.bus.emit('avatar:morph', propId)
    this.localMorphed(propId)
  }

  localMorphed(propId: string | null): void {
    if (this.propId === propId) return
    this.propId = propId
    if (propId === null) this.unlockFacing()
    if (!this.playing || this.getRole(this.localId) !== 'hider') return
    this.poof(this.localPose?.position)
  }

  private poof(position?: Vec3): void {
    if (position) this.vfx.burst(position, 'stars')
    playCue(this.ctx.sound, 'prop-morph', position)
  }

  private togglePropLock(): void {
    if (this.lockedYaw !== undefined) {
      this.unlockFacing()
      this.hint('已解除朝向锁定')
      return
    }
    if (!this.propId) {
      this.hint('先选择一件伪装道具')
      return
    }
    this.lockedYaw = this.localPose?.yaw ?? 0
    this.bus.emit('gameplay:prop-lock', this.lockedYaw)
    this.restoreFirstPerson = this.ctx.avatar.getCameraMode() === 'first-person'
    if (this.restoreFirstPerson) this.bus.emit('ui:settings', { cameraMode: 'third-person' })
    this.hint('朝向已锁定 · 可自由环视')
  }

  private unlockFacing(): void {
    if (this.lockedYaw !== undefined) this.bus.emit('gameplay:prop-lock', null)
    this.lockedYaw = undefined
    if (this.restoreFirstPerson) this.bus.emit('ui:settings', { cameraMode: 'first-person' })
    this.restoreFirstPerson = false
  }

  private points(id: string, delta: number): void {
    const current = Object.hasOwn(this.state.scores, id) ? this.state.scores[id] : 0
    this.state.scores = { ...this.state.scores, [id]: current + delta }
  }

  private whistle(actorId: string): void {
    if (this.state.phase !== 'seeking' || (this.whistleAt.get(actorId) ?? 0) > this.time + 1e-6) return
    this.whistleAt.set(actorId, this.time + 6)
    if (!this.ctx.network.getSession().isHost) return
    this.points(actorId, 25)
    this.whistleEffect(actorId)
    this.changed()
  }

  private whistleEffect(actorId: string): void {
    const at = this.position(actorId)
    playCue(this.ctx.sound, 'whistle', at)
    if (at) this.vfx.burst(at, 'notes')
    if (actorId === this.localId) this.hint('哨声嘹亮 · 勇气值 +25', 'success')
  }

  private scan(actorId: string, aim: Aim, requested?: string): void {
    if ((this.scanAt.get(actorId) ?? 0) > this.time + 1e-6) return
    const candidates = new Map<string, AvatarPoseState | undefined>()
    for (const id of this.roster) {
      if (this.getRole(id) === 'hider') candidates.set(id, this.pose(id))
    }
    const targetId = scan(this.ctx, this.vfx, aim, this.bots, candidates, this.catalog, this.layout?.decorations)
    if (!targetId || (requested !== undefined && requested !== targetId)) {
      this.scanAt.set(actorId, this.time + 1.2)
      playCue(this.ctx.sound, 'tag-miss', aim.origin)
      if (actorId === this.localId) this.hint('未发现目标 · 扫描冷却 1.2 秒')
      return
    }
    if (!this.ctx.network.getSession().isHost) return
    this.state.caughtIds.push(targetId)
    this.points(actorId, 100)
    this.catchEffect(targetId)
    if (this.hidersRemain()) this.changed()
    else this.finish()
  }

  private ghost(id: string): void {
    if (this.ghosts.has(id)) return
    this.ghosts.add(id)
    if (id === this.localId) {
      this.morph(null)
      this.life.set('ghost', this.localPose?.position)
      if (this.localPose) this.life.pose(this.localPose)
    } else this.bus.emit('avatar:life-state', { peerId: id, state: 'ghost' })
  }

  private catchEffect(id: string): void {
    this.ghost(id)
    const at = this.position(id)
    if (at) this.vfx.burst(at, 'confetti', 1.74)
    playCue(this.ctx.sound, 'tag-hit', at)
    this.bots?.sync(this.state.caughtIds)
    if (id === this.localId) {
      this.hint('被发现了！现在可以观战')
    } else if (this.state.seekerIds.includes(this.localId)) {
      this.hint('发现伪装 · +100', 'success')
    }
  }

  private hidersRemain(): boolean {
    for (const id of this.roster) if (this.getRole(id) === 'hider') return true
    return false
  }

  private finish(): void {
    this.state.winner = this.hidersRemain() ? 'hiders' : 'seekers'
    this.state.phase = 'round-end'
    this.state.timeLeft = 0
    this.announceWinner()
    this.changed()
  }

  private announceWinner(): void {
    this.stopClock()
    this.blindfold.hide()
    this.unlockFacing()
    this.morph(null)
    this.bots?.dispose()
    this.bots = undefined
    playCue(this.ctx.sound, 'round-win')
    this.hint((this.state.winner === 'hiders' ? '躲藏者' : '搜寻者') + '获胜！按交互键再来一局', 'success')
  }

  applyState(next: HideSeekState): void {
    this.lastTick = performance.now()
    const old = this.state
    const wasPlaying = this.playing
    this.state = copyState(next)
    if (next.layoutSeed !== undefined) this.setLayout(next.layoutSeed)
    if (next.phase === 'lobby') {
      if (old.phase !== 'lobby') this.clearRound()
      return
    }
    if (this.playing && (!wasPlaying || next.layoutSeed !== old.layoutSeed ||
      (next.phase === 'hiding' && old.phase === 'seeking') || next.soloBotsCount !== old.soloBotsCount)) {
      this.prepareRound()
      return
    }
    if (this.playing && !this.bots) {
      this.roster = participants(this.ctx)
      if (next.seekerIds.includes(this.localId)) this.morph(null)
    }
    if (wasPlaying) {
      for (const id of next.caughtIds) if (!old.caughtIds.includes(id)) this.catchEffect(id)
      for (const [id, score] of Object.entries(next.scores)) {
        if (!next.seekerIds.includes(id) && score - (old.scores[id] ?? 0) === 25) {
          this.whistleAt.set(id, this.time + 6)
          this.whistleEffect(id)
        }
      }
    }
    if (next.phase === 'seeking' && old.phase === 'hiding') this.beginSeeking()
    if (next.phase === 'round-end' && old.phase !== 'round-end') this.announceWinner()
    // Even a late snapshot that skips straight to settlement carries ghosts.
    // Spectators keep flying until the next round, lobby or mode switch.
    for (const id of next.caughtIds) this.ghost(id)
    this.updateBlindfold()
  }

  removeActor(id: string): void {
    this.whistleAt.delete(id)
    this.scanAt.delete(id)
    this.remoteMorph.delete(id)
    const wasPresent = this.roster.delete(id)
    if (!this.playing || !this.ctx.network.getSession().isHost) return
    // The peer-left callback can precede election. The new authority must
    // still replace a departed seeker after its local roster dropped the ID.
    if (this.state.seekerIds.includes(id)) {
      const remaining = [...this.roster].filter(peer => this.getRole(peer) === 'hider')
      if (remaining.length < 2 || this.bots) {
        this.finish()
        return
      }
      this.state.seekerIds = [remaining.sort()[0]]
      if (this.state.seekerIds[0] === this.localId) this.morph(null)
      this.updateBlindfold()
      this.changed()
    } else if (wasPresent && !this.hidersRemain()) this.finish()
  }

  sessionChanged(session: NetworkSession): void {
    if (!this.playing) {
      if (session.status !== 'offline') this.morph(null)
      return
    }
    const peers = new Set([session.localId, ...session.peerIds])
    if (session.isHost && this.bots && peers.size > 1) {
      // Bot positions follow the solo player's surroundings and are local.
      // Do not strand a late joiner in a round with a different set of targets.
      this.state = { ...lobby(this.state.scores), layoutSeed: this.layout?.seed }
      this.clearRound()
      this.hint('有伙伴加入，开始新一局就能一起玩了')
      this.changed()
      return
    }
    if (!this.bots) {
      for (const id of this.roster) if (!peers.has(id)) this.roster.delete(id)
      for (const id of peers) this.roster.add(id)
    }
    if (session.isHost) {
      for (const id of this.state.seekerIds) if (!peers.has(id)) this.removeActor(id)
      if (this.playing && !this.hidersRemain()) this.finish()
    }
  }

  update(dt: number, pose: AvatarPoseState): void {
    this.props.update()
    const elapsed = this.backgroundTimer === undefined ? dt : this.elapsed()
    this.time += elapsed
    this.localPose = pose
    this.life.pose(pose)
    this.vfx.update(dt)
    if (!this.playing) return
    const isHider = this.getRole(this.localId) === 'hider'
    if (!isHider && (this.propId !== null || pose.morphedPropId !== null)) {
      this.bus.emit('avatar:morph', null)
      pose.morphedPropId = null
    }
    if (this.lockedYaw !== undefined && isHider) {
      // Camera follow already ran. Pin the visible prop and the outgoing pose,
      // leaving controls free to orbit without rotating the disguise.
      pose.yaw = this.lockedYaw
      this.ctx.avatar.updateLocal(pose, 0)
    }
    for (const player of this.ctx.network.getRemotePlayers()) {
      if (this.getRole(player.peerId) !== 'hider') continue
      const prop = player.pose.morphedPropId
      if ((this.remoteMorph.get(player.peerId) ?? null) !== prop) {
        this.poof(player.pose.position)
        this.remoteMorph.set(player.peerId, prop)
      }
    }

    if (this.state.phase === 'seeking') this.bots?.update(dt)
    this.advanceClock(elapsed)
  }

  /** Rendering pauses on hidden tabs and physics caps frame deltas. A host
   * copying a link or changing tabs must still advance the shared countdown. */
  private startClock(): void {
    if (typeof window === 'undefined' || this.ctx.network.getSession().status === 'offline') return
    this.lastTick = performance.now()
    this.backgroundTimer = window.setInterval(() => {
      if (!document.hidden || !this.playing || !this.ctx.network.getSession().isHost) return
      const elapsed = this.elapsed()
      this.time += elapsed
      this.advanceClock(elapsed)
    }, 500)
  }

  private elapsed(): number {
    const now = performance.now()
    const dt = Math.max(0, now - this.lastTick) / 1000
    this.lastTick = now
    return dt
  }

  private stopClock(): void {
    if (this.backgroundTimer !== undefined) window.clearInterval(this.backgroundTimer)
    this.backgroundTimer = undefined
  }

  private advanceClock(dt: number): void {
    const remaining = this.state.timeLeft - dt
    const lastSecond = Math.ceil(this.state.timeLeft)
    this.state.timeLeft = Math.max(0, remaining)
    if (!this.ctx.network.getSession().isHost) {
      this.updateBlindfold()
      return
    }
    let phaseChanged = false
    if (this.state.phase === 'hiding' && remaining <= 1e-6) {
      this.state.phase = 'seeking'
      this.state.timeLeft = Math.max(0, (this.state.seekingDurationSec ?? 420) + Math.min(0, remaining))
      this.beginSeeking()
      phaseChanged = true
    }
    if (this.state.phase === 'seeking' && this.state.timeLeft <= 1e-6) {
      this.finish()
      return
    }
    this.updateBlindfold()
    if (phaseChanged || lastSecond !== Math.ceil(this.state.timeLeft)) this.changed()
  }

  private clearRound(): void {
    this.life.set('alive', this.localPose?.position)
    if (this.localPose) this.life.pose(this.localPose)
    for (const id of this.ghosts) {
      if (id !== this.localId) this.bus.emit('avatar:life-state', { peerId: id, state: 'alive' })
    }
    this.ghosts.clear()
    this.stopClock()
    this.blindfold.hide()
    this.unlockFacing()
    this.morph(null)
    this.bots?.dispose()
    this.bots = undefined
    this.vfx.clear()
    this.roster.clear()
    this.whistleAt.clear()
    this.scanAt.clear()
    this.remoteMorph.clear()
  }

  dispose(): void {
    this.clearRound()
    this.props.dispose()
    this.layout = undefined
    this.vfx.dispose()
    this.blindfold.dispose()
  }
}
