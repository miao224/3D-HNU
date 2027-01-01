import {
  BufferGeometry, Color, ConeGeometry, Euler, Float32BufferAttribute, Group, InstancedMesh, Material,
  Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3,
} from 'three'
import type { Scene } from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { DestructibleTreeSpec, QualityTier, SolidBox, TreePrototypeSpec, Vec3 } from '../types/world'
import { assetURL, campusChunk } from './manifest'
import { disposeTree } from './presentation'
import { bedMatrix, understory } from './Understory'
import { canopy, leafMaterial } from './Canopy'
import { Greenery } from './Greenery'

interface TreeSlot {
  center: Vector3
  radius: number
  detail?: InstancedMesh
  bed?: Matrix4
  mesh: InstancedMesh
  index: number
  baseMatrix: Matrix4
  visible: boolean
  solid: SolidBox
}

const trunkRadius = (radius: number) => Math.max(.18, Math.min(.32, radius))

/** Measure the lower bark only, using the indexed prototype after glTF
 * dequantization. The 98th percentile rejects stray branches and root tips. */
function barkRadius(geometry: BufferGeometry): number {
  const positions = geometry.getAttribute('position'), index = geometry.index
  const widths: number[] = []
  for (let j = 0; j < (index?.count ?? positions.count); j++) {
    const i = index?.getX(j) ?? j
    if (positions.getY(i) >= 2.4) continue
    const radius = Math.hypot(positions.getX(i), positions.getZ(i))
    if (radius < .85) widths.push(radius)
  }
  if (!widths.length) return .22
  widths.sort((a, b) => a - b)
  const at = .98 * (widths.length - 1), a = widths[Math.floor(at)], b = widths[Math.ceil(at)]
  return trunkRadius(a + (b - a) * (at - Math.floor(at)))
}

const ZERO_MATRIX = new Matrix4().makeScale(0, 0, 0)

const SPECIES_PALETTE: Record<string, { bark: number; base: number; top: number }> = {
  camphor:   { bark: 0x6e4b32, base: 0x246233, top: 0x52a644 },
  courtyard: { bark: 0x765238, base: 0x2d6e36, top: 0x67b34a },
  ginkgo:    { bark: 0x785c42, base: 0xb69c28, top: 0xedd14a },
  willow:    { bark: 0x6b5139, base: 0x2f7a49, top: 0x66bd6a },
}

/** Tapered hanging branches baked once into the shared willow prototype.
 * They use the same instance matrix, shadow and destruction slot as the trunk. */
function addWillowFronds(geo: BufferGeometry): void {
  const positions = Array.from(geo.getAttribute('position').array)
  const colors = Array.from(geo.getAttribute('color').array)
  const triangles = Array.from(geo.index!.array)
  const tint = new Color()
  for (let i = 0; i < 64; ++i) {
    const angle = i * Math.PI / 32 + .037 * Math.sin(i * 2.1)
    const x = Math.cos(angle), z = Math.sin(angle)
    const length = 4.45 + Math.sin(i * 1.7) * .75 + Math.cos(i * .65) * .56
    const reach = 2.92 + .37 * Math.sin(3 * angle) + .18 * Math.cos(i * 1.9)
    const sway = .27 * Math.cos(i * 4.7)
    for (let step = 0; step <= 6; ++step) {
      const t = step / 6
      const y = 7.1 - length * t
      const r = 1.32 + (reach - 1.32) * (1 - (1 - t) ** 4) + .17 * Math.sin(4 * t)
      const w = (.155 + .032 * Math.cos(i * 2)) * (1 - .98 * t)
      const offset = sway * t + .055 * Math.sin(i + 7 * t)
      const index = positions.length / 3
      tint.setHex(i % 3 === 0 ? 0x83cb53 : 0x57af50).multiplyScalar(.85 + .21 * Math.sin(i * .87) + .28 * t)
      for (const s of [offset - w, offset + w]) {
        positions.push(x * r - z * s, y, z * r + x * s)
        colors.push(tint.r, tint.g, tint.b)
      }
      if (step) triangles.push(index - 2, index - 1, index, index, index - 1, index + 1)
    }
  }
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geo.setIndex(triangles)
}

/**
 * Safely dequantize Meshopt/KHR_mesh_quantization Int16/Uint16 interleaved vertex buffers
 * into clean Float32 world-scale metre geometry, and paint rich bark-vs-canopy vertex colors.
 * (Calling BufferGeometry.applyMatrix4 directly on normalized Int16 buffers clamps vertices to [-1, 1]!)
 */
function dequantizeTreeGeometry(node: Mesh, protoId: string, trunkHeight: number) {
  const src = node.geometry
  const posAttr = src.getAttribute('position')
  const count = posAttr.count
  const positions = new Float32Array(count * 3)
  const v = new Vector3()
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(posAttr, i).applyMatrix4(node.matrixWorld)
    positions[i * 3] = v.x
    positions[i * 3 + 1] = v.y
    positions[i * 3 + 2] = v.z
    if (v.y < minY) minY = v.y
    if (v.y > maxY) maxY = v.y
  }

  const palette = SPECIES_PALETTE[protoId] ?? SPECIES_PALETTE.camphor
  const barkCol = new Color(palette.bark)
  const baseCol = new Color(palette.base)
  const topCol = new Color(palette.top)
  const tmp = new Color()
  const colors = new Float32Array(count * 3)
  const canopyStart = Math.max(minY + 1.2, trunkHeight * 0.88)
  const canopySpan = Math.max(0.5, maxY - canopyStart)

  for (let i = 0; i < count; i++) {
    const x = positions[i * 3]
    const y = positions[i * 3 + 1]
    const z = positions[i * 3 + 2]
    const radial = Math.hypot(x, z)
    const isTrunk = y < canopyStart && radial < 0.85
    if (isTrunk) {
      const shade = 0.82 + 0.22 * Math.max(0, Math.min(1, (y - minY) / Math.max(0.5, canopyStart - minY)))
      tmp.copy(barkCol).multiplyScalar(shade)
    } else {
      const h = Math.max(0, Math.min(1, (y - canopyStart) / canopySpan))
      tmp.copy(baseCol).lerp(topCol, Math.pow(h, 0.85))
    }
    colors[i * 3] = tmp.r
    colors[i * 3 + 1] = tmp.g
    colors[i * 3 + 2] = tmp.b
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  if (src.index) {
    geo.setIndex(src.index.clone())
    if (protoId === 'willow') addWillowFronds(geo)
  }
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  const sprays = geo.index ? canopy(geo, count, protoId, barkCol) : undefined
  return { geo, sprays }
}

function createFallbackTreeGeometry(): { geometry: BufferGeometry; material: MeshStandardMaterial } {
  const geometry = new ConeGeometry(3.2, 8.8, 7)
  geometry.translate(0, 4.4, 0)
  const material = new MeshStandardMaterial({ color: 0x4c964d, roughness: 0.85 })
  return { geometry, material }
}

/**
 * Renders the solid trees in spatial batches, with at most four nearby leaf batches
 * (one per species prototype: camphor, courtyard, ginkgo, willow).
 * Supports instant per-tree hiding/restoring for explosion demolition.
 */
export class InstancedTrees {
  readonly group = new Group()
  private readonly batches: InstancedMesh[] = []
  private readonly slots = new Map<string, TreeSlot>()
  private readonly ownedGeometries: BufferGeometry[] = []
  private readonly ownedMaterials: Material[] = []
  readonly greenery = new Greenery()
  private readonly tufts = understory()
  private readonly details: InstancedMesh[] = [this.tufts]
  private readonly range = { value: 67 }
  private readonly eye = new Vector3()
  private dirty = true
  private moved = true
  private totalTriangles = 0

  constructor() {
    this.group.name = 'CampusTrees'
  }

  init(scene: Scene): void {
    scene.add(this.group, this.tufts)
  }

  async load(
    gltf: GLTFLoader,
    manifestUrl: URL,
    prototypes: TreePrototypeSpec[],
    trees: DestructibleTreeSpec[],
    signal: AbortSignal,
  ): Promise<void> {
    this.clear()
    if (!trees.length) return

    // Group trees by prototypeId (defaulting to the first prototype or 'camphor')
    const defaultProtoId = prototypes[0]?.id ?? 'camphor'
    const byProto = new Map<string, DestructibleTreeSpec[]>()
    for (const tree of trees) {
      const pid = tree.prototypeId ?? defaultProtoId
      let bucket = byProto.get(pid)
      if (!bucket) {
        bucket = []
        byProto.set(pid, bucket)
      }
      bucket.push(tree)
    }

    const protoMap = new Map(prototypes.map(p => [p.id, p]))
    const pos = new Vector3()
    const quat = new Quaternion()
    const euler = new Euler()
    const scaleVec = new Vector3()
    const tint = new Color()

    for (const [protoId, list] of byProto) {
      if (signal.aborted) return
      const spec = protoMap.get(protoId)
      let geometry: BufferGeometry | null = null
      let material: Material | null = null
      let detail: InstancedMesh | undefined

      if (spec) {
        try {
          const loaded = await gltf.loadAsync(assetURL(spec.url, manifestUrl))
          if (signal.aborted) {
            disposeTree(loaded.scene)
            return
          }
          loaded.scene.updateMatrixWorld(true)
          loaded.scene.traverse(node => {
            if (geometry || !(node instanceof Mesh)) return
            const { geo, sprays } = dequantizeTreeGeometry(node, protoId, spec.trunkHeight)
            const mat = new MeshStandardMaterial({
              color: 0xffffff,
              roughness: 0.84,
              metalness: 0.0,
              vertexColors: true,
            })
            if (sprays) {
              mat.map = this.greenery.atlas
              const leaves = leafMaterial(mat.map, this.range)
              this.ownedGeometries.push(sprays)
              this.ownedMaterials.push(leaves)
              detail = new InstancedMesh(sprays, leaves, list.length)
              detail.name = 'F_Sprays_' + protoId
              detail.receiveShadow = true
              detail.visible = false
              this.details.push(detail)
            }
            geometry = geo
            material = mat
          })
          disposeTree(loaded.scene)
        } catch {
          // Graceful fallback if prototype GLB cannot be loaded
        }
      }

      if (!geometry || !material) {
        const fb = createFallbackTreeGeometry()
        geometry = fb.geometry
        material = fb.material
      }

      this.ownedGeometries.push(geometry)
      this.ownedMaterials.push(material)

      // Share one immutable prototype. Match the original species order for
      // tinting. Only the local instance slot changes when a tree is felled.
      // Both the main view and the sun cull against their own frusta.
      const cells = new Map<string, number[]>()
      for (const [i, { position: [x, , z] }] of list.entries()) {
        const key = Math.floor(x / 128) + '/' + Math.floor(z / 128)
        let ids = cells.get(key)
        if (!ids) cells.set(key, ids = [])
        ids.push(i)
      }
      const bark = barkRadius(geometry)
      const hasVertexColors = Boolean(geometry.getAttribute('color'))
      const trisPerTree = (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3
      for (const ids of cells.values()) {
        const instanced = new InstancedMesh(geometry, material, ids.length)
        if (detail && ids[0] === 0) instanced.add(detail)
        instanced.name = 'F_Trees_' + protoId
        instanced.castShadow = true
        instanced.receiveShadow = true

        for (const [i, source] of ids.entries()) {
          const tree = list[source]
          const s = tree.scale ?? Math.max(0.75, Math.min(1.3, tree.height / 9.0))
          pos.set(tree.position[0], tree.position[1], tree.position[2])
          euler.set(0, tree.rotationY ?? 0, 0)
          quat.setFromEuler(euler)
          scaleVec.set(s, s, s)
          const baseMatrix = new Matrix4().compose(pos, quat, scaleVec)
          instanced.setMatrixAt(i, baseMatrix)
          if (hasVertexColors) {
            // Subtle natural per-tree brightness/warmth variation without muddying brown trunks
            const hash = ((source * 2654435761) >>> 0) % 100 / 100
            const shade = 0.88 + hash * 0.22
            tint.setRGB(shade, shade * (0.97 + (hash * 0.06)), shade * (0.94 + (1 - hash) * 0.08))
            instanced.setColorAt(i, tint)
          } else {
            instanced.setColorAt(i, tint.set(tree.colorHex))
          }
          const radius = trunkRadius(bark * s), halfHeight = Math.max(.1, tree.height * .44)
          const solid: SolidBox = {
            id: 'campus/' + campusChunk(pos.x, pos.z) + '/tree/' + tree.id, tag: 'tree-trunk',
            position: [pos.x, pos.y + halfHeight, pos.z], halfExtents: [radius, halfHeight, radius],
          }
          this.slots.set(tree.id, {
            mesh: instanced, index: i, baseMatrix, visible: true, solid,
            center: pos.clone(), radius: tree.canopyRadius, detail,
            bed: bedMatrix(tree.id, pos, tree.rotationY ?? 0),
          })
        }
        instanced.instanceMatrix.needsUpdate = true
        if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true
        instanced.computeBoundingSphere()

        this.totalTriangles += Math.round(trisPerTree) * instanced.count
        this.batches.push(instanced)
        this.group.add(instanced)
      }
    }
    this.dirty = true
  }

  follow([x,y,z]: Vec3) {
    if ((x-this.eye.x)**2 + (y-this.eye.y)**2 + (z-this.eye.z)**2 < 36) return
    this.eye.set(x,y,z)
    this.moved = true
  }

  // Collapse multiple destruction events into one refresh, before rendering.
  update() {
    if (!this.dirty && !this.moved) return
    if (this.dirty) this.greenery.refresh(this.slots.values())
    this.dirty = this.moved = false
    for (const mesh of this.details) mesh.count = 0
    if (this.range.value) {
      for (const { visible, center, detail, baseMatrix, bed } of this.slots.values()) {
        if (!visible) continue
        const d2 = center.distanceToSquared(this.eye)
        if (bed && d2 < 48**2) this.tufts.setMatrixAt(this.tufts.count++, bed)
        if (detail && d2 < this.range.value**2) detail.setMatrixAt(detail.count++, baseMatrix)
      }
    }
    for (const mesh of this.details) {
      mesh.visible = mesh.count > 0
      if (!mesh.visible) continue
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16)
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  }

  setQuality(tier: QualityTier): void {
    const range = tier === 'low' ? 0 : tier === 'high' ? 98 : 67
    if (range !== this.range.value) {
      this.range.value = range
      this.greenery.setEnabled(range > 0)
      this.dirty = true
    }
    for (const batch of this.batches) {
      batch.castShadow = tier !== 'low'
    }
  }

  getSolidColliders(): SolidBox[] {
    const result: SolidBox[] = []
    for (const slot of this.slots.values()) if (slot.visible) result.push(slot.solid)
    return result
  }

  setTreeVisible(treeId: string, visible: boolean): SolidBox | undefined {
    const slot = this.slots.get(treeId)
    if (!slot || slot.visible === visible) return
    slot.visible = visible
    this.dirty = true
    slot.mesh.setMatrixAt(slot.index, visible ? slot.baseMatrix : ZERO_MATRIX)
    slot.mesh.instanceMatrix.addUpdateRange(slot.index * 16, 16)
    slot.mesh.instanceMatrix.needsUpdate = true
    return slot.solid
  }

  restoreAllTreesVisual(): SolidBox[] {
    const restored: SolidBox[] = []
    for (const [id, slot] of this.slots) {
      if (!slot.visible) restored.push(this.setTreeVisible(id, true)!)
    }
    return restored
  }

  getStats(): { meshes: number; triangles: number } {
    let meshes = this.batches.length, triangles = this.totalTriangles
    for (const mesh of this.details) {
      if (mesh.visible) {
        meshes++
        triangles += mesh.count * mesh.geometry.index!.count / 3
      }
    }
    return { meshes, triangles }
  }

  get count(): number {
    return this.slots.size
  }

  clear(): void {
    for (const mesh of this.details) if (mesh !== this.tufts) mesh.dispose()
    this.details.length = 1
    this.tufts.visible = false
    this.tufts.count = 0
    this.dirty = true
    for (const batch of this.batches) {
      batch.dispose()
      batch.removeFromParent()
    }
    for (const geo of this.ownedGeometries) geo.dispose()
    for (const mat of this.ownedMaterials) mat.dispose()
    this.batches.length = 0
    this.ownedGeometries.length = 0
    this.ownedMaterials.length = 0
    this.slots.clear()
    this.totalTriangles = 0
  }

  dispose(): void {
    this.clear()
    this.tufts.removeFromParent()
    this.tufts.geometry.dispose()
    this.tufts.material.dispose()
    this.tufts.dispose()
    this.greenery.dispose()
    this.group.removeFromParent()
    this.group.clear()
  }
}
