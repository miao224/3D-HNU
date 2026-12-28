import type { Mesh } from 'three'
import type { AvatarPoseState } from '../types/avatar'
import type { RoomStateSnapshot } from '../types/network'
import type { IEventBus, Unsubscribe } from '../types/events'
import type {
  BuildingDamageState, DemolitionEvent, GameplayAction, GameplayContext, WeaponId,
} from '../types/gameplay'
import type { DestructibleTargetSpec, Vec3 } from '../types/world'
import { playCue } from '../audio/cues'
import { blast, BlastRules, protectionNotice } from './BlastRules'
import { DemolitionPvp } from './DemolitionPvp'
import { DestructibleTrees } from './DestructibleTrees'
import { TrajectoryPreview } from './TrajectoryPreview'
import { cameraRay } from './Scanner'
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
  private readonly rules: BlastRules
  private readonly offCollider: Unsubscribe
  private readonly trees: DestructibleTrees
  private readonly preview: TrajectoryPreview
  readonly pvp: DemolitionPvp
  private readonly chain: { origin: Vec3; actorId: string; at: number }[] = []
  private readonly seen = new Set<string>()
  private readonly pending = new Map<string, number>()
  private readonly recent: { event: DemolitionEvent; time: number }[] = []
  private elapsed = 0
  private lastEffect = -Infinity

  constructor(
    private readonly ctx: GameplayContext,
    private readonly bus: IEventBus,
    private readonly changed: () => void,
    absorbDamage?: (id: string, damage: number) => number,
    private readonly blastMultiplier: (id: string) => number = () => 1,
  ) {
    const raw = ctx.world.getDestructibleSpecs()
    this.rules = new BlastRules(ctx.world.getLandmarks(), raw)
    for (const mesh of ctx.world.getColliderMeshes()) this.rules.protectMesh(mesh)
    // Retain the protection even when streaming unloads its collider.
    const specs = raw.filter(spec => this.rules.allowed(spec))
    this.debris = new DebrisPool(ctx, specs, this.rules)
    this.vfx = new ExplosionVfx(ctx, bus, this.rules)
    this.trees = new DestructibleTrees(ctx, this.rules)
    this.preview = new TrajectoryPreview(ctx, this.rules)
    this.weapons = new Weapons(ctx, bus, (where, weapon, actor) => {
      if (ctx.network.getSession().isHost) this.explode(where, weapon, actor)
    }, this.rules)
    this.pvp = new DemolitionPvp(ctx, bus, changed, this.rules, {
      fire: (actor, aim) => this.weapons.fire({ type: 'fire', weapon: 'shock-grenade', ...aim }, actor),
      targets: () => Array.from(this.targets.values()).filter(t => t.hp > 0).map(t => t.spec.position),
      number: (at, damage) => this.vfx.number(at, damage),
      absorbDamage,
      stopWeapons: () => this.cancelPending(),
    })
    this.offCollider = bus.on('world:collider-added', ({ id, mesh }) => {
      if (!this.rules.protectMesh(mesh, id)) return
      // Refresh queued paths and previously safe geometry when a heritage
      // collider appears while an earlier launch is still in flight.
      this.clearTransients()
      this.trees.pruneProtected()
      for (const [key, target] of this.targets) {
        if (this.rules.allowed(target.spec)) continue
        if (target.hp > 0) this.ctx.physics.removeStaticBody(key)
        target.model.dispose()
        this.targets.delete(key)
      }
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

  get toppledTreeIds(): string[] { return this.trees.toppledIds }
  hydrateTrees(ids: string[]): void { this.trees.hydrate(ids) }

  handleAction(action: GameplayAction, actorId: string): void {
    const session = this.ctx.network.getSession()
    if (action.type === 'tree-topple') {
      if (!session.isHost && session.hostId === actorId && this.pvp.phase !== 'victory') this.trees.applyTopple(action)
      return
    }
    if (action.type === 'brawl-start') {
      if (!session.isHost || actorId !== session.localId || this.pvp.active) return
      this.resetCampus(false)
      this.pvp.start(action.durationSec, action.botsCount)
      return
    }
    if (action.type === 'reset-damage') {
      if (actorId === session.localId) this.restore()
      return
    }
    this.pvp.handleAction(action, actorId)
    if (!this.pvp.canFire(actorId)) return
    if (action.type === 'fire') this.weapons.fire(action, actorId)
    if (action.type === 'detonate') this.weapons.detonate(actorId)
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

  private explode(origin: Vec3, weapon: WeaponId, actorId: string, chainAt?: number): void {
    if (this.pvp.phase === 'victory' || this.rules.impact(origin, weapon)) return
    const timestamp = Date.now()
    const chain = chainAt !== undefined
    const { radius } = blast[weapon]
    const power = chain ? 185 : blast[weapon].power * this.blastMultiplier(actorId)
    const id = (chain ? 'chain-' : '') + timestamp.toString(36) + '-' + (++sequence).toString(36) + '-' + actorId
    const event: DemolitionEvent = { id, timestamp, origin, weapon, actorId, radius, power }
    // Weapons owns the launch cue. ExplosionVfx plays the impact once.
    if (weapon === 'c4') playCue(this.ctx.sound, 'c4-beep', origin)
    this.remember(id)
    let destroyed = 0, totalDamage = 0, stagger = 0
    for (const target of this.targets.values()) {
      if (target.hp <= 0) continue
      const { spec } = target
      const distance = surfaceDistance(spec, origin)
      if (distance >= radius) continue
      const loss = spec.explosiveChain ? target.hp : Math.min(target.hp, Math.max(1, Math.round(power * (1 - (distance / radius) ** 2))))
      this.setHealth(target, target.hp - loss)
      totalDamage += loss
      if (target.hp === 0) {
        destroyed++
        this.debris.spawn(spec.id, event)
        if (spec.explosiveChain && !this.rules.impact(spec.position, 'shock-grenade')) {
          this.chain.push({ actorId, origin: [...spec.position], at: (chainAt ?? this.elapsed) + .22 * ++stagger })
        }
      } else if (spec.kind === 'wall' || spec.kind === 'structure') this.vfx.rubble(event, spec)
    }
    const trees = this.trees.blast(event)
    this.vfx.spawn(event, chain)
    if (totalDamage > 0) this.ctx.sound.play('debris-shatter', origin)
    if (totalDamage > 0) playCue(this.ctx.sound, 'hitmarker', origin)
    this.bus.emit('gameplay:demolition', event)
    this.pvp.blast(event, destroyed, trees, chain)
    if (totalDamage > 0) this.vfx.number(origin, totalDamage, this.pvp.combo)
    if (totalDamage || trees || chain || this.pvp.phase !== 'sandbox') this.changed()
  }

  private remember(id: string): void {
    if (this.seen.size === 256) this.seen.delete(this.seen.values().next().value!)
    this.seen.add(id)
  }

  applyRemoteDemolitionEvent(event: DemolitionEvent): void {
    if (this.ctx.network.getSession().isHost || this.pvp.phase === 'victory' || typeof event.id !== 'string' ||
      this.seen.has(event.id) || !Number.isFinite(event.radius) || event.radius <= 0 ||
      event.radius > blast['shock-grenade'].radius || !Number.isFinite(event.power)) return
    this.remember(event.id)
    const blocked = this.rules.impact(event.origin, event.weapon, event.radius)
    if (blocked) {
      this.bus.emit('ui:toast', { text: protectionNotice(blocked), level: 'info' })
      return
    }
    if (event.radius < blast[event.weapon].radius) return
    this.trees.blast(event)
    this.vfx.spawn(event, event.id.startsWith('chain-'))
    this.pvp.blast(event)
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

  applySnapshot(snapshot: RoomStateSnapshot, initial: boolean): void {
    const match = snapshot.demolitionMatch
    const restart = match?.phase === 'brawl-active' && !this.pvp.active
    if (restart) this.resetCampus(false)
    this.hydrateBuildingDamage(snapshot.demolitionDamage, initial || restart, !match)
    if (snapshot.toppledTreeIds) this.trees.hydrate(snapshot.toppledTreeIds)
    if (match) this.pvp.hydrate(match)
  }

  hydrateBuildingDamage(record: Record<string, BuildingDamageState>, initial = false, legacy = true): void {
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
    const reset = legacy && intact && values.length === this.targets.size &&
      (repaired || this.weapons.busy || this.elapsed - this.lastEffect < 22 || this.debris.meshes.length > 0)
    if (reset) {
      this.resetCampus(!initial)
      return
    }
    if (repaired) this.clearTransients()
    for (const [target, hp] of values) {
      if (target.hp === hp) continue
      this.setHealth(target, hp)
      if (initial) continue
      if (hp > 0) {
        const event = this.recent.slice().reverse().find(({ event }) => surfaceDistance(target.spec, event.origin) < event.radius)?.event
        if (event && (target.spec.kind === 'wall' || target.spec.kind === 'structure')) this.vfx.rubble(event, target.spec)
        continue
      }
      const { spec } = target
      const event = this.recent.slice().reverse().find(({ event }) => surfaceDistance(spec, event.origin) < event.radius)?.event
      if (event) this.debris.spawn(spec.id, event)
      else this.pending.set(spec.id, this.elapsed)
    }
  }

  private clearTransients(): void {
    this.cancelPending()
    this.debris.clear()
    this.vfx.clear()
    this.lastEffect = -Infinity
    this.pending.clear()
    this.recent.length = 0
  }

  restore(): void {
    const session = this.ctx.network.getSession()
    if (!session.isHost || session.status !== 'offline' || session.roomCode || session.peerIds.length) return
    this.resetCampus(true)
    this.changed()
  }

  private resetCampus(presentation: boolean): void {
    this.clearTransients()
    this.trees.restore(presentation)
    this.pvp.resetCampusStats()
    for (const state of this.unloaded.values()) {
      state.hp = state.maxHp
      state.destroyed = false
    }
    for (const target of this.targets.values()) {
      const damaged = target.hp !== target.spec.maxHp
      this.setHealth(target, target.spec.maxHp)
      target.model.restore(presentation && damaged)
      if (presentation && damaged) {
        const [x, y, z] = target.spec.position
        this.vfx.restore([x, y + target.spec.size[1] * .43, z])
      }
    }
    if (presentation) {
      playCue(this.ctx.sound, 'restore')
      this.bus.emit('ui:toast', { text: '校园已复原', level: 'success' })
    }
  }

  removeActor(id: string): void {
    this.weapons.removeActor(id)
    this.pvp.removeActor(id)
  }

  cancelPending(): void {
    this.weapons.clear()
    this.chain.length = 0
    this.preview.hide()
  }

  update(dt: number, localPose?: AvatarPoseState, weapon: WeaponId = 'c4'): void {
    if (localPose) this.pvp.setPose(localPose)
    this.elapsed += dt
    this.vfx.update(dt)
    this.debris.update(dt)
    this.trees.update(dt)
    this.pvp.update(dt)
    while (this.chain.length && this.ctx.network.getSession().isHost) {
      this.chain.sort((a, b) => a.at - b.at)
      if (this.chain[0].at > this.elapsed + 1e-7) break
      const { origin, actorId, at } = this.chain.shift()!
      this.explode(origin, 'shock-grenade', actorId, at)
    }
    this.weapons.update(dt)
    if (localPose) {
      this.pvp.setPose(localPose)
      if (this.pvp.canFire(this.ctx.network.getSession().localId)) this.preview.update(dt, cameraRay(this.ctx, localPose), weapon)
      else this.preview.hide()
    }
    for (const { hp, model } of this.targets.values()) if (hp > 0) model.update(this.ctx.camera, dt)
    while (this.recent.length && this.recent[0].time + 1.5 < this.elapsed) this.recent.shift()
    for (const [id, time] of this.pending) if (time + 1.5 < this.elapsed) this.pending.delete(id)
  }

  dispose(): void {
    this.offCollider()
    for (const [id, { model, hp }] of this.targets) {
      if (hp > 0) this.ctx.physics.removeStaticBody(id)
      model.dispose()
    }
    this.targets.clear()
    this.unloaded.clear()
    this.chain.length = 0
    this.preview.dispose()
    this.trees.dispose()
    this.pvp.dispose()
    this.debris.dispose()
    this.weapons.dispose()
    this.vfx.dispose()
    this.pending.clear()
    this.recent.length = 0
    this.seen.clear()
  }
}
