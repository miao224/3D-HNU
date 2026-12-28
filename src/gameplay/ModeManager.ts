import { WorstClassMode } from './WorstClassMode'
import { CampusActivities } from './CampusActivities'
import { LootChests, labels, TIERS } from './LootChests'
import { MemeItems } from './MemeItems'
import { BlastRules } from './BlastRules'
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
  private chests?: LootChests
  private memes?: MemeItems
  private lesson?: WorstClassMode
  private activities?: CampusActivities
  private pickupRound?: number
  private pickupArena?: string
  private sports?: SportsBalls
  private sportsIntent = false
  private controlsEnabled = true
  private typing = false

  constructor(private readonly bus: IEventBus, private readonly source: 'pads' | 'chests' = 'chests') {}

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
      this.bus.on('network:race', race => this.activities?.race?.applySnapshot(race)),
      this.bus.on('bike:boost', () => { if (this.activities) this.activities.boost = true }),
      this.bus.on('controls:secondary', () => {
        if (this.activities?.riding) { this.activities.bell = true; return }
        if (this.demolition?.pvp.lifeState === 'downed') this.bus.emit('room:action', { type: 'pvp-sos' })
        else if (this.demolition) this.bus.emit('room:action', { type: 'detonate' })
        else this.hunt?.secondary()
      }),
      this.bus.on('controls:interact', () => {
        if (this.controlsEnabled && !this.typing && this.pose) {
          if (this.activities?.interact(this.pose)) return
          if (this.chests?.near(this.pose.position)) {
            this.bus.emit('room:action', {type:'open-chest'})
            return
          }
        }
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
        if (this.pose && this.controlsEnabled && !this.typing && !this.activities?.riding)
          this.bus.emit('room:action', { type:'web-shot', ...cameraRay(context,this.pose) })
      }),
      this.bus.on('room:action', action => this.previewGuestAction(action)),
      this.bus.on('network:session', session => this.sessionChanged(session)),
      this.bus.on('network:peer-left', id => {
        this.gear?.remove(id)
        this.memes?.onDeath(id)
        this.chests?.removePeer(id)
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
    if (this.mode === 'worst-class') {
      this.lesson = new WorstClassMode()
      this.bus.emit('gear:hud',{fuel:-1,time:0,web:'',root:0,immune:0,blocked:false})
      this.context.sound.setMode?.(this.mode)
      return
    }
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
        (id, damage) => this.absorbDamage(id, damage), id => this.chests?.blastMultiplier(id) ?? 1)
      this.demolition.hydrateBuildingDamage(this.damage, true)
      this.demolition.hydrateTrees(this.fallen)
      if (this.nickname) this.demolition.pvp.setNickname(this.nickname)
      if (this.pose) this.demolition.pvp.setPose(this.pose)
    } else if (this.mode === 'hide-and-seek') {
      this.teleport.setCooldown(22)
      this.hunt = new HideAndSeekMode(this.context, this.bus, this.publish, this.scores,
        id => this.getShotgunCooldownMultiplier(id), id => this.memes?.blockShotgun(id) ?? false)
      if (this.pose) this.hunt.update(0, this.pose)
    } else if (this.mode === 'free-roam') {
      this.teleport.setCooldown(0)
      this.roam = new FreeRoam(this.context, this.bus, this.visited)
      this.sports = new SportsBalls(this.context, this.bus)
      this.sports.setInputEnabled(this.controlsEnabled && !this.typing)
    }
    if (this.mode === 'demolition' || this.mode === 'hide-and-seek') {
      const { physics, network, sound } = this.context
      this.powerups = new PowerUps(this.context, this.mode, this.hunt?.activeArena, this.source)
      if (this.source === 'chests') this.memes = new MemeItems(this.mode, {
        scene, physics, sound, gear:this.gear, isHost: () => network.getSession().isHost,
        rules: new BlastRules(world.getLandmarks(), world.getDestructibleSpecs()),
        actor: id => this.pose && this.actors(this.pose).find(a => a.id === id),
        onUse: id => { if (id === network.getSession().localId) this.bus.emit('zakou:auto') },
        toast: (id,text) => { if (id === network.getSession().localId) this.bus.emit('ui:toast',{ level:'info', text }) },
        impulse: (id,v) => { if (id === network.getSession().localId) physics.applyPlayerImpulse?.(v) },
        damage: (by,id,damage) => this.demolition?.pvp.handleAction({
          type:'pvp-damage', targetPeerId:id, sourceId:by, damage,
        }, network.getSession().localId),
      })
      if (this.demolition) this.spawnLoot(nextLayoutSeed())
      this.powerups.registerTeleportCooldown(this.context.network.getSession().localId, this.teleport)
    }
    if (this.mode === 'free-roam' || this.mode === 'bike-race')
      this.activities = new CampusActivities(this.context,this.bus,this.mode,this.nickname,this.publish)
    this.context.sound.setMode?.(this.mode)
    this.context.sound.playModeStart?.(this.mode)
  }

  private spawnLoot(seed: number) {
    const ctx = this.context
    if (!ctx || !this.powerups || !this.gear || (this.mode !== 'demolition' && this.mode !== 'hide-and-seek')) return
    this.pickupRound = seed
    this.gear.reset()
    this.memes?.reset()
    this.powerups.setMode(this.mode, this.hunt?.activeArena, seed)
    if (!this.memes) return
    this.chests?.dispose()
    this.chests = new LootChests(ctx.scene, this.mode, {
      arena:this.hunt?.activeArena, physics:ctx.physics, sound:ctx.sound, camera:ctx.camera,
      isHost:() => ctx.network.getSession().isHost,
      positionOf:id => this.pose && this.actors(this.pose).find(a => a.id === id && a.alive)?.position,
      rewards:{ gear:this.gear, powerUps:this.powerups, memes:this.memes },
      onReplicaOpen: id => { if (id === ctx.network.getSession().localId) this.bus.emit('zakou:auto') },
      onOpen:({actorId,rarity,loot}) => {
        if (actorId !== ctx.network.getSession().localId) return
        this.bus.emit('zakou:auto')
        this.bus.emit('ui:toast', {
          level:'success', text:TIERS[rarity].text + ' · ' + labels[loot],
        })
      },
    })
    this.chests.spawn(seed)
  }

  private leave(): void {
    this.lesson = undefined
    this.activities?.dispose()
    this.activities = undefined
    this.chests?.dispose()
    this.chests = undefined
    this.memes?.dispose()
    this.memes = undefined
    this.bus.emit('wave8:gear',null)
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
    if (action.type === 'lesson-select' || action.type === 'lesson-start' ||
        action.type === 'lesson-tap' || action.type === 'lesson-ready') {
      if (this.lesson?.action(action,actorId,this.teachers(session),session.localId)) this.publish()
      return
    }
    if (action.type === 'bike-input') {
      this.activities?.race?.submitInput(actorId,action.round,action.sequence,action.input)
      return
    }
    if (action.type === 'race-restart') {
      if (this.activities?.restart()) this.publish()
      return
    }
    if (action.type === 'open-chest' || action.type === 'backward-gun' || action.type === 'throw-fish') {
      const pose = actorId === session.localId ? this.pose : ctx.network.getRemotePlayers().find(p=>p.peerId===actorId)?.pose
      if (!this.pose || !pose || !this.memes) return
      // No client-supplied muzzle, direction, victim, reward or damage.
      const { origin, direction } = eyeRay(pose)
      const changed = action.type === 'open-chest' ? this.chests?.tryOpen(actorId,pose.position)
        : action.type === 'throw-fish' ? this.memes.throwFish(actorId,origin,direction)
        : this.memes.fireBackwardGun(actorId,origin,direction,this.actors(this.pose))
      if (changed) this.publish()
      return
    }
    if (action.type === 'web-shot') {
      const pose = actorId === session.localId ? this.pose : ctx.network.getRemotePlayers().find(a=>a.peerId===actorId)?.pose
      if (pose && this.pose && this.gear?.shoot(actorId,action,this.actors(this.pose),pose)) this.publish()
      return
    }
    if (action.type === 'reset-damage' && actorId === session.localId && this.demolition && !session.roomCode) this.spawnLoot(nextLayoutSeed(this.pickupRound))
    if (action.type === 'brawl-start' && session.isHost) {
      if (actorId === session.localId && this.demolition && !this.demolition.pvp.active) {
        this.spawnLoot(nextLayoutSeed(this.pickupRound))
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

  private teachers(session: NetworkSession) {
    const peers = this.context!.network.getRemotePlayers()
    return new Map([...participants(this.context!,session)].map(id => [id,
      (id === session.localId ? this.nickname : peers.find(p => p.peerId === id)?.nickname) || '湖大学子']))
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
      if (this.pickupRound !== undefined) this.spawnLoot(this.pickupRound)
      this.revision = -1
      this.room = session.roomCode
    }
    if (this.lesson && session.isHost) {
      this.lesson.reconcile(this.teachers(session))
      this.publish()
    }
    this.activities?.sessionChanged(session, this.nickname)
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
    if (snapshot.lesson) this.lesson?.apply(snapshot.lesson)
    if (snapshot.race) this.activities?.race?.applySnapshot(snapshot.race)
    if (snapshot.chests && this.pickupRound !== snapshot.chests.seed) {
      this.teleport.reset()
      this.spawnLoot(snapshot.chests.seed)
    }
    if (snapshot.chests) this.chests?.applySnapshot(snapshot.chests)
    if (snapshot.memes) this.memes?.applySnapshot(snapshot.memes)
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
    this.pickupRound = this.hunt.layoutSeed
    this.pickupArena = arena.id
    this.teleport.reset()
    this.spawnLoot(this.pickupRound)
  }

  getState(): GameplayState {
    const life = this.hunt?.lifeState ?? 'alive'
    const hud = this.demolition?.pvp.hud()
    const race = this.activities?.snapshot
    const health = hud && this.memes?.health(this.context!.network.getSession().localId, hud.localHp ?? 100)
    return {
      mode: this.mode,
      demolitionDamage: this.demolition?.getDamage() ?? copyDamage(this.damage),
      toppledTreeIds: this.demolition?.toppledTreeIds ?? [...this.fallen],
      ...(this.gear && {gear:this.gear.snapshot()}),
      ...(this.powerups && { powerUps: this.powerups.getSnapshot() }),
      localLifeState: life,
      localHp: life === 'alive' ? 100 : 0,
      localMaxHp: 100,
      ...hud,
      ...(health && {localHp:health.hp,localMaxHp:health.maxHp}),
      ...(this.memes && {memes:this.memes.getSnapshot()}),
      ...(this.lesson && {lesson:this.lesson.snapshot}),
      ...(race && {race}),
      ...(this.chests && {chests:this.chests.getSnapshot()}),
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
    if (this.lesson) return { ...policy, allowed:false, reason:'上课期间无法传送' }
    if (this.mode === 'bike-race') return { ...policy, allowed:false, reason:'比赛中无法传送' }
    if (session && this.memes && !this.memes.canTeleport(session.localId))
      return { ...policy, allowed:false, reason:'呕吐中，暂时无法传送' }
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

  absorbDamage(peerId: string, damage: number): number {
    const remaining = this.powerups?.absorbDamage(peerId, damage) ?? damage
    return this.memes?.absorbDamage(peerId,remaining) ?? remaining
  }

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
    if (this.chests && this.memes) {
      const actors = this.actors(pose)
      if (this.memes.update(dt, actors)) changed = true
      this.memes.syncBotEffects(this.hunt?.webTargets() ?? this.demolition?.pvp.webTargets() ?? [])
      if (this.chests.update(dt, actors.filter(a => a.preset))) changed = true
      if (changed && session.isHost) this.publish()
      return
    }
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
    const id = this.context?.network.getSession().localId
    return this.gear?.movement(this.pose,!this.activities?.riding && held && (!id || !this.memes || this.memes.canTeleport(id)),dt)
  }

  stepBike(input: ControlFrame, dt: number) {
    return this.activities?.step(input,dt,!!this.gear?.rooted(this.context!.network.getSession().localId))
  }

  remotePlayers() {
    const players = this.context!.network.getRemotePlayers()
    const memes = this.memes
    if (!memes) return this.activities?.remotePlayers(players) ?? players
    return players.map(player => {
      const p = memes.inventory(player.peerId)
      return {...player,pose:{...player.pose, ridingBike:false, hasMiejianguoHood:!!(p.hoodHp || p.shotgunShield),
        hasBackwardsGun:!!p.shots, vomitStunned:!!p.stun}}
    })
  }

  modifyMovement(input: ControlFrame) {
    return this.memes && this.context ? this.memes.movement(this.context.network.getSession().localId,input) : input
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
      root.userData.rooted = this.gear?.rooted(root.userData.peerId) || !!this.memes?.inventory(root.userData.peerId).stun
      result.push(actor(root.userData.peerId,root.position.toArray()))
    }
    return result
  }

  update(dt: number, localPose: AvatarPoseState, input?: ControlFrame): void {
    if (!this.context || !Number.isFinite(dt) || dt < 0) return
    this.pose = localPose
    if (this.lesson && this.context.network.getSession().isHost && this.lesson.update()) this.publish()
    this.teleport.advance(dt)
    const active = this.hunt && (this.hunt.phase === 'seeking' || this.hunt.phase === 'hiding')
    if (this.gear?.update(dt,localPose,this.actors(localPose),active ? this.hunt?.activeArena : undefined)) this.publish()
    this.updatePickups(dt, localPose)
    if (input && this.demolition?.pvp.active) {
      this.demolition.pvp.interact(!!input.interactHold)
      if (input.sosPressed && this.demolition.pvp.lifeState === 'downed') {
        this.bus.emit('room:action', { type: 'pvp-sos' })
      }
    }
    this.roam?.update(dt, localPose.position)
    this.demolition?.update(dt, localPose, this.weapon)
    this.hunt?.update(dt, localPose, input)
    if (this.memes) {
      const id = this.context.network.getSession().localId
      const p = this.memes.inventory(id)
      localPose.hasMiejianguoHood = !!(p.hoodHp || p.shotgunShield)
      localPose.hasBackwardsGun = !!p.shots
      localPose.vomitStunned = !!p.stun
      if (this.demolition && p.hoodHp) Object.assign(localPose,this.memes.health(id,localPose.hp ?? 100))
      this.bus.emit('wave8:gear',p)
    }
    this.activities?.update(dt,localPose)
    if (!localPose.ridingBike) this.sports?.update(dt, localPose)
    // Before the dedicated F event, the input manager only queued SOS.
    // Never route both forms of a single key press, or shoot on pickup.
    if (input?.sosPressed && !this.sportsIntent) this.sports?.interact()
    this.sportsIntent = false
    if (!localPose.ridingBike) this.footsteps?.update(localPose, input?.sprint)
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
