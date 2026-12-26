import {
  Box3, Color, InstancedMesh, Material, Matrix4, Mesh, MeshStandardMaterial,
  Texture, Vector3,
} from 'three'
import type { Object3D } from 'three'
import type { QualityTier, Vec3 } from '../types/world'
import { FOG_FAR_BY_TIER } from './AnimeAtmosphere'
import { lampGlow } from './lampGlow'

interface Grove {
  mesh: InstancedMesh
  matrices: Float32Array
  centers: Float32Array
  far: boolean
}

interface FadeBatch {
  materials: MeshStandardMaterial[]
  progress: number
}

const foliage = /^(?:F_)|leaf|foliage|tree|hedge|shrub|树|枝叶/i

function prepare(material: Material, leaves: boolean): void {
  if (!(material instanceof MeshStandardMaterial)) return
  const color = material.color
  const hsl = color.getHSL({ h: 0, s: 0, l: 0 })
  if (hsl.l < .88) color.offsetHSL(0, .022, hsl.l < .19 ? .022 : .008)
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
 * Fog-synced visibility and smooth chunk fade-in: architecture culls ONLY beyond
 * fog.far * 1.15 so distant buildings dissolve softly into anime mist with ZERO pop-in.
 */
export class CampusPresentation {
  private readonly groves: Grove[] = []
  private readonly tiles: Array<{ mesh: Mesh, bounds: Box3, detail: boolean }> = []
  private readonly materials = new Set<Material>()
  private readonly glow = new Map<MeshStandardMaterial, number>()
  private readonly halos: Array<NonNullable<ReturnType<typeof lampGlow>>> = []
  private readonly fading: FadeBatch[] = []
  private readonly last = new Vector3(Infinity, Infinity, Infinity)
  private readonly position = new Vector3()
  private tier: QualityTier = 'medium'
  private evening = 0
  private lastFogFar = FOG_FAR_BY_TIER.medium
  private meshCount = 0
  private triangleCount = 0

  add(root: Object3D, replaced?: Set<Mesh>, smoothFade = false): void {
    root.updateWorldMatrix(true, true)
    const variants = new Map<Material, Map<string, Material>>()
    const fadeMaterials: MeshStandardMaterial[] = []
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
      if (material instanceof MeshStandardMaterial) {
        if (role === 'lamp' || role === 'window') {
          const gain = role === 'lamp' ? 1.7 : .68
          material.emissive = new Color(role === 'lamp' ? 0xffac4d : 0xffbf79)
          material.emissiveIntensity = this.evening * gain
          this.glow.set(material, gain)
        }
        if (smoothFade && !material.transparent && role !== 'leaves') {
          material.transparent = true
          material.opacity = 0.05
          fadeMaterials.push(material)
        }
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
      this.meshCount++
      const idxCount = mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position')?.count ?? 0
      this.triangleCount += Math.round(idxCount / 3)
      if (mesh instanceof InstancedMesh) this.groves.push(grove(mesh))
      else this.tiles.push({
        mesh, bounds: new Box3().setFromObject(mesh),
        detail: /^[DF]_/.test(mesh.name),
      })
    })
    for (const [original, cache] of variants) if (!cache.has('base')) original.dispose()

    if (fadeMaterials.length) {
      this.fading.push({ materials: fadeMaterials, progress: 0 })
    }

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

  update(evening: number, dt = 0, fogFar?: number): void {
    // Advance smooth chunk fade-in transitions and restore opaque state cleanly
    if (this.fading.length && dt > 0) {
      for (let i = this.fading.length - 1; i >= 0; i--) {
        const batch = this.fading[i]
        batch.progress = Math.min(1, batch.progress + dt / 0.45)
        const alpha = batch.progress * batch.progress * (3 - 2 * batch.progress)
        for (const m of batch.materials) {
          if (batch.progress >= 1) {
            m.opacity = 1
            m.transparent = false
            m.needsUpdate = true
          } else {
            m.opacity = 0.05 + 0.95 * alpha
          }
        }
        if (batch.progress >= 1) this.fading.splice(i, 1)
      }
    }

    if (this.evening !== evening) {
      for (const [m, gain] of this.glow) m.emissiveIntensity = evening * gain
      for (const halo of this.halos) {
        halo.visible = evening > 0
        halo.material.uniforms.strength.value = evening
      }
      this.evening = evening
    }

    const effectiveFog = fogFar ?? FOG_FAR_BY_TIER[this.tier]
    const fogChanged = Math.abs(effectiveFog - this.lastFogFar) > 8
    if (!fogChanged && this.position.distanceToSquared(this.last) < 16) return
    this.last.copy(this.position)
    this.lastFogFar = effectiveFog

    const { x, y, z } = this.position
    // Architecture dissolves 100% into mist BEFORE culling (1.15x fogFar) -> ZERO pop-in!
    const architecture = effectiveFog * 1.15
    const surfaceRange = effectiveFog * 1.25
    const trim = effectiveFog * 0.92
    for (const { mesh, bounds, detail } of this.tiles) {
      const range = detail ? trim : mesh.name.startsWith('S_') ? surfaceRange : architecture
      mesh.visible = bounds.distanceToPoint(this.position) <= range
    }
    for (const { mesh, matrices, centers, far } of this.groves) {
      const limit = far ? effectiveFog * 1.15 : effectiveFog * 1.05
      mesh.castShadow = !far && this.tier !== 'low'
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

  getStats(): { meshes: number; triangles: number } {
    return { meshes: this.meshCount, triangles: this.triangleCount }
  }

  dispose(): void {
    // Properly dispose lampGlow geometries and ShaderMaterials on teardown!
    for (const halo of this.halos) {
      halo.geometry.dispose()
      halo.material.dispose()
      halo.removeFromParent()
    }
    this.halos.length = 0
    this.fading.length = 0
    this.materials.clear()
    this.glow.clear()
    this.tiles.length = 0
    this.groves.length = 0
    this.meshCount = 0
    this.triangleCount = 0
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
