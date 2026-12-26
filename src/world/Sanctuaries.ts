import { inSanctuary, PROTECTED_MONUMENTS } from '../core/Monuments'
import type { InteriorZoneSpec, Vec3 } from '../types/world'

// Some DigitalHNU landmarks include an entire forecourt in their batch. The
// spawn, the listed sanctuary and the actual building can be many metres apart.
const heritageNames = /(?:H_(?:red|hall|oldlib)_|B_(?:Monument|RedHall|Hall|OldLibrary|Zibei|Academy|Museum|SecondGate|NameStone|RiversideArch|Walls)|heritage|memorial|maostatue|aiwanting|yuelu(?:mountain|academy)|xiaojinguang|1539176873|337142421|337142437|337142447|599503831|书院|大成|赫曦|校碑|牌坊|毛|石雕|爱晚亭|岳麓山|校一|红楼|大礼堂|老图书馆|特藏|自卑亭|旧址|遗址|胜利斋|二院|工程馆|[一七]舍|老九舍|[肖萧]劲光|故居)/i

export function isHeritageName(name: string): boolean {
  return heritageNames.test(name.replace(/[ .-]/g, ''))
}

// Conservative XZ envelopes from the source objects, including the monuments
// missing from the gameplay cylinder table. Keep them even on partial loads.
const heritageSites = [
  [-28, -19.2, 3.2, 19.2], // statue, screen wall and flag rows
  [-25, 45, 56.5, 107.3], // 校一办公楼
  [-168, -89, -99, -50], // auditorium
  [-97, -101, -58, -36], // 特藏分馆
  [58, -30.1, 96.4, -10], // 自卑亭 and garden walls
  [872, 65, 892, 89], [974, 49, 990, 59], // name stone and arch
  [799, 776, 829, 806], // 肖劲光故居
  [-107, -271, -36, -225], [-25, 274, 34, 309], [375, -33, 449, -15], // 二院、一舍、七舍
]

function distance(value: number, min: number, max: number): number {
  return Math.max(min - value, 0, value - max)
}

/** Test the complete closed footprint, including tangencies and the highest story. */
export function protectedBounds({ min, max }: InteriorZoneSpec['bounds']): boolean {
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) return true
  if (inSanctuary([min[0], max[1], min[2]])) return true
  return PROTECTED_MONUMENTS.some(({ x, z, radius }) =>
    Math.hypot(distance(x, min[0], max[0]), distance(z, min[2], max[2])) <= radius) ||
    heritageSites.some(([x1, z1, x2, z2]) => min[0] <= x2 && max[0] >= x1 && min[2] <= z2 && max[2] >= z1)
}

// Largest blast is the 12 m shock grenade. Allow for the outer ring and
// registration error as well as a hit anywhere on the target or tree crown.
export const BLAST_CLEARANCE = 12.1

export function clearForDemolition(position: Vec3, radius: number): boolean {
  const [x, , z] = position
  const reach = radius + BLAST_CLEARANCE
  return position.every(Number.isFinite) && !inSanctuary(position, reach) &&
    x - reach >= -150 &&
    heritageSites.every(([x1, z1, x2, z2]) =>
      Math.hypot(distance(x, x1, x2), distance(z, z1, z2)) > reach)
}
