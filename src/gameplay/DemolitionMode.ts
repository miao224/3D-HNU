import type { Mesh } from 'three'
import type { IEventBus } from '../types/events'
import type {
  BuildingDamageState, DemolitionEvent, GameplayAction, GameplayContext, WeaponId,
} from '../types/gameplay'
import type { DestructibleTargetSpec, Vec3 } from '../types/world'
import { playCue } from '../audio/cues'
import { MONUMENT_NOTICE } from '../core/Monuments'
import { allowedTarget, blast, protectedBlast, protectedReason } from './BlastRules'
import { Architecture } from './Architecture'
import { DebrisPool, ExplosionVfx } from './ExplosionVfx'
import { Weapons } from './Weapons'

interface Target {
  spec: DestructibleTargetSpec
  model: Architecture
  hp: number
}

function surfaceDistance(spec: DestructibleTargetSpec, origin: Vec3): number {
  const [x, y, z] = spec.position
  const [w, h, d] = spec.size
  return Math.hypot(
    Math.max(0, Math.abs(origin[0] - x) - w / 2),
    Math.max(0, Math.abs(origin[1] - y) - h / 2),
    Math.max(0, Math.abs(origin[2] - z) - d / 2),
  )
}

let sequence = 0

/** Authority mutates HP. Replicas independently join damage and effects, which
 * may arrive in either order. No remote event can subtract or heal HP. */
export class DemolitionMode {
  private readonly targets = new Map<string, Target>()
  private readonly unloaded = new Map<string, BuildingDamageState>()
  private readonly debris: DebrisPool
  private readonly vfx: ExplosionVfx
  private readonly weapons: Weapons
  private readonly seen = new Set<string>()
  private readonly pending = new Map<string, number>()
  private readonly recent: { event: DemolitionEvent; time: number }[] = []
  private elapsed = 0
  private lastEffect = -Infinity

  constructor(
    private readonly ctx: GameplayContext,
    private readonly bus: IEventBus,
    private readonly changed: () => void,
  ) {
    const specs = ctx.world.getDestructibleSpecs().filter(allowedTarget)
    this.debris = new DebrisPool(ctx, specs)
    this.vfx = new ExplosionVfx(ctx)
    this.weapons = new Weapons(ctx, bus, (where, weapon, actor) => {
      if (ctx.network.getSession().isHost) this.explode(where, weapon, actor)
    })
    try {
      for (const spec of specs) {
        const target = { spec, model: new Architecture(spec), hp: spec.maxHp }
        this.targets.set(spec.id, target)
        this.attach(target)
      }
    } catch (error) {
      this.dispose()
      throw error
    }
  }

  private attach({ model, spec }: Target): void {
    const [x, y, z] = spec.size
    if (!model.root.parent) this.ctx.scene.add(model.root)
    this.ctx.physics.registerStaticBox(spec.id, spec.position, [x / 2, y / 2, z / 2], 'destructible')
  }

  getDamage(): Record<string, BuildingDamageState> {
    const known = Object.fromEntries(Array.from(this.targets, ([id, { hp, spec }]) => [
      id, { targetId: id, hp, maxHp: spec.maxHp, destroyed: hp <= 0 },
    ]))
    for (const [id, state] of this.unloaded) known[id] = { ...state }
    return known
  }

  getDebrisMeshes(): Mesh[] { return this.debris.meshes }

  handleAction(action: GameplayAction, actorId: string): void {
    if (action.type === 'fire') this.weapons.fire(action, actorId)
    if (action.type === 'detonate') this.weapons.detonate(actorId)
    if (action.type === 'reset-damage' && this.ctx.network.getSession().isHost) this.restore()
  }

  private setHealth(target: Target, hp: number): void {
    const { model, spec } = target
    if (hp === target.hp) return
    if (hp === 0) {
      model.root.removeFromParent()
      this.ctx.physics.removeStaticBody(spec.id)
    } else {
      if (target.hp === 0) this.attach(target)
      model.setHealth(hp / spec.maxHp)
    }
    target.hp = hp
  }

  private explode(origin: Vec3, weapon: WeaponId, actorId: string): void {
    if (protectedBlast(origin, weapon)) { return }
    const timestamp = Date.now()
    const { power, radius } = blast[weapon]
    const id = timestamp.toString(36) + '-' + (++sequence).toString(36) + '-' + actorId
    const event: DemolitionEvent = { id, timestamp, origin, weapon, actorId, radius, power }
    this.remember(id)
    let dirty = false
    for (const target of this.targets.values()) {
      if (target.hp <= 0) continue
      const distance = surfaceDistance(target.spec, origin)
      if (distance >= radius) continue
      const loss = Math.max(1, Math.round(power * (1 - (distance / radius) ** 2)))
      this.setHealth(target, Math.max(0, target.hp - loss))
      if (target.hp === 0) this.debris.spawn(target.spec.id, event)
      dirty = true
    }
    this.vfx.spawn(event)
    this.bus.emit('gameplay:demolition', event)
    if (dirty) this.changed()
  }

  private remember(id: string): void {
    if (this.seen.size === 256) this.seen.delete(this.seen.values().next().value!)
    this.seen.add(id)
  }

  applyRemoteDemolitionEvent(event: DemolitionEvent): void {
    if (this.seen.has(event.id) || !Number.isFinite(event.radius) || event.radius <= 0 || !event.origin.every(Number.isFinite)) return
    this.remember(event.id)
    if (protectedBlast(event.origin, event.weapon, event.radius)) {
      this.bus.emit('ui:toast', { text: protectedReason(event.origin, event.weapon, event.radius) === 'mountain' ? '岳麓山安息着革命先烈，属于受保护区域，禁止爆破' : protectedReason(event.origin, event.weapon, event.radius) ? '该建筑为湖南大学红色历史建筑/重点文保地标，禁止爆破' : MONUMENT_NOTICE, level: 'info' })
      return
    }
    this.vfx.spawn(event)
    this.lastEffect = this.elapsed
    this.recent.push({ event, time: this.elapsed })
    if (this.recent.length > 32) this.recent.shift()
    for (const id of this.pending.keys()) {
      const target = this.targets.get(id)!
      if (surfaceDistance(target.spec, event.origin) >= event.radius) continue
      this.debris.spawn(id, event)
      this.pending.delete(id)
    }
  }

  hydrateBuildingDamage(record: Record<string, BuildingDamageState>, initial = false): void {
    // Preserve authoritative records even if this client lacks a campus
    // chunk. Promoting it to host must not silently erase those buildings.
    this.unloaded.clear()
    for (const [id, state] of Object.entries(record)) {
      if (!this.targets.has(id) && state.targetId === id) this.unloaded.set(id, { ...state })
    }
    // A reset is a normal, full-health snapshot, including on host migration.
    const values: [Target, number][] = []
    let repaired = false
    let intact = [...this.unloaded.values()].every(s => s.hp === s.maxHp && !s.destroyed)
    for (const [id, target] of this.targets) {
      const next = record[id]
      if (!next || next.targetId !== id || !Number.isFinite(next.hp)) continue
      const hp = next.destroyed ? 0 : Math.max(0, Math.min(target.spec.maxHp, next.hp))
      if (hp > target.hp) repaired = true
      if (hp !== target.spec.maxHp) intact = false
      values.push([target, hp])
    }
    const reset = intact && values.length === this.targets.size &&
      (repaired || this.weapons.busy || this.elapsed - this.lastEffect < 22 || this.debris.meshes.length > 0)
    if (reset) {
      this.restore(false, !initial)
      return
    }
    if (repaired) this.clearTransients()
    for (const [target, hp] of values) {
      if (target.hp === hp) continue
      this.setHealth(target, hp)
      if (hp > 0 || initial) continue
      const { spec } = target
      const event = this.recent.slice().reverse().find(({ event }) => surfaceDistance(spec, event.origin) < event.radius)?.event
      if (event) this.debris.spawn(spec.id, event)
      else this.pending.set(spec.id, this.elapsed)
    }
  }

  private clearTransients(): void {
    this.weapons.clear()
    this.debris.clear()
    this.vfx.clear()
    this.lastEffect = -Infinity
    this.pending.clear()
    this.recent.length = 0
  }

  restore(announce = true, presentation = true): void {
    this.clearTransients()
    for (const state of this.unloaded.values()) {
      state.hp = state.maxHp
      state.destroyed = false
    }
    for (const target of this.targets.values()) {
      if (target.hp > 0) this.attach(target)
      this.setHealth(target, target.spec.maxHp)
      if (presentation) {
        const [x, y, z] = target.spec.position
        this.vfx.restore([x, y + target.spec.size[1] * .43, z])
      }
    }
    if (presentation) {
      playCue(this.ctx.sound, 'restore')
      this.bus.emit('ui:toast', { text: '校园已复原', level: 'success' })
    }
    if (announce) this.changed()
  }

  removeActor(id: string): void { this.weapons.removeActor(id) }

  cancelPending(): void { this.weapons.clear() }

  update(dt: number): void {
    this.elapsed += dt
    this.vfx.update(dt)
    this.debris.update(dt)
    this.weapons.update(dt)
    for (const { hp, model } of this.targets.values()) if (hp > 0) model.update(this.ctx.camera)
    while (this.recent.length && this.recent[0].time + 1.5 < this.elapsed) this.recent.shift()
    for (const [id, time] of this.pending) if (time + 1.5 < this.elapsed) this.pending.delete(id)
  }

  dispose(): void {
    for (const [id, { model, hp }] of this.targets) {
      if (hp > 0) this.ctx.physics.removeStaticBody(id)
      model.dispose()
    }
    this.targets.clear()
    this.unloaded.clear()
    this.debris.dispose()
    this.weapons.dispose()
    this.vfx.dispose()
    this.pending.clear()
    this.recent.length = 0
    this.seen.clear()
  }
}
