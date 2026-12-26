import { HERITAGE_BOUNDS, inSanctuary, PROTECTED_MONUMENTS } from '../core/Monuments'
import type { InteriorZoneSpec, Vec3 } from '../types/world'

// Some DigitalHNU landmarks include an entire forecourt in their batch. The
// spawn, the listed sanctuary and the actual building can be many metres apart.
const heritageNames = /(?:H_(?:red|hall|oldlib)_|B_(?:Monument|RedHall|Hall|OldLibrary|Zibei|Academy|Museum|SecondGate|NameStone|RiversideArch|Walls)|heritage|memorial|maostatue|aiwanting|yuelu(?:mountain|academy)|xiaojinguang|1539176873|337142421|337142437|337142447|599503831|书院|大成|赫曦|校碑|牌坊|毛|石雕|爱晚亭|岳麓山|校一|红楼|大礼堂|老图书馆|特藏|自卑亭|旧址|遗址|胜利斋|二院|工程馆|[一七]舍|老九舍|[肖萧]劲光|故居)/i

export function isHeritageName(name: string): boolean {
  return heritageNames.test(name.replace(/[ .-]/g, ''))
}

function distance(value: number, min: number, max: number): number {
  return Math.max(min - value, 0, value - max)
}

/** Test the complete closed footprint, including tangencies and the highest story. */
export function protectedBounds({ min, max }: InteriorZoneSpec['bounds']): boolean {
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) return true
  if (inSanctuary([min[0], max[1], min[2]])) return true
  return PROTECTED_MONUMENTS.some(({ x, z, radius }) =>
    Math.hypot(distance(x, min[0], max[0]), distance(z, min[2], max[2])) <= radius) ||
    HERITAGE_BOUNDS.some(([, x1, x2, z1, z2]) => min[0] <= x2 && max[0] >= x1 && min[2] <= z2 && max[2] >= z1)
}

// Largest blast is the 12 m shock grenade. Allow for the outer ring and
// registration error as well as a hit anywhere on the target or tree crown.
export const BLAST_CLEARANCE = 12.1

export function clearForDemolition(position: Vec3, radius: number): boolean {
  const [x, , z] = position
  const reach = radius + BLAST_CLEARANCE
  return position.every(Number.isFinite) && !inSanctuary(position, reach) &&
    x - reach >= -150 &&
    HERITAGE_BOUNDS.every(([, x1, x2, z1, z2]) =>
      Math.hypot(distance(x, x1, x2), distance(z, z1, z2)) > reach)
}
