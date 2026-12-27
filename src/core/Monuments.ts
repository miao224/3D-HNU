import type { Vec3 } from '../types/world'

/**
 * Fixed world coordinates in metres. Protection is an infinite cylinder so
 * neither a high arc, a ray from a rooftop nor a very long frame bypasses it.
 * See scripts/blender/VERIFICATION.md for the measured GLB bounds.
 */
export const PROTECTED_MONUMENTS = [
  { id: 'dongfanghong_mao_statue', name: '东方红广场毛主席像', x: 0, z: 0, radius: 16 },
  // Yuelu Mountain and its western foothills begin beyond the academy foot.
  { id: 'yuelu_mountain', name: '岳麓山', x: -195, z: 0, radius: 0 },
  { id: 'red_hall', name: '校一办公楼（红楼）', x: 14, z: 64, radius: 14 },
  { id: 'grand_auditorium', name: '湖南大学大礼堂', x: -185, z: -70, radius: 16 },
  { id: 'yuelu_academy', name: '岳麓书院', x: -187, z: -85, radius: 18 },
  { id: 'zibei_pavilion', name: '自卑亭', x: 83, z: -15, radius: 12 },
  { id: 'old_library_heritage', name: '老图书馆遗址与特藏分馆', x: 46, z: -29, radius: 14 },
  { id: 'heritage_early_buildings', name: '湖南大学早期建筑群与红色旧址', x: 31, z: 37, radius: 4 },
] as const

export const MONUMENT_NOTICE = '东方红广场毛主席像为受保护纪念地标，禁止在此区域爆破'

// The visitor viewpoints above can be metres from a building. Both interior
// generation and demolition also guard the full footprint of the GLB meshes.
export type HeritageBounds = readonly [id: string, left: number, right: number, near: number, far: number]
export const HERITAGE_BOUNDS: readonly HeritageBounds[] = [
  ['dongfanghong_mao_statue', -28, 3.2, -19.2, 19.2],
  ['grand_auditorium', -168, -99, -89, -50],
  ['red_hall', -25, 57, 45, 108],
  ['old_library_heritage', -97, -58, -101, -36],
  ['yuelu_academy', -307, -193, -133, -41],
  ['zibei_pavilion', 58, 97, -31, -10],
  ['name_stone', 872, 892, 65, 89],
  ['school_arch', 974, 990, 49, 59],
  ['heritage_early_buildings', 799, 829, 776, 806], // 肖劲光故居
  ['heritage_early_buildings', -107, -36, -271, -225], // 二院
  ['heritage_early_buildings', -25, 34, 274, 309], // 一舍
  ['heritage_early_buildings', 375, 449, -33, -15], // 七舍
]

export function sanctuaryId([x, y, z]: Vec3, reach = 0): string | undefined {
  if (Math.hypot(x, z) <= 16 + reach) return 'dongfanghong_mao_statue'
  // A westward half-plane includes the mountain slopes, forest and high
  // backdrop in every shipped campus chunk. Elevated western mesh also counts.
  if (x <= -195 + reach || (x < -150 && y > 6)) return 'yuelu_mountain'
  for (const m of PROTECTED_MONUMENTS.slice(2)) {
    if (Math.hypot(x - m.x, z - m.z) <= m.radius + reach) return m.id
  }
  return undefined
}
/** Static placement also protects the building footprint, which can extend
 * well beyond the circular exclusion around its public viewpoint. */
export function inSanctuary(point: Vec3, reach = 0): boolean {
  if (sanctuaryId(point, reach)) return true
  const [x, , z] = point
  return HERITAGE_BOUNDS.some(([, x1, x2, z1, z2]) =>
    Math.hypot(Math.max(x1 - x, 0, x - x2), Math.max(z1 - z, 0, z - z2)) <= reach)
}

/** Closest approach of a swept disc, including both ends and tangencies. */
export function crossesSanctuary(from: Vec3, to: Vec3, reach = 0): boolean {
  const dx = to[0] - from[0], dz = to[2] - from[2]
  const lengthSq = dx * dx + dz * dz
  if (sanctuaryId(from, reach) || sanctuaryId(to, reach)) return true
  // Segment crossing the mountain boundary. The mountain is a protected
  // western half-plane, so this cannot be bypassed by a long projectile step.
  if ((from[0] < -195 + reach) !== (to[0] < -195 + reach)) return true
  for (const m of PROTECTED_MONUMENTS) {
    const x = from[0] - m.x, z = from[2] - m.z
    const t = lengthSq ? Math.min(1, Math.max(0, -(x * dx + z * dz) / lengthSq)) : 0
    if (Math.hypot(x + t * dx, z + t * dz) <= m.radius + reach) return true
  }
  return false
}
