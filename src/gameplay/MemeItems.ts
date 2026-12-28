import { Group, Ray, Vector3, type Object3D, type Scene } from 'three'
import {
  attachBackwardGun, attachHood, attachVomit, createVinegarFish, gunTrace, hoodBurst, type MemeVisual,
} from '../avatar/MemeWearables'
import type { ISoundEngine } from '../types/gameplay'
import type { LifeState } from '../types/avatar'
import type { HideSeekRole } from '../types/gameplay'
import type { IPhysicsWorld, MoveInput } from '../types/physics'
import type { Vec3 } from '../types/world'
import { defaultRules, type BlastRules } from './BlastRules'
import type { Actor, Gear } from './Gear'

export const MEME_LABELS = {
  'miejianguo-hood': '🪖 灭建国的头套',
  'hechenguang-gun': '💥 贺晨光的枪',
  'westlake-fish': '🐟 西湖醋鱼',
}
export type MemeItem = keyof typeof MEME_LABELS
export interface MemeActor extends Actor { lifeState?: LifeState }
export interface GunShot {
  direction: Vec3
  recoil: Vec3
  to: Vec3
  hit?: { id: string; damage: number; impulse: Vec3; slowSec: number }
}
export interface MemeOptions {
  scene?: Scene
  physics?: Pick<IPhysicsWorld, 'raycast'>
  rules?: BlastRules
  isHost?: () => boolean
  /** Host lookup of players and bots. Pass authoritative pose origins and aim vectors. */
  actor?: (id: string) => MemeActor | undefined
  /** Gear owns the existing web CC clock. Tick both ledgers once per frame. */
  gear?: Pick<Gear, 'snapshot' | 'apply'>
  sound?: Pick<ISoundEngine, 'playHoodEquip' | 'playBackwardGun' | 'playVinegarFishThrow' | 'playVinegarFishSplat'>
  onUse?: (actor: string) => void
  toast?: (id: string, text: string) => void
  impulse?: (id: string, impulse: Vec3) => void
  damage?: (by: string, target: string, damage: number) => void
}
interface Fish {
  id: number
  by: string
  role?: HideSeekRole
  position: Vec3
  velocity: Vec3
  age: number
}
interface Inventory {
  hoodHp: number
  shotgunShield: boolean
  shots: number
  throws: number
  cooldown: number
  slow: number
  stun: number
  immune: number
}
interface Equipment {
  head: Object3D
  torso: Object3D
  fat: boolean
  hood?: MemeVisual
  gun?: MemeVisual
  vomit?: MemeVisual
}
type Effect = { id: number; age: number; at: Vec3; actor: string } & (
  { type: 'shot'; to: Vec3; recoil?: Vec3; target?: string; impulse?: Vec3 } | { type: 'break' | 'block' | 'splat' | 'equip' | 'throw' | 'stun' }
)
export interface MemeSnapshot {
  mode: 'demolition' | 'hide-and-seek'
  players: Record<string, Inventory>
  fish: Fish[]
  effects: Effect[]
  serial: number
}

const STUN = 2.2, IMMUNITY = 6, GRAVITY = 16
const alive = (a: MemeActor) => a.alive && (!a.lifeState || a.lifeState === 'alive') && a.role !== 'spectator'
const finite = (v: Vec3) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
const empty = (): Inventory => ({
  hoodHp:0, shotgunShield:false, shots:0, throws:0, cooldown:0, slow:0, stun:0, immune:0,
})
const decay = (value: number, dt: number) => value - dt > 1e-8 ? value - dt : 0

/** Host-owned inventory and swept projectiles. No callbacks for damage or impulses on replication. */
export class MemeItems {
  private readonly players = new Map<string, Inventory>()
  private readonly botHeads = new Map<string, Group>()
  private readonly equipment = new Map<string, Equipment>()
  private readonly visuals = new Map<number, MemeVisual>()
  private readonly rules: BlastRules
  private fish: Fish[] = []
  private effects: Effect[] = []
  private serial = 0
  private disposed = false

  constructor(readonly mode: MemeSnapshot['mode'], private readonly options: MemeOptions = {}) {
    this.rules = options.rules ?? defaultRules
  }
  private get host() { return !this.disposed && (this.options.isHost?.() ?? true) }
  private player(id: string) {
    let p = this.players.get(id)
    if (!p) this.players.set(id, p = empty())
    return p
  }
  inventory(id: string) { return { ...(this.players.get(id) ?? empty()) } }
  private position(id: string): Vec3 | undefined {
    const a = this.options.actor?.(id)
    if (a) return [a.position[0], a.position[1]+1.5, a.position[2]]
    return this.equipment.get(id)?.head.getWorldPosition(new Vector3()).toArray()
  }

  /** Bind after building the avatar, unbind before destroying or swapping the rig. */
  bindAvatar(id: string, head: Object3D, torso: Object3D, fat = false) {
    if (this.disposed) return
    this.unbindAvatar(id)
    this.equipment.set(id, {head,torso,fat})
    this.dress(id)
  }
  unbindAvatar(id: string) {
    const rig = this.equipment.get(id)
    rig?.hood?.dispose()
    rig?.gun?.dispose()
    rig?.vomit?.dispose()
    this.equipment.delete(id)
  }
  private dress(id: string) {
    const rig = this.equipment.get(id)
    if (!rig) return
    const p = this.players.get(id)
    if (p?.hoodHp || p?.shotgunShield) rig.hood ??= attachHood(rig.head,rig.fat)
    else { rig.hood?.dispose(); delete rig.hood }
    if (p?.shots) rig.gun ??= attachBackwardGun(rig.torso,rig.fat)
    else { rig.gun?.dispose(); delete rig.gun }
    if (p?.stun) {
      rig.vomit ??= attachVomit(rig.head,rig.torso,rig.fat)
      rig.vomit.update(STUN-p.stun)
    } else { rig.vomit?.dispose(); delete rig.vomit }
  }

  grant(id: string, item: MemeItem, at = this.position(id)): boolean {
    if (!this.host) return false
    const actor = this.options.actor?.(id)
    if (this.options.actor && (!actor || !alive(actor))) return false
    const p = this.player(id)
    switch (item) {
      case 'miejianguo-hood':
        if (p.hoodHp || p.shotgunShield) return false
        if (this.mode === 'demolition') p.hoodHp = 50
        else p.shotgunShield = true
        if (at) this.emit('equip',id,at)
        else this.options.sound?.playHoodEquip?.()
        break
      case 'hechenguang-gun': p.shots += 4; break
      case 'westlake-fish': p.throws += 2; break
    }
    this.dress(id)
    return true
  }

  /** Base combat HP stays in DemolitionPvp. Display the sum, then route damage
   * through absorbDamage before subtracting the remainder from base HP. */
  health(id: string, hp: number, maxHp = 100) {
    const bonus = this.players.get(id)?.hoodHp ?? 0
    return { hp: hp+bonus, maxHp: maxHp+(bonus ? 50 : 0) }
  }

  absorbDamage(id: string, amount: number, at = this.position(id)) {
    if (!Number.isFinite(amount) || amount <= 0) return 0
    const p = this.players.get(id)
    if (!this.host || !p?.hoodHp) return amount
    const absorbed = Math.min(amount,p.hoodHp)
    p.hoodHp -= absorbed
    if (!p.hoodHp) {
      if (at) this.emit('break',id,at)
      this.dress(id)
    }
    return amount-absorbed
  }

  /** Call once per blast, after aggregating pellet hits. */
  blockShotgun(id: string, at = this.position(id)) {
    const p = this.players.get(id)
    if (!this.host || !p?.shotgunShield) return false
    p.shotgunShield = false
    if (at) this.emit('block',id,at)
    else this.options.toast?.(id,'🪖 灭建国的头套替你挡下一枪！')
    this.dress(id)
    return true
  }

  canTeleport(id: string) { return !this.players.get(id)?.stun }
  movement(id: string, input: MoveInput): MoveInput {
    const p = this.players.get(id)
    if (p?.stun) return { ...input, rooted:true, forward:0, right:0, jump:false, sprint:false,
      jetpack:input.jetpack && {...input.jetpack,thrust:false} }
    if (p?.slow) return { ...input, speedMultiplier:(input.speedMultiplier ?? 1)*.47 }
    return input
  }

  private canUse(id: string, at: Vec3, aim: Vec3, actor?: MemeActor) {
    if (!this.host || !finite(at) || !finite(aim) || this.rules.zone(at,.2) ||
      !Number.isFinite(Math.hypot(...aim)) || Math.hypot(...aim)<1e-6 || this.players.get(id)?.stun) return false
    if (!actor) return !this.options.actor
    return alive(actor) && !this.rules.zone(actor.position,.2) &&
      new Vector3(...at).distanceTo(new Vector3(...actor.position)) < 2.6
  }

  private opponent(a: MemeActor, id: string, role?: HideSeekRole) {
    return a.id !== id && alive(a) && !this.rules.zone(a.position,.2) &&
      (this.mode === 'demolition' || !role || a.role !== role)
  }

  // Resolve the first capsule contact before the closest solid surface.
  private sweep(id: string, role: HideSeekRole | undefined, from: Vec3, dir: Vec3, range: number,
    targets: readonly MemeActor[], radius: number) {
    const ray = new Ray(new Vector3(...from), new Vector3(...dir))
    const wall = this.options.physics?.raycast(from, dir, range)
    let distance = wall ? Math.min(range,wall.distance) : range
    let hit: MemeActor | undefined
    for (const a of targets) {
      if (!this.opponent(a,id,role)) continue
      const base = new Vector3(...a.position)
      base.y += .34
      const top = base.clone()
      top.y += a.prop ? .55 : 1.16
      const closest = new Vector3()
      const d2 = ray.distanceSqToSegment(base,top,closest)
      if (d2 > radius*radius) continue
      const contact = Math.max(0,closest.distanceTo(ray.origin) - Math.sqrt(radius*radius-d2))
      if (contact < distance) { hit = a; distance = contact }
    }
    const to = ray.at(distance,new Vector3()).toArray()
    return { hit, to, impact:!!hit || !!wall, blocked:this.rules.crosses(from,to,.2) || !!this.rules.zone(to,.2) }
  }

  fireBackwardGun(id: string, origin: Vec3, forward: Vec3, targets: readonly MemeActor[]): GunShot | undefined {
    const p = this.players.get(id)
    const actor = this.options.actor?.(id) ?? targets.find(a => a.id === id)
    if (!p?.shots || p.cooldown || !this.canUse(id,origin,forward,actor)) return
    const dir = new Vector3(...forward).normalize().negate()
    const direction = dir.toArray()
    const {hit,to,blocked} = this.sweep(id,actor?.role,origin,direction,28,targets,.42)
    if (blocked) return
    p.shots--
    p.cooldown = .7
    const recoil = dir.clone().multiplyScalar(-7.8).toArray()
    const shot: GunShot = { direction, recoil, to }
    this.options.impulse?.(id,recoil)
    if (hit) {
      const demo = this.mode === 'demolition'
      const impulse = dir.clone().multiplyScalar(demo ? 8.5 : 14)
      impulse.y = Math.max(impulse.y,3.4)
      shot.hit = {id:hit.id,damage:demo ? 38 : 0,impulse:impulse.toArray(),slowSec:demo ? 0 : 1.5}
      if (demo) this.options.damage?.(id,hit.id,38)
      else this.player(hit.id).slow = 1.5
      this.options.impulse?.(hit.id,shot.hit.impulse)
    }
    // Hit tests use the eye ray. Visuals originate on the rear-facing barrel.
    const muzzle = new Vector3(...origin)
    const side = new Vector3(-forward[2],0,forward[0]).normalize()
    muzzle.addScaledVector(side,actor?.preset === 'thunder-spider' ? .587 : .352)
    muzzle.y -= .33
    const at = muzzle.toArray()
    this.emit('shot',id,this.rules.crosses(at,to,.2) ? origin : at,shot)
    this.dress(id)
    return shot
  }

  throwFish(id: string, origin: Vec3, aim: Vec3) {
    const p = this.players.get(id)
    const actor = this.options.actor?.(id)
    if (!p?.throws || !this.canUse(id,origin,aim,actor)) return false
    p.throws--
    const velocity = new Vector3(...aim).normalize().multiplyScalar(20).toArray()
    this.fish.push({ id:++this.serial, by:id, role:actor?.role, position:[...origin], velocity, age:0 })
    this.emit('throw',id,origin)
    this.draw()
    return true
  }

  private splat(f: Fish, targets: readonly MemeActor[], direct?: MemeActor) {
    const gear = this.options.gear?.snapshot()
    let changed = false
    this.emit('splat',f.by,f.position)
    for (const a of targets) {
      if (!this.opponent(a,f.by,f.role) || this.players.get(a.id)?.immune || gear?.players[a.id]?.immune) continue
      const [x,y,z] = a.position
      const dy = Math.max(0,y-f.position[1],f.position[1]-y-(a.prop ? 1 : 1.8))
      if (a !== direct && Math.hypot(x-f.position[0],dy,z-f.position[2])>2) continue
      if (this.rules.crosses(f.position,a.position,.2)) continue
      if (a !== direct && this.options.physics) {
        // Trace from the target so the floor at the splash endpoint cannot occlude itself.
        const centre: Vec3 = [x,y+(a.prop ? .5 : .95),z]
        const toward = new Vector3(...f.position).sub(new Vector3(...centre))
        const distance = toward.length()
        if (distance > .05 && this.options.physics.raycast(centre,toward.normalize().toArray(),distance-.05)) continue
      }
      const p = this.player(a.id)
      p.stun = STUN
      p.immune = STUN+IMMUNITY
      if (gear) {
        const state = gear.players[a.id] ??= { pack:0, ammo:0, root:0, immune:0, cooldown:0 }
        state.immune = p.immune
        changed = true
      }
      this.emit('stun',a.id,f.position)
    }
    if (changed && gear) this.options.gear!.apply(gear)
  }

  private advance(f: Fish, dt: number, targets: readonly MemeActor[]) {
    // Bounded parabolic segments prevent tunnelling on a dropped frame.
    const owner = this.options.actor?.(f.by)
    if (this.host && this.options.actor && (!owner || !alive(owner) || this.rules.zone(owner.position,.2))) return false
    const velocity = new Vector3(...f.velocity)
    const role = f.role ?? targets.find(a => a.id === f.by)?.role
    for (let left = dt; left > 0 && f.age < 4; ) {
      const h = Math.min(left,1/45)
      const step = velocity.clone().multiplyScalar(h)
      step.y -= .5*GRAVITY*h*h
      const distance = step.length()
      if (!distance) {
        velocity.y -= GRAVITY*h
        f.age += h
        left -= h
        continue
      }
      const segment = this.sweep(f.by,role,f.position,step.normalize().toArray(),distance,targets,.56)
      if (segment.blocked) return false
      f.position = segment.to
      f.age += h
      velocity.y -= GRAVITY*h
      left -= h
      if (segment.impact && this.host) {
        f.role = role
        this.splat(f,targets,segment.hit)
        return false
      }
    }
    f.velocity = velocity.toArray()
    return f.age < 4
  }

  private emit(type: Effect['type'], actor: string, at: Vec3, shot?: GunShot) {
    const data = {id:++this.serial, actor, age:0, at:[...at] as Vec3}
    const effect: Effect = type === 'shot' ? {...data,type,to:shot!.to,recoil:shot!.recoil.map(v=>v || 0) as Vec3,
      target:shot!.hit?.id,impulse:shot!.hit?.impulse.map(v=>v || 0) as Vec3 | undefined} : {...data,type}
    this.effects.push(effect)
    this.present(effect)
  }

  private present(e: Effect) {
    const { sound, scene, toast } = this.options
    if (e.type === 'shot' || e.type === 'throw') this.options.onUse?.(e.actor)
    switch (e.type) {
      case 'shot':
        if (!this.host) {
          if (e.recoil) this.options.impulse?.(e.actor,e.recoil)
          if (e.target && e.impulse) this.options.impulse?.(e.target,e.impulse)
        }
        sound?.playBackwardGun?.(e.at)
        toast?.(e.actor,'💥 贺晨光的枪：子弹往背后飞啦！')
        if (scene) this.visuals.set(e.id,gunTrace(scene,e.at,e.to))
        break
      case 'block': case 'break':
        if (e.type === 'block') toast?.(e.actor,'🪖 灭建国的头套替你挡下一枪！')
        if (scene) this.visuals.set(e.id,hoodBurst(scene,e.at))
        break
      case 'stun': toast?.(e.actor,'🤮 被西湖醋鱼砸脸了！呕吐硬控 2.2 秒'); break
      case 'splat': sound?.playVinegarFishSplat?.(e.at); break
      case 'throw': sound?.playVinegarFishThrow?.(e.at); break
      case 'equip': sound?.playHoodEquip?.(e.at); break
    }
  }

  private draw() {
    for (const id of this.equipment.keys()) this.dress(id)
    const scene = this.options.scene
    if (!scene) return
    const live = new Set<number>()
    for (const f of this.fish) {
      let v = this.visuals.get(f.id)
      if (!v) this.visuals.set(f.id,v = createVinegarFish(scene))
      live.add(f.id)
      v.root.position.set(...f.position)
      v.root.lookAt(new Vector3(...f.velocity).add(v.root.position))
      v.update(f.age)
    }
    for (const e of this.effects) {
      live.add(e.id)
      this.visuals.get(e.id)?.update(e.age)
    }
    for (const [id,v] of this.visuals) if (!live.has(id)) {
      v.dispose()
      this.visuals.delete(id)
    }
  }

  /** Solo bots have no avatar rig. Keep pooled effects outside the disposable bot mesh. */
  syncBotEffects(bots: readonly Object3D[]) {
    const scene = this.options.scene
    if (!scene) return
    for (const [id,head] of this.botHeads) {
      if (this.players.get(id)?.stun && bots.some(bot=>bot.userData.peerId === id)) continue
      this.unbindAvatar(id)
      head.removeFromParent()
      this.botHeads.delete(id)
    }
    for (const bot of bots) {
      const id = bot.userData.peerId
      if (!this.players.get(id)?.stun) continue
      let head = this.botHeads.get(id)
      if (!head) {
        head = new Group()
        this.botHeads.set(id,head)
        scene.add(head)
        this.bindAvatar(id,head,head)
      }
      head.position.copy(bot.position)
      head.position.y += bot.userData.morphPropId ? .85 : 1.49
      head.rotation.y = bot.rotation.y + Math.PI
    }
  }

  update(dt: number, targets: readonly MemeActor[] = []) {
    if (this.disposed || !Number.isFinite(dt) || dt < 0) return false
    const serial = this.serial
    const playerCount = this.players.size
    for (const a of targets) if (this.host && !alive(a)) this.onDeath(a.id,a.position)
    for (const p of this.players.values()) {
      p.cooldown = decay(p.cooldown,dt)
      p.slow = decay(p.slow,dt)
      p.stun = decay(p.stun,dt)
      p.immune = decay(p.immune,dt)
    }
    this.effects = this.effects.filter(e => (e.age += dt) < (e.type === 'shot' ? .2 : .5))
    const count = this.fish.length
    this.fish = this.fish.filter(f => this.advance(f,dt,targets))
    this.draw()
    return this.host && (serial !== this.serial || count !== this.fish.length || playerCount !== this.players.size)
  }

  onDeath(id: string, feet?: Vec3) {
    const p = this.players.get(id)
    if (p?.hoodHp || p?.shotgunShield) {
      const at = feet ? [feet[0],feet[1]+1.5,feet[2]] as Vec3 : this.position(id)
      if (at) this.emit('break',id,at)
    }
    this.players.delete(id)
    this.dress(id)
  }

  getSnapshot(): MemeSnapshot {
    return structuredClone({ mode:this.mode, players:Object.fromEntries(this.players), fish:this.fish,
      effects:this.effects, serial:this.serial })
  }
  applySnapshot(state: MemeSnapshot) {
    if (this.disposed || state.mode !== this.mode) return
    const next = structuredClone(state)
    this.players.clear()
    for (const [id,p] of Object.entries(next.players)) this.players.set(id,p)
    this.fish = next.fish
    this.effects = next.effects
    for (const e of this.effects) if (e.id > this.serial) this.present(e)
    this.serial = next.serial
    this.draw()
  }

  /** Reset together with Gear.reset(). Keep bindings and play a final hood pop. */
  reset() {
    this.serial = 0
    this.fish.length = this.effects.length = 0
    for (const visual of this.visuals.values()) visual.dispose()
    this.visuals.clear()
    if (this.host) for (const id of this.players.keys()) this.onDeath(id)
    this.players.clear()
    this.syncBotEffects([])
    for (const id of this.equipment.keys()) this.dress(id)
  }
  dispose() {
    this.disposed = true
    this.reset()
    for (const id of this.equipment.keys()) this.unbindAvatar(id)
  }
}
