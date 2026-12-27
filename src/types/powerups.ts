import type { Vec3 } from './world'

export const POWER_UP_KINDS = [
  'speed-boost', 'jump-boost', 'medkit', 'shield', 'teleport-charge',
  'decoy-smoke', 'utility-charge', 'pulse-chime', 'web-shooter',
] as const
export type PowerUpKind = typeof POWER_UP_KINDS[number]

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

/** The host owns spatial collection. Replicas use cumulative counters so retries
 * cannot shorten the local teleport timer twice or replay a pickup chime. */
export interface PickupReceipt {
  count: number
  charges: number
  kind: PowerUpKind
}

export interface PowerUpSnapshot {
  seed: number
  elapsed: number
  slots: PowerUpSlotSnapshot[]
  buffs: Record<string, Array<{ kind: PowerUpKind; expiresAt: number; value?: number }>>
  health: Record<string, number>
  receipts?: Record<string, PickupReceipt>
}
