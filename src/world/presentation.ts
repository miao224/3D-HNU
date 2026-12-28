import {
  Box3, Color, InstancedBufferAttribute, InstancedMesh, Material, Matrix4, Mesh, MeshStandardMaterial,
  Sphere, Texture, Vector3,
} from 'three'
import type { Object3D } from 'three'
import type { QualityTier, Vec3 } from '../types/world'
import { FOG_FAR_BY_TIER } from './AnimeAtmosphere'
import { lampGlow } from './lampGlow'
import { InteriorClearance } from './InteriorClearance'

interface Bin {
  mesh: InstancedMesh
  bounds: Box3
  profiles: boolean
  distantCount: number
  trimmed: boolean
  far: boolean
}

interface FadeBatch {
  materials: MeshStandardMaterial[]
  progress: number
}

const foliage = /^(?:F_)|leaf|foliage|tree|hedge|shrub|树|枝叶/i

/** Preserve the surveyed waterline and the artist's colour. Add small,
 * view-dependent ripples directly to the existing water pass. */
function waterSurface(material: MeshStandardMaterial, time: { value: number }) {
  material.onBeforeCompile = shader => {
    shader.uniforms.waveSeconds = time
    shader.vertexShader = 'varying vec3 vLake;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\nvLake = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = 'varying vec3 vLake;\nuniform float waveSeconds;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `#include <color_fragment>
      vec2 site = vLake.xz;
      vec3 eye = cameraPosition - vLake;
      float distanceFade = 1.0 - smoothstep(22.0, 115.0, length(eye));
      float sky = pow(1.0 - abs(normalize(eye).y), 3.0);
      float a = sin(dot(site, vec2(.38, 2.25)) + waveSeconds * .74 + sin(site.x * .71));
      float b = sin(dot(site, vec2(1.6, -3.3)) - waveSeconds * .63 + a);
      float c = sin(dot(site, vec2(.78, 9.3)) + waveSeconds * 1.2 + b);
      float crest = smoothstep(2.56, 2.95, a + b + c);
      diffuseColor.rgb *= mix(vec3(.64, .88, .96), vec3(1.22, 1.1, 1.13), sky);
      diffuseColor.rgb += distanceFade * (vec3(.012, .023, .031) * (a + b) + crest * vec3(.32, .27, .22));`)
  }
}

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

// Keep long beams and wall panels at the architecture horizon. Only short
// mouldings and fittings get a closer horizon, in immutable spatial batches.
const CELL_METRES = 160
const TRIM_RANGE = { low: 70, medium: 95, high: 120 }
const TRIM_HYSTERESIS = 8

function partition(source: InstancedMesh): Bin[] {
  if (!/^B_Profiles_(?:box|tube.*|taper.*)$/i.test(source.name) || !source.parent) return [bin(source)]
  const matrix = new Matrix4(), center = new Vector3()
  const groups = new Map<string, { large: number[]; small: number[] }>()
  source.geometry.computeBoundingBox()
  const geometryBox = source.geometry.boundingBox
  if (!geometryBox) return [bin(source)]
  const pivot = geometryBox.getCenter(new Vector3())
  const size = geometryBox.getSize(new Vector3())
  const span = new Vector3()
  const triangles = Math.max(1, Math.round((source.geometry.index?.count ?? source.geometry.getAttribute('position')?.count ?? 0) / 3))
  // Large profiles stay together. Only genuinely high-face small profiles are
  // spatially split so the common low-face fittings do not create fragments.
  // Campus tube/taper prototypes are intentionally low-poly. Bucket them by
  // the total triangle budget represented by the source, rather than by the
  // triangle count of one prototype.
  const highFaceSmall = source.name.toLowerCase() === 'b_profiles_box'
    || triangles * source.count >= 120_000
  const color = source.instanceColor
  for (let i = 0; i < source.count; i++) {
    source.getMatrixAt(i, matrix)
    matrix.premultiply(source.matrixWorld)
    span.setFromMatrixScale(matrix).multiply(size)
    center.copy(pivot).applyMatrix4(matrix)
    const small = Math.max(span.x, span.y, span.z) <= 4
    const key = !small || !highFaceSmall ? 'large'
      : `${Math.floor(center.x / CELL_METRES)},${Math.floor(center.z / CELL_METRES)}`
    let group = groups.get(key)
    if (!group) groups.set(key, group = { large: [], small: [] })
    ;(small ? group.small : group.large).push(i)
  }
  // Avoid rebuilding when every instance belongs to one immutable bucket,
  // including the all-small low-face case.
  if (groups.size === 1) {
    const only = [...groups.values()][0]
    if (!only.large.length || !only.small.length) return [bin(source, only.large.length)]
  }
  const batches: Bin[] = []
  const orderedGroups = [...groups.values()].sort((a, b) =>
    (a.large.length ? 0 : 1) - (b.large.length ? 0 : 1))
  for (const { large, small } of orderedGroups) {
    const count = large.length + small.length
    if (!count) continue
    const mesh = new InstancedMesh(source.geometry, source.material, count)
    mesh.name = source.name
    mesh.matrix.copy(source.matrix)
    mesh.matrixAutoUpdate = false
    mesh.castShadow = source.castShadow
    mesh.receiveShadow = source.receiveShadow
    if (color) {
      const values = new (color.array.constructor as any)(count * color.itemSize) as typeof color.array
      mesh.instanceColor = new InstancedBufferAttribute(values, color.itemSize, color.normalized)
    }
    const target = mesh.instanceMatrix.array
    for (let j = 0; j < count; j++) {
      const id = j < large.length ? large[j] : small[j - large.length]
      for (let k = 0; k < 16; k++) target[j * 16 + k] = source.instanceMatrix.array[id * 16 + k]
      if (color) for (let k = 0; k < color.itemSize; k++) mesh.instanceColor!.array[j * color.itemSize + k] = color.array[id * color.itemSize + k]
    }
    source.parent.add(mesh)
    mesh.updateMatrixWorld(true)
    batches.push(bin(mesh, large.length))
  }
  source.removeFromParent()
  source.dispose()
  source.count = 0
  source.instanceMatrix = new InstancedBufferAttribute(new Float32Array(0), 16)
  source.instanceColor = null
  return batches
}
function bin(mesh: InstancedMesh, distantCount = mesh.count): Bin {
  // Three tests this local sphere independently for each view and shadow
  // frustum. Fog uses the tighter world AABB, including the full trim extent.
  mesh.computeBoundingBox()
  mesh.boundingSphere = mesh.boundingBox!.getBoundingSphere(new Sphere())
  mesh.frustumCulled = true
  return {
    mesh, distantCount, trimmed: false, bounds: mesh.boundingBox!.clone().applyMatrix4(mesh.matrixWorld),
    profiles: mesh.name.startsWith('B_Profiles_'), far: mesh.name.includes('_far_'),
  }
}

/**
 * Fog-synced visibility and smooth chunk fade-in: architecture culls ONLY beyond
 * fog.far * 1.15 so distant buildings dissolve softly into anime mist with ZERO pop-in.
 */
export class CampusPresentation {
  readonly clearance = new InteriorClearance()
  private readonly waveTime = { value: 0 }
  private readonly bins: Bin[] = []
  private readonly tiles: Array<{ mesh: Mesh, bounds: Box3, detail: boolean, caster: boolean }> = []
  private readonly materials = new Set<Material>()
  private readonly glow = new Map<MeshStandardMaterial, number>()
  private readonly halos: Array<NonNullable<ReturnType<typeof lampGlow>>> = []
  private readonly fading: FadeBatch[] = []
  private readonly position = new Vector3()
  private tier: QualityTier = 'medium'
  private evening = 0
  private meshCount = 0
  private triangleCount = 0

  add(root: Object3D, replaced?: Set<Mesh>, smoothFade = false): void {
    root.updateWorldMatrix(true, true)
    const variants = new Map<Material, Map<string, Material>>()
    const instanced: InstancedMesh[] = []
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
        if (role === 'water') waterSurface(material, this.waveTime)
        else if (root.userData.interiorZones?.length) this.clearance.apply(material)
        if (role === 'glass') {
          material.transparent = material.forceSinglePass = true
          material.depthWrite = false
        }
        if (material.name === 'HNU_grass') {
          material.polygonOffset = true
          material.polygonOffsetFactor = material.polygonOffsetUnits = 1
        }
        if (role === 'paint') {
          material.polygonOffset = true
          material.polygonOffsetFactor = material.polygonOffsetUnits = -1
        }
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
      const role = mesh.name === 'S_Water' ? 'water' : /^D_(Glow|Lantern)/.test(mesh.name) ? 'lamp'
        : mesh.name === 'B_Glazing' ? 'glass' : mesh.name === 'D_Markings' ? 'paint'
        : /^B_.*_Glow/.test(mesh.name) ? 'window' : foliage.test(mesh.name) ? 'leaves' : 'base'
      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map(m => variant(m, role)) : variant(mesh.material, role)
      mesh.receiveShadow = true
      mesh.castShadow = /^B_/.test(mesh.name) && !/Glazing|Glow|Profiles/.test(mesh.name)
      this.meshCount++
      const idxCount = mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position')?.count ?? 0
      this.triangleCount += Math.round(idxCount / 3) * (mesh instanceof InstancedMesh ? mesh.count : 1)
      if (mesh instanceof InstancedMesh) instanced.push(mesh)
      else this.tiles.push({
        mesh, bounds: new Box3().setFromObject(mesh),
        caster: mesh.castShadow, detail: /^[DF]_/.test(mesh.name),
      })
    })
    // Mutate the scene graph only after traversal. No spare matrix/colour
    // arrays are kept once the immutable GPU batches have been constructed.
    for (const source of instanced) {
      const batches = partition(source)
      this.meshCount += batches.length - 1
      this.bins.push(...batches)
    }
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
  }

  setQuality(tier: QualityTier): void {
    this.tier = tier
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
    this.waveTime.value += dt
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
    // Architecture dissolves 100% into mist BEFORE culling (1.15x fogFar) -> ZERO pop-in!
    const architecture = effectiveFog * 1.15
    const surfaceRange = effectiveFog * 1.25
    const trim = effectiveFog * 0.92
    for (const { mesh, bounds, detail, caster } of this.tiles) {
      const range = detail ? trim : mesh.name.startsWith('S_') ? surfaceRange : architecture
      const distance = bounds.distanceToPoint(this.position)
      mesh.visible = distance <= range
      // Chunk spheres can span hundreds of metres beyond the near shadow camera.
      mesh.castShadow = caster && distance <= 85
    }
    const profileRange = Math.min(trim, TRIM_RANGE[this.tier])
    for (const bin of this.bins) {
      const { mesh, bounds, profiles, distantCount, far } = bin
      const distance = bounds.distanceToPoint(this.position)
      const inFog = distance <= (far ? architecture : effectiveFog * 1.05)
      if (profiles && distantCount < mesh.instanceMatrix.count) {
        if (!inFog) {
          mesh.visible = false
          mesh.count = distantCount
          bin.trimmed = true
        } else {
          const threshold = bin.trimmed ? profileRange : profileRange + TRIM_HYSTERESIS
          if (distance <= threshold) {
            mesh.count = mesh.instanceMatrix.count
            bin.trimmed = false
          } else {
            mesh.count = distantCount
            bin.trimmed = true
          }
          mesh.visible = mesh.count > 0
        }
      } else {
        mesh.visible = inFog
      }
      mesh.castShadow = !profiles && !far && this.tier === 'high' && !mesh.name.startsWith('F_Shoots')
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
    this.bins.length = 0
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

