import {
  Box3, Color, InstancedMesh, Material, Matrix4, Mesh, MeshStandardMaterial,
  Texture, Vector3,
} from 'three'
import type { Object3D } from 'three'
import { QUALITY_CONFIG } from '../core/QualityConfig'
import type { QualityTier, Vec3 } from '../types/world'
import { lampGlow } from './lampGlow'

interface Grove {
  mesh: InstancedMesh
  matrices: Float32Array
  centers: Float32Array
  far: boolean
}

const foliage = /^(?:F_)|leaf|foliage|tree|hedge|shrub|树|枝叶/i

function prepare(material: Material, leaves: boolean): void {
  if (!(material instanceof MeshStandardMaterial)) return
  const color = material.color
  const hsl = color.getHSL({ h: 0, s: 0, l: 0 })
  if (hsl.l < .88) color.offsetHSL(0, .022, hsl.l < .19 ? .022 : .008)
  // The baked pigments use vertex colours, with mostly white base factors.
  // A little bounced light keeps the near-black underside of eaves readable.
  material.roughness = Math.max(material.roughness, .59)
  if (material.map) material.map.anisotropy = 4
  if (leaves || foliage.test(material.name)) {
    material.alphaTest = Math.max(material.alphaTest, .36)
    material.transparent = false
    material.depthWrite = true
  }
}

function grove(mesh: InstancedMesh): Grove {
  const matrices = new Float32Array(mesh.instanceMatrix.array)
  const centers = new Float32Array(mesh.count * 3)
  const matrix = new Matrix4()
  const center = new Vector3()
  for (let i = 0; i < mesh.count; i++) {
    matrix.fromArray(matrices, i * 16).premultiply(mesh.matrixWorld)
    center.setFromMatrixPosition(matrix).toArray(centers, i * 3)
  }
  return { mesh, matrices, centers, far: mesh.name.includes('_far_') }
}

/**
 * Source groves can span a kilometre. Keep only nearby instances in the draw
 * range and rebuild it after walking several metres, including after teleports.
 */
export class CampusPresentation {
  private readonly groves: Grove[] = []
  private readonly tiles: Array<{ mesh: Mesh, bounds: Box3, detail: boolean }> = []
  private readonly materials = new Set<Material>()
  private readonly glow = new Map<MeshStandardMaterial, number>()
  private readonly halos: Array<NonNullable<ReturnType<typeof lampGlow>>> = []
  private readonly last = new Vector3(Infinity, Infinity, Infinity)
  private readonly position = new Vector3()
  private tier: QualityTier = 'medium'
  private evening = 0

  add(root: Object3D, replaced?: Set<Mesh>): void {
    root.updateWorldMatrix(true, true)
    // glTF may reuse the same base material on a wall, leaves and a lamp.
    // Share a variant within each role so emission never leaks onto masonry.
    const variants = new Map<Material, Map<string, Material>>()
    const variant = (original: Material, role: string): Material => {
      let cache = variants.get(original)
      if (!cache) {
        cache = new Map()
        variants.set(original, cache)
      }
      const cached = cache.get(role)
      if (cached) return cached
      const material = role === 'base' ? original : original.clone()
      cache.set(role, material)
      prepare(material, role === 'leaves')
      this.materials.add(material)
      if (material instanceof MeshStandardMaterial && (role === 'lamp' || role === 'window')) {
        const gain = role === 'lamp' ? 1.7 : .68
        material.emissive = new Color(role === 'lamp' ? 0xffac4d : 0xffbf79)
        material.emissiveIntensity = this.evening * gain
        this.glow.set(material, gain)
      }
      return material
    }
    root.traverse(mesh => {
      if (!(mesh instanceof Mesh) || replaced?.has(mesh)) return
      const role = /^D_(Glow|Lantern)/.test(mesh.name) ? 'lamp'
        : /^B_.*_Glow/.test(mesh.name) ? 'window' : foliage.test(mesh.name) ? 'leaves' : 'base'
      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map(m => variant(m, role)) : variant(mesh.material, role)
      mesh.receiveShadow = true
      mesh.castShadow = !/^S_|^D_Signs|^D_Glow|^D_Calligraphy/.test(mesh.name)
      if (mesh instanceof InstancedMesh) this.groves.push(grove(mesh))
      else this.tiles.push({
        mesh, bounds: new Box3().setFromObject(mesh),
        detail: /^[DF]_/.test(mesh.name),
      })
    })
    for (const [original, cache] of variants) if (!cache.has('base')) original.dispose()
    const halo = lampGlow(root)
    if (halo) {
      this.halos.push(halo)
      halo.visible = this.evening > 0
      halo.material.uniforms.strength.value = this.evening
    }
    this.last.x = Infinity
  }

  setQuality(tier: QualityTier): void {
    this.tier = tier
    this.last.x = Infinity
    for (const m of this.materials) {
      if (m instanceof MeshStandardMaterial && m.map) {
        const anisotropy = { low: 1, medium: 4, high: 8 }[tier]
        if (m.map.anisotropy !== anisotropy) {
          m.map.anisotropy = anisotropy
          m.map.needsUpdate = true
        }
      }
    }
  }

  follow(position: Vec3): void {
    this.position.fromArray(position)
  }

  update(evening: number): void {
    if (this.evening !== evening) {
      for (const [m, gain] of this.glow) m.emissiveIntensity = evening * gain
      for (const halo of this.halos) {
        halo.visible = evening > 0
        halo.material.uniforms.strength.value = evening
      }
      this.evening = evening
    }
    if (this.position.distanceToSquared(this.last) < 36) return
    this.last.copy(this.position)
    const { x, y, z } = this.position
    const distance = QUALITY_CONFIG[this.tier].viewDistance
    const architecture = { low: 150, medium: 320, high: 610 }[this.tier]
    const trim = { low: 68, medium: 108, high: 178 }[this.tier]
    for (const { mesh, bounds, detail } of this.tiles) {
      const range = detail ? trim : mesh.name.startsWith('S_') ? distance + 10 : architecture
      mesh.visible = bounds.distanceToPoint(this.position) <= range
    }
    for (const { mesh, matrices, centers, far } of this.groves) {
      const limit = distance * (far ? .84 : .68)
      mesh.castShadow = !far || this.tier === 'high'
      let n = 0
      for (let i = 0; i < centers.length / 3; i++) {
        const dx = centers[i * 3] - x
        const dy = centers[i * 3 + 1] - y
        const dz = centers[i * 3 + 2] - z
        if (dx * dx + dy * dy + dz * dz > limit * limit) continue
        mesh.instanceMatrix.array.set(matrices.subarray(i * 16, i * 16 + 16), n++ * 16)
      }
      mesh.visible = n > 0
      mesh.count = n
      if (!n) continue
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  }

  dispose(): void {
    this.materials.clear()
    this.glow.clear()
    this.halos.length = 0
    this.tiles.length = 0
    this.groves.length = 0
  }
}

/** GLTFLoader may share geometry, materials, textures and ImageBitmaps across meshes. */
export function disposeTree(root: Object3D): void {
  const materials = new Set<Material>()
  const maps = new Set<Texture>()
  const images = new Set<ImageBitmap>()
  const geometries = new Set<Mesh['geometry']>()
  root.traverse(mesh => {
    if (!(mesh instanceof Mesh)) return
    geometries.add(mesh.geometry)
    if (mesh instanceof InstancedMesh) mesh.dispose()
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m)
  })
  for (const geometry of geometries) geometry.dispose()
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) maps.add(value)
    material.dispose()
  }
  for (const map of maps) {
    if (typeof ImageBitmap !== 'undefined' && map.image instanceof ImageBitmap) images.add(map.image)
    map.dispose()
  }
  for (const image of images) image.close()
  root.removeFromParent()
  root.clear()
}
