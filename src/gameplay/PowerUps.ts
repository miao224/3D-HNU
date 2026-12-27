import type { Scene } from 'three'
import type { GameModeId, GameplayContext, HideSeekRole } from '../types/gameplay'
import type {
  ActiveBuff, MovementModifiers, PickupReceipt, PowerUpKind, PowerUpSlotSnapshot, PowerUpSnapshot,
} from '../types/powerups'
import type { HideSeekArenaSpec, Vec3 } from '../types/world'
import { canMarkSurfaceAt } from './BlastRules'
import { isInsideArena } from './ArenaBoundary'
import type { TeleportCooldown } from './TeleportCooldown'
import { PickupDisplay, PICKUP_LABELS } from './PickupDisplay'
import { layoutRandom } from './PropLayout'

export type { ActiveBuff, MovementModifiers, PowerUpKind, PowerUpSlotSnapshot, PowerUpSnapshot }

type Buff = { kind: PowerUpKind; expiresAt: number; value?: number; label: string; accent?: string }
type Slot = PowerUpSlotSnapshot & { respawnAt: number; collectedAt: number }
const recharge = (id: string, kind: PowerUpKind) => kind === 'web-shooter' ? 20 : 35 + ((id.length * 13) % 11)

// Buff chips supply their own icons. Keep exactly the same Chinese names.
const labels = Object.fromEntries(Object.entries(PICKUP_LABELS).map(([kind, text]) => [kind, text.slice(text.indexOf(' ') + 1)]))
const demolitionPool: PowerUpKind[] = ['speed-boost', 'jump-boost', 'medkit', 'shield', 'teleport-charge']
const hideSeekPool: PowerUpKind[] = ['speed-boost', 'jump-boost', 'decoy-smoke', 'utility-charge', 'pulse-chime']
// Surveyed gem centres, 89 cm above verified capsule landings. Deal a
// complete shuffled set per district so smaller arenas still get every kind.
export const PICKUP_SITES: Vec3[][] = [
  [[76, .572, 26], [108, -1.093, 16], [142, -1.694, 18], [167, -2.636, -24], [198, -1.851, 55],
    [56, .614, 126], [128, -.88, 126], [62, .794, 4], [102, .343, 108], [126, -.571, 111],
    [150, -1.204, 60], [190, -2.208, 114], [170, -2.057, 153], [183, -2.209, 12],
    [70, .715, 62], [110, -.434, 32], [63, .737, -37], [126, -.847, 33], [130, -2.771, -12]],
  [[-82, 3.416, -18], [-114, 3.6, 28], [-110, 3.574, -35], [-53, 3.367, -42],
    [-134, 3.509, -110], [-106, 3.743, -124]],
  [[238, -2.628, -52], [278, -2.999, 28], [322, -3.299, -76], [348, -4.414, 45],
    [350, -3.702, -78], [435, -6.147, 75], [673, -11.373, 8], [290, -4.155, 148],
    [280, -4.389, 227], [227, -3.895, 350], [152, -2.425, 285], [18, .202, 236],
    [543, -7.982, 58], [912, -10.696, 67], [315, -3.595, -21], [189, -.508, -221]],
]
const valid = (p: Vec3): boolean => p.every(Number.isFinite)
function shuffled<T>(items: T[], next: () => number) {
  const result = items.slice()
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    const swap = result[i]
    result[i] = result[j]
    result[j] = swap
  }
  return result
}

/** Deterministic, pooled short-duration power-ups shared by both modes. */
export class PowerUps {
  private readonly context?: GameplayContext
  private readonly display?: PickupDisplay
  private readonly receipts = new Map<string, PickupReceipt>()
  private readonly pickupSlots: Slot[] = []
  private readonly buffs = new Map<string, Buff[]>()
  private readonly health = new Map<string, number>()
  private readonly cooldowns = new Map<string, TeleportCooldown>()
  private elapsed = 0
  private seed = 1
  private mode: GameModeId = 'demolition'
  private arena?: HideSeekArenaSpec
  private disposed = false

  /** Use 'chests' to retain buff timers and receipts without allocating ground pads.
   * The independent playground jetpack pad stays under Gear's control. */
  constructor(contextOrScene: GameplayContext | Scene, mode: GameModeId = 'demolition', arena?: HideSeekArenaSpec,
    source: 'pads' | 'chests' = 'pads') {
    this.context = 'scene' in contextOrScene ? contextOrScene : undefined
    if (source === 'pads') this.display = new PickupDisplay(this.context?.scene ?? contextOrScene as Scene)
    this.mode = mode
    this.arena = arena
  }

  get activePickups(): readonly PowerUpSlotSnapshot[] { return this.pickupSlots }
  get activeCount(): number { return this.pickupSlots.filter(slot => slot.active).length }

  setMode(mode: GameModeId, arena?: HideSeekArenaSpec, seed = this.seed): void {
    this.mode = mode
    this.arena = arena
    this.spawn(seed)
  }

  private allowedPosition(position: Vec3): boolean {
    if (!valid(position) || !canMarkSurfaceAt(position)) return false
    if (this.mode === 'hide-and-seek' && !isInsideArena(position, this.arena, 6)) return false
    return true
  }

  spawn(seed = this.seed): PowerUpSlotSnapshot[] {
    this.seed = seed >>> 0
    this.elapsed = 0
    this.buffs.clear()
    this.health.clear()
    this.receipts.clear()
    this.pickupSlots.length = 0
    if (!this.display) return []
    const next = layoutRandom(this.seed)
    const pool = this.mode === 'hide-and-seek' ? hideSeekPool : demolitionPool
    for (const district of PICKUP_SITES) {
      const available = shuffled(district.filter(site => this.allowedPosition(site)), next)
      const count = available.length < 10 ? Math.min(5, available.length) : 10
      let deck: PowerUpKind[] = []
      // Deal a launcher every third site. The remaining slots keep the
      // shuffled district deck, including both small and large arenas.
      for (const [index, position] of available.slice(0, count).entries()) {
        if (!deck.length) deck = shuffled(pool, next)
        const kind = index % 3 === 1 ? 'web-shooter' : deck.pop()!
        const id = `powerup-${this.seed.toString(36)}-${this.pickupSlots.length.toString(36)}`
        this.pickupSlots.push({ id, kind, position: [...position], active: true, respawnInSec: 0, respawnAt: 0, collectedAt: 0 })
      }
    }
    this.draw()
    return this.pickupSlots
  }

  private draw() { this.display?.draw(this.pickupSlots, this.elapsed, this.context?.camera.position) }

  update(dt: number): boolean {
    if (this.disposed || !Number.isFinite(dt) || dt < 0) return false
    let changed = false
    this.elapsed += dt
    for (const slot of this.pickupSlots) {
      if (!slot.active && this.elapsed >= slot.respawnAt) {
        slot.active = true
        slot.respawnInSec = 0
        changed = true
      } else if (!slot.active) slot.respawnInSec = Math.max(0, slot.respawnAt - this.elapsed)
    }
    for (const [peer, entries] of this.buffs) {
      const remaining = entries.filter(buff => buff.expiresAt > this.elapsed)
      if (remaining.length !== entries.length) changed = true
      if (remaining.length) this.buffs.set(peer, remaining)
      else this.buffs.delete(peer)
    }
    this.draw()
    return changed
  }

  removePeer(peerId: string) {
    this.buffs.delete(peerId)
    this.receipts.delete(peerId)
    this.health.delete(peerId)
    this.cooldowns.delete(peerId)
  }

  registerTeleportCooldown(peerId: string, cooldown: TeleportCooldown): void { this.cooldowns.set(peerId, cooldown) }
  reduceCooldown(peerId: string, seconds = 8): number {
    const cooldown = this.cooldowns.get(peerId)
    if (!cooldown) return 0
    cooldown.reduceCooldown(seconds)
    return cooldown.remainingSec()
  }

  private addBuff(peerId: string, kind: PowerUpKind, seconds: number, value?: number, accent?: string): void {
    const entries = (this.buffs.get(peerId) ?? []).filter(buff => buff.kind !== kind)
    entries.push({ kind, expiresAt: this.elapsed + seconds, value, label: labels[kind], accent })
    this.buffs.set(peerId, entries)
  }

  collect(peerId: string, pickupId: string, role: HideSeekRole = 'seeker'): PowerUpKind | undefined {
    const slot = this.pickupSlots.find(item => item.id === pickupId)
    if (!slot?.active) return undefined
    slot.active = false
    slot.collectedAt = this.elapsed
    slot.respawnAt = this.elapsed + recharge(slot.id, slot.kind)
    slot.respawnInSec = slot.respawnAt - this.elapsed
    this.draw()
    return this.grant(peerId, slot.kind, role)
  }

  grant(peerId: string, kind: PowerUpKind, role: HideSeekRole = 'seeker'): PowerUpKind {
    if (kind === 'speed-boost') this.addBuff(peerId, kind, this.mode === 'hide-and-seek' ? 7 : 8, this.mode === 'hide-and-seek' ? 1.25 : 1.3, '#64e8ff')
    if (kind === 'jump-boost') this.addBuff(peerId, kind, this.mode === 'hide-and-seek' ? 8 : 10, this.mode === 'hide-and-seek' ? 1.4 : 1.45, '#ffcc6a')
    if (kind === 'shield') this.addBuff(peerId, kind, 12, 25, '#8cc8ff')
    if (kind === 'medkit') this.health.set(peerId, Math.min(100, (this.health.get(peerId) ?? 100) + 30))
    const charge = kind === 'teleport-charge' || (kind === 'utility-charge' && role === 'seeker')
    if (charge) {
      this.reduceCooldown(peerId, 8)
      if (kind === 'utility-charge') this.addBuff(peerId, kind, 8, .82, '#ff9bd7')
    }
    if (kind === 'decoy-smoke') this.addBuff(peerId, kind, 4.5, 5, '#ef9bff')
    if (kind === 'utility-charge' && role === 'hider') this.addBuff(peerId, kind, 15, 1.5, '#ffd76c')
    if (kind === 'pulse-chime') this.addBuff(peerId, kind, 4.5, role === 'hider' ? 25 : 1, '#fff2a2')
    const previous = this.receipts.get(peerId)
    this.receipts.set(peerId, {
      kind, count: (previous?.count ?? 0) + 1, charges: (previous?.charges ?? 0) + Number(charge),
    })
    if (this.display && this.context?.network.getSession().localId === peerId) this.context.sound.playPickupChime?.(kind)
    return kind
  }

  tryPickup(peerId: string, position: Vec3, role: HideSeekRole = 'seeker'): PowerUpKind | undefined {
    const [x, y, z] = position
    const slot = this.pickupSlots.find(item => item.active && Math.hypot(
      item.position[0] - x, item.position[1] - y - .89, item.position[2] - z,
    ) <= 1.65)
    if (slot && this.context) {
      const delta: Vec3 = [slot.position[0] - x, slot.position[1] - y - .89, slot.position[2] - z]
      const length = Math.hypot(...delta)
      if (length > .1 && this.context.physics.raycast([x, y + .89, z], delta.map(n => n / length) as Vec3, length)) return
    }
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

  remaining(peerId: string, kind: PowerUpKind): number {
    const buff = this.buffs.get(peerId)?.find(entry => entry.kind === kind)
    return buff ? Math.max(0, buff.expiresAt - this.elapsed) : 0
  }

  getSnapshot(): PowerUpSnapshot {
    return {
      seed: this.seed, elapsed: this.elapsed,
      slots: this.pickupSlots.map(slot => ({ id: slot.id, kind: slot.kind, position: [...slot.position], active: slot.active, respawnInSec: slot.active ? 0 : Math.max(0, slot.respawnAt - this.elapsed) })),
      buffs: Object.fromEntries([...this.buffs].map(([peer, values]) => [peer, values.map(value => ({ kind: value.kind, expiresAt: value.expiresAt, value: value.value }))])),
      health: Object.fromEntries(this.health),
      receipts: Object.fromEntries([...this.receipts].map(([id, receipt]) => [id, { ...receipt }])),
    }
  }

  applySnapshot(snapshot: PowerUpSnapshot): void {
    if (!snapshot || !Array.isArray(snapshot.slots)) return
    if ((this.display && !this.pickupSlots.length) || this.seed !== snapshot.seed) this.spawn(snapshot.seed)
    this.elapsed = Number.isFinite(snapshot.elapsed) ? Math.max(0, snapshot.elapsed) : this.elapsed
    const byId = new Map(this.pickupSlots.map(slot => [slot.id, slot]))
    for (const value of snapshot.slots) {
      const slot = byId.get(value.id)
      if (!slot || !valid(value.position)) continue
      slot.active = !!value.active
      slot.respawnAt = this.elapsed + Math.max(0, value.respawnInSec)
      slot.collectedAt = slot.respawnAt - recharge(slot.id, slot.kind)
      slot.respawnInSec = Math.max(0, value.respawnInSec)
    }
    this.draw()
    for (const [peer, receipt] of Object.entries(snapshot.receipts ?? {})) {
      const last = this.receipts.get(peer)
      if (receipt.count <= (last?.count ?? 0)) continue
      const charges = receipt.charges - (last?.charges ?? 0)
      if (charges > 0) this.reduceCooldown(peer, charges * 8)
      if (this.display && this.context?.network.getSession().localId === peer) this.context.sound.playPickupChime?.(receipt.kind)
      this.receipts.set(peer, { ...receipt })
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
    this.pickupSlots.length = 0
    this.display?.dispose()
    this.receipts.clear()
    this.buffs.clear(); this.health.clear(); this.cooldowns.clear()
  }
}

