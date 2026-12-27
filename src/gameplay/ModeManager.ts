import { Gear, type Actor } from './Gear'
import type { AvatarPresetId } from '../types/avatar'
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
import { canLandInArena, HideAndSeekMode, lobby, participants } from './HideAndSeekMode'
import { musicZone } from './PlayerLife'
import { cameraRay, eyeRay } from './Scanner'
import { TeleportCooldown, teleportPolicyFor, type TeleportPolicy } from './TeleportCooldown'
import { PowerUps, type ActiveBuff, type MovementModifiers, type PowerUpSnapshot } from './PowerUps'
import { nextLayoutSeed } from './PropLayout'
import { SportsBalls } from './SportsBalls'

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
  private gear?: Gear
  private preset: AvatarPresetId = 'hnu-sakura'
  private powerups?: PowerUps
  private pickupRound?: number
  private pickupArena?: string
  private sports?: SportsBalls
  private sportsIntent = false
  private controlsEnabled = true
  private typing = false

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
      this.bus.on('physics:teleported', ([x, , z]) => {
        this.footsteps?.reset()
        this.sports?.leaveCourt()
        if (Math.hypot(x, z) <= 55) {
          this.bgmZone = 'quiet-dongfanghong'
          context.sound.setBgmZone?.(this.bgmZone)
        }
      }),
      this.bus.on('world:chunks-complete', () => {
        this.hunt?.refreshLayout()
        this.sports?.refreshFixtures()
      }),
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
      this.bus.on('sports:interact', () => {
        this.sportsIntent = true
        this.sports?.interact()
      }),
      this.bus.on('controls:secondary', () => {
        if (this.demolition?.pvp.lifeState === 'downed') this.bus.emit('room:action', { type: 'pvp-sos' })
        else if (this.demolition) this.bus.emit('room:action', { type: 'detonate' })
        else this.hunt?.secondary()
      }),
      this.bus.on('controls:interact', () => {
        if (this.demolition?.pvp.active) this.demolition.pvp.interact(true)
        else this.hunt?.interact()
      }),
      this.bus.on('controls:enabled', enabled => {
        this.controlsEnabled = enabled
        if (!enabled) this.release()
        this.sports?.setInputEnabled(enabled && !this.typing)
      }),
      this.bus.on('chat:typing', typing => {
        this.typing = typing
        this.sports?.setInputEnabled(this.controlsEnabled && !typing)
      }),
      this.bus.on('avatar:morph', id => this.hunt?.localMorphed(id)),
      this.bus.on('avatar:profile', profile => {
        this.preset = profile.customVrmName ? 'hnu-sakura' : profile.presetId
        this.setNickname(profile.nickname)
      }),
      this.bus.on('gear:fire', () => {
        if (this.pose && this.controlsEnabled && !this.typing)
          this.bus.emit('room:action', { type:'web-shot', ...cameraRay(context,this.pose) })
      }),
      this.bus.on('room:action', action => this.previewGuestAction(action)),
      this.bus.on('network:session', session => this.sessionChanged(session)),
      this.bus.on('network:peer-left', id => {
        this.gear?.remove(id)
        this.powerups?.removePeer(id)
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
    this.gear = new Gear(this.context,this.bus,this.mode)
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
      this.demolition = new DemolitionMode(this.context, this.bus, this.publish,
        (id, damage) => this.absorbDamage(id, damage))
      this.demolition.hydrateBuildingDamage(this.damage, true)
      this.demolition.hydrateTrees(this.fallen)
      if (this.nickname) this.demolition.pvp.setNickname(this.nickname)
      if (this.pose) this.demolition.pvp.setPose(this.pose)
    } else if (this.mode === 'hide-and-seek') {
      this.teleport.setCooldown(22)
      this.hunt = new HideAndSeekMode(this.context, this.bus, this.publish, this.scores,
        id => this.getShotgunCooldownMultiplier(id))
      if (this.pose) this.hunt.update(0, this.pose)
    } else {
      this.teleport.setCooldown(0)
      this.roam = new FreeRoam(this.context, this.bus, this.visited)
      this.sports = new SportsBalls(this.context, this.bus)
      this.sports.setInputEnabled(this.controlsEnabled && !this.typing)
    }
    if (this.mode !== 'free-roam') {
      this.powerups = new PowerUps(this.context, this.mode, this.hunt?.activeArena)
      if (this.demolition && this.context.network.getSession().isHost) this.powerups.spawn(nextLayoutSeed())
      this.powerups.registerTeleportCooldown(this.context.network.getSession().localId, this.teleport)
    }
    this.context.sound.setMode?.(this.mode)
    this.context.sound.playModeStart?.(this.mode)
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
    this.gear?.dispose()
    this.gear = undefined
    this.powerups?.dispose()
    this.powerups = undefined
    this.pickupRound = undefined
    this.pickupArena = undefined
    this.teleport.reset()
    if (this.hunt) this.scores = this.hunt.getState().scores
    this.demolition?.dispose()
    this.hunt?.dispose()
    this.roam?.dispose()
    this.sports?.dispose()
    this.sports = undefined
    this.sportsIntent = false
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
    if (this.mode === 'free-roam') {
      this.sports?.interact()
      return
    }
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
    if (action.type === 'web-shot') {
      const pose = actorId === session.localId ? this.pose : ctx.network.getRemotePlayers().find(a=>a.peerId===actorId)?.pose
      if (pose && this.pose && this.gear?.shoot(actorId,action,this.actors(this.pose),pose)) this.publish()
      return
    }
    if (action.type === 'reset-damage' && actorId === session.localId) this.gear?.reset()
    if (action.type === 'brawl-start' && session.isHost) {
      if (actorId === session.localId && this.demolition && !this.demolition.pvp.active) {
        this.gear?.reset()
        this.powerups?.spawn(nextLayoutSeed(this.pickupRound))
        this.teleport.reset()
      }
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
      if (this.previousLocal && this.previousLocal !== session.localId) this.powerups?.removePeer(this.previousLocal)
      this.powerups?.registerTeleportCooldown(session.localId, this.teleport)
      this.previousHost = session.hostId
      this.previousLocal = session.localId
    }
    const differentRoom = this.room !== session.roomCode
    if (differentRoom) {
      this.gear?.reset()
      this.revision = -1
      this.room = session.roomCode
    }
    this.demolition?.pvp.sessionChanged(session, differentRoom)
    this.hunt?.sessionChanged(session)
    if (session.isHost && this.hunt && this.powerups) {
      for (const id of participants(this.context!, session)) {
        const remaining = this.powerups.remaining(id, 'utility-charge')
        if (remaining > 0) this.hunt.setKiteScoreMultiplier(id, 1.5, remaining)
      }
    }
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
    this.syncRoundPickups()
    if (snapshot.gear) this.gear?.apply(snapshot.gear)
    else this.gear?.reset()
    if (snapshot.powerUps) {
      if (this.demolition && this.pickupRound !== snapshot.powerUps.seed) {
        this.teleport.reset()
        this.pickupRound = snapshot.powerUps.seed
      }
      this.applyPowerUpSnapshot(snapshot.powerUps)
    }
    this.publish()
  }

  applyDemolitionEvent(event: DemolitionEvent): void {
    this.demolition?.applyRemoteDemolitionEvent(event)
  }

  private readonly publish = (): void => {
    this.syncRoundPickups()
    this.bus.emit('gameplay:state', this.getState())
  }

  private syncRoundPickups() {
    if (!this.hunt || !this.powerups || this.hunt.layoutSeed === undefined) return
    const arena = this.hunt.activeArena
    if (this.pickupRound === this.hunt.layoutSeed && this.pickupArena === arena.id) return
    this.gear?.reset()
    this.pickupRound = this.hunt.layoutSeed
    this.pickupArena = arena.id
    this.teleport.reset()
    this.powerups.setMode('hide-and-seek', arena, this.pickupRound)
  }

  getState(): GameplayState {
    const life = this.hunt?.lifeState ?? 'alive'
    return {
      mode: this.mode,
      demolitionDamage: this.demolition?.getDamage() ?? copyDamage(this.damage),
      toppledTreeIds: this.demolition?.toppledTreeIds ?? [...this.fallen],
      ...(this.gear && {gear:this.gear.snapshot()}),
      ...(this.powerups && { powerUps: this.powerups.getSnapshot() }),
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
    const phase = this.hunt?.phase
    const life = (this.demolition?.pvp.lifeState ?? this.hunt?.lifeState ?? 'alive') as 'alive' | 'downed' | 'ghost'
    const policy = teleportPolicyFor(this.mode, role, phase, life, this.teleport)
    if (session && this.gear?.rooted(session.localId))
      return { ...policy, allowed:false, reason:'蛛丝束缚中，暂时无法传送' }
    if (destination && this.hunt && life !== 'ghost' && !canLandInArena(destination, this.hunt.activeArena)) {
      return { ...policy, allowed: false, reason: '只能传送到当前躲猫猫活动圈内的可用地标' }
    }
    return policy
  }

  canTeleportNow(destination?: Vec3): boolean { return this.getTeleportPolicy(destination).allowed }

  consumeTeleportCooldown(destination?: Vec3): boolean {
    const policy = this.getTeleportPolicy(destination)
    return policy.allowed && (!policy.cooldownTotalSec || this.teleport.consume())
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

  private updatePickups(dt: number, pose: AvatarPoseState) {
    const ctx = this.context, items = this.powerups
    if (!ctx || !items) return
    let changed = items.update(dt)
    const session = ctx.network.getSession()
    if (!session.isHost) return
    // Only the host awards pickups, using the last accepted live poses.
    // No client-supplied pickup claims, cooldowns or score bonuses.
    const visit = (id: string, at: AvatarPoseState) => {
      if ((at.lifeState ?? 'alive') !== 'alive') return
      const role = this.hunt?.getRole(id) ?? 'spectator'
      if (this.hunt && (role === 'spectator' || (role === 'seeker' && this.hunt.phase !== 'seeking'))) return
      if (this.demolition && !this.demolition.pvp.canFire(id)) return
      const kind = items.tryPickup(id, at.position, role)
      if (!kind) return
      changed = true
      if (kind === 'web-shooter') this.gear?.giveWeb(id)
      if (kind === 'medkit') this.demolition?.pvp.heal(id, 30)
      if (kind === 'utility-charge' && role === 'hider') this.hunt?.setKiteScoreMultiplier(id, 1.5, 15)
    }
    visit(session.localId, pose)
    for (const player of ctx.network.getRemotePlayers()) visit(player.peerId, player.pose)
    if (changed) this.publish()
  }

  gearMovement(held: boolean, dt: number) {
    return this.gear?.movement(this.pose,held,dt)
  }

  private actors(local: AvatarPoseState): Actor[] {
    const network = this.context!.network
    const actor = (id: string, position: Vec3, preset?: AvatarPresetId, pose?: AvatarPoseState) => {
      const role = this.hunt?.getRole(id)
      const alive = (pose?.lifeState ?? 'alive') === 'alive' && (!this.demolition || this.demolition.pvp.canFire(id))
        && (!this.hunt || (role !== 'spectator' && (role !== 'seeker' || this.hunt.phase === 'seeking')))
      return {id, position, preset, alive, role, prop:!!pose?.morphedPropId || (!preset && !!this.hunt)}
    }
    const result = [actor(network.getSession().localId,local.position,this.preset,local)]
    for (const p of network.getRemotePlayers()) result.push(actor(p.peerId,p.pose.position,p.presetId,p.pose))
    const bots = this.hunt?.webTargets() ?? this.demolition?.pvp.webTargets()
    if (bots) for (const root of bots) {
      root.userData.rooted = this.gear?.rooted(root.userData.peerId)
      result.push(actor(root.userData.peerId,root.position.toArray()))
    }
    return result
  }

  update(dt: number, localPose: AvatarPoseState, input?: ControlFrame): void {
    if (!this.context || !Number.isFinite(dt) || dt < 0) return
    this.pose = localPose
    this.teleport.advance(dt)
    this.updatePickups(dt, localPose)
    const active = this.hunt && (this.hunt.phase === 'seeking' || this.hunt.phase === 'hiding')
    if (this.gear?.update(dt,localPose,this.actors(localPose),active ? this.hunt?.activeArena : undefined)) this.publish()
    if (input && this.demolition?.pvp.active) {
      this.demolition.pvp.interact(!!input.interactHold)
      if (input.sosPressed && this.demolition.pvp.lifeState === 'downed') {
        this.bus.emit('room:action', { type: 'pvp-sos' })
      }
    }
    this.roam?.update(dt, localPose.position)
    this.demolition?.update(dt, localPose, this.weapon)
    this.hunt?.update(dt, localPose, input)
    this.sports?.update(dt, localPose)
    // Before the dedicated F event, the input manager only queued SOS.
    // Never route both forms of a single key press, or shoot on pickup.
    if (input?.sosPressed && !this.sportsIntent) this.sports?.interact()
    this.sportsIntent = false
    this.footsteps?.update(localPose, input?.sprint)
    const zone = musicZone(this.context, localPose.position, localPose.lifeState ?? 'alive',
      !!this.demolition?.pvp.active || !!this.hunt?.endgame)
    if (zone !== this.bgmZone) {
      this.context.sound.setBgmZone?.(zone)
      this.bgmZone = zone
    }
    this.context.sound.setMode?.(this.mode, !!this.demolition?.pvp.active || !!this.hunt?.endgame)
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
