import type { GameModeId, HideSeekPhase, HideSeekRole } from '../types/gameplay'

/** The small, serialisable policy consumed by the teleport map UI. */
export interface TeleportPolicy {
  allowed: boolean
  cooldownRemainingSec: number
  cooldownTotalSec: number
  reason?: string
}

export type TeleportLifeState = 'alive' | 'downed' | 'ghost'

export interface TeleportCooldownOptions {
  cooldownSec?: number
  /** A deterministic clock makes gameplay tests and replay clients stable. */
  now?: number
}

/** Tracks one player's teleport charge without relying on wall-clock timers. */
export class TeleportCooldown {
  private _cooldownSec: number
  private time: number
  private lastConsumed = -Infinity

  constructor(options: TeleportCooldownOptions | number = {}) {
    if (typeof options === 'number') {
      this._cooldownSec = Number.isFinite(options) && options > 0 ? options : 0
      this.time = 0
    } else {
      this._cooldownSec = Number.isFinite(options.cooldownSec) && (options.cooldownSec ?? 0) > 0
        ? options.cooldownSec! : 0
      this.time = Number.isFinite(options.now) ? options.now! : 0
    }
  }

  get now(): number { return this.time }
  get cooldownSec(): number { return this._cooldownSec }
  setCooldown(seconds: number): void {
    this._cooldownSec = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
    if (!this._cooldownSec) this.reset()
  }

  advance(seconds: number): number {
    if (Number.isFinite(seconds) && seconds > 0) this.time += seconds
    return this.time
  }

  setTime(seconds: number): void {
    if (Number.isFinite(seconds)) this.time = Math.max(0, seconds)
  }

  reset(): void { this.lastConsumed = -Infinity }

  reduceCooldown(seconds: number): number {
    if (!Number.isFinite(seconds) || seconds <= 0 || !Number.isFinite(this.lastConsumed)) return this.remainingSec()
    // Moving the consumption timestamp back makes the elapsed cooldown look
    // older and therefore reduces the remaining charge immediately.
    this.lastConsumed -= seconds
    return this.remainingSec()
  }

  remainingSec(now = this.time): number {
    if (!Number.isFinite(now) || !Number.isFinite(this.lastConsumed)) return 0
    return Math.max(0, this.cooldownSec - (now - this.lastConsumed))
  }

  canConsume(now = this.time): boolean { return this.remainingSec(now) <= 1e-7 }

  consume(now = this.time): boolean {
    if (!this.canConsume(now)) return false
    this.lastConsumed = Number.isFinite(now) ? now : this.time
    this.time = Math.max(this.time, this.lastConsumed)
    return true
  }

  policy(allowed = true, reason?: string, now = this.time): TeleportPolicy {
    const remaining = this.remainingSec(now)
    const result: TeleportPolicy = {
      allowed: !!allowed && remaining <= 1e-7,
      cooldownRemainingSec: remaining,
      cooldownTotalSec: this.cooldownSec,
    }
    if (reason) result.reason = reason
    return result
  }
}

/** Rules shared by ModeManager and map clients. It is intentionally pure. */
export function teleportPolicyFor(
  mode: GameModeId,
  role: HideSeekRole | undefined = undefined,
  phase: HideSeekPhase | undefined = undefined,
  life: TeleportLifeState = 'alive',
  cooldown: TeleportCooldown = new TeleportCooldown(),
): TeleportPolicy {
  if (life === 'ghost') return { allowed: true, cooldownRemainingSec: 0, cooldownTotalSec: 0 }
  if (mode === 'free-roam') return { allowed: true, cooldownRemainingSec: 0, cooldownTotalSec: 0 }
  if (mode === 'demolition') {
    if (life === 'downed') return cooldown.policy(false, '倒地状态无法传送')
    return cooldown.policy(true)
  }
  if (role === 'hider') return { allowed: false, cooldownRemainingSec: 0, cooldownTotalSec: 0, reason: '躲藏者本局无法传送' }
  if (role !== 'seeker' || phase !== 'seeking') {
    return { allowed: false, cooldownRemainingSec: 0, cooldownTotalSec: cooldown.cooldownSec, reason: '搜寻开始后才可传送' }
  }
  return cooldown.policy(true)
}

