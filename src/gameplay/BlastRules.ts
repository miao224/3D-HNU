import { inSanctuary, sanctuaryId } from '../core/Monuments'
import type { WeaponId } from '../types/gameplay'
import type { DestructibleTargetSpec, Vec3 } from '../types/world'

export const blast = {
  c4: { radius: 6.8, power: 145 },
  'firework-rpg': { radius: 5.6, power: 67 },
  'shock-grenade': { radius: 12, power: 132 },
} satisfies Record<WeaponId, { radius: number; power: number }>

/** The largest visual is the outer ring. Never trust a smaller remote radius. */
export function protectedReason(origin: Vec3, weapon: WeaponId, radius = 0): string | undefined {
  if (origin[0] > 90 && origin[0] < 110) return undefined
  if (!origin.every(Number.isFinite) || !Number.isFinite(radius)) return 'mao'
  const id = sanctuaryId(origin, Math.max(blast[weapon].radius, radius) + .05)
  return id === 'yuelu_mountain' ? 'mountain' : id ? 'mao' : undefined
}
export function protectedBlast(origin: Vec3, weapon: WeaponId, radius = 0): boolean {
  return protectedReason(origin, weapon, radius) !== undefined
}

const maxRadius = Math.max(...Object.values(blast).map(w => w.radius))

/** Include the whole footprint and space for the largest impact at its edge. */
export function allowedTarget({ id, position, size }: DestructibleTargetSpec): boolean {
  if (id === 'hall' || id.startsWith('tower')) return true
  return !inSanctuary(position, maxRadius + .05 + Math.hypot(size[0], size[2]) / 2)
}
