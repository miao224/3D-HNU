import { HemisphereLight, Light } from 'three'
import type { Mesh } from 'three'
import type { AvatarPoseState } from '../types/avatar'
import type { ControlFrame } from '../types/controls'
import type { IEventBus, Unsubscribe } from '../types/events'
import type {
  BuildingDamageState, DemolitionEvent, GameModeId, GameplayAction, GameplayContext,
  GameplayState, HideSeekRole, IGameplaySystem, WeaponId,
} from '../types/gameplay'
import type { Vec3 } from '../types/world'
import type { NetworkSession, RoomAction, RoomStateSnapshot } from '../types/network'
import { DemolitionMode } from './DemolitionMode'
import { Footsteps } from '../audio/Footsteps'
import { FreeRoam } from './FreeRoam'
import { HideAndSeekMode, lobby, participants } from './HideAndSeekMode'
import { musicZone } from './PlayerLife'
import { cameraRay, eyeRay } from './Scanner'
import { isInsideArena } from './ArenaBoundary'
import { TeleportCooldown, teleportPolicyFor, type TeleportPolicy } from './TeleportCooldown'
import { PowerUps, type ActiveBuff, type MovementModifiers, type PowerUpSnapshot } from './PowerUps'

function copyDamage(damage: Record<string, BuildingDamageState>) {
  return Object.fromEntries(Object.entries(damage).map(([id, state]) => [id, { ...state }]))
}

/** One active scene owner. Snapshots update state atomically, and core owns
 * all network forwarding, pose submission and the single physics step. */
export class ModeManager implements IGameplaySystem {
  private context?: GameplayContext
  private demolition?: DemolitionMode
  private hunt?: HideAndSeekMode
  private roam?: FreeRoam
  private fallbackLight?: HemisphereLight
  private readonly visited = new Set<string>()
  private readonly listeners: Unsubscribe[] = []
  private readonly empty: Mesh[] = []
  private mode: GameModeId = 'free-roam'
  private weapon: WeaponId = 'c4'
  private pose?: AvatarPoseState
  private damage: Record<string, BuildingDamageState> = {}
  private scores: Record<string, number> = {}
  private room?: string | null
  private previousHost?: string | null
  private previousLocal?: string
  private revision = -1
  private disposed = false
  private footsteps?: Footsteps
  private bgmZone?: ReturnType<typeof musicZone>
  private nickname?: string
  private fallen: string[] = []
  private readonly teleport = new TeleportCooldown(18)
  private powerups?: PowerUps
  private powerUpArenaId?: string

  constructor(private readonly bus: IEventBus) {}

  async init(context: GameplayContext): Promise<void> {
    if (this.context || this.disposed) return
    this.context = context
    this.footsteps = new Footsteps(context.world, context.sound)
    const { roomCode, hostId, localId } = context.network.getSession()
    this.room = roomCode
    this.previousHost = hostId
    this.previousLocal = localId
    this.listeners.push(
      this.bus.on('gameplay:weapon', weapon => {
        if (this.demolition && weapon !== this.weapon) context.sound.play('weapon-switch')
        this.weapon = weapon
      }),
      this.bus.on('physics:player', state => this.footsteps?.physics(state)),
      this.bus.on('physics:teleported', () => this.footsteps?.reset()),
      this.bus.on('gameplay:pvp-start', config => {
        if (this.demolition && context.network.getSession().isHost) this.bus.emit('room:action', { type: 'brawl-start', ...config })
      }),
      this.bus.on('gameplay:pvp-sos', ({ peerId }) => {
        const pvp = this.demolition?.pvp
        if (pvp?.lifeState === 'downed' && !pvp.sendingFact && (peerId === 'local' || peerId === context.network.getSession().localId)) {
          this.bus.emit('room:action', { type: 'pvp-sos' })
        }
      }),
      this.bus.on('gameplay:pvp-revive', ({ reviverId, targetPeerId, progress }) => {
        const pvp = this.demolition?.pvp
        if (!pvp?.active || pvp.sendingFact || (reviverId !== 'local' && reviverId !== context.network.getSession().localId)) return
        this.bus.emit('room:action', { type: 'pvp-revive', targetPeerId, progress })
      }),
      this.bus.on('controls:primary', () => this.primary()),
      this.bus.on('controls:secondary', () => {
        if (this.demolition?.pvp.lifeState === 'downed') this.bus.emit('room:action', { type: 'pvp-sos' })
        else if (this.demolition) this.bus.emit('room:action', { type: 'detonate' })
        else this.hunt?.secondary()
      }),
      this.bus.on('controls:interact', () => {
        if (this.demolition?.pvp.active) this.demolition.pvp.interact(true)
        else this.hunt?.interact()
      }),
      this.bus.on('controls:enabled', enabled => { if (!enabled) this.release() }),
      this.bus.on('avatar:morph', id => this.hunt?.localMorphed(id)),
      this.bus.on('avatar:profile', profile => this.setNickname(profile.nickname)),
      this.bus.on('room:action', action => this.previewGuestAction(action)),
      this.bus.on('network:session', session => this.sessionChanged(session)),
      this.bus.on('network:peer-left', id => {
        this.demolition?.removeActor(id)
        this.hunt?.removeActor(id)
      }),
    )
    this.enter()
    this.publish()
  }

  private readonly release = (): void => { this.demolition?.pvp.interact(false) }

  private setNickname(name: string): void {
    this.nickname = name
    this.demolition?.pvp.setNickname(name)
  }

  private enter(): void {
    if (!this.context) return
    const { scene, world } = this.context
    if (this.mode !== 'free-roam' && world.getLandmarks().length === 0 && !scene.environment) {
      // The bootstrap world has no sun. Keep the procedural props readable.
      let lit = false
      scene.traverse(node => { if (node instanceof Light) lit = true })
      if (!lit) {
        this.fallbackLight = new HemisphereLight(0xfffcef, 0xbfcfee, 2.35)
        scene.add(this.fallbackLight)
      }
    }
    if (this.mode === 'demolition') {
      this.teleport.setCooldown(18)
      this.demolition = new DemolitionMode(this.context, this.bus, this.publish)
      this.demolition.hydrateBuildingDamage(this.damage, true)
      this.demolition.hydrateTrees(this.fallen)
      if (this.nickname) this.demolition.pvp.setNickname(this.nickname)
      if (this.pose) this.demolition.pvp.setPose(this.pose)
    } else if (this.mode === 'hide-and-seek') {
      this.teleport.setCooldown(22)
      this.hunt = new HideAndSeekMode(this.context, this.bus, this.publish, this.scores)
      if (this.pose) this.hunt.update(0, this.pose)
    } else {
      this.teleport.setCooldown(0)
      this.roam = new FreeRoam(this.context, this.bus, this.visited)
    }
    if (this.mode !== 'free-roam') {
      this.powerups = new PowerUps(this.context, this.mode, this.hunt?.activeArena)
      this.powerups.spawn()
      this.powerUpArenaId = this.hunt?.activeArena.id
      this.powerups.registerTeleportCooldown(this.context.network.getSession().localId, this.teleport)
    }
    const sound = this.context.sound as typeof this.context.sound & {
      setMode?: (mode: GameModeId, intense?: boolean) => void
      playModeStart?: (mode: GameModeId) => void
    }
    sound.setMode?.(this.mode)
    sound.playModeStart?.(this.mode)
  }

  private leave(): void {
    this.fallbackLight?.removeFromParent()
    this.fallbackLight?.dispose()
    this.fallbackLight = undefined
    if (this.demolition) {
      this.damage = this.demolition.getDamage()
      this.fallen = this.demolition.toppledTreeIds
    }
    this.bgmZone = undefined
    this.powerups?.dispose()
    this.powerups = undefined
    this.powerUpArenaId = undefined
    if (this.hunt) this.scores = this.hunt.getState().scores
    this.demolition?.dispose()
    this.hunt?.dispose()
    this.roam?.dispose()
    this.demolition = undefined
    this.hunt = undefined
    this.roam = undefined
  }

  setMode(mode: GameModeId): void {
    if (this.disposed || mode === this.mode) return
    this.leave()
    this.mode = mode
    this.enter()
    this.publish()
  }

  private primary(): void {
    if (this.hunt) this.hunt.primary()
    else if (this.context && this.demolition && this.pose) {
      if (this.demolition.pvp.lifeState === 'downed') {
        this.bus.emit('room:action', { type: 'pvp-sos' })
        return
      }
      if (!this.demolition.pvp.canFire(this.context.network.getSession().localId)) return
      this.bus.emit('room:action', { type: 'fire', weapon: this.weapon, ...cameraRay(this.context, this.pose) })
    }
  }

  private previewGuestAction(action: RoomAction): void {
    const session = this.context?.network.getSession()
    if (!session || session.isHost || action.type === 'set-mode' || action.type === 'set-time') return
    // Guests get immediate trigger feedback and can update their own avatar.
    // Only host callbacks are allowed to commit damage, catches or points.
    this.demolition?.handleAction(action, session.localId)
    this.hunt?.handleAction(action, session.localId)
  }

  handleAction(action: GameplayAction, actorId: string): void {
    const ctx = this.context
    if (!ctx) return
    const session = ctx.network.getSession()
    if (action.type === 'tree-topple') {
      if (!session.isHost && actorId === session.hostId) this.demolition?.handleAction(action, actorId)
      return
    }
    if (!session.isHost || !participants(ctx, session).has(actorId)) return
    if (action.type === 'brawl-start' && session.isHost) {
      this.demolition?.handleAction(action, actorId)
      return
    }
    if (action.type === 'fire') {
      if (!action.origin.every(Number.isFinite) || !action.direction.every(Number.isFinite) || Math.hypot(...action.direction) < .0001) return
      if (actorId !== session.localId) {
        const actor = ctx.network.getRemotePlayers().find(p => p.peerId === actorId)
        if (!actor) return
        const [x, y, z] = eyeRay(actor.pose).origin
        if (Math.hypot(action.origin[0] - x, action.origin[1] - y, action.origin[2] - z) > 2.5) return
      }
    }
    this.demolition?.handleAction(action, actorId)
    this.hunt?.handleAction(action, actorId)
  }

  private sessionChanged(session: NetworkSession): void {
    if (this.previousHost !== session.hostId || this.previousLocal !== session.localId) {
      // Never turn client-only predicted shots into authoritative hits after
      // promotion. The shared snapshots contain persistent damage, not fuses.
      this.demolition?.cancelPending()
      this.previousHost = session.hostId
      this.previousLocal = session.localId
    }
    const differentRoom = this.room !== session.roomCode
    if (differentRoom) {
      this.revision = -1
      this.room = session.roomCode
    }
    this.demolition?.pvp.sessionChanged(session, differentRoom)
    this.hunt?.sessionChanged(session)
  }

  applySnapshot(snapshot: RoomStateSnapshot): void {
    const session = this.context?.network.getSession()
    if (!session || (session.hostId && session.hostId !== snapshot.hostId)) return
    if (session.roomCode && session.roomCode !== snapshot.roomCode) return
    if (this.room === snapshot.roomCode && snapshot.revision <= this.revision) return
    this.room = snapshot.roomCode
    this.revision = snapshot.revision
    const switching = this.mode !== snapshot.mode
    if (switching) this.leave()
    this.mode = snapshot.mode
    this.damage = copyDamage(snapshot.demolitionDamage)
    if (snapshot.toppledTreeIds) this.fallen = [...snapshot.toppledTreeIds]
    this.scores = { ...snapshot.hideSeek.scores }
    if (switching) {
      this.enter()
      this.demolition?.applySnapshot(snapshot, true)
    } else this.demolition?.applySnapshot(snapshot, false)
    this.hunt?.applyState(snapshot.hideSeek)
    this.publish()
  }

  applyDemolitionEvent(event: DemolitionEvent): void {
    this.demolition?.applyRemoteDemolitionEvent(event)
  }

  private readonly publish = (): void => {
    this.bus.emit('gameplay:state', this.getState())
  }

  getState(): GameplayState {
    const life = this.hunt?.lifeState ?? 'alive'
    return {
      mode: this.mode,
      demolitionDamage: this.demolition?.getDamage() ?? copyDamage(this.damage),
      toppledTreeIds: this.demolition?.toppledTreeIds ?? [...this.fallen],
      localLifeState: life,
      localHp: life === 'alive' ? 100 : 0,
      localMaxHp: 100,
      ...this.demolition?.pvp.hud(),
      hideSeek: this.hunt?.getState() ?? lobby(this.scores),
    }
  }

  getRole(peerId: string): HideSeekRole { return this.hunt?.getRole(peerId) ?? 'spectator' }

  /** Current teleport charge and mode/life restrictions for map clients. */
  getTeleportPolicy(destination?: Vec3): TeleportPolicy {
    const session = this.context?.network.getSession()
    const role = session && this.hunt ? this.hunt.getRole(session.localId) : undefined
    const phase = this.hunt?.getState().phase
    const life = (this.demolition?.pvp.lifeState ?? this.hunt?.lifeState ?? 'alive') as 'alive' | 'downed' | 'ghost'
    const policy = teleportPolicyFor(this.mode, role, phase, life, this.teleport)
    if (destination && this.mode === 'hide-and-seek' && role === 'seeker' && phase === 'seeking' && this.hunt) {
      if (!isInsideArena(destination, this.hunt.activeArena, 6)) {
        return { ...policy, allowed: false, reason: '传送范围不能超过模式区域' }
      }
    }
    return policy
  }

  canTeleportNow(destination?: Vec3): boolean { return this.getTeleportPolicy(destination).allowed }

  consumeTeleportCooldown(destination?: Vec3): boolean {
    if (!this.canTeleportNow(destination)) return false
    return this.teleport.consume()
  }

  getActiveBuffs(peerId?: string): ActiveBuff[] {
    const id = peerId ?? this.context?.network.getSession().localId
    return id ? (this.powerups?.getActiveBuffs(id) ?? []) : []
  }

  getMovementModifiers(peerId?: string): MovementModifiers {
    const id = peerId ?? this.context?.network.getSession().localId
    return id ? (this.powerups?.getMovementModifiers(id) ?? { speedMultiplier: 1, jumpMultiplier: 1 })
      : { speedMultiplier: 1, jumpMultiplier: 1 }
  }

  absorbDamage(peerId: string, damage: number): number { return this.powerups?.absorbDamage(peerId, damage) ?? damage }

  getShotgunCooldownMultiplier(peerId?: string): number {
    const id = peerId ?? this.context?.network.getSession().localId
    return id ? (this.powerups?.getShotgunCooldownMultiplier(id) ?? 1) : 1
  }

  getPowerUpSnapshot(): PowerUpSnapshot | undefined { return this.powerups?.getSnapshot() }
  applyPowerUpSnapshot(snapshot: PowerUpSnapshot): void { this.powerups?.applySnapshot(snapshot) }

  getDebrisMeshes(): Mesh[] { return this.demolition?.getDebrisMeshes() ?? this.empty }

  update(dt: number, localPose: AvatarPoseState, input?: ControlFrame): void {
    if (!this.context || !Number.isFinite(dt) || dt < 0) return
    this.pose = localPose
    this.teleport.advance(dt)
    this.powerups?.update(dt)
    if (this.powerups && this.hunt && this.powerUpArenaId !== this.hunt.activeArena.id) {
      this.powerUpArenaId = this.hunt.activeArena.id
      this.powerups.setMode('hide-and-seek', this.hunt.activeArena)
    }
    if (input && this.demolition?.pvp.active) {
      this.demolition.pvp.interact(!!input.interactHold)
      if (input.sosPressed && this.demolition.pvp.lifeState === 'downed') {
        this.bus.emit('room:action', { type: 'pvp-sos' })
      }
    }
    this.roam?.update(dt, localPose.position)
    this.demolition?.update(dt, localPose, this.weapon)
    this.hunt?.update(dt, localPose, input)
    this.footsteps?.update(localPose, input?.sprint)
    const zone = Math.hypot(localPose.position[0], localPose.position[2]) <= 55
      ? 'quiet-dongfanghong' as const
      : musicZone(this.context, localPose.position, localPose.lifeState ?? 'alive',
        !!this.demolition?.pvp.active || !!this.hunt?.endgame)
    if (zone !== this.bgmZone) {
      this.context.sound.setBgmZone?.(zone)
      this.bgmZone = zone
    }
    const sound = this.context.sound as typeof this.context.sound & {
      setMode?: (mode: GameModeId, intense?: boolean) => void
    }
    sound.setMode?.(this.mode, !!this.hunt?.endgame)
    this.context.sound.update?.(dt)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const off of this.listeners) off()
    this.listeners.length = 0
    this.leave()
    this.visited.clear()
    this.footsteps?.reset()
    this.footsteps = undefined
    this.context = undefined
    this.pose = undefined
  }
}
