import { Box3, type Mesh } from 'three'
import { crossesSanctuary, MONUMENT_NOTICE, sanctuaryId } from '../core/Monuments'
import type { WeaponId } from '../types/gameplay'
import type { DestructibleTargetSpec, LandmarkInfo, Vec3 } from '../types/world'

export const blast = {
  c4: { radius: 6.8, power: 145 },
  'firework-rpg': { radius: 5.6, power: 67 },
  'shock-grenade': { radius: 12, power: 132 },
} satisfies Record<WeaponId, { radius: number; power: number }>

const maxRadius = Math.max(...Object.values(blast).map(w => w.radius))
type Bounds = readonly [id: string, left: number, right: number, near: number, far: number]

// Rounded outwards from the union of decoded POSITION accessors in the
// shipped campus GLBs. Some landmark coordinates are the visitor's viewpoint,
// many metres from the building. Keep the shared sanctuaries AND the mesh.
const heritageBounds: Bounds[] = [
  ['dongfanghong_mao_statue', -28, 3.2, -19.2, 19.2],
  ['grand_auditorium', -168, -99, -89, -50],
  ['red_hall', -25, 57, 45, 108],
  ['old_library_heritage', -97, -58, -101, -36],
  ['yuelu_academy', -307, -193, -133, -41],
  ['zibei_pavilion', 58, 97, -31, -10],
  ['name_stone', 872, 892, 66, 89],
  ['school_arch', 974, 990, 49, 59],
]

const additionalHeritage = /xiao[_ -]?jin[_ -]?guang|[肖萧]劲光|ai[_ -]?wan|爱晚亭|early[_ -]?build|heritage|早期建筑|胜利斋|二院|工程馆|一舍|七舍|老九舍|special[_ -]?collections|特藏分馆/i
const namedSanctuary = /dongfanghong_mao_statue|毛主席像|yuelu[_ -]?mountain|岳麓山|red[_ -]?hall|校一办公楼|红楼|grand[_ -]?auditorium|大礼堂|yuelu[_ -]?academy|岳麓书院|zibei|自卑亭|old[_ -]?library|老图书馆|name[_ -]?stone|校名石|校碑|school[_ -]?arch|书院牌坊/i
const valid = (p: Vec3) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)
const heritage = (name: string) => additionalHeritage.test(name) || namedSanctuary.test(name)

/** Additional safeguards are local to this world so two rooms cannot share map state. */
export class BlastRules {
  private readonly bounds = heritageBounds.slice()
  private readonly knownMeshes = new Set<string>()

  constructor(landmarks: LandmarkInfo[] = [], targets: DestructibleTargetSpec[] = []) {
    for (const landmark of landmarks) {
      const title = landmark.id + ' ' + landmark.name
      if (!additionalHeritage.test(title) && !/name_stone|校名石|校碑|school_arch|书院牌坊/i.test(title)) continue
      for (const [x, , z] of [landmark.position, landmark.lookAt]) {
        this.bounds.push([landmark.id, x - 16, x + 16, z - 16, z + 16])
      }
    }
    // A malformed manifest must not turn an explicitly named heritage asset
    // into a target, or allow a neighbouring crate to blast into its footprint.
    for (const { id, name, interiorBuildingId, position, size } of targets) {
      if (!heritage([id, name, interiorBuildingId].join(' ')) || !valid(position) || !valid(size)) continue
      const [x, , z] = position
      const w = Math.abs(size[0]) / 2, d = Math.abs(size[2]) / 2
      this.bounds.push([id, x - w, x + w, z - d, z + d])
    }
  }

  protectMesh(mesh: Mesh, id = mesh.name): boolean {
    if (!heritage(id + ' ' + mesh.name) || this.knownMeshes.has(mesh.uuid)) return false
    const { min, max } = new Box3().setFromObject(mesh)
    if (![min.x, min.z, max.x, max.z].every(Number.isFinite)) return false
    this.bounds.push([id || mesh.uuid, min.x, max.x, min.z, max.z])
    this.knownMeshes.add(mesh.uuid)
    return true
  }

  zone(point: Vec3, reach = 0): string | undefined {
    if (!valid(point) || !Number.isFinite(reach) || reach < 0) return 'invalid'
    const shared = sanctuaryId(point, reach)
    if (shared) return shared
    const [x, y, z] = point
    if (x - reach < -150 && y + reach > 6) return 'yuelu_mountain'
    for (const [id, left, right, near, far] of this.bounds) {
      const dx = Math.max(left - x, 0, x - right)
      const dz = Math.max(near - z, 0, z - far)
      if (dx * dx + dz * dz <= reach * reach) return id
    }
    return undefined
  }

  /** Sweep every segment, including a fast rocket with both ends outside. */
  crosses(a: Vec3, b: Vec3, margin = 0): boolean {
    if (!valid(a) || !valid(b) || crossesSanctuary(a, b, margin)) return true
    if (Math.min(a[0], b[0]) - margin < -150 && Math.max(a[1], b[1]) + margin > 6) return true
    for (const [, left, right, near, far] of this.bounds) {
      const dx = b[0] - a[0], dz = b[2] - a[2]
      if (!dx && (a[0] < left - margin || a[0] > right + margin)) continue
      if (!dz && (a[2] < near - margin || a[2] > far + margin)) continue
      const x1 = dx ? (left - margin - a[0]) / dx : 0
      const x2 = dx ? (right + margin - a[0]) / dx : 1
      const z1 = dz ? (near - margin - a[2]) / dz : 0
      const z2 = dz ? (far + margin - a[2]) / dz : 1
      if (Math.max(0, Math.min(x1, x2), Math.min(z1, z2)) <= Math.min(1, Math.max(x1, x2), Math.max(z1, z2))) return true
    }
    return false
  }

  impact(origin: Vec3, weapon: WeaponId, radius = 0): string | undefined {
    if (!Object.hasOwn(blast, weapon) || !Number.isFinite(radius) || radius < 0) return 'invalid'
    return this.zone(origin, Math.max(blast[weapon].radius, radius) + .05)
  }

  allowed({ id, name, position, size, maxHp, interiorBuildingId }: DestructibleTargetSpec): boolean {
    if (!valid(size) || !size.every(n => n > 0) || !Number.isFinite(maxHp) || maxHp <= 0) return false
    const title = [id, name, interiorBuildingId].join(' ')
    if (heritage(title)) return false
    return !this.zone(position, maxRadius + .05 + Math.hypot(size[0], size[2]) / 2)
  }
}

export const defaultRules = new BlastRules()

export function protectedReason(origin: Vec3, weapon: WeaponId, radius = 0): string | undefined {
  const id = defaultRules.impact(origin, weapon, radius)
  return id === 'yuelu_mountain' ? 'mountain' : id ? 'mao' : undefined
}

export function protectedBlast(origin: Vec3, weapon: WeaponId, radius = 0): boolean {
  return !!defaultRules.impact(origin, weapon, radius)
}

export function allowedTarget(spec: DestructibleTargetSpec): boolean {
  return defaultRules.allowed(spec)
}

export function protectionNotice(id?: string): string {
  if (id === 'dongfanghong_mao_statue') return MONUMENT_NOTICE
  if (id === 'yuelu_mountain') return '岳麓山安息着革命先烈，属于受保护区域，禁止爆破'
  return '该区域为湖南大学红色历史建筑或重点文保地标，禁止爆破'
}
