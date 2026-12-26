import {
  Color, ConeGeometry, CylinderGeometry, DynamicDrawUsage, Group, InstancedMesh,
  Object3D, Quaternion, Shape, ShapeGeometry, SphereGeometry, Vector3,
} from 'three'
import type { DemolitionEvent, GameplayAction, GameplayContext } from '../types/gameplay'
import type { DestructibleTreeSpec, Vec3 } from '../types/world'
import { blast, BlastRules } from './BlastRules'
import { ink } from './Effects'
import { disposeTree, Model, seededRandom, TAU } from './geometry'

const up = new Vector3(0, 1, 0)
const identity = new Quaternion()
const roll = new Quaternion()
const leafCount = 44

function buildTree(spec: DestructibleTreeSpec) {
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
    leaves: undefined as ReturnType<typeof leafBurst> | undefined,
  }
}

type Tree = ReturnType<typeof buildTree>

function leafBurst(spec: DestructibleTreeSpec, away: Vector3) {
  const shape = new Shape()
  shape.moveTo(0, -.82)
  shape.quadraticCurveTo(-.87, .13, 0, 1)
  shape.quadraticCurveTo(.69, .26, 0, -.82)
  const mesh = new InstancedMesh(new ShapeGeometry(shape, 4), ink(0xffffff), leafCount)
  mesh.name = 'fluttering-leaves'
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  mesh.frustumCulled = false
  const random = seededRandom(spec.id + '-leaves')
  const body = new Object3D()
  const leaves = Array.from({ length: leafCount }, (_, i) => {
    const a = TAU * random(), radius = (.34 + random() * 1.4) * spec.canopyRadius
    const color = new Color(i % 7 ? spec.colorHex : 0xffc268).offsetHSL(0, .06, random() * .17)
    mesh.setColorAt(i, color)
    return {
      x: Math.sin(a) * radius, z: Math.cos(a) * radius, phase: a,
      lift: .8 + random() * 2.2, fall: 2 + random() * 1.48, spin: 4 + 8 * random(),
    }
  })
  function draw(age: number) {
    leaves.forEach(({ x, z, phase, lift, fall, spin }, i) => {
      const t = Math.min(1, age / fall)
      const wind = t * (2 - t)
      const y = spec.height * .68 * (1 - t * t) + 4 * lift * t * (1 - t)
      body.position.set(
        x * (.28 + .72 * wind) + away.x * 2 * wind + .39 * Math.sin(spin * age + phase),
        .035 + y,
        z * (.28 + .72 * wind) + away.z * 2 * wind + .39 * Math.cos(spin * age + phase),
      )
      body.rotation.set(phase + age * spin, t * 9 + phase, t * spin)
      body.scale.setScalar(.116 * Math.min(1, (1 - t) * 6))
      body.updateMatrix()
      mesh.setMatrixAt(i, body.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
  }
  draw(0)
  return { mesh, draw }
}

/** The stump is the hinge. The centre of mass accelerates under gravity,
 * rebounds at ground contact, then damps into the resting orientation. */
export class DestructibleTrees {
  private readonly root = new Group()
  private readonly trees = new Map<string, Tree>()
  private readonly moving = new Set<Tree>()
  private readonly fallen = new Set<string>()

  constructor(
    private readonly ctx: GameplayContext,
    private readonly rules = new BlastRules(ctx.world.getLandmarks()),
  ) {
    this.root.name = 'destructible-grove'
    for (const spec of ctx.world.getDestructibleTrees?.() ?? []) {
      const { id, height, canopyRadius: radius, position } = spec
      if (!Number.isFinite(height + radius) || height <= 0 || radius <= 0 || this.trees.has(id)) continue
      // Bound all possible fall directions, the crown, the rolling tip and the
      // entire leaf fan. This same envelope applies to late-join snapshots.
      if (this.rules.zone(position, this.extent(spec))) continue
      const tree = buildTree(spec)
      this.trees.set(id, tree)
      this.root.add(tree.root)
    }
    ctx.scene.add(this.root)
  }

  get toppledIds(): string[] { return [...this.fallen] }
  get count(): number { return this.fallen.size }

  blast(event: DemolitionEvent): number {
    if (this.rules.impact(event.origin, event.weapon, event.radius)) return 0
    let hits = 0
    for (const tree of this.trees.values()) {
      const { id, position: [x, y, z], height } = tree.spec
      if (this.fallen.has(id)) continue
      const dx = x - event.origin[0], dz = z - event.origin[2]
      const dy = Math.max(0, y - event.origin[1], event.origin[1] - y - height)
      const d = Math.hypot(dx, dy, dz)
      if (d > event.radius + 2.5 || this.rules.zone(tree.spec.position, this.extent(tree.spec))) continue
      const intensity = 1 - d / (event.radius + 2.5)
      const away = new Vector3(dx, 0, dz)
      this.topple(tree, away, intensity)
      const session = this.ctx.network.getSession()
      if (session.isHost && session.status === 'connected') {
        this.ctx.network.sendAction({
          type: 'tree-topple', treeId: id, origin: event.origin, impulse: away.multiplyScalar(intensity).toArray(),
        })
      }
      hits++
    }
    return hits
  }

  applyTopple({ treeId, origin, impulse }: Extract<GameplayAction, { type: 'tree-topple' }>): void {
    const tree = this.trees.get(treeId)
    if (!tree || this.fallen.has(treeId) || !origin || !impulse?.every(Number.isFinite)) return
    const { position } = tree.spec
    if (this.rules.zone(origin) || this.rules.zone(position, this.extent(tree.spec))) return
    const distance = Math.hypot(position[0] - origin[0], position[2] - origin[2])
    if (distance > blast['shock-grenade'].radius + 2.5) return
    const away = new Vector3(impulse[0], 0, impulse[2])
    this.topple(tree, away, Math.min(1, away.length()))
  }

  private extent({ height, canopyRadius: radius }: DestructibleTreeSpec): number {
    return Math.max(height + radius * 1.4, radius * 1.74 + 2.8, height * .68 + 3.4)
  }

  private topple(tree: Tree, away: Vector3, intensity: number, instant = false): void {
    const { spec, root, axis, trunk, splinters, cut } = tree
    if (!away.lengthSq()) away.set(1, 0, 0)
    away.normalize()
    axis.crossVectors(up, away).normalize()
    this.fallen.add(spec.id)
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
    this.ctx.sound.play('tree-fall', spec.position)
    tree.leaves = leafBurst(spec, away)
    root.add(tree.leaves.mesh)
    this.moving.add(tree)
  }

  private clearLeaves(tree: Tree): void {
    if (tree.leaves) disposeTree(tree.leaves.mesh)
    tree.leaves = undefined
  }

  update(dt: number): void {
    for (const tree of this.moving) {
      if (tree.restoring > 0) {
        tree.restoring = Math.max(0, tree.restoring - dt)
        const t = 1 - tree.restoring / .58
        tree.trunk.quaternion.slerpQuaternions(tree.initial, identity, t * t * (3 - 2 * t))
        if (!tree.restoring) this.moving.delete(tree)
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
      else this.clearLeaves(tree)
      if (!tree.leaves && tree.landed && !tree.speed && tree.settling > 1.6) this.moving.delete(tree)
    }
  }

  private reset(tree: Tree, animate: boolean): void {
    this.fallen.delete(tree.spec.id)
    tree.root.userData.toppled = tree.splinters.visible = false
    this.clearLeaves(tree)
    tree.restoring = animate ? .58 : 0
    tree.initial.copy(tree.trunk.quaternion)
    if (animate) this.moving.add(tree)
    else {
      this.moving.delete(tree)
      tree.trunk.quaternion.identity()
    }
  }

  restore(animate = true): void {
    for (const tree of this.trees.values()) {
      if (this.fallen.has(tree.spec.id) || tree.restoring) this.reset(tree, animate)
    }
  }

  pruneProtected(): void {
    for (const [id, tree] of this.trees) {
      if (!this.rules.zone(tree.spec.position, this.extent(tree.spec))) continue
      this.reset(tree, false)
      this.trees.delete(id)
      disposeTree(tree.root)
    }
  }

  hydrate(ids: readonly string[]): void {
    const desired = new Set(ids)
    for (const [id, tree] of this.trees) {
      if (desired.has(id) && !this.fallen.has(id) && !this.rules.zone(tree.spec.position, this.extent(tree.spec))) {
        this.topple(tree, new Vector3(1, 0, 0), 0, true)
      } else if (!desired.has(id) && this.fallen.has(id)) this.reset(tree, false)
    }
  }

  dispose(): void {
    this.moving.clear()
    this.fallen.clear()
    this.trees.clear()
    disposeTree(this.root)
  }
}
