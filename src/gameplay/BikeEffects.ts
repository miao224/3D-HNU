import { Group, Mesh, MeshBasicMaterial, TorusGeometry } from 'three'
import {
  attachHood, attachVomit, createVinegarFish, dizzyStars, gunTrace, hoodBurst, type MemeVisual,
} from '../avatar/MemeWearables'
import type { GameplayContext } from '../types/gameplay'
import type { IEventBus } from '../types/events'
import type { Vec3 } from '../types/world'
import type { BikeEvent, BikeStatus, RoadItem } from './BikeCombat'

const labels: Record<RoadItem,string> = {
  shield:'🪖 灭建国的头套 · 自动抵挡一次攻击', nitro:'⚡ 超级氮气 · 加速 35%',
  gun:'💥 贺晨光的枪 · Q 向后开火 ×2', fish:'🐟 西湖醋鱼 · G 向前投掷', web:'🕸 MJ 蛛丝 · F 向前发射',
}

export function tumble(crash: number, side: number, fish = false) {
  const progress = crash ? 1-crash/(fish ? 1.5 : 1) : 0
  return { spin:side*progress*2*Math.PI, tilt:side*Math.sin(progress*Math.PI)*1.03 }
}

/** Separate world-space decorations keep the instanced AI parts immutable. */
class RiderEffects {
  readonly root = new Group()
  private head = new Group()
  private stars?: MemeVisual
  private hood?: MemeVisual
  private vomit?: MemeVisual
  private ring?: Mesh<TorusGeometry,MeshBasicMaterial>

  constructor() {
    this.root.add(this.head)
    this.head.position.set(0,1.65,-.15)
  }

  update(at: Vec3, yaw: number, s: BikeStatus, ai: boolean) {
    this.root.position.set(...at)
    this.root.rotation.y = yaw
    if (s.crash && !s.fishHit) {
      this.stars ??= dizzyStars(this.root)
      this.stars.root.position.y = ai ? 2.18 : 2.55
      this.stars.root.rotation.y = 7*s.crash
      this.stars.root.scale.setScalar(.8+.45*Math.sin(Math.PI*s.crash))
    } else { this.stars?.dispose(); this.stars = undefined }
    if (ai && s.shield) {
      this.hood ??= attachHood(this.head)
      this.hood.root.scale.setScalar(.81)
    } else { this.hood?.dispose(); this.hood = undefined }
    if (ai && s.fishHit) {
      this.vomit ??= attachVomit(this.head)
      this.vomit.update(1.5-s.crash)
    } else { this.vomit?.dispose(); this.vomit = undefined }
    if (s.immune || s.slow) {
      if (!this.ring) {
        this.ring = new Mesh(new TorusGeometry(.73,.038,6,30),new MeshBasicMaterial({transparent:true,depthWrite:false}))
        this.ring.rotation.x = Math.PI/2
        this.root.add(this.ring)
      }
      this.ring.material.color.setHex(s.slow ? 0xffffff : 0x9bf8ff)
      this.ring.position.y = s.slow ? .7 : .19
      this.ring.material.opacity = .55+.31*Math.sin(17*(s.slow || s.immune))
      this.ring.visible = true
    } else if (this.ring) this.ring.visible = false
  }

  dispose() {
    this.root.removeFromParent()
    this.stars?.dispose()
    this.hood?.dispose()
    this.vomit?.dispose()
    this.ring?.material.dispose()
    this.ring?.geometry.dispose()
  }
}

export class BikeEffects {
  private readonly riders = new Map<string,RiderEffects>()
  private readonly bursts = new Set<{ visual:MemeVisual; age:number; duration:number }>()
  constructor(private ctx: GameplayContext, private bus: IEventBus) {}

  rider(id: string, at: Vec3, yaw: number, s: BikeStatus, ai = false) {
    if (!s.crash && !s.immune && !s.slow && !(ai && s.shield)) {
      this.riders.get(id)?.dispose()
      this.riders.delete(id)
      return
    }
    let effect = this.riders.get(id)
    if (!effect) {
      effect = new RiderEffects()
      this.riders.set(id,effect)
      this.ctx.scene.add(effect.root)
    }
    effect.update(at,yaw,s,ai)
  }

  update(dt: number, ids: string[]) {
    for (const [id,rider] of this.riders) if (!ids.includes(id)) {
      rider.dispose()
      this.riders.delete(id)
    }
    for (const b of this.bursts) {
      b.age += dt
      if (b.age < b.duration) b.visual.update(b.age)
      else { b.visual.dispose(); this.bursts.delete(b) }
    }
  }

  crash(actor: string, target: string, name: string, at: Vec3) {
    const local = this.ctx.network.getSession().localId
    this.ctx.sound.playBikeCrash?.(at)
    this.ctx.sound.playBikeBell?.(at)
    if (actor === local || target === local) this.bus.emit('ui:toast',{level:'info',
      text:target === local ? '💥 被撞飞啦！1 秒后恢复骑行' : '🚲 撞翻了 '+name+'！',durationMs:1300})
  }

  play(e: BikeEvent, name: string) {
    const { sound,scene } = this.ctx
    const { actor, target, from, to, type } = e
    const local = this.ctx.network.getSession().localId
    const add = (visual: MemeVisual, duration: number) => {
      visual.update(0)
      this.bursts.add({ visual,age:0,duration })
    }
    // Race jumps are visual lifts, so they never trigger the on-foot jump edge.
    if (actor === local && (type === 'jump' || type === 'gun' || type === 'fish')) this.bus.emit('zakou:auto')
    if (type === 'ram' && target) this.crash(actor,target,name,to)
    if (type === 'pickup' && e.reward) {
      if (e.reward === 'shield') sound.playHoodEquip?.(from)
      else sound.playPickupChime?.(e.reward,from)
      if (actor === local) this.bus.emit('ui:toast',{level:'info',text:labels[e.reward],durationMs:1800})
    }
    if (type === 'jump' || type === 'block') {
      if (type === 'jump') sound.playBikeJump?.(from)
      else sound.playHoodEquip?.(to)
      add(hoodBurst(scene,to),.5)
      if (type === 'block' && target === local) this.bus.emit('ui:toast',{level:'info',text:'🪖 砰！头套挡住了攻击'})
    }
    if (type === 'gun' || type === 'web') {
      const trace = gunTrace(scene,from,to)
      if (type === 'gun') sound.playBackwardGun?.(from)
      else for (const part of trace.root.children) {
        if (part instanceof Mesh) part.material.color.setHex(0xffffff)
      }
      add(trace,.24)
    }
    if (type === 'fish') {
      sound.playVinegarFishThrow?.(from)
      const fish = createVinegarFish(scene)
      add({...fish,update(t) {
        const u = t/.3
        fish.root.position.set(from[0]+u*(to[0]-from[0]),from[1]+4*u*(1-u),from[2]+u*(to[2]-from[2]))
        fish.update(t)
      }},.3)
      if (target) sound.playVinegarFishSplat?.(to)
    }
  }

  dispose() {
    for (const rider of this.riders.values()) rider.dispose()
    for (const b of this.bursts) b.visual.dispose()
    this.riders.clear()
    this.bursts.clear()
  }
}
