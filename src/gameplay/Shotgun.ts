import { Vector3 } from 'three'
import type { Vec3 } from '../types/world'
import { canFireShotgun, canMarkSurfaceAt } from './BlastRules'

export const SHOTGUN_PELLET_COUNT = 9
export const SHOTGUN_RANGE = 42
export const SHOTGUN_COOLDOWN_SEC = .78
export const SHOTGUN_INNER_HALF_ANGLE_DEG = 4.5
export const SHOTGUN_OUTER_HALF_ANGLE_DEG = 5.5

export interface ShotgunPellet {
  index: number
  origin: Vec3
  direction: Vec3
  range: number
}

export interface ShotgunShot {
  pellets: ShotgunPellet[]
  fired: boolean
  cooldownRemainingSec: number
}

export interface ShotgunFireOptions {
  seed?: number
  now?: number
  /** Set false for a local preview without consuming the pump-action charge. */
  consume?: boolean
}

export interface ShotgunOptions {
  cooldownSec?: number
  seed?: number
}

const DEG = Math.PI / 180
const finite = (v: Vec3): boolean => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)

// A tiny deterministic PRNG keeps remote clients on the same pellet pattern.
function random(seed: number): () => number {
  let state = (seed >>> 0) || 0x9e3779b9
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 0x100000000
  }
}

function basis(forward: Vector3): [Vector3, Vector3] {
  const up = Math.abs(forward.y) > .9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)
  const tangent = new Vector3().crossVectors(up, forward).normalize()
  const bitangent = new Vector3().crossVectors(forward, tangent).normalize()
  return [tangent, bitangent]
}

/** Return a centre pellet plus two deterministic four-pellet cone rings. */
export function pelletDirections(direction: Vec3, seed = 0): Vec3[] {
  const forward = new Vector3(...(finite(direction) ? direction : [0, 0, -1])).normalize()
  const [tangent, bitangent] = basis(forward)
  const next = random(seed)
  const directions = [forward.clone()]
  // A small seeded rotation removes a visible fixed cross without changing
  // the guaranteed inner/outer cone bounds.
  const phase = next() * Math.PI * 2
  for (let ring = 0; ring < 2; ring++) {
    const angle = (ring ? SHOTGUN_OUTER_HALF_ANGLE_DEG : SHOTGUN_INNER_HALF_ANGLE_DEG) * DEG
    for (let i = 0; i < 4; i++) {
      const theta = phase + i * Math.PI / 2
      directions.push(forward.clone().multiplyScalar(Math.cos(angle))
        .addScaledVector(tangent, Math.cos(theta) * Math.sin(angle))
        .addScaledVector(bitangent, Math.sin(theta) * Math.sin(angle)).normalize())
    }
  }
  return directions.map(v => v.toArray())
}

export function pelletSpread(origin: Vec3, direction: Vec3, seed = 0, range = SHOTGUN_RANGE): ShotgunPellet[] {
  const start = finite(origin) ? origin : [0, 0, 0]
  return pelletDirections(direction, seed).map((dir, index) => ({
    index,
    origin: [...start] as Vec3,
    direction: dir,
    range,
  }))
}

/** Seeker shotgun. Firing is always permitted in protected zones. */
export class Shotgun {
  readonly pelletCount = SHOTGUN_PELLET_COUNT
  readonly range = SHOTGUN_RANGE
  readonly cooldownSec: number
  private lastFired = -Infinity
  private time = 0
  private sequence = 0

  constructor(options: ShotgunOptions | number = {}) {
    this.cooldownSec = typeof options === 'number'
      ? (Number.isFinite(options) && options >= 0 ? options : SHOTGUN_COOLDOWN_SEC)
      : (Number.isFinite(options.cooldownSec) && (options.cooldownSec ?? 0) >= 0
        ? options.cooldownSec! : SHOTGUN_COOLDOWN_SEC)
    if (typeof options !== 'number' && options.seed !== undefined) this.sequence = options.seed >>> 0
  }

  get now(): number { return this.time }
  advance(seconds: number): void { if (Number.isFinite(seconds) && seconds > 0) this.time += seconds }
  reset(): void { this.lastFired = -Infinity; this.sequence = 0 }
  remainingSec(now = this.time): number { return Math.max(0, this.cooldownSec - (now - this.lastFired)) }
  canFire(now = this.time): boolean { return this.remainingSec(now) <= 1e-7 }

  fire(origin: Vec3, direction: Vec3, options: ShotgunFireOptions | number = {}): ShotgunShot {
    if (typeof options === 'number') options = { seed: options }
    const now = Number.isFinite(options.now) ? options.now! : this.time
    if (!canFireShotgun(origin, direction) || !this.canFire(now)) {
      return { pellets: [], fired: false, cooldownRemainingSec: this.remainingSec(now) }
    }
    if (options.consume !== false) {
      this.lastFired = now
      this.time = Math.max(this.time, now)
    }
    const pellets = pelletSpread(origin, direction, options.seed ?? this.sequence++, this.range)
    return { pellets, fired: true, cooldownRemainingSec: this.remainingSec(now) }
  }

  getPelletDirections(direction: Vec3, seed = 0): Vec3[] { return pelletDirections(direction, seed) }
  getPellets(origin: Vec3, direction: Vec3, seed = 0): ShotgunPellet[] {
    return pelletSpread(origin, direction, seed, this.range)
  }

  /** Protected structures may be crossed by a pellet, but never marked. */
  canMarkSurfaceAt(point: Vec3): boolean { return canMarkSurfaceAt(point) }
}

