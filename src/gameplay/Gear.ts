import { Ray, Vector3 } from 'three'
import type { AvatarPoseState, AvatarPresetId } from '../types/avatar'
import type { IEventBus } from '../types/events'
import type { GameModeId, GameplayContext, GearSnapshot, HideSeekRole } from '../types/gameplay'
import type { MoveInput } from '../types/physics'
import type { HideSeekArenaSpec, Vec3 } from '../types/world'
import { GearDisplay, PITCH } from './GearDisplay'
import { isInsideArena } from './ArenaBoundary'
import { eyeRay, type Aim } from './Scanner'

export const PACK = {
  'bike-race': { fuel:6, recharge:2.5, ceiling:38, airSpeed:1.16, duration:-1, refresh:3 },
  'free-roam': { fuel:6, recharge:2.5, ceiling:38, airSpeed:1.16, duration:-1, refresh:3 },
  demolition: { fuel:4, recharge:5, ceiling:28, airSpeed:1.1, duration:40, refresh:45 },
  'hide-and-seek': { fuel:2.5, recharge:6, ceiling:16, airSpeed:1, duration:25, refresh:60 },
}

export interface Actor {
  id: string
  position: Vec3
  preset?: AvatarPresetId
  alive: boolean
  role?: HideSeekRole
  prop?: boolean
}
const outside = ([x,,z]: Vec3) => Math.hypot(x,z)>16.8
const audible = ([x,,z]: Vec3) => Math.hypot(x,z)>55
const empty = () => ({ pack:0, ammo:0, root:0, immune:0, cooldown:0 })

export function padEnabled(mode: GameModeId, arena?: HideSeekArenaSpec) {
  return mode !== 'hide-and-seek' || !!arena && isInsideArena(PITCH,arena,1.5)
}

/** The host resolves pickups and hits. Replicate remaining seconds instead
 * of trusting wall clocks across peers, including after a host migration. */
export class Gear {
  private readonly display: GearDisplay
  private readonly tuning
  private state: GearSnapshot = { pad:0, players:{} }
  private fuel = 1
  private wearing = false
  private firing = false
  private shotAge = 0
  private serial = 0
  private enabled = false
  private lastShot?: string
  private sync = 0

  constructor(private readonly ctx: GameplayContext, private readonly bus: IEventBus, readonly mode: GameModeId) {
    this.display = new GearDisplay(ctx.scene)
    this.tuning = PACK[mode]
  }
  private get local() { return this.ctx.network.getSession().localId }
  private player(id: string) { return this.state.players[id] ??= empty() }
  snapshot() { return structuredClone(this.state) }
  remove(id: string) { delete this.state.players[id] }
  reset() {
    this.state = {pad:0,players:{}}
    this.wearing = this.firing = false
    this.fuel = 1
    this.ctx.sound.jetSound?.(false)
  }
  apply(state: GearSnapshot) {
    this.state = structuredClone(state)
    if (state.shot && state.shot.id !== this.lastShot) this.showShot(state.shot)
  }
  rooted = (id: string) => !!this.state.players[id]?.root

  private showShot(shot: NonNullable<GearSnapshot['shot']>) {
    this.lastShot = shot.id
    this.shotAge = 0
    this.display.shot(shot)
    const soundAllowed = Math.hypot(this.ctx.camera.position.x,this.ctx.camera.position.z)>55
    if (soundAllowed && audible(shot.from)) this.ctx.sound.play('web-shot',shot.from)
    if (!shot.hit) return
    if (soundAllowed && audible(shot.to)) this.ctx.sound.play('web-hit',shot.to)
    if (shot.by === this.local || shot.hit === this.local) this.bus.emit('ui:toast', {
      level:'info', text:shot.by === this.local ? '🕸 蛛丝命中！' : '🕸 被蛛丝捆住！' + this.state.players[this.local]?.root.toFixed(1) + 's',
    })
  }

  private available(a: Actor) {
    return a.alive && outside(a.position) && (this.mode === 'free-roam'
      ? a.preset === 'thunder-spider' : this.state.players[a.id]?.ammo > 0)
  }

  giveWeb(id: string) { this.player(id).ammo = 2 }

  shoot(id: string, aim: Aim, actors: Actor[], pose: AvatarPoseState): boolean {
    const shooter = actors.find(a=>a.id===id)
    if (!this.ctx.network.getSession().isHost || !shooter || !this.available(shooter)) return false
    const p = this.player(id)
    if (p.cooldown || !aim.direction.every(Number.isFinite) || !aim.origin.every(Number.isFinite)) return false
    const origin = new Vector3(...aim.origin), dir = new Vector3(...aim.direction)
    const eye = eyeRay(pose), start = new Vector3(...eye.origin)
    const offset = origin.clone().sub(start)
    if (offset.length()>1.55 || Math.abs(dir.length()-1)>.01 || !outside(aim.origin) ||
      dir.normalize().dot(new Vector3(...eye.direction)) < .65 ||
      (offset.length()>.05 && this.ctx.physics.raycast(eye.origin,offset.toArray(),offset.length()))) return false
    const ray = new Ray(origin,dir)
    let distance = Math.min(26,this.ctx.physics.raycast(aim.origin,dir.toArray(),26)?.distance ?? 26)
    let hit: Actor | undefined
    for (const target of actors) {
      if (target.id===id || !target.alive || !outside(target.position) || this.state.players[target.id]?.immune) continue
      if (this.mode==='hide-and-seek' && shooter.role===target.role) continue
      const base = new Vector3(...target.position)
      base.y += .35
      const top = base.clone()
      top.y += target.prop ? .55 : 1.1
      const onRay = new Vector3()
      const d2 = ray.distanceSqToSegment(base,top,onRay)
      if (d2>.42**2) continue
      const at = Math.max(0,onRay.distanceTo(origin)-Math.sqrt(.42**2-d2))
      if (at < distance) { distance=at; hit=target }
    }
    // A strand stops at the sanctuary, even when both actors are outside.
    const flat = dir.x**2+dir.z**2
    const at = flat ? Math.max(0,Math.min(distance,-(origin.x*dir.x+origin.z*dir.z)/flat)) : 0
    if (!outside(ray.at(at,new Vector3()).toArray())) return false
    if (this.mode !== 'free-roam') p.ammo--
    p.cooldown = this.mode === 'free-roam' ? 5 : .65
    if (hit) {
      const target = this.player(hit.id)
      target.root = this.mode === 'free-roam' ? 2.5 : 1.8
      target.immune = target.root+6
    }
    // Keep hit testing on the reticle, but attach the visible strand to
    // the avatar even when the camera looks over its shoulder.
    const avatar = id === this.local
      ? this.ctx.scene.children.find(node => node.userData.isLocal)
      : this.ctx.avatar.getRemoteHitTargets().find(node => node.userData.peerId === id)
    const hand = avatar?.userData.rightHandSocket?.getWorldPosition(new Vector3())
    const from = hand && !shooter.prop && outside(hand.toArray()) ? hand.toArray() as Vec3 : eye.origin
    this.state.shot = {id:Date.now().toString(36)+'-'+(++this.serial), by:id, hit:hit?.id,
      from, to:ray.at(distance,new Vector3()).toArray()}
    this.showShot(this.state.shot)
    return true
  }

  movement(pose: AvatarPoseState | undefined, held: boolean, dt: number): Pick<MoveInput,'jetpack'|'rooted'> {
    const stats = this.state.players[this.local]
    const rooted = !!stats?.root
    this.firing = false
    if (!pose || !stats?.pack || pose.morphedPropId || !outside(pose.position) ||
      (pose.lifeState ?? 'alive') !== 'alive') return { rooted }
    const {ceiling,airSpeed,recharge,fuel} = this.tuning
    if (pose.grounded) this.fuel = Math.min(1,this.fuel+dt/recharge)
    else if (held && !rooted && this.fuel>0) {
      this.fuel = Math.max(0,this.fuel-dt/fuel)
      this.firing = true
    }
    return {rooted, jetpack:{ceiling,airSpeed,thrust:this.firing}}
  }

  update(dt: number, pose: AvatarPoseState, actors: Actor[], arena?: HideSeekArenaSpec) {
    const host = this.ctx.network.getSession().isHost
    this.enabled = padEnabled(this.mode,arena)
    const state = this.state
    const decay = (t:number) => Math.max(0,t-dt)
    let changed = false
    this.sync += dt
    if (state.shot && (this.shotAge+=dt)>.35) { delete state.shot; changed=true }
    if (state.pad && !(state.pad=decay(state.pad))) changed=true
    this.display.update(dt,this.ctx.camera,this.enabled,state.pad/this.tuning.refresh)
    for (const [id,p] of Object.entries(state.players)) {
      if (p.pack>0 && !(p.pack=decay(p.pack))) changed=true
      p.cooldown = decay(p.cooldown)
      p.immune = decay(p.immune)
      p.root = decay(p.root)
      if (!p.pack && !p.ammo && !p.cooldown && !p.immune) delete state.players[id]
    }
    for (const a of actors) {
      const p = state.players[a.id]
      if (!a.alive) {
        if (p) { this.remove(a.id); changed = true }
        continue
      }
      if (p?.root) {
        if (outside(a.position)) this.display.wrap(a.position)
        else { p.root = 0; p.immune = 6; changed = true }
      }
      if (host && !state.pad && this.enabled && !p?.pack && !a.prop && a.preset &&
        Math.hypot(a.position[0]-PITCH[0],a.position[1]-PITCH[1],a.position[2]-PITCH[2])<1.4) {
        this.player(a.id).pack = this.tuning.duration
        state.pad = this.tuning.refresh
        changed = true
      }
    }
    const local = actors[0], p = state.players[this.local]
    if (p?.pack && !this.wearing) {
      this.fuel = 1
      this.bus.emit('ui:toast',{level:'info',text:'🚀 喷气背包 · 跳起后长按跳跃喷射'})
      this.ctx.sound.playPickupChime?.('jetpack')
    }
    this.wearing = !!p?.pack
    const blocked = !!pose.morphedPropId || !!p?.root || !outside(pose.position)
    pose.jetpackEquipped = this.wearing && !pose.morphedPropId && local.alive
    pose.jetpackThrusting = pose.jetpackEquipped && !blocked && this.firing
    this.ctx.sound.jetSound?.(pose.jetpackThrusting && audible(pose.position))
    const web = this.available(local) ? p?.cooldown ? p.cooldown.toFixed(1)+'s' : this.mode==='free-roam' ? '∞' : '×'+p.ammo : ''
    if (this.mode !== 'bike-race') this.bus.emit('gear:hud',{fuel:this.wearing?this.fuel:-1,time:p?.pack??0,web,root:p?.root??0,immune:p?.immune??0,blocked})
    if (this.sync>1 && (state.pad || Object.values(state.players).some(s=>s.immune || s.pack>0))) changed=true
    if (changed) this.sync=0
    return host && changed
  }

  dispose() { this.reset(); this.display.dispose() }
}
