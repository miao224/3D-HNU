import { inSanctuary } from '../core/Monuments'
import { drawSeekers, rankHunt, seekerCount, type HuntRound, type HuntStanding } from '../network/HuntRound'
import type { NetworkManager } from '../network/NetworkManager'
import type { AvatarPoseState } from '../types/avatar'
import type { ControlFrame } from '../types/controls'
import type { IEventBus } from '../types/events'
import type { GameplayAction, GameplayContext, HideSeekRole, HideSeekState } from '../types/gameplay'
import type { NetworkSession } from '../types/network'
import type { IPhysicsWorld } from '../types/physics'
import type { HideSeekArenaId, HideSeekArenaSpec, LandmarkInfo, Vec3 } from '../types/world'
import { playCue } from '../audio/cues'
import { ArenaBoundary, isValidArenaId, resolveHideSeekArenas } from './ArenaBoundary'
import { Blindfold } from './Blindfold'
import { Effects } from './Effects'
import { PlayerLife } from './PlayerLife'
import { defaultProps } from './PropModels'
import { nextLayoutSeed, PropLayout } from './PropLayout'
import { RoundProps } from './RoundProps'
import { cameraRay, eyeRay, scan } from './Scanner'
import { SHOTGUN_COOLDOWN_SEC } from './Shotgun'
import type { Aim } from './Scanner'
import { botId, SoloPropBots } from './SoloPropBots'
import { ShotgunModel } from './ShotgunModel'

export const HIDE_SEEK_PRESETS = {
  quick: { hidingDurationSec: 60, seekingDurationSec: 720 },
  standard: { hidingDurationSec: 90, seekingDurationSec: 1200 },
  long: { hidingDurationSec: 120, seekingDurationSec: 1800 },
} as const

export const DEFAULT_ARENA_ID: HideSeekArenaId = 'core-academic'
// Keep destinations inside the warning band used by ArenaBoundary. Old
// manifests listed the stadium in Core and the square in Yuelu.
export function canLandInArena(position: Vec3, arena?: HideSeekArenaSpec): boolean {
  return position.every(Number.isFinite) && (!arena || arena.id === 'full-campus'
    || Math.hypot(position[0] - arena.center[0], position[2] - arena.center[2]) <= arena.radius - 6)
}

function withLandmarks(arena: HideSeekArenaSpec, landmarks: LandmarkInfo[]): HideSeekArenaSpec {
  const eligible = landmarks.filter(place => canLandInArena(place.position, arena))
  const spawn = canLandInArena(arena.spawnPosition, arena) ? arena.spawnPosition
    : (eligible.find(place => !inSanctuary(place.position)) ?? eligible[0])?.position
  return { ...arena, spawnPosition: spawn ?? arena.spawnPosition, landmarkIds: eligible.map(place => place.id) }
}

const ENDGAME_WINDOW_SEC = 90
const ENDGAME_PULSE_INTERVAL_SEC = 15
const HIDER_HIDING_BOOST = 0.15
const SEEKER_PATROL_BOOST = 0.12
const GROUND_DRAG_K = 6.2
const SIGHT_COSINE = Math.cos(52 * Math.PI / 180)

/** Sight runs from the seeker's eyes to the visible body or disguise, never
 * from an orbit camera that may already be around the corner. */
export function kiteRate(
  physics: Pick<IPhysicsWorld, 'raycast'>, seekers: readonly Aim[], target: Vec3, moving: boolean,
): HuntStanding['kiteRate'] {
  let rate: HuntStanding['kiteRate'] = 0
  for (const { origin, direction } of seekers) {
    const x = target[0] - origin[0], y = target[1] - origin[1], z = target[2] - origin[2]
    const distance = Math.hypot(x, y, z)
    if (distance > 38 || distance < .001 || (rate && distance > 20)) continue
    if (x * direction[0] + y * direction[1] + z * direction[2] < SIGHT_COSINE * distance) continue
    if (physics.raycast(origin, [x / distance, y / distance, z / distance], distance - .001)) continue
    if (moving && distance <= 20) return 15
    rate = 10
    if (!moving) break
  }
  return rate
}

export function lobby(
  scores: Record<string, number> = {},
  arenaId: HideSeekArenaId = DEFAULT_ARENA_ID,
): HideSeekState {
  return {
    phase: 'lobby',
    timeLeft: 0,
    scores: { ...scores },
    seekerIds: [],
    caughtIds: [],
    soloBotsCount: 0,
    hidingDurationSec: HIDE_SEEK_PRESETS.standard.hidingDurationSec,
    seekingDurationSec: HIDE_SEEK_PRESETS.standard.seekingDurationSec,
    durationPreset: 'standard',
    arenaId,
  }
}

function copyState(state: HuntRound): HuntRound {
  return {
    ...state,
    seekerId: state.seekerIds[0],
    seekerIds: [...state.seekerIds],
    caughtIds: [...state.caughtIds],
    scores: { ...state.scores },
    leaderboard: state.leaderboard?.map(row => ({ ...row })).sort(rankHunt),
  }
}

export function participants(ctx: GameplayContext, session = ctx.network.getSession()): Set<string> {
  return new Set([session.localId, ...session.peerIds, ...ctx.network.getRemotePlayers().map(player => player.peerId)])
}

export class HideAndSeekMode {
  private state: HuntRound
  private readonly arenas: HideSeekArenaSpec[]
  private readonly boundary: ArenaBoundary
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
  private readonly botPositions = new Map<string, Vec3>()
  private readonly kiteBoosts = new Map<string, { multiplier: number; expires: number }>()
  private lastBoardUpdate = 0
  private boardChanged = false
  private localPose?: AvatarPoseState
  private propId: string | null = null
  private lockedYaw?: number
  private restoreFirstPerson = false
  private arenaExplicitlyChosen = false
  private endgameAnnounced = false
  private lastEndgamePulseBucket = -1
  private readonly shotgunModel: ShotgunModel

  constructor(
    private readonly ctx: GameplayContext,
    private readonly bus: IEventBus,
    private readonly changed: () => void,
    scores?: Record<string, number>,
    private readonly pumpRate: (id: string) => number = () => 1,
    private readonly blockShotgun?: (id: string) => boolean,
  ) {
    this.arenas = resolveHideSeekArenas(ctx.world)
    this.state = lobby(scores, DEFAULT_ARENA_ID)
    this.boundary = new ArenaBoundary(ctx, bus)
    this.blindfold = new Blindfold(ctx, bus)
    this.vfx = new Effects(ctx.scene, 'prop-hunt-effects')
    this.shotgunModel = new ShotgunModel(ctx)
    this.life = new PlayerLife(ctx, bus)
    const items = ctx.world.getPropCatalog()
    this.catalog = items.length ? [...items, ...defaultProps.filter(item => !items.some(
      other => item.id === other.id || item.fallbackShape === other.fallbackShape,
    ))] : defaultProps
    ctx.avatar.setPropCatalog?.(this.catalog)
    this.props = new RoundProps(ctx.scene, ctx.world.isInteriorActive?.bind(ctx.world), ctx.physics)
    if (ctx.network.getSession().isHost) this.setLayout(nextLayoutSeed())
  }

  get activeArena(): HideSeekArenaSpec {
    const id = this.state.arenaId ?? DEFAULT_ARENA_ID
    return withLandmarks(this.arenas.find(a => a.id === id) ?? this.arenas[0], this.ctx.world.getLandmarks())
  }

  /** Someone may start a hunt while only the plaza is resident. Rebuild
   * the same seed once all outdoor lanes and indoor anchors are known. */
  refreshLayout(): void {
    if (this.state.layoutSeed !== undefined) this.setLayout(this.state.layoutSeed, true)
  }

  private setLayout(seed: number, force = false): void {
    this.state.layoutSeed = seed
    if (this.state.phase === 'round-end') return
    const arena = this.activeArena
    if (!force && this.layout?.seed === seed && this.layout.arena?.id === arena.id) return
    this.props.clear()
    this.layout = new PropLayout(
      this.ctx.physics,
      this.ctx.world.getLandmarks().filter(place => arena.landmarkIds.includes(place.id)),
      this.catalog,
      seed,
      this.ctx.world.getInteriorZones?.() ?? [],
      arena,
    )
    this.props.show(this.layout)
  }

  private get localId(): string { return this.ctx.network.getSession().localId }
  get lifeState() { return this.life.state }
  get phase() { return this.state.phase }
  get layoutSeed() { return this.state.layoutSeed }
  get endgame(): boolean { return this.state.phase === 'seeking' && this.state.timeLeft <= ENDGAME_WINDOW_SEC }

  private get playing(): boolean {
    return this.state.phase === 'hiding' || this.state.phase === 'seeking'
  }

  getState(): HuntRound { return copyState(this.state) }

  webTargets() { return this.bots?.targets() }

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
      const preset = HIDE_SEEK_PRESETS[action.preset]
      if (!preset) return
      this.state = {
        ...this.state,
        hidingDurationSec: preset.hidingDurationSec,
        seekingDurationSec: preset.seekingDurationSec,
        durationPreset: action.preset,
      }
      this.changed()
      return
    }
    if (action.type === 'set-arena' && session.isHost && !this.playing) {
      if (!isValidArenaId(action.arenaId)) return
      this.state = { ...this.state, arenaId: action.arenaId }
      this.arenaExplicitlyChosen = true
      this.setLayout(this.state.layoutSeed ?? nextLayoutSeed(), true)
      this.changed()
      return
    }
    if (action.type === 'start-round' && session.isHost && !this.playing) {
      this.startRound(action)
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

  private startRound(config?: Extract<GameplayAction, { type: 'start-round' }>): void {
    const players = [...participants(this.ctx)]
    const solo = players.length === 1
    const seekerIds = drawSeekers(players, this.state.seekerIds)
    const scores = { ...this.state.scores }
    for (const id of players) if (!Object.hasOwn(scores, id)) scores[id] = 0

    const arenaId = config?.arenaId && isValidArenaId(config.arenaId)
      ? config.arenaId
      : (this.state.arenaId ?? DEFAULT_ARENA_ID)
    if (config?.arenaId && isValidArenaId(config.arenaId)) this.arenaExplicitlyChosen = true

    const hidingDurationSec = typeof config?.hidingDurationSec === 'number' && Number.isFinite(config.hidingDurationSec) && config.hidingDurationSec > 0
      ? Math.max(10, Math.min(300, config.hidingDurationSec))
      : (this.state.hidingDurationSec ?? HIDE_SEEK_PRESETS.standard.hidingDurationSec)
    const seekingDurationSec = typeof config?.seekingDurationSec === 'number' && Number.isFinite(config.seekingDurationSec) && config.seekingDurationSec > 0
      ? Math.max(30, Math.min(1800, config.seekingDurationSec))
      : (this.state.seekingDurationSec ?? HIDE_SEEK_PRESETS.standard.seekingDurationSec)

    const layoutSeed = nextLayoutSeed(this.state.layoutSeed)
    this.state = {
      ...lobby(scores, arenaId),
      layoutSeed,
      phase: 'hiding',
      timeLeft: hidingDurationSec,
      hidingDurationSec,
      seekingDurationSec,
      durationPreset: this.state.durationPreset ?? 'standard',
      arenaId,
      seekerIds,
      soloBotsCount: solo ? (config?.soloBotsCount && config.soloBotsCount > 0 ? Math.min(8, Math.floor(config.soloBotsCount)) : 5) : 0,
    }
    this.setLayout(layoutSeed, true)
    this.prepareRound()
    this.changed()
  }

  private ensurePlayerInsideArena(arena: HideSeekArenaSpec): AvatarPoseState | undefined {
    const pose = this.localPose
    if (this.state.caughtIds.includes(this.localId)) return pose
    const outside = !pose || !canLandInArena(pose.position, arena) || inSanctuary(pose.position)
    if (this.arenaExplicitlyChosen || outside) {
      this.arenaExplicitlyChosen = false
      if (!canLandInArena(arena.spawnPosition, arena)) return pose
      this.ctx.physics.teleportPlayer([...arena.spawnPosition])
      if (pose) {
        return { ...pose, position: [...arena.spawnPosition] }
      }
      return undefined
    }
    return pose
  }

  private prepareRound(): void {
    this.clearRound()
    this.startClock()
    const arena = this.activeArena
    const spawnPose = this.ensurePlayerInsideArena(arena)
    this.boundary.show(arena)
    this.endgameAnnounced = false
    this.lastEndgamePulseBucket = -1
    this.roster = participants(this.ctx)
    if (this.state.soloBotsCount > 0 && this.layout) {
      const count = this.state.soloBotsCount
      this.roster = new Set(this.state.seekerIds)
      this.bots = new SoloPropBots(this.ctx, this.vfx, this.layout, count, spawnPose)
      if (this.bots.count < count) {
        this.clearRound()
        this.props.clear()
        this.state = {
          ...lobby(this.state.scores, arena.id),
          layoutSeed: this.layout.seed,
          hidingDurationSec: this.state.hidingDurationSec,
          seekingDurationSec: this.state.seekingDurationSec,
          durationPreset: this.state.durationPreset,
        }
        this.hint('这里没有足够的安全空地，请切换片区或传送到附近地标再开局')
        return
      }
      for (let i = 0; i < count; i++) this.roster.add(botId(i))
      this.bots.sync(this.state.caughtIds)
    }
    for (const peer of this.state.caughtIds) this.ghost(peer)
    if (this.ctx.network.getSession().isHost) this.syncStandings()
    this.ctx.sound.play('round-start')
    if (this.getRole(this.localId) === 'hider') {
      this.hint((this.state.hidingDurationSec ?? HIDE_SEEK_PRESETS.standard.hidingDurationSec) + ' 秒躲藏（' + arena.name + '）· 点击切换伪装，交互键锁定朝向')
    }
    this.updateBlindfold()
  }

  private beginSeeking(): void {
    this.blindfold.hide()
    this.ctx.sound.play('round-start')
    if (this.getRole(this.localId) === 'seeker') {
      this.hint(this.bots ? '找出片区内的 ' + this.bots.count + ' 件伪装道具 · 瞄准后发射霰弹' : '开始搜寻！瞄准 16 米内的可疑道具发射霰弹')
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

  /** The round board is independent of the cross-round whistle/catch scores. */
  private syncStandings(): void {
    const network = this.ctx.network as Partial<Pick<NetworkManager, 'nicknameFor'>>
    const old = new Map(this.state.leaderboard?.map(row => [row.peerId, row]))
    const names = new Map(this.ctx.network.getRemotePlayers().map(p => [p.peerId, p.nickname]))
    this.state.leaderboard = [...this.roster].map(peerId => {
      const previous = old.get(peerId)
      const seeker = this.state.seekerIds.includes(peerId)
      const caught = this.state.caughtIds.includes(peerId)
      const bot = this.bots && peerId !== this.localId
      const nickname = bot ? '校园 AI ' + (Number(peerId.slice(4)) + 1)
        : network.nicknameFor?.(peerId) ?? names.get(peerId) ?? previous?.nickname ?? '湖大学子'
      return {
        peerId, nickname, caught, team: seeker ? 'seeker' : 'hider',
        sightSeconds: previous?.sightSeconds ?? 0, kiteScore: previous?.kiteScore ?? 0,
        kiteRate: seeker || caught ? 0 : previous?.kiteRate ?? 0, catches: previous?.catches ?? 0,
      }
    })
  }

  /** Called only by the host's pickup system. Repeated pickups replace the
   * current bonus rather than stacking it. */
  setKiteScoreMultiplier(peerId: string, multiplier: number, durationSec: number): void {
    if (!this.ctx.network.getSession().isHost || this.getRole(peerId) !== 'hider') return
    if (!Number.isFinite(multiplier) || !Number.isFinite(durationSec) || multiplier <= 1 || durationSec <= 0) {
      this.kiteBoosts.delete(peerId)
      return
    }
    this.kiteBoosts.set(peerId, { multiplier: Math.min(multiplier, 1.5), expires: this.time + durationSec })
  }

  // The host may be far away from two remote players. A ray through an
  // unloaded room is not evidence that a seeker can see through its walls.
  private sightReady(at: Vec3): boolean {
    const { world } = this.ctx
    if (world.getChunkColliderReady?.(at[0], at[2]) === false) return false
    if (!world.isInteriorActive) return true
    const room = world.getInteriorAt?.(at)
    return !room || world.isInteriorActive(room.id)
  }

  private scoreSight(seconds: number, endTime: number): void {
    if (seconds <= 0) return
    if (!this.state.leaderboard) this.syncStandings()
    const poses = new Map(this.ctx.network.getRemotePlayers().map(p => [p.peerId, p.pose]))
    if (this.localPose) poses.set(this.localId, this.localPose)
    const seekers: Aim[] = []
    for (const id of this.state.seekerIds) {
      const pose = poses.get(id)
      if (pose && this.roster.has(id) && (pose.lifeState ?? 'alive') === 'alive' && this.sightReady(pose.position)) {
        seekers.push(eyeRay(pose))
      }
    }
    const bots = this.bots?.targets()
    for (const row of this.state.leaderboard!) {
      if (row.team !== 'hider' || row.caught) continue
      const pose = poses.get(row.peerId)
      const bot = bots?.find(root => root.userData.peerId === row.peerId)
      const at = pose?.position ?? bot?.position.toArray()
      if (row.kiteRate) this.boardChanged = true
      row.kiteRate = 0
      if (!at || !seekers.length || (pose?.lifeState ?? 'alive') !== 'alive' || !this.sightReady(at)) continue
      const prop = pose?.morphedPropId ?? bot?.userData.morphPropId
      const item = prop && this.catalog.find(p => p.id === prop)
      const target: Vec3 = [at[0], at[1] + (item ? item.colliderSize[1] * .6 : 1.51), at[2]]
      const last = this.botPositions.get(row.peerId)
      const moving = pose ? pose.speed > .1 : !!last && Math.hypot(at[0] - last[0], at[2] - last[2]) > .001
      if (bot) this.botPositions.set(row.peerId, at)
      const rate = kiteRate(this.ctx.physics, seekers, target, moving)
      const boost = this.kiteBoosts.get(row.peerId)
      const bonusSeconds = boost ? Math.max(0, Math.min(seconds, boost.expires - endTime + seconds)) : 0
      if (boost && boost.expires <= endTime) this.kiteBoosts.delete(row.peerId)
      if (!rate) continue
      this.boardChanged = true
      row.kiteRate = rate * (this.kiteBoosts.get(row.peerId)?.multiplier ?? 1)
      row.sightSeconds += seconds
      row.kiteScore += rate * (seconds + bonusSeconds * ((boost?.multiplier ?? 1) - 1))
    }
  }

  private whistle(actorId: string): void {
    const at = this.position(actorId)
    if (at && Math.hypot(at[0],at[2]) <= 16) return
    if (this.state.phase !== 'seeking' || (this.whistleAt.get(actorId) ?? 0) > this.time + 1e-6) return
    this.whistleAt.set(actorId, this.time + 6)
    if (!this.ctx.network.getSession().isHost) return
    this.points(actorId, 25)
    this.whistleEffect(actorId)
    this.changed()
  }

  private whistleEffect(actorId: string): void {
    const at = this.position(actorId)
    if (at && Math.hypot(at[0],at[2]) <= 16) return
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
    const pump = this.pumpRate(actorId)
    const muzzle = this.shotgunModel.fire(actorId === this.localId, actorId, pump)
    const targetId = scan(this.ctx, this.vfx, aim, this.bots, candidates, this.catalog, this.layout?.decorations, muzzle)
    if (!targetId || (requested !== undefined && requested !== targetId)) {
      this.scanAt.set(actorId, this.time + 1.2 * pump)
      playCue(this.ctx.sound, 'tag-miss', aim.origin)
      if (actorId === this.localId) this.hint('未发现目标 · 装填 ' + (1.2 * pump).toFixed(1) + ' 秒')
      return
    }
    this.scanAt.set(actorId, this.time + SHOTGUN_COOLDOWN_SEC * pump)
    if (!this.ctx.network.getSession().isHost) return
    if (this.blockShotgun?.(targetId)) { this.changed(); return }
    this.state.caughtIds.push(targetId)
    this.points(actorId, 100)
    const seeker = this.state.leaderboard?.find(row => row.peerId === actorId)
    if (seeker) seeker.catches++
    const caught = this.state.leaderboard?.find(row => row.peerId === targetId)
    if (caught) {
      caught.caught = true
      caught.kiteRate = 0
    }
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
      this.hint('被发现了！现在化作幽灵自由飞翔观战')
    } else if (this.state.seekerIds.includes(this.localId)) {
      this.ctx.sound.play('hitmarker')
      this.hint('发现伪装 · +100', 'success')
    }
  }

  private hidersRemain(): boolean {
    for (const id of this.roster) if (this.getRole(id) === 'hider') return true
    return false
  }

  private finish(): void {
    this.state.winner = this.hidersRemain() ? 'hiders' : 'seekers'
    this.syncStandings()
    for (const row of this.state.leaderboard!) row.kiteRate = 0
    this.state.phase = 'round-end'
    this.state.timeLeft = 0
    this.announceWinner()
    this.changed()
  }

  private announceWinner(): void {
    this.shotgunModel.hide()
    this.props.clear()
    this.stopClock()
    this.boundary.hide()
    this.blindfold.hide()
    this.unlockFacing()
    this.morph(null)
    this.bots?.dispose()
    this.bots = undefined
    playCue(this.ctx.sound, 'round-win')
    this.hint((this.state.winner === 'hiders' ? '躲藏者' : '搜寻者') + '获胜！按交互键再来一局', 'success')
  }

  applyState(next: HuntRound): void {
    this.lastTick = performance.now()
    const old = this.state
    const wasPlaying = this.playing
    const arenaId = isValidArenaId(next.arenaId) ? next.arenaId : (old.arenaId ?? DEFAULT_ARENA_ID)
    this.state = copyState({ ...next, arenaId })
    if (next.phase !== 'seeking' || this.getRole(this.localId) !== 'seeker') this.shotgunModel.hide()
    const arenaChanged = arenaId !== old.arenaId
    if (arenaChanged) this.arenaExplicitlyChosen = true
    if (next.layoutSeed !== undefined) this.setLayout(next.layoutSeed, arenaChanged || (this.playing && !wasPlaying))
    if (next.phase === 'lobby') {
      if (old.phase !== 'lobby') this.clearRound()
      return
    }
    if (this.playing && (!wasPlaying || next.layoutSeed !== old.layoutSeed || arenaChanged ||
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
    this.kiteBoosts.delete(id)
    this.whistleAt.delete(id)
    this.scanAt.delete(id)
    this.remoteMorph.delete(id)
    const wasPresent = this.roster.delete(id)
    if (!this.playing || !this.ctx.network.getSession().isHost) return
    // The peer-left callback can precede election. The new authority must
    // still replace a departed seeker after its local roster dropped the ID.
    if (this.state.seekerIds.includes(id)) {
      const retained = this.state.seekerIds.filter(peer => this.roster.has(peer))
      const remaining = [...this.roster].filter(peer => this.getRole(peer) === 'hider').sort()
      const need = Math.max(0, seekerCount(this.roster.size) - retained.length)
      this.state.seekerIds = retained.concat(remaining.slice(0, Math.min(need, Math.max(0, remaining.length - 1))))
      if (!this.state.seekerIds.length || !remaining.length || this.bots) {
        this.finish()
        return
      }
      this.syncStandings()
      if (this.state.seekerIds.includes(this.localId)) this.morph(null)
      this.updateBlindfold()
      this.changed()
    } else if (wasPresent) {
      if (!this.hidersRemain()) this.finish()
      else this.syncStandings()
    }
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
      this.state = {
        ...lobby(this.state.scores, this.state.arenaId ?? DEFAULT_ARENA_ID),
        layoutSeed: this.layout?.seed,
        hidingDurationSec: this.state.hidingDurationSec,
        seekingDurationSec: this.state.seekingDurationSec,
        durationPreset: this.state.durationPreset,
      }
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
      else if (this.playing) this.syncStandings()
    }
  }

  private applyNimblePacing(dt: number, pose: AvatarPoseState, input?: ControlFrame): void {
    if (!input || !pose.grounded || this.life.state !== 'alive') return
    const role = this.getRole(this.localId)
    let bonus = 0
    if (role === 'hider' && this.state.phase === 'hiding') bonus = HIDER_HIDING_BOOST
    else if (role === 'seeker' && this.state.phase === 'seeking') bonus = SEEKER_PATROL_BOOST
    if (bonus <= 0) return

    const forward = Number.isFinite(input.forward) ? Math.max(-1, Math.min(1, input.forward)) : 0
    const right = Number.isFinite(input.right) ? Math.max(-1, Math.min(1, input.right)) : 0
    const len = Math.hypot(forward, right)
    if (len < 0.05) return

    const yaw = Number.isFinite(input.yaw) ? input.yaw : pose.yaw
    const nx = (Math.cos(yaw) * right - Math.sin(yaw) * forward) / Math.max(1, len)
    const nz = (-Math.sin(yaw) * right - Math.cos(yaw) * forward) / Math.max(1, len)
    const baseSpeed = input.sprint ? 9.6 : 5.8
    const impulseMag = baseSpeed * bonus * GROUND_DRAG_K * Math.min(dt, 0.05)
    this.ctx.physics.applyPlayerImpulse?.([nx * impulseMag, 0, nz * impulseMag])
  }

  private tickEndgamePulse(): void {
    if (this.state.phase !== 'seeking' || this.state.timeLeft > ENDGAME_WINDOW_SEC || this.state.timeLeft <= 0) return
    if (!this.endgameAnnounced) {
      this.endgameAnnounced = true
      this.hint('最后 90 秒！每隔 15 秒将发出柔和位置脉冲', 'info')
    }
    const bucket = Math.floor(this.state.timeLeft / ENDGAME_PULSE_INTERVAL_SEC)
    if (bucket === this.lastEndgamePulseBucket) return
    this.lastEndgamePulseBucket = bucket
    for (const id of this.roster) {
      if (this.getRole(id) !== 'hider') continue
      const at = this.position(id)
      if (!at) continue
      this.vfx.ring([at[0], at[1] + 0.15, at[2]], 3.6, 0x7de8ff, 1.15)
      this.ctx.sound.play('chat-bubble', at)
    }
  }

  update(dt: number, pose: AvatarPoseState, input?: ControlFrame): void {
    this.props.update(pose.position)
    const elapsed = this.backgroundTimer === undefined ? dt : this.elapsed()
    this.time += elapsed
    this.localPose = pose
    this.life.pose(pose)
    if (!this.playing) {
      this.vfx.update(dt)
      return
    }

    this.boundary.update(dt, pose, this.life.state)
    this.applyNimblePacing(dt, pose, input)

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
    const players = this.ctx.network.getRemotePlayers()
    for (const player of players) {
      if (this.getRole(player.peerId) !== 'hider') continue
      const prop = player.pose.morphedPropId
      if ((this.remoteMorph.get(player.peerId) ?? null) !== prop) {
        this.poof(player.pose.position)
        this.remoteMorph.set(player.peerId, prop)
      }
    }

    if (this.state.phase === 'seeking') this.bots?.update(dt)
    this.advanceClock(elapsed)
    this.shotgunModel.update(dt, pose, 'hide-and-seek', this.state.phase, this.getRole(this.localId),
      this.state.seekerIds, players)
    this.vfx.update(dt)
    if (this.state.phase === 'seeking') this.tickEndgamePulse()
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
    const elapsed = Math.min(dt, this.state.timeLeft)
    const remaining = this.state.timeLeft - dt
    const lastSecond = Math.ceil(this.state.timeLeft)
    this.state.timeLeft = Math.max(0, remaining)
    if (!this.ctx.network.getSession().isHost) {
      this.updateBlindfold()
      return
    }
    if (this.state.phase === 'seeking') this.scoreSight(elapsed, this.time - dt + elapsed)
    let phaseChanged = false
    if (this.state.phase === 'hiding' && remaining <= 1e-6) {
      this.state.phase = 'seeking'
      this.state.timeLeft = Math.max(
        0,
        (this.state.seekingDurationSec ?? HIDE_SEEK_PRESETS.standard.seekingDurationSec) + Math.min(0, remaining),
      )
      this.beginSeeking()
      const overflow = Math.min(-remaining, this.state.seekingDurationSec ?? HIDE_SEEK_PRESETS.standard.seekingDurationSec)
      this.scoreSight(overflow, this.time + remaining + overflow)
      phaseChanged = true
    }
    if (this.state.phase === 'seeking' && this.state.timeLeft <= 1e-6) {
      this.finish()
      return
    }
    this.updateBlindfold()
    const clockChanged = lastSecond !== Math.ceil(this.state.timeLeft)
    if (clockChanged) this.syncStandings()
    if (phaseChanged || clockChanged || (this.boardChanged && this.time - this.lastBoardUpdate >= .25)) {
      this.lastBoardUpdate = this.time
      this.boardChanged = false
      this.changed()
    }
  }

  private clearRound(): void {
    this.shotgunModel.hide()
    if (!this.playing) this.props.clear()
    this.boundary.hide()
    this.endgameAnnounced = false
    this.lastEndgamePulseBucket = -1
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
    this.botPositions.clear()
    this.kiteBoosts.clear()
    this.boardChanged = false
  }

  dispose(): void {
    this.clearRound()
    this.boundary.dispose()
    this.props.dispose()
    this.layout = undefined
    this.vfx.dispose()
    this.shotgunModel.dispose()
    this.blindfold.dispose()
  }
}
