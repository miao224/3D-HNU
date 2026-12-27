import {
  CylinderGeometry, DataTexture, DoubleSide, LinearFilter, Mesh, MeshBasicMaterial,
  RGBAFormat, UnsignedByteType,
} from 'three'
import type { AvatarPoseState, LifeState } from '../types/avatar'
import type { IEventBus } from '../types/events'
import type { GameplayContext } from '../types/gameplay'
import type { HideSeekArenaId, HideSeekArenaSpec, IWorldSystem, Vec3 } from '../types/world'

export const DEFAULT_HIDE_SEEK_ARENAS: readonly HideSeekArenaSpec[] = [
  {
    id: 'core-academic',
    name: '核心教学广场圈',
    subtitle: '东方红广场 · 图书馆 · 复临舍 · 田径场（紧凑高密）',
    center: [95, 0, 55],
    radius: 135,
    spawnPosition: [20.5, 0.024, -0.5],
    landmarkIds: [
      'dongfanghong_square', 'south_campus_lawn', 'main_library',
      'zibei_pavilion', 'fulin_hall', 'south_stadium', 'red_hall',
    ],
  },
  {
    id: 'yuelu-hall',
    name: '书院礼堂片区',
    subtitle: '岳麓书院外坪 · 大礼堂 · 登高路（古建园林）',
    center: [-145, 3, -55],
    radius: 130,
    spawnPosition: [-185, 3.492, -70],
    landmarkIds: ['yuelu_gate', 'grand_auditorium', 'dongfanghong_square'],
  },
  {
    id: 'full-campus',
    name: '桃子湖全图',
    subtitle: '从岳麓书院到桃子湖与书院牌坊（大尺度联机）',
    center: [280, -4, -30],
    radius: 720,
    spawnPosition: [20.5, 0.024, -0.5],
    landmarkIds: [],
  },
]

const VALID_ARENA_IDS = new Set<HideSeekArenaId>(['core-academic', 'yuelu-hall', 'full-campus'])

export function isValidArenaId(value: unknown): value is HideSeekArenaId {
  return typeof value === 'string' && VALID_ARENA_IDS.has(value as HideSeekArenaId)
}

export function resolveHideSeekArenas(world?: Pick<IWorldSystem, 'getHideSeekArenas'>): HideSeekArenaSpec[] {
  const fromWorld = world?.getHideSeekArenas?.() ?? []
  const byId = new Map<HideSeekArenaId, HideSeekArenaSpec>()
  for (const spec of DEFAULT_HIDE_SEEK_ARENAS) {
    byId.set(spec.id, {
      ...spec,
      center: [...spec.center],
      spawnPosition: [...spec.spawnPosition],
      landmarkIds: [...spec.landmarkIds],
    })
  }
  for (const spec of fromWorld) {
    if (!isValidArenaId(spec.id) || !Number.isFinite(spec.radius) || spec.radius <= 0) continue
    if (!spec.center?.every(Number.isFinite) || !spec.spawnPosition?.every(Number.isFinite)) continue
    byId.set(spec.id, {
      ...spec,
      center: [...spec.center],
      spawnPosition: [...spec.spawnPosition],
      landmarkIds: [...spec.landmarkIds],
    })
  }
  return ['core-academic', 'yuelu-hall', 'full-campus'].map(id => byId.get(id as HideSeekArenaId)!)
}

export function isInsideArena(point: Vec3, arena?: HideSeekArenaSpec, margin = 0): boolean {
  if (!arena) return true
  const limit = Math.max(1, arena.radius - margin)
  return Math.hypot(point[0] - arena.center[0], point[2] - arena.center[2]) <= limit
}

/** 1x64 vertical anime sky-blue gradient curtain: crisp luminous base fading softly into sky mist. */
function createCurtainTexture(): DataTexture {
  const height = 64
  const data = new Uint8Array(height * 4)
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1) // 0 = bottom, 1 = top
    // Luminous ground ribbon + soft translucent curtain + shimmer band fading to 0 at top.
    const baseGlow = Math.exp(-v * 14) * 0.92
    const curtain = Math.max(0, 1 - v) ** 1.7 * 0.34
    const shimmer = Math.exp(-(((v - 0.28) / 0.06) ** 2)) * 0.16
    const alpha = Math.min(1, baseGlow + curtain + shimmer) * (v > 0.92 ? (1 - v) / 0.08 : 1)
    const i = y * 4
    data[i] = Math.round(110 + 135 * baseGlow)     // R: crisp cyan-white at base
    data[i + 1] = Math.round(215 + 40 * baseGlow)  // G: sky blue
    data[i + 2] = 255                              // B: full bright azure
    data[i + 3] = Math.round(Math.max(0, Math.min(255, alpha * 255)))
  }
  const texture = new DataTexture(data, 1, height, RGBAFormat, UnsignedByteType)
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

const CURTAIN_HEIGHT = 28
const WARN_MARGIN = 6
const WARN_COOLDOWN_SEC = 3.5

/**
 * Scenic translucent anime sky-blue boundary curtain for compact Hide-and-Seek arenas.
 * Uses 1 single shared open cylinder mesh, gently keeps living Hiders & Seekers inside
 * the arena radius, and lets eliminated Ghosts fly freely anywhere on campus.
 */
export class ArenaBoundary {
  private readonly geometry = new CylinderGeometry(1, 1, 1, 72, 1, true)
  private readonly texture = createCurtainTexture()
  private readonly material: MeshBasicMaterial
  private readonly mesh: Mesh<CylinderGeometry, MeshBasicMaterial>
  private arena?: HideSeekArenaSpec
  private elapsed = 0
  private warnCooldown = 0
  private disposed = false

  constructor(
    private readonly ctx: GameplayContext,
    private readonly bus: IEventBus,
  ) {
    this.material = new MeshBasicMaterial({
      color: 0x62dcff,
      map: this.texture,
      transparent: true,
      opacity: 0.42,
      side: DoubleSide,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    })
    this.mesh = new Mesh(this.geometry, this.material)
    this.mesh.name = 'hide-seek-arena-boundary'
    this.mesh.renderOrder = 8
    this.mesh.visible = false
  }

  get activeArena(): HideSeekArenaSpec | undefined { return this.arena }
  get visible(): boolean { return this.mesh.visible && this.mesh.parent !== null }

  show(arena: HideSeekArenaSpec): void {
    if (this.disposed) return
    this.arena = arena
    this.warnCooldown = 0
    if (arena.id === 'full-campus') {
      this.mesh.visible = false
      this.mesh.removeFromParent()
      return
    }
    this.mesh.position.set(arena.center[0], arena.center[1] + CURTAIN_HEIGHT * 0.45, arena.center[2])
    this.mesh.scale.set(arena.radius, CURTAIN_HEIGHT, arena.radius)
    this.mesh.visible = true
    if (!this.mesh.parent) this.ctx.scene.add(this.mesh)
  }

  hide(): void {
    this.arena = undefined
    this.warnCooldown = 0
    this.mesh.visible = false
    this.mesh.removeFromParent()
  }

  update(dt: number, pose?: AvatarPoseState, lifeState: LifeState = 'alive'): void {
    const arena = this.arena
    if (!arena || this.disposed || !this.mesh.visible) return
    this.elapsed += dt
    if (this.warnCooldown > 0) this.warnCooldown = Math.max(0, this.warnCooldown - dt)

    if (this.mesh.visible) {
      this.material.opacity = 0.36 + 0.08 * Math.sin(this.elapsed * 2.2)
      this.mesh.rotation.y += dt * 0.04
    }

    // Compact arenas keep living Hiders and Seekers inside; Ghosts fly freely anywhere.
    if (arena.id === 'full-campus' || !pose || lifeState === 'ghost') return

    const [cx, , cz] = arena.center
    const [px, py, pz] = pose.position
    const dx = px - cx
    const dz = pz - cz
    const dist = Math.hypot(dx, dz)

    if (dist > arena.radius - WARN_MARGIN && this.warnCooldown <= 0) {
      this.warnCooldown = WARN_COOLDOWN_SEC
      this.bus.emit('ui:toast', {
        text: '已接近躲猫猫活动圈边界（' + arena.name + '），请留在光幕片区内',
        level: 'info',
        durationMs: 2400,
      })
    }

    if (dist > arena.radius - 0.5 && dist > 1e-4) {
      const nx = -dx / dist
      const nz = -dz / dist
      this.ctx.physics.applyPlayerImpulse?.([nx * 5.2, 0, nz * 5.2])
      if (dist > arena.radius) {
        const clamped = Math.max(1, arena.radius - 1.2)
        const candidate: Vec3 = [cx - nx * clamped, py, cz - nz * clamped]
        const { physics } = this.ctx
        // Prefer the current storey. A gap, wall or unloaded room at the
        // boundary falls back to a verified arena spawn, never an arbitrary Y.
        const near = physics.findLanding?.(candidate)
        const safe = near && isInsideArena(near, arena, .5) ? near : physics.findLanding?.(arena.spawnPosition)
        if (safe && isInsideArena(safe, arena, .5)) physics.teleportPlayer(safe)
      }
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.hide()
    this.geometry.dispose()
    this.material.dispose()
    this.texture.dispose()
  }
}
