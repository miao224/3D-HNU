import { BoxGeometry, Mesh, MeshBasicMaterial, Object3D, Scene, SphereGeometry } from 'three'
import type { GameModeId, GameplayContext, HideSeekRole, ISoundEngine } from '../types/gameplay'
import type { HideSeekArenaSpec, Vec3 } from '../types/world'
import { canMarkSurfaceAt } from './BlastRules'
import { isInsideArena } from './ArenaBoundary'
import type { TeleportCooldown } from './TeleportCooldown'

export type PowerUpKind = 'speed-boost' | 'jump-boost' | 'medkit' | 'shield' |
  'teleport-charge' | 'decoy-smoke' | 'utility-charge' | 'pulse-chime'

export interface ActiveBuff {
  id: string
  label: string
  remainingSec: number
  accent?: string
}

export interface MovementModifiers { speedMultiplier: number; jumpMultiplier: number }
export interface PowerUpSlotSnapshot {
  id: string
  kind: PowerUpKind
  position: Vec3
  active: boolean
  respawnInSec: number
}
export interface PowerUpSnapshot {
  seed: number
  elapsed: number
  slots: PowerUpSlotSnapshot[]
  buffs: Record<string, Array<{ kind: PowerUpKind; expiresAt: number; value?: number }>>
  health: Record<string, number>
}

type Buff = { kind: PowerUpKind; expiresAt: number; value?: number; label: string; accent?: string }
type Slot = PowerUpSlotSnapshot & { mesh?: Mesh; respawnAt: number }

const labels: Record<PowerUpKind, string> = {
  'speed-boost': '疾风汽水', 'jump-boost': '弹簧跑鞋', medkit: '校园急救包', shield: '护盾汽水',
  'teleport-charge': '传送充能器', 'decoy-smoke': '彩烟掩护弹',
  'utility-charge': '战术充能', 'pulse-chime': '风铃轻响',
}
const demolitionPool: PowerUpKind[] = ['speed-boost', 'jump-boost', 'medkit', 'shield', 'teleport-charge']
const hideSeekPool: PowerUpKind[] = ['speed-boost', 'jump-boost', 'decoy-smoke', 'utility-charge', 'pulse-chime']
const slots: Vec3[] = [
  [72, 1.2, 26], [108, 1.2, 16], [142, 1.2, 18], [167, 1.2, -24],
  [198, 1.2, 55], [238, 1.2, -52], [278, 1.2, 28], [322, 1.2, -76],
  [-82, 1.2, -18], [-114, 1.2, 28], [56, 1.2, 126], [128, 1.2, 126],
]
const valid = (p: Vec3): boolean => p.every(Number.isFinite)
const random = (seed: number): () => number => {
  let state = (seed >>> 0) || 0x6d2b79f5
  return () => { state = Math.imul(state ^ state >>> 15, state | 1); state ^= state + Math.imul(state ^ state >>> 7, state | 61); return ((state ^ state >>> 14) >>> 0) / 4294967296 }
}

/** Deterministic, pooled short-duration power-ups shared by both modes. */
export class PowerUps {
  private readonly scene: Scene
  private readonly context?: GameplayContext
  private readonly root: Object3D
  private readonly geometry = new SphereGeometry(.34, 12, 8)
  private readonly crateGeometry = new BoxGeometry(.48, .48, .48)
  private readonly material = new MeshBasicMaterial({ color: 0x6de8ff, transparent: true, opacity: .86, toneMapped: false })
  private readonly crateMaterial = new MeshBasicMaterial({ color: 0xffd96a, transparent: true, opacity: .9, toneMapped: false })
  private readonly pickupSlots: Slot[] = []
  private readonly buffs = new Map<string, Buff[]>()
  private readonly health = new Map<string, number>()
  private readonly cooldowns = new Map<string, TeleportCooldown>()
  private elapsed = 0
  private seed = 1
  private mode: GameModeId = 'demolition'
  private arena?: HideSeekArenaSpec
  private disposed = false

  constructor(contextOrScene: GameplayContext | Scene, mode: GameModeId = 'demolition', arena?: HideSeekArenaSpec) {
    this.context = 'scene' in contextOrScene ? contextOrScene : undefined
    this.scene = this.context?.scene ?? contextOrScene as Scene
    this.mode = mode
    this.arena = arena
    this.root = this.scene.getObjectByName('gameplay-powerups') ?? new Object3D()
    this.root.name = 'gameplay-powerups'
    if (!this.root.parent) this.scene.add(this.root)
  }

  get activePickups(): readonly PowerUpSlotSnapshot[] { return this.pickupSlots }
  get activeCount(): number { return this.pickupSlots.filter(slot => slot.active).length }

  setMode(mode: GameModeId, arena?: HideSeekArenaSpec): void {
    this.mode = mode
    this.arena = arena
    this.spawn(this.seed)
  }

  private allowedPosition(position: Vec3): boolean {
    if (!valid(position) || !canMarkSurfaceAt(position)) return false
    if (this.mode === 'hide-and-seek' && !isInsideArena(position, this.arena, 6)) return false
    return true
  }

  spawn(seed = this.seed): PowerUpSlotSnapshot[] {
    this.seed = seed >>> 0
    for (const slot of this.pickupSlots) slot.mesh?.removeFromParent()
    this.pickupSlots.length = 0
    const next = random(this.seed)
    const pool = this.mode === 'hide-and-seek' ? hideSeekPool : demolitionPool
    slots.forEach((position, index) => {
      if (!this.allowedPosition(position)) return
      const kind = pool[Math.floor(next() * pool.length)]
      const id = `powerup-${this.seed.toString(36)}-${index.toString(36)}`
      const mesh = new Mesh(kind === 'medkit' || kind === 'shield' ? this.crateGeometry : this.geometry,
        kind === 'medkit' || kind === 'shield' ? this.crateMaterial : this.material)
      mesh.name = `powerup-${kind}`
      mesh.position.set(...position)
      this.root.add(mesh)
      this.pickupSlots.push({ id, kind, position: [...position], active: true, respawnInSec: 0, mesh, respawnAt: 0 })
    })
    return this.pickupSlots
  }

  update(dt: number): void {
    if (this.disposed || !Number.isFinite(dt) || dt < 0) return
    this.elapsed += dt
    for (const slot of this.pickupSlots) {
      if (slot.mesh) {
        slot.mesh.position.y = slot.position[1] + Math.sin(this.elapsed * 2.2 + slot.position[0]) * .08
        slot.mesh.rotation.y += dt * .8
      }
      if (!slot.active && this.elapsed >= slot.respawnAt) {
        slot.active = true
        slot.respawnInSec = 0
        if (slot.mesh) slot.mesh.visible = true
      } else if (!slot.active) slot.respawnInSec = Math.max(0, slot.respawnAt - this.elapsed)
    }
    for (const [peer, entries] of this.buffs) {
      const remaining = entries.filter(buff => buff.expiresAt > this.elapsed)
      if (remaining.length) this.buffs.set(peer, remaining)
      else this.buffs.delete(peer)
    }
  }

  registerTeleportCooldown(peerId: string, cooldown: TeleportCooldown): void { this.cooldowns.set(peerId, cooldown) }
  reduceCooldown(peerId: string, seconds = 8): number {
    const cooldown = this.cooldowns.get(peerId)
    if (!cooldown) return 0
    cooldown.reduceCooldown(seconds)
    return cooldown.remainingSec()
  }

  private addBuff(peerId: string, kind: PowerUpKind, seconds: number, value?: number, accent?: string): void {
    const entries = this.buffs.get(peerId) ?? []
    entries.push({ kind, expiresAt: this.elapsed + seconds, value, label: labels[kind], accent })
    this.buffs.set(peerId, entries)
  }

  collect(peerId: string, pickupId: string, role: HideSeekRole = 'seeker'): PowerUpKind | undefined {
    const slot = this.pickupSlots.find(item => item.id === pickupId)
    if (!slot?.active) return undefined
    slot.active = false
    slot.respawnAt = this.elapsed + 35 + ((slot.id.length * 13) % 11)
    slot.respawnInSec = slot.respawnAt - this.elapsed
    if (slot.mesh) slot.mesh.visible = false
    const kind = slot.kind
    if (kind === 'speed-boost') this.addBuff(peerId, kind, this.mode === 'hide-and-seek' ? 7 : 8, this.mode === 'hide-and-seek' ? 1.25 : 1.3, '#64e8ff')
    if (kind === 'jump-boost') this.addBuff(peerId, kind, this.mode === 'hide-and-seek' ? 8 : 10, this.mode === 'hide-and-seek' ? 1.4 : 1.45, '#ffcc6a')
    if (kind === 'shield') this.addBuff(peerId, kind, 12, 25, '#8cc8ff')
    if (kind === 'medkit') this.health.set(peerId, Math.min(100, (this.health.get(peerId) ?? 100) + 30))
    if (kind === 'teleport-charge' || (kind === 'utility-charge' && role === 'seeker')) {
      this.reduceCooldown(peerId, 8)
      if (kind === 'utility-charge') this.addBuff(peerId, kind, 8, .82, '#ff9bd7')
    }
    if (kind === 'decoy-smoke') this.addBuff(peerId, kind, 4.5, 5, '#ef9bff')
    if (kind === 'utility-charge' && role === 'hider') this.addBuff(peerId, kind, 15, 1.5, '#ffd76c')
    if (kind === 'pulse-chime') this.addBuff(peerId, kind, 4.5, role === 'hider' ? 25 : 1, '#fff2a2')
    const sound = this.context?.sound as (ISoundEngine & { playPickupChime?: (kind: PowerUpKind) => void }) | undefined
    sound?.playPickupChime?.(kind)
    return kind
  }

  tryPickup(peerId: string, position: Vec3, role: HideSeekRole = 'seeker'): PowerUpKind | undefined {
    const slot = this.pickupSlots.find(item => item.active && Math.hypot(item.position[0] - position[0], item.position[1] - position[1], item.position[2] - position[2]) <= 2.5)
    return slot ? this.collect(peerId, slot.id, role) : undefined
  }

  getActiveBuffs(peerId: string): ActiveBuff[] {
    return (this.buffs.get(peerId) ?? []).filter(buff => buff.expiresAt > this.elapsed).map(buff => ({
      id: buff.kind, label: buff.label, remainingSec: Math.max(0, buff.expiresAt - this.elapsed), accent: buff.accent,
    }))
  }

  getMovementModifiers(peerId: string): MovementModifiers {
    const entries = this.buffs.get(peerId) ?? []
    return {
      speedMultiplier: Math.min(1.3, entries.some(buff => buff.kind === 'speed-boost' && buff.expiresAt > this.elapsed) ? (this.mode === 'hide-and-seek' ? 1.25 : 1.3) : 1),
      jumpMultiplier: Math.min(1.45, entries.some(buff => buff.kind === 'jump-boost' && buff.expiresAt > this.elapsed) ? (this.mode === 'hide-and-seek' ? 1.4 : 1.45) : 1),
    }
  }

  absorbDamage(peerId: string, damage: number): number {
    if (!Number.isFinite(damage) || damage <= 0) return 0
    const shield = (this.buffs.get(peerId) ?? []).find(buff => buff.kind === 'shield' && buff.expiresAt > this.elapsed)
    if (!shield) return damage
    const absorbed = Math.min(damage, Math.max(0, shield.value ?? 25))
    shield.value = Math.max(0, (shield.value ?? 25) - absorbed)
    if (!shield.value) this.buffs.set(peerId, (this.buffs.get(peerId) ?? []).filter(buff => buff !== shield))
    return damage - absorbed
  }

  getHealth(peerId: string): number { return Math.min(100, Math.max(0, this.health.get(peerId) ?? 100)) }
  setHealth(peerId: string, hp: number): void {
    if (Number.isFinite(hp)) this.health.set(peerId, Math.min(100, Math.max(0, hp)))
  }
  getShotgunCooldownMultiplier(peerId: string): number {
    return (this.buffs.get(peerId) ?? []).some(buff => buff.kind === 'utility-charge' && buff.value === .82 && buff.expiresAt > this.elapsed) ? .82 : 1
  }

  getSnapshot(): PowerUpSnapshot {
    return {
      seed: this.seed, elapsed: this.elapsed,
      slots: this.pickupSlots.map(slot => ({ id: slot.id, kind: slot.kind, position: [...slot.position], active: slot.active, respawnInSec: slot.active ? 0 : Math.max(0, slot.respawnAt - this.elapsed) })),
      buffs: Object.fromEntries([...this.buffs].map(([peer, values]) => [peer, values.map(value => ({ kind: value.kind, expiresAt: value.expiresAt, value: value.value }))])),
      health: Object.fromEntries(this.health),
    }
  }

  applySnapshot(snapshot: PowerUpSnapshot): void {
    if (!snapshot || !Array.isArray(snapshot.slots)) return
    this.seed = snapshot.seed >>> 0
    this.elapsed = Number.isFinite(snapshot.elapsed) ? Math.max(0, snapshot.elapsed) : this.elapsed
    if (!this.pickupSlots.length) this.spawn(this.seed)
    const byId = new Map(this.pickupSlots.map(slot => [slot.id, slot]))
    for (const value of snapshot.slots) {
      const slot = byId.get(value.id)
      if (!slot || !valid(value.position)) continue
      slot.active = !!value.active
      slot.respawnAt = this.elapsed + Math.max(0, value.respawnInSec)
      slot.respawnInSec = Math.max(0, value.respawnInSec)
      if (slot.mesh) slot.mesh.visible = slot.active
    }
    this.buffs.clear()
    for (const [peer, values] of Object.entries(snapshot.buffs ?? {})) {
      const entries: Buff[] = []
      for (const value of values ?? []) {
        if (!value || !Number.isFinite(value.expiresAt) || value.expiresAt <= this.elapsed) continue
        entries.push({ kind: value.kind, expiresAt: value.expiresAt, value: value.value, label: labels[value.kind] })
      }
      if (entries.length) this.buffs.set(peer, entries)
    }
    this.health.clear()
    for (const [peer, value] of Object.entries(snapshot.health ?? {})) {
      if (Number.isFinite(value)) this.health.set(peer, Math.min(100, Math.max(0, value)))
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const slot of this.pickupSlots) slot.mesh?.removeFromParent()
    this.pickupSlots.length = 0
    this.root.removeFromParent()
    this.geometry.dispose(); this.crateGeometry.dispose(); this.material.dispose(); this.crateMaterial.dispose()
    this.buffs.clear(); this.health.clear(); this.cooldowns.clear()
  }
}

