import { bikeStatus, ramContact, tickDown, type RoamHit, type Contact, type BikeStatus } from './BikeCombat'
import { BikeEffects, tumble } from './BikeEffects'
import type { AvatarPoseState } from '../types/avatar'
import type { ControlFrame } from '../types/controls'
import type { IEventBus } from '../types/events'
import type { GameplayContext } from '../types/gameplay'
import type { NetworkSession, RemotePlayerState } from '../types/network'
import type { Vec3 } from '../types/world'
import { BikeRaceCourse, createCampusBikeRack } from './BikeRaceCourse'
import { BikeRaceMode, PEDAL_SPEED, initialBikeMotion, stepBikeMotion, sweepBikeMotion, type BikeRaceSnapshot } from './BikeRaceMode'
import { BIKE_COLORWAYS, type SharedBikeMesh } from './SharedBikeMesh'

/** Race clocks belong to the elected host. Free rides use the local walking motor. */
export class CampusActivities {
  race?: BikeRaceMode
  private rack?: ReturnType<typeof createCampusBikeRack>
  private arch?: BikeRaceCourse
  private bike?: SharedBikeMesh
  private effects: BikeEffects
  private lastEvent = 0
  hits: RoamHit[] = []
  get stunned() { return this.hits.some(h=>h.target === this.local && h.left > 1.5) }
  private motion = initialBikeMotion()
  private local: string
  private sequence = 0
  private due = 0
  private host = false
  private last?: BikeRaceSnapshot
  private prompt: string | null = null
  private readonly motors = new Map<string, ReturnType<NonNullable<GameplayContext['physics']['createRiderMotor']>>>()
  private readonly bound = new Set<string>()
  bell = false
  boost = false

  constructor(private readonly ctx: GameplayContext, private readonly bus: IEventBus,
    mode: 'free-roam' | 'bike-race', nickname: string | undefined, private readonly publish: () => void) {
    const session = ctx.network.getSession()
    this.effects = new BikeEffects(ctx,bus)
    this.local = session.localId
    const ground = ctx.world.getGroundHeightAt?.bind(ctx.world)
    if (mode === 'free-roam') {
      this.rack = createCampusBikeRack(ground)
      this.arch = new BikeRaceCourse(ground,true)
      ctx.scene.add(this.rack.root,this.arch.root)
    } else this.newRace(session,nickname)
  }

  private entrants(session: NetworkSession, nickname?: string) {
    const peers = this.ctx.network.getRemotePlayers()
    return [session.localId,...session.peerIds].slice(0,27).map((id,i) => ({
      id, name:(id === session.localId ? nickname : peers.find(p=>p.peerId === id)?.nickname) || '湖大学子',
      bikeColor:BIKE_COLORWAYS[i%3],
    }))
  }

  private motorFor(id: string) {
    if (id === this.local) return this.ctx.physics
    const motor = this.motors.get(id) ?? this.ctx.physics.createRiderMotor?.()
    if (motor) this.motors.set(id,motor)
    return motor
  }

  private releaseMotors(keep: string[] = []) {
    for (const [id,motor] of this.motors) if (!keep.includes(id)) {
      this.motors.delete(id)
      motor.dispose()
    }
  }

  private newRace(session: NetworkSession, nickname?: string) {
    this.lastEvent = 0
    this.host = session.isHost
    this.race?.dispose()
    this.releaseMotors()
    this.race = new BikeRaceMode({
      localId:this.local, role:this.host ? 'host' : 'client',
      motorFor:id => this.motorFor(id),
      ground:this.ctx.world.getGroundHeightAt?.bind(this.ctx.world),
      onBell:id => this.ctx.sound.playBikeBell?.(this.race?.getBike(id)?.root.position.toArray()),
    })
    this.ctx.scene.add(this.race.root)
    if (this.host) this.race.start(this.entrants(session,nickname))
    this.last = undefined
  }

  sessionChanged(session: NetworkSession, nickname?: string) {
    if (session.localId !== this.local || (this.host && !session.isHost)) {
      this.dismount()
      this.local = session.localId
      if (this.race) this.newRace(session,nickname)
    }
    if (!this.race || !session.isHost) return
    if (!this.host) this.race.promote()
    this.host = true
    this.race.reconcile(this.entrants(session,nickname))
    this.releaseMotors(session.peerIds)
  }

  get riding() { return !!(this.bike || this.race) }
  get snapshot() {
    const snapshot = this.race?.snapshot()
    return snapshot?.phase === 'idle' ? undefined : snapshot
  }

  restart() {
    return this.snapshot?.phase === 'finished' && this.race?.restart()
  }

  private dismount() {
    if (!this.bike) return
    this.ctx.avatar.setBike?.(this.local)
    this.rack?.returnBike(this.bike)
    this.bike = undefined
    this.bell = this.boost = false
  }

  private nearStart([x,y,z]: Vec3) { return Math.hypot(x-170,y+3.09,z-12) < 8 }
  interact(pose: AvatarPoseState) {
    if (this.stunned || !this.rack || (pose.lifeState ?? 'alive') !== 'alive') return false
    if (this.bike) this.dismount()
    else {
      const bike = this.rack.take(pose.position)
      if (bike) {
        this.bike = bike
        this.motion = initialBikeMotion(pose.yaw)
        this.ctx.scene.add(bike.root)
        this.ctx.avatar.setBike?.(this.local,bike)
      } else if (this.nearStart(pose.position)) this.bus.emit('room:action',{type:'set-mode',mode:'bike-race'})
      else return false
    }
    return true
  }

  step(frame: ControlFrame, dt: number, rooted: boolean) {
    if (!this.riding) return
    const input = {forward:this.boost ? 1 : frame.forward, right:frame.right, sprint:frame.sprint || this.boost, bell:this.bell}
    if (this.bike) {
      rooted ||= this.stunned
      this.motion = stepBikeMotion(this.motion,input,dt)
      if (rooted) this.motion.speed = this.motion.boostSec = 0
      if (this.motion.bellRang) this.ctx.sound.playBikeBell?.(this.bike.root.position.toArray())
      this.bell = this.boost = false
      const state = rooted ? this.ctx.physics.stepPlayer({...frame,rooted:true},dt)
        : sweepBikeMotion(this.ctx.physics,this.motion,dt)
      this.bike.root.position.set(...state.position)
      const hit = this.hits.find(h=>h.target === this.local)
      const {spin,tilt} = tumble(Math.max(0,(hit?.left ?? 0)-1.5),hit?.side ?? 1)
      this.bike.root.rotation.set(0,this.motion.yaw+spin,tilt,'YXZ')
      this.bike.updateMotion(dt,this.motion.speed,this.motion.steerAngle,this.motion.boostSec > 0)
      return { ...state, yaw:this.motion.yaw }
    }
    const race = this.race!
    this.due -= dt
    if (!this.host && this.last?.phase === 'racing' && (this.due <= 0 || this.bell || this.boost)) {
      this.bus.emit('room:action',{type:'bike-input',round:this.last.round,sequence:++this.sequence,input})
      if (this.bell) this.ctx.sound.playBikeBell?.()
      this.due = .06
    }
    this.bell = this.boost = false
    race.update(dt, input)
    const state = race.snapshot()
    const me = state.racers.find(r=>r.id === this.local)
    if (!me) return
    if (this.host && this.ctx.network.getSession().status === 'connected') {
      if (this.last?.phase !== state.phase || state.round !== this.last?.round) this.publish()
      else if (this.due <= 0 && state.phase !== 'finished') {
        this.ctx.network.broadcastRace?.(state)
        this.due = .1
      }
    }
    for (const id of this.bound) if (!race.getBike(id)) {
      this.ctx.avatar.setBike?.(id)
      this.bound.delete(id)
    }
    for (const rider of state.racers) if (!rider.ai) {
      this.ctx.avatar.setBike?.(rider.id,race.getBike(rider.id))
      this.bound.add(rider.id)
    }
    if (!this.host && state.round !== this.last?.round) this.ctx.physics.teleportPlayer(me.position)
    this.effects.update(dt,state.racers.map(r=>r.id))
    for (const e of state.events) if (e.serial > this.lastEvent) {
      this.lastEvent = e.serial
      this.effects.play(e,state.racers.find(r=>r.id === e.target)?.name ?? '')
    }
    for (const r of state.racers) {
      const root = race.getBike(r.id)!.root
      this.effects.rider(r.id,root.position.toArray(),root.rotation.y,r.status,r.ai)
    }
    this.last = state
    this.bus.emit('wave8:race',state)
    return {position:race.getBike(this.local)!.root.position.toArray(), grounded:true, yaw:me.yaw, velocity:[-Math.sin(me.yaw)*me.speed,0,-Math.cos(me.yaw)*me.speed] as Vec3}
  }

  remotePlayers(players: RemotePlayerState[]) {
    if (!this.race) return players.map(p=> {
      const h = this.hits.find(h=>h.target === p.peerId)
      return !h || h.left <= 1.5 ? p : {...p,pose:{...p.pose,bikeTumble:tumble(h.left-1.5,h.side)}}
    })
    return players.map(p => {
      const r = this.last?.racers.find(v=>v.id === p.peerId)
      return !r ? p : {...p,pose:{...p.pose,position:this.race!.getBike(r.id)!.root.position.toArray(),yaw:r.yaw,speed:Math.abs(r.speed),
        ...this.raceGear(r.id,r.status),ridingBike:true,bikeColor:r.bikeColor,bikeBoosting:r.boosting,bikeSteer:r.steerAngle}}
    })
  }

  private raceGear(id: string, s: BikeStatus) {
    const bikeTumble = this.race?.displayTumble(id)
    return { hasMiejianguoHood:s.shield,hasBackwardsGun:!!s.gun,vomitStunned:s.fishHit,bikeTumble }
  }

  applyHits(hits: RoamHit[]) {
    const recovering = this.stunned
    for (const hit of hits) {
      if (hit.left <= 1.5 || this.hits.some(old=>old.target === hit.target)) continue
      const peer = this.ctx.network.getRemotePlayers().find(p=>p.peerId === hit.target)
      this.effects.crash(hit.actor,hit.target,peer?.nickname ?? '同学',peer?.pose.position ?? this.lastPosition)
      if (hit.target === this.local) {
        const yaw = this.bike ? this.motion.yaw : this.lastYaw
        this.ctx.physics.applyPlayerImpulse?.([hit.side*5*Math.cos(yaw),1.8,-hit.side*5*Math.sin(yaw)])
      }
    }
    this.hits = hits.map(h=>({...h}))
    if (recovering && !this.stunned && this.bike) this.motion.speed = PEDAL_SPEED
  }

  private lastYaw = 0
  private lastPosition: Vec3 = [0,0,0]
  private freeContacts(dt: number, pose: AvatarPoseState) {
    this.lastYaw = pose.yaw
    this.lastPosition = pose.position
    const wasStunned = this.stunned
    let changed = false
    for (const h of this.hits) {
      const previous = h.left
      h.left = tickDown(h.left,dt)
      if (Math.abs(h.left-1.5)<1e-8) h.left = 1.5
      if (!h.left || (previous > 1.5 && h.left <= 1.5)) changed = true
    }
    this.hits = this.hits.filter(h=>h.left)
    if (wasStunned && !this.stunned && this.bike) this.motion.speed = PEDAL_SPEED
    const riders: Contact[] = []
    const include = (id:string,p:AvatarPoseState) => {
      if ((p.lifeState ?? 'alive') === 'alive' && !p.morphedPropId)
        riders.push({id,ridingBike:!!p.ridingBike,speed:p.speed,position:p.position,yaw:p.yaw})
    }
    include(this.local,pose)
    for (const p of this.ctx.network.getRemotePlayers()) include(p.peerId,p.pose)
    if (this.ctx.network.getSession().isHost) {
      for (const [i,a] of riders.entries()) for (let j=i+1;j<riders.length;j++) {
        const b = riders[j]
        if (!a.ridingBike && !b.ridingBike) continue
        const hit = ramContact(a,b)
        if (!hit || this.hits.some(h=>h.target === hit.target.id || (h.target === hit.actor.id && h.left>1.5))) continue
        this.applyHits([...this.hits,{actor:hit.actor.id,target:hit.target.id,side:hit.side,left:2.5}])
        changed = true
      }
      if (changed) this.publish()
    }
    this.effects.update(dt,this.hits.map(h=>h.target))
    for (const h of this.hits) {
      const r = riders.find(p=>p.id === h.target)
      if (!r) continue
      const crash = Math.max(0,h.left-1.5)
      if (r.id === this.local && crash) pose.bikeTumble = tumble(crash,h.side)
      this.effects.rider(r.id,r.position,r.yaw,{...bikeStatus(),crash,immune:crash ? 0 : h.left})
    }
  }

  update(dt: number, pose: AvatarPoseState) {
    const rider = this.last?.racers.find(r=>r.id === this.local)
    const bike = this.bike ?? this.race?.getBike(this.local)
    if (bike) {
      pose.ridingBike = true
      pose.bikeColor = bike.bikeColor
      pose.bikeBoosting = rider?.boosting ?? this.motion.boostSec > 0
      pose.bikeSteer = rider?.steerAngle ?? this.motion.steerAngle
    }
    if (rider) {
      Object.assign(pose,this.raceGear(rider.id,rider.status))
      this.bus.emit('gear:hud',{fuel:-1,time:0,web:rider.status.web ? '×1' : '',root:0,immune:0,blocked:false})
    }
    if (!this.rack) return
    this.freeContacts(dt,pose)
    const at = pose.position
    const prompt = this.bike ? '按 E / 点击 下车' :
      this.rack.slots.some(({position:[x,y,z]})=>Math.hypot(x-at[0],y-at[1],z-at[2]) <= 2.5)
        ? '按 E / 点击 骑共享单车' : this.nearStart(at) ? '按 E / 点击 参加共享单车大赛' : null
    if (this.prompt !== prompt) this.bus.emit('wave8:prompt',this.prompt = prompt)
  }

  dispose() {
    this.dismount()
    this.effects.dispose()
    for (const id of this.bound) this.ctx.avatar.setBike?.(id)
    const me = this.last?.racers.find(r=>r.id === this.local)
    if (me && !this.host) this.ctx.physics.teleportPlayer(me.position)
    this.race?.dispose()
    this.releaseMotors()
    this.arch?.dispose()
    this.rack?.dispose()
    this.bus.emit('wave8:prompt',null)
    this.bus.emit('wave8:race',null)
  }
}
