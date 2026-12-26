import {
  Color, ConeGeometry, CylinderGeometry, DynamicDrawUsage, Group, IcosahedronGeometry,
  InstancedMesh, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, Quaternion,
  Shape, ShapeGeometry, SphereGeometry, Vector3,
} from 'three'
import type { DemolitionEvent, GameplayAction, GameplayContext } from '../types/gameplay'
import type { DestructibleTreeSpec, Vec3 } from '../types/world'
import { blast, BlastRules } from './BlastRules'
import { ink } from './Effects'
import { disposeTree, Model, seededRandom, TAU } from './geometry'

const up = new Vector3(0, 1, 0)
const identity = new Quaternion()
const roll = new Quaternion()
const tmpBody = new Object3D()
const tmpColor = new Color()

const CELL_SIZE = 16
const MAX_FALLING_TREES = 16
const MAX_STUMPS = 24
const MAX_LEAF_BURSTS = 16
const LEAF_COUNT = 44
const SETTLE_HOLD_SEC = 6.0
const FADE_OUT_SEC = 1.2
const MAX_SOUNDS_PER_BLAST = 3

function cellKey(cx: number, cz: number): number {
  return (cx + 65536) * 131072 + (cz + 65536)
}

function createLeafGeometry(): ShapeGeometry {
  const shape = new Shape()
  shape.moveTo(0, -.82)
  shape.quadraticCurveTo(-.87, .13, 0, 1)
  shape.quadraticCurveTo(.69, .26, 0, -.82)
  const geo = new ShapeGeometry(shape, 4)
  geo.userData.shared = true
  return geo
}

interface LeafParticle {
  x: number
  z: number
  phase: number
  lift: number
  fall: number
  spin: number
}

interface LeafSlot {
  mesh: InstancedMesh
  material: MeshBasicMaterial
  leaves: LeafParticle[]
  active: boolean
  age: number
  height: number
  away: Vector3
  claimSeq: number
}

interface FallingSlot {
  root: Group
  pivot: Group
  trunkMesh: Mesh
  cutDisc: Mesh
  crownMeshes: [Mesh, Mesh, Mesh]
  barkMat: MeshLambertMaterial
  canopyMat: MeshLambertMaterial
  active: boolean
  treeId: string
  spec?: DestructibleTreeSpec
  cut: number
  axis: Vector3
  angle: number
  speed: number
  limit: number
  age: number
  settling: number
  landed: boolean
  fadeAge: number
  claimSeq: number
}

interface StumpSlot {
  root: Group
  base: Mesh
  cap: Mesh
  splinters: Group
  barkMat: MeshLambertMaterial
  active: boolean
  treeId: string
  claimSeq: number
}

interface SharedPoolAssets {
  trunkGeo: CylinderGeometry
  cutRingGeo: CylinderGeometry
  canopyGeo: IcosahedronGeometry
  stumpGeo: CylinderGeometry
  splinterGeo: ConeGeometry
  leafGeo: ShapeGeometry
  cutWoodMat: MeshLambertMaterial
  splinterMat: MeshLambertMaterial
}

function createSharedPoolAssets(): SharedPoolAssets {
  const trunkGeo = new CylinderGeometry(.14, .24, 1, 8)
  trunkGeo.translate(0, .5, 0)
  trunkGeo.userData.shared = true

  const cutRingGeo = new CylinderGeometry(.22, .23, .02, 8)
  cutRingGeo.userData.shared = true

  const canopyGeo = new IcosahedronGeometry(1, 1)
  canopyGeo.userData.shared = true

  const stumpGeo = new CylinderGeometry(.24, .30, 1, 8)
  stumpGeo.translate(0, .5, 0)
  stumpGeo.userData.shared = true

  const splinterGeo = new ConeGeometry(.08, .22, 4)
  splinterGeo.translate(0, .11, 0)
  splinterGeo.userData.shared = true

  const leafGeo = createLeafGeometry()

  const cutWoodMat = new MeshLambertMaterial({ color: 0xf6c98c })
  cutWoodMat.userData.shared = true

  const splinterMat = new MeshLambertMaterial({ color: 0xe2ab6e })
  splinterMat.userData.shared = true

  return { trunkGeo, cutRingGeo, canopyGeo, stumpGeo, splinterGeo, leafGeo, cutWoodMat, splinterMat }
}

function createFallingSlot(assets: SharedPoolAssets): FallingSlot {
  const root = new Group()
  root.name = 'falling-tree-pooled'
  root.visible = false

  const pivot = new Group()
  pivot.name = 'tree-trunk-canopy'

  const barkMat = new MeshLambertMaterial({ color: 0x6b4423 })
  const canopyMat = new MeshLambertMaterial({ color: 0x3b8c4a })

  const trunkMesh = new Mesh(assets.trunkGeo, barkMat)
  trunkMesh.castShadow = true
  trunkMesh.receiveShadow = true

  const cutDisc = new Mesh(assets.cutRingGeo, assets.cutWoodMat)

  const c1 = new Mesh(assets.canopyGeo, canopyMat)
  const c2 = new Mesh(assets.canopyGeo, canopyMat)
  const c3 = new Mesh(assets.canopyGeo, canopyMat)
  c1.castShadow = c2.castShadow = c3.castShadow = true
  c1.receiveShadow = c2.receiveShadow = c3.receiveShadow = true

  pivot.add(trunkMesh, cutDisc, c1, c2, c3)
  root.add(pivot)

  return {
    root, pivot, trunkMesh, cutDisc, crownMeshes: [c1, c2, c3], barkMat, canopyMat,
    active: false, treeId: '', cut: .45, axis: new Vector3(), angle: 0, speed: 0,
    limit: Math.PI / 2, age: 0, settling: 0, landed: false, fadeAge: 0, claimSeq: 0,
  }
}

function createStumpSlot(assets: SharedPoolAssets): StumpSlot {
  const root = new Group()
  root.name = 'splintered-stump'
  root.visible = false

  const barkMat = new MeshLambertMaterial({ color: 0x6b4423 })
  const base = new Mesh(assets.stumpGeo, barkMat)
  base.castShadow = true
  base.receiveShadow = true

  const cap = new Mesh(assets.cutRingGeo, assets.cutWoodMat)
  const splinters = new Group()
  for (let i = 0; i < 4; i++) {
    const a = (TAU * i) / 4
    const cone = new Mesh(assets.splinterGeo, assets.splinterMat)
    cone.position.set(Math.cos(a) * .16, 0, Math.sin(a) * .16)
    cone.rotation.set(.2 * Math.sin(a), a, -.2 * Math.cos(a))
    splinters.add(cone)
  }

  root.add(base, cap, splinters)
  return { root, base, cap, splinters, barkMat, active: false, treeId: '', claimSeq: 0 }
}

function createLeafSlot(assets: SharedPoolAssets): LeafSlot {
  const material = ink(0xffffff)
  const mesh = new InstancedMesh(assets.leafGeo, material, LEAF_COUNT)
  mesh.name = 'fluttering-leaves'
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  mesh.frustumCulled = false
  mesh.visible = false

  const leaves: LeafParticle[] = Array.from({ length: LEAF_COUNT }, () => ({
    x: 0, z: 0, phase: 0, lift: 1, fall: 2.5, spin: 6,
  }))
  return { mesh, material, leaves, active: false, age: 0, height: 6, away: new Vector3(1, 0, 0), claimSeq: 0 }
}

function drawLeafSlot(slot: LeafSlot, age: number): void {
  const { leaves, away, height, mesh } = slot
  for (let i = 0; i < leaves.length; i++) {
    const { x, z, phase, lift, fall, spin } = leaves[i]
    const t = Math.min(1, age / fall)
    const wind = t * (2 - t)
    const y = height * .68 * (1 - t * t) + 4 * lift * t * (1 - t)
    tmpBody.position.set(
      x * (.28 + .72 * wind) + away.x * 2 * wind + .39 * Math.sin(spin * age + phase),
      .035 + y,
      z * (.28 + .72 * wind) + away.z * 2 * wind + .39 * Math.cos(spin * age + phase),
    )
    tmpBody.rotation.set(phase + age * spin, t * 9 + phase, t * spin)
    tmpBody.scale.setScalar(.116 * Math.min(1, (1 - t) * 6))
    tmpBody.updateMatrix()
    mesh.setMatrixAt(i, tmpBody.matrix)
  }
  mesh.instanceMatrix.needsUpdate = true
}

/** Fallback procedural tree mesh used ONLY when world.setTreeVisible is unavailable (e.g. unit test mocks). */
function buildFallbackTree(spec: DestructibleTreeSpec) {
  const { id, height: h, canopyRadius: r, trunkColorHex: bark } = spec
  const random = seededRandom(id)
  const root = new Group()
  root.name = 'destructible-tree-' + id
  root.userData = { treeId: id, toppled: false }
  root.position.set(...spec.position)
  const cut = Math.min(.58, h * .105)
  const trunkWidth = Math.min(.29, h * .043)
  const stump = new Model()
  stump.add(new CylinderGeometry(trunkWidth, trunkWidth * 1.28, cut, 10), bark, [0, cut / 2, 0])
  stump.add(new CylinderGeometry(trunkWidth * .83, trunkWidth * .9, .016, 10), 0xffd59a, [0, cut, 0])
  const broken = new Model()
  for (let i = 0; i < 8; i++) {
    const a = TAU * i / 8
    const length = .08 + random() * .21
    broken.add(new ConeGeometry(trunkWidth * .29, length, 4), i % 2 ? 0xf2be81 : 0xc57e4d,
      [Math.cos(a) * trunkWidth * .73, length / 2, Math.sin(a) * trunkWidth * .73],
      [.22 * Math.sin(a), a, -.22 * Math.cos(a)])
  }
  const splinters = broken.build('splintered-stump')
  splinters.visible = false
  splinters.position.y = cut
  const wood = new Model()
  const length = h - cut
  wood.add(new CylinderGeometry(trunkWidth * .51, trunkWidth, length * .75, 10), bark, [0, length * .375, 0])
  wood.add(new CylinderGeometry(trunkWidth * .82, trunkWidth * .86, .012, 10), 0xf6c98c, [0, 0, 0])
  const foliage = new Color(spec.colorHex)
  for (let i = 0; i < 9; i++) {
    const a = i * 2.39996
    const ring = i < 6 ? .55 : .25
    const y = length * (i < 6 ? .64 + .07 * random() : .77 + random() * .08)
    const x = Math.cos(a) * ring * r, z = Math.sin(a) * ring * r
    if (i < 6) wood.rod(bark, [0, y * .59, 0], [x, y, z], trunkWidth * .36)
    const tint = foliage.clone().offsetHSL(.035 * (random() - .5), .025, (i < 6 ? -.05 : .07) + random() * .095)
    const size = r * (.46 + .12 * random())
    const crown = new SphereGeometry(1, 8, 5).scale(size, Math.min(length * .2, size * .84), size)
    wood.add(crown, tint, [x, y, z], [0, a, random() * .22 - .11])
    wood.add(new SphereGeometry(size * .32, 6, 4), tint.clone().offsetHSL(-.02, .04, .08),
      [x * 1.26, y + size * .48, z * 1.26])
  }
  const trunk = wood.build('tree-trunk-canopy')
  trunk.position.y = cut
  root.add(stump.build('tree-base'), splinters, trunk)
  return {
    spec, root, trunk, splinters, cut, axis: new Vector3(), angle: 0, speed: 0, age: 0,
    limit: Math.PI / 2, settling: 0, restoring: 0, initial: new Quaternion(), landed: false,
    leaves: undefined as ReturnType<typeof fallbackLeafBurst> | undefined,
  }
}

type FallbackTree = ReturnType<typeof buildFallbackTree>

function fallbackLeafBurst(spec: DestructibleTreeSpec, away: Vector3, sharedLeafGeo: ShapeGeometry) {
  const mesh = new InstancedMesh(sharedLeafGeo, ink(0xffffff), LEAF_COUNT)
  mesh.name = 'fluttering-leaves'
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  mesh.frustumCulled = false
  const random = seededRandom(spec.id + '-leaves')
  const leaves = Array.from({ length: LEAF_COUNT }, (_, i) => {
    const a = TAU * random(), radius = (.34 + random() * 1.4) * spec.canopyRadius
    tmpColor.set(i % 7 ? spec.colorHex : 0xffc268).offsetHSL(0, .06, random() * .17)
    mesh.setColorAt(i, tmpColor)
    return {
      x: Math.sin(a) * radius, z: Math.cos(a) * radius, phase: a,
      lift: .8 + random() * 2.2, fall: 2 + random() * 1.48, spin: 4 + 8 * random(),
    }
  })
  const slot: LeafSlot = { mesh, material: mesh.material as MeshBasicMaterial, leaves, active: true, age: 0, height: spec.height, away: away.clone(), claimSeq: 0 }
  drawLeafSlot(slot, 0)
  return { mesh, draw: (age: number) => drawLeafSlot(slot, age) }
}

/**
 * Spatial-hashed destructible tree controller.
 * When WorldSystem exposes setTreeVisible(), zero static tree meshes are duplicated:
 * all 600–900 real instanced campus trees are indexed in a 16m 2D grid and hidden
 * directly in the InstancedMesh on impact while pooled falling trunks, stumps, and
 * leaf bursts play bounded animations (<= 16 concurrent falling trees).
 */
export class DestructibleTrees {
  private readonly root = new Group()
  private readonly instancedMode: boolean
  private readonly specs = new Map<string, DestructibleTreeSpec>()
  private readonly grid = new Map<number, DestructibleTreeSpec[]>()
  private readonly fallen = new Set<string>()
  private maxCanopyRadius = 2
  private claimCounter = 0

  // Shared geometries & bounded object pools for instanced real-tree demolition.
  private readonly sharedAssets: SharedPoolAssets
  private readonly fallingPool: FallingSlot[] = []
  private readonly stumpPool: StumpSlot[] = []
  private readonly leafPool: LeafSlot[] = []

  // Fallback static trees only populated if world.setTreeVisible is unavailable.
  private readonly fallbackTrees = new Map<string, FallbackTree>()
  private readonly fallbackMoving = new Set<FallbackTree>()

  constructor(
    private readonly ctx: GameplayContext,
    private readonly rules = new BlastRules(ctx.world.getLandmarks()),
  ) {
    this.root.name = 'destructible-grove'
    this.instancedMode = typeof ctx.world.setTreeVisible === 'function'
    this.sharedAssets = createSharedPoolAssets()

    for (const spec of ctx.world.getDestructibleTrees?.() ?? []) {
      const { id, height, canopyRadius: radius, position } = spec
      if (!id || !Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) continue
      if (!Number.isFinite(height + radius) || height <= 0 || radius <= 0 || this.specs.has(id)) continue
      if (spec.protected) continue
      const guardRadius = this.instancedMode ? 0 : this.extent(spec)
      if (this.rules.zone(position, guardRadius)) continue

      this.specs.set(id, spec)
      this.maxCanopyRadius = Math.max(this.maxCanopyRadius, radius)
      const key = cellKey(Math.floor(position[0] / CELL_SIZE), Math.floor(position[2] / CELL_SIZE))
      let bucket = this.grid.get(key)
      if (!bucket) {
        bucket = []
        this.grid.set(key, bucket)
      }
      bucket.push(spec)

      if (!this.instancedMode) {
        const tree = buildFallbackTree(spec)
        this.fallbackTrees.set(id, tree)
        this.root.add(tree.root)
      }
    }
    ctx.scene.add(this.root)
  }

  get toppledIds(): string[] { return [...this.fallen] }
  getToppledTreeIds(): string[] { return [...this.fallen] }
  get count(): number { return this.fallen.size }
  get indexedCount(): number { return this.specs.size }
  get activeFallingCount(): number {
    if (this.instancedMode) return this.fallingPool.reduce((n, s) => n + (s.active ? 1 : 0), 0)
    return this.fallbackMoving.size
  }
  get activeStumpCount(): number { return this.stumpPool.reduce((n, s) => n + (s.active ? 1 : 0), 0) }
  get activeLeafBurstCount(): number { return this.leafPool.reduce((n, s) => n + (s.active ? 1 : 0), 0) }

  private isProtectedSpec(spec: DestructibleTreeSpec): boolean {
    if (spec.protected) return true
    return Boolean(this.rules.zone(spec.position, this.instancedMode ? 0 : this.extent(spec)))
  }

  private extent({ height, canopyRadius: radius }: DestructibleTreeSpec): number {
    return Math.max(height + radius * 1.4, radius * 1.74 + 2.8, height * .68 + 3.4)
  }

  private claimFallingSlot(): FallingSlot {
    for (const slot of this.fallingPool) {
      if (!slot.active) return slot
    }
    if (this.fallingPool.length < MAX_FALLING_TREES) {
      const slot = createFallingSlot(this.sharedAssets)
      this.fallingPool.push(slot)
      this.root.add(slot.root)
      return slot
    }
    // Prefer recycling the oldest settled slot; otherwise FIFO oldest active slot.
    let victim = this.fallingPool[0]
    for (const slot of this.fallingPool) {
      if (slot.landed && !victim.landed) victim = slot
      else if (slot.landed === victim.landed && slot.claimSeq < victim.claimSeq) victim = slot
    }
    return victim
  }

  private claimStumpSlot(): StumpSlot {
    for (const slot of this.stumpPool) {
      if (!slot.active) return slot
    }
    if (this.stumpPool.length < MAX_STUMPS) {
      const slot = createStumpSlot(this.sharedAssets)
      this.stumpPool.push(slot)
      this.root.add(slot.root)
      return slot
    }
    let oldest = this.stumpPool[0]
    for (const slot of this.stumpPool) {
      if (slot.claimSeq < oldest.claimSeq) oldest = slot
    }
    return oldest
  }

  private claimLeafSlot(): LeafSlot {
    for (const slot of this.leafPool) {
      if (!slot.active) return slot
    }
    if (this.leafPool.length < MAX_LEAF_BURSTS) {
      const slot = createLeafSlot(this.sharedAssets)
      this.leafPool.push(slot)
      this.root.add(slot.mesh)
      return slot
    }
    let oldest = this.leafPool[0]
    for (const slot of this.leafPool) {
      if (slot.claimSeq < oldest.claimSeq) oldest = slot
    }
    return oldest
  }

  private spawnPooledStump(spec: DestructibleTreeSpec): void {
    const slot = this.claimStumpSlot()
    const cut = Math.min(.58, spec.height * .105)
    const trunkScale = Math.max(.55, Math.min(1.6, spec.height * .18))
    slot.active = true
    slot.treeId = spec.id
    slot.claimSeq = ++this.claimCounter
    slot.barkMat.color.set(spec.trunkColorHex || '#6b4423')
    slot.root.position.set(...spec.position)
    slot.root.rotation.y = spec.rotationY ?? 0
    slot.base.scale.set(trunkScale, cut, trunkScale)
    slot.cap.position.y = cut
    slot.cap.scale.set(trunkScale, 1, trunkScale)
    slot.splinters.position.y = cut
    slot.splinters.scale.set(trunkScale, 1, trunkScale)
    slot.root.visible = true
  }

  private spawnPooledLeaves(spec: DestructibleTreeSpec, away: Vector3): void {
    const slot = this.claimLeafSlot()
    slot.active = true
    slot.age = 0
    slot.height = spec.height
    slot.away.copy(away)
    slot.claimSeq = ++this.claimCounter
    slot.mesh.position.set(...spec.position)
    slot.material.opacity = 1

    const random = seededRandom(spec.id + '-leaves')
    for (let i = 0; i < LEAF_COUNT; i++) {
      const a = TAU * random()
      const radius = (.34 + random() * 1.4) * spec.canopyRadius
      tmpColor.set(i % 7 ? spec.colorHex : 0xffc268).offsetHSL(0, .06, random() * .17)
      slot.mesh.setColorAt(i, tmpColor)
      const leaf = slot.leaves[i]
      leaf.x = Math.sin(a) * radius
      leaf.z = Math.cos(a) * radius
      leaf.phase = a
      leaf.lift = .8 + random() * 2.2
      leaf.fall = 2 + random() * 1.48
      leaf.spin = 4 + 8 * random()
    }
    if (slot.mesh.instanceColor) slot.mesh.instanceColor.needsUpdate = true
    drawLeafSlot(slot, 0)
    slot.mesh.visible = true
  }

  private spawnPooledFallingTree(spec: DestructibleTreeSpec, away: Vector3, intensity: number): void {
    const slot = this.claimFallingSlot()
    const cut = Math.min(.58, spec.height * .105)
    const length = Math.max(.8, spec.height - cut)
    const trunkScale = Math.max(.55, Math.min(1.6, spec.height * .18))
    const r = spec.canopyRadius

    slot.active = true
    slot.treeId = spec.id
    slot.spec = spec
    slot.cut = cut
    slot.claimSeq = ++this.claimCounter
    slot.age = 0
    slot.settling = 0
    slot.fadeAge = 0
    slot.landed = false

    slot.axis.crossVectors(up, away).normalize()
    const distance = length * .74
    const [x, y, z] = spec.position
    const floor = this.ctx.physics.raycast([x + away.x * distance, y + 1.5, z + away.z * distance], [0, -1, 0], 3.5)
    const targetH = (floor?.point[1] ?? y) - y + r * .55 - cut
    slot.limit = Math.acos(Math.max(-.12, Math.min(.46, targetH / Math.max(.5, distance))))
    slot.angle = .035
    slot.speed = .72 + intensity * 1.32

    slot.barkMat.color.set(spec.trunkColorHex || '#6b4423')
    slot.barkMat.transparent = false
    slot.barkMat.opacity = 1
    slot.canopyMat.color.set(spec.colorHex || '#3b8c4a')
    slot.canopyMat.transparent = false
    slot.canopyMat.opacity = 1

    slot.root.position.set(...spec.position)
    slot.pivot.position.y = cut
    slot.pivot.quaternion.setFromAxisAngle(slot.axis, slot.angle)
    slot.trunkMesh.scale.set(trunkScale, length * .76, trunkScale)
    slot.cutDisc.scale.set(trunkScale, 1, trunkScale)

    const [c1, c2, c3] = slot.crownMeshes
    c1.position.set(0, length * .78, 0)
    c1.scale.set(r * .86, Math.min(length * .38, r * .72), r * .86)
    c2.position.set(r * .42, length * .66, r * .24)
    c2.scale.set(r * .62, Math.min(length * .28, r * .54), r * .62)
    c3.position.set(-r * .38, length * .68, -r * .28)
    c3.scale.set(r * .58, Math.min(length * .26, r * .5), r * .58)

    slot.root.visible = true
  }

  blast(event: DemolitionEvent): number {
    if (this.rules.impact(event.origin, event.weapon, event.radius)) return 0
    const [ox, oy, oz] = event.origin
    const searchR = event.radius + this.maxCanopyRadius + 1.5
    const minCx = Math.floor((ox - searchR) / CELL_SIZE)
    const maxCx = Math.floor((ox + searchR) / CELL_SIZE)
    const minCz = Math.floor((oz - searchR) / CELL_SIZE)
    const maxCz = Math.floor((oz + searchR) / CELL_SIZE)

    let hits = 0
    let soundsPlayed = 0
    const session = this.ctx.network.getSession()
    const shouldBroadcast = session.isHost && session.status === 'connected'

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.grid.get(cellKey(cx, cz))
        if (!bucket) continue
        for (const spec of bucket) {
          if (this.fallen.has(spec.id) || this.isProtectedSpec(spec)) continue
          const [x, y, z] = spec.position
          const dx = x - ox
          const dz = z - oz
          const dy = Math.max(0, y - oy, oy - y - spec.height)
          const d = Math.hypot(dx, dy, dz)
          const hitRadius = event.radius + spec.canopyRadius + 1.5
          if (d > hitRadius) continue

          const intensity = Math.max(.08, 1 - d / hitRadius)
          const away = new Vector3(dx, 0, dz)
          const playSound = soundsPlayed < MAX_SOUNDS_PER_BLAST
          if (playSound) soundsPlayed++
          this.toppleSpec(spec, away, intensity, false, playSound)

          if (shouldBroadcast) {
            this.ctx.network.sendAction({
              type: 'tree-topple',
              treeId: spec.id,
              origin: event.origin,
              impulse: away.clone().multiplyScalar(intensity).toArray(),
            })
          }
          hits++
        }
      }
    }
    return hits
  }

  applyTopple({ treeId, origin, impulse }: Extract<GameplayAction, { type: 'tree-topple' }>): void {
    const spec = this.specs.get(treeId)
    if (!spec || this.fallen.has(treeId) || !origin || !impulse?.every(Number.isFinite)) return
    if (this.rules.zone(origin) || this.isProtectedSpec(spec)) return
    const distance = Math.hypot(spec.position[0] - origin[0], spec.position[2] - origin[2])
    if (distance > blast['shock-grenade'].radius + spec.canopyRadius + 1.5) return
    const away = new Vector3(impulse[0], 0, impulse[2])
    this.toppleSpec(spec, away, Math.min(1, away.length()), false, true)
  }

  private toppleSpec(spec: DestructibleTreeSpec, away: Vector3, intensity: number, instant: boolean, playSound: boolean): void {
    if (!away.lengthSq()) away.set(1, 0, 0)
    away.normalize()
    this.fallen.add(spec.id)

    if (this.instancedMode) {
      this.ctx.world.setTreeVisible?.(spec.id, false)
      this.spawnPooledStump(spec)
      if (instant) return
      if (playSound) this.ctx.sound.play('tree-fall', spec.position)
      this.spawnPooledFallingTree(spec, away, intensity)
      this.spawnPooledLeaves(spec, away)
      return
    }

    const tree = this.fallbackTrees.get(spec.id)
    if (!tree) return
    const { root, axis, trunk, splinters, cut } = tree
    axis.crossVectors(up, away).normalize()
    root.userData.toppled = splinters.visible = true
    tree.restoring = tree.settling = tree.age = 0
    tree.landed = instant
    const distance = (spec.height - cut) * .74
    const [x, y, z] = spec.position
    const floor = this.ctx.physics.raycast([x + away.x * distance, y + 1.5, z + away.z * distance], [0, -1, 0], 3.5)
    const height = (floor?.point[1] ?? y) - y + spec.canopyRadius * .66 - cut
    tree.limit = Math.acos(Math.max(-.12, Math.min(.46, height / distance)))
    tree.angle = instant ? tree.limit : .035
    tree.speed = instant ? 0 : .72 + intensity * 1.32
    trunk.quaternion.setFromAxisAngle(axis, tree.angle)
    if (instant) return
    if (playSound) this.ctx.sound.play('tree-fall', spec.position)
    this.clearFallbackLeaves(tree)
    tree.leaves = fallbackLeafBurst(spec, away, this.sharedAssets.leafGeo)
    root.add(tree.leaves.mesh)
    this.fallbackMoving.add(tree)
  }

  private clearFallbackLeaves(tree: FallbackTree): void {
    if (tree.leaves) disposeTree(tree.leaves.mesh)
    tree.leaves = undefined
  }

  update(dt: number): void {
    if (this.instancedMode) {
      for (const slot of this.fallingPool) {
        if (!slot.active || !slot.spec) continue
        slot.age += dt
        for (let left = Math.min(4, dt); left > 0 && slot.speed !== 0; left -= 1 / 90) {
          const step = Math.min(left, 1 / 90)
          slot.speed += (14.715 / slot.spec.height) * Math.sin(slot.angle) * step
          slot.angle += slot.speed * step
          if (slot.angle < slot.limit) continue
          slot.angle = slot.limit
          slot.speed = slot.speed > .34 ? -slot.speed * .24 : 0
          slot.landed = true
        }
        if (slot.landed) slot.settling += dt
        const tilt = slot.landed ? .21 * Math.sin(slot.settling * 13) * Math.exp(-slot.settling * 4) : 0
        slot.pivot.quaternion.setFromAxisAngle(slot.axis, slot.angle).multiply(roll.setFromAxisAngle(up, tilt))
        if (slot.landed && slot.speed === 0 && slot.settling > SETTLE_HOLD_SEC) {
          slot.fadeAge += dt
          const opacity = Math.max(0, 1 - slot.fadeAge / FADE_OUT_SEC)
          slot.barkMat.transparent = true
          slot.canopyMat.transparent = true
          slot.barkMat.opacity = opacity
          slot.canopyMat.opacity = opacity
          if (opacity <= 0) {
            slot.active = false
            slot.root.visible = false
          }
        }
      }
      for (const slot of this.leafPool) {
        if (!slot.active) continue
        slot.age += dt
        if (slot.age < 3.5) {
          drawLeafSlot(slot, slot.age)
        } else {
          slot.active = false
          slot.mesh.visible = false
        }
      }
      return
    }

    for (const tree of this.fallbackMoving) {
      if (tree.restoring > 0) {
        tree.restoring = Math.max(0, tree.restoring - dt)
        const t = 1 - tree.restoring / .58
        tree.trunk.quaternion.slerpQuaternions(tree.initial, identity, t * t * (3 - 2 * t))
        if (!tree.restoring) this.fallbackMoving.delete(tree)
        continue
      }
      tree.age += dt
      for (let left = Math.min(4, dt); left > 0 && tree.speed !== 0; left -= 1 / 90) {
        const step = Math.min(left, 1 / 90)
        tree.speed += 14.715 / tree.spec.height * Math.sin(tree.angle) * step
        tree.angle += tree.speed * step
        if (tree.angle < tree.limit) continue
        tree.angle = tree.limit
        tree.speed = tree.speed > .34 ? -tree.speed * .24 : 0
        tree.landed = true
      }
      if (tree.landed) tree.settling += dt
      const tilt = tree.landed ? .21 * Math.sin(tree.settling * 13) * Math.exp(-tree.settling * 4) : 0
      tree.trunk.quaternion.setFromAxisAngle(tree.axis, tree.angle).multiply(roll.setFromAxisAngle(up, tilt))
      if (tree.age < 3.5) tree.leaves?.draw(tree.age)
      else this.clearFallbackLeaves(tree)
      if (!tree.leaves && tree.landed && !tree.speed && tree.settling > 1.6) this.fallbackMoving.delete(tree)
    }
  }

  private resetFallbackTree(tree: FallbackTree, animate: boolean): void {
    this.fallen.delete(tree.spec.id)
    tree.root.userData.toppled = tree.splinters.visible = false
    this.clearFallbackLeaves(tree)
    tree.restoring = animate ? .58 : 0
    tree.initial.copy(tree.trunk.quaternion)
    if (animate) this.fallbackMoving.add(tree)
    else {
      this.fallbackMoving.delete(tree)
      tree.trunk.quaternion.identity()
    }
  }

  private clearInstancedPools(): void {
    for (const slot of this.fallingPool) {
      slot.active = false
      slot.treeId = ''
      slot.root.visible = false
    }
    for (const slot of this.stumpPool) {
      slot.active = false
      slot.treeId = ''
      slot.root.visible = false
    }
    for (const slot of this.leafPool) {
      slot.active = false
      slot.mesh.visible = false
    }
  }

  restore(animate = true): void {
    if (this.instancedMode) {
      this.clearInstancedPools()
      this.fallen.clear()
      this.ctx.world.restoreAllTreesVisual?.()
      return
    }
    for (const tree of this.fallbackTrees.values()) {
      if (this.fallen.has(tree.spec.id) || tree.restoring) this.resetFallbackTree(tree, animate)
    }
  }

  pruneProtected(): void {
    for (const [id, spec] of this.specs) {
      if (!this.isProtectedSpec(spec)) continue
      this.specs.delete(id)
      const key = cellKey(Math.floor(spec.position[0] / CELL_SIZE), Math.floor(spec.position[2] / CELL_SIZE))
      const bucket = this.grid.get(key)
      if (bucket) {
        const idx = bucket.indexOf(spec)
        if (idx >= 0) bucket.splice(idx, 1)
        if (!bucket.length) this.grid.delete(key)
      }
      if (this.instancedMode) {
        if (this.fallen.delete(id)) {
          this.ctx.world.setTreeVisible?.(id, true)
          for (const slot of this.fallingPool) if (slot.active && slot.treeId === id) { slot.active = false; slot.root.visible = false }
          for (const slot of this.stumpPool) if (slot.active && slot.treeId === id) { slot.active = false; slot.root.visible = false }
        }
      } else {
        const tree = this.fallbackTrees.get(id)
        if (tree) {
          this.resetFallbackTree(tree, false)
          this.fallbackTrees.delete(id)
          disposeTree(tree.root)
        }
      }
    }
  }

  hydrate(ids: readonly string[]): void {
    const desired = new Set(ids)
    if (this.instancedMode) {
      for (const id of [...this.fallen]) {
        if (!desired.has(id)) {
          this.fallen.delete(id)
          this.ctx.world.setTreeVisible?.(id, true)
          for (const slot of this.fallingPool) if (slot.active && slot.treeId === id) { slot.active = false; slot.root.visible = false }
          for (const slot of this.stumpPool) if (slot.active && slot.treeId === id) { slot.active = false; slot.root.visible = false }
        }
      }
      for (const id of desired) {
        const spec = this.specs.get(id)
        if (!spec || this.fallen.has(id) || this.isProtectedSpec(spec)) continue
        this.toppleSpec(spec, new Vector3(1, 0, 0), 0, true, false)
      }
      return
    }

    for (const [id, tree] of this.fallbackTrees) {
      if (desired.has(id) && !this.fallen.has(id) && !this.isProtectedSpec(tree.spec)) {
        this.toppleSpec(tree.spec, new Vector3(1, 0, 0), 0, true, false)
      } else if (!desired.has(id) && this.fallen.has(id)) {
        this.resetFallbackTree(tree, false)
      }
    }
  }

  dispose(): void {
    if (this.instancedMode && this.fallen.size > 0) {
      this.ctx.world.restoreAllTreesVisual?.()
    }
    this.clearInstancedPools()
    this.fallbackMoving.clear()
    this.fallen.clear()
    this.specs.clear()
    this.grid.clear()
    this.fallbackTrees.clear()

    for (const slot of this.fallingPool) {
      slot.barkMat.dispose()
      slot.canopyMat.dispose()
    }
    this.fallingPool.length = 0

    for (const slot of this.stumpPool) {
      slot.barkMat.dispose()
    }
    this.stumpPool.length = 0

    for (const slot of this.leafPool) {
      slot.mesh.dispose()
      slot.material.dispose()
    }
    this.leafPool.length = 0

    disposeTree(this.root)

    this.sharedAssets.trunkGeo.dispose()
    this.sharedAssets.cutRingGeo.dispose()
    this.sharedAssets.canopyGeo.dispose()
    this.sharedAssets.stumpGeo.dispose()
    this.sharedAssets.splinterGeo.dispose()
    this.sharedAssets.leafGeo.dispose()
    this.sharedAssets.cutWoodMat.dispose()
    this.sharedAssets.splinterMat.dispose()
  }
}
