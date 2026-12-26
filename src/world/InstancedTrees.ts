import {
  BufferGeometry, Color, ConeGeometry, Euler, Group, InstancedMesh, Material,
  Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3,
} from 'three'
import type { Scene } from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { DestructibleTreeSpec, QualityTier, TreePrototypeSpec } from '../types/world'
import { assetURL } from './manifest'
import { disposeTree } from './presentation'

interface TreeSlot {
  mesh: InstancedMesh
  index: number
  baseMatrix: Matrix4
  visible: boolean
}

const ZERO_MATRIX = new Matrix4().makeScale(0, 0, 0)

function createFallbackTreeGeometry(): { geometry: BufferGeometry; material: MeshStandardMaterial } {
  const geometry = new ConeGeometry(3.2, 8.8, 7)
  geometry.translate(0, 4.4, 0)
  const material = new MeshStandardMaterial({ color: 0x4c964d, roughness: 0.85 })
  return { geometry, material }
}

/**
 * Renders ALL 600-900 real DigitalHNU campus trees in just 4 InstancedMesh draw calls
 * (one per species prototype: camphor, courtyard, ginkgo, willow).
 * Supports instant per-tree hiding/restoring for explosion demolition.
 */
export class InstancedTrees {
  readonly group = new Group()
  private readonly batches: InstancedMesh[] = []
  private readonly slots = new Map<string, TreeSlot>()
  private readonly ownedGeometries: BufferGeometry[] = []
  private readonly ownedMaterials: Material[] = []
  private totalTriangles = 0

  constructor() {
    this.group.name = 'CampusTrees'
  }

  init(scene: Scene): void {
    scene.add(this.group)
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
            const geo = node.geometry.clone()
            geo.applyMatrix4(node.matrixWorld)
            const srcMat = Array.isArray(node.material) ? node.material[0] : node.material
            const mat = srcMat.clone()
            if (mat instanceof MeshStandardMaterial) {
              mat.roughness = Math.max(mat.roughness, 0.78)
              mat.vertexColors = Boolean(geo.getAttribute('color'))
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

      const instanced = new InstancedMesh(geometry, material, list.length)
      instanced.name = 'F_Trees_' + protoId
      instanced.castShadow = true
      instanced.receiveShadow = true
      instanced.frustumCulled = false

      const hasVertexColors = Boolean(geometry.getAttribute('color'))
      for (let i = 0; i < list.length; i++) {
        const tree = list[i]
        const s = tree.scale ?? Math.max(0.75, Math.min(1.3, tree.height / 9.0))
        pos.set(tree.position[0], tree.position[1], tree.position[2])
        euler.set(0, tree.rotationY ?? 0, 0)
        quat.setFromEuler(euler)
        scaleVec.set(s, s, s)
        const baseMatrix = new Matrix4().compose(pos, quat, scaleVec)
        instanced.setMatrixAt(i, baseMatrix)
        if (!hasVertexColors) {
          instanced.setColorAt(i, tint.set(tree.colorHex))
        }
        this.slots.set(tree.id, { mesh: instanced, index: i, baseMatrix, visible: true })
      }
      instanced.instanceMatrix.needsUpdate = true
      if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true
      instanced.computeBoundingSphere()

      const trisPerTree = (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3
      this.totalTriangles += Math.round(trisPerTree)
      this.batches.push(instanced)
      this.group.add(instanced)
    }
  }

  setQuality(tier: QualityTier): void {
    for (const batch of this.batches) {
      batch.castShadow = tier !== 'low'
    }
  }

  setTreeVisible(treeId: string, visible: boolean): void {
    const slot = this.slots.get(treeId)
    if (!slot || slot.visible === visible) return
    slot.visible = visible
    slot.mesh.setMatrixAt(slot.index, visible ? slot.baseMatrix : ZERO_MATRIX)
    slot.mesh.instanceMatrix.needsUpdate = true
  }

  restoreAllTreesVisual(): void {
    const dirty = new Set<InstancedMesh>()
    for (const slot of this.slots.values()) {
      if (slot.visible) continue
      slot.visible = true
      slot.mesh.setMatrixAt(slot.index, slot.baseMatrix)
      dirty.add(slot.mesh)
    }
    for (const mesh of dirty) {
      mesh.instanceMatrix.needsUpdate = true
    }
  }

  getStats(): { meshes: number; triangles: number } {
    return { meshes: this.batches.length, triangles: this.totalTriangles }
  }

  get count(): number {
    return this.slots.size
  }

  clear(): void {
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
    this.group.removeFromParent()
    this.group.clear()
  }
}
