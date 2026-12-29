import {
  Box3, BufferGeometry, Color, Group, InstancedBufferAttribute, InstancedMesh, Material, Matrix4, Mesh, MeshDepthMaterial, MeshStandardMaterial,
  LinearFilter, Sphere, Texture, TextureLoader, Vector3,
} from 'three'
import shoreURL from './peach-shore.png'
import type { Object3D } from 'three'
import type { Greenery } from './Greenery'
import type { QualityTier, Vec3 } from '../types/world'
import { FOG_FAR_BY_TIER, SUN_SHADOW_LAYER } from './AnimeAtmosphere'
import { addCornices } from './Cornices'
import { addWindowJoinery, shadePanes } from './WindowJoinery'
import { LakeMirror, reflectedBank } from './LakeMirror'
import { lampGlow } from './lampGlow'
import { separateFacadeLayers } from './FacadeDepth'
import { InteriorClearance } from './InteriorClearance'
import { WallSurfaces } from './WallSurfaces'
import { Paving } from './Paving'
import { FacadeFinish, roundColumn } from './FacadeFinish'

interface Bin {
  mesh: InstancedMesh
  bounds: Box3
  depth?: InstancedMesh
  profiles: boolean
  distantCount: number
  trimmed: boolean
  far: boolean
}

/** Reuse the sun's static cells for opaque camera draws. Each triangle
 * occurs once. Share all attributes (including colours and UVs), never
 * clip a triangle at a cell boundary or touch the collision source. */
interface Cells {
  group: Group
  opaque: boolean
  casting: boolean
}
function shadowCells(source: Mesh): Cells | undefined {
  const { index, attributes, drawRange } = source.geometry
  if (!index || index.count < 75_000 || drawRange.start || drawRange.count < index.count ||
    Array.isArray(source.material) || source.material.alphaTest || !/^B_(Pigment|Tile|Masonry|Metal)$/.test(source.name)) return
  const cells = new Map<number, { box: Box3, indices: number[] }>()
  const a = new Vector3(), b = new Vector3(), c = new Vector3()
  // Sizes in metres. Keep the sparser masonry and metal groups coarser.
  const cell = index.count >= 300_000 ? 64 : 96
  const ids = index.array
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(attributes.position, ids[i])
    b.fromBufferAttribute(attributes.position, ids[i + 1])
    c.fromBufferAttribute(attributes.position, ids[i + 2])
    const x = Math.floor((a.x + b.x + c.x) / (3 * cell))
    const z = Math.floor((a.z + b.z + c.z) / (3 * cell))
    const key = x * 65536 + z
    let entry = cells.get(key)
    if (!entry) cells.set(key, entry = { box: new Box3(), indices: [] })
    entry.indices.push(ids[i], ids[i + 1], ids[i + 2])
    entry.box.expandByPoint(a).expandByPoint(b).expandByPoint(c)
  }
  if (cells.size < 2) return
  const group = new Group()
  group.name = 'Sun cells/' + source.name
  for (const { box, indices } of cells.values()) {
    const geometry = new BufferGeometry()
    for (const [key, attribute] of Object.entries(attributes)) geometry.setAttribute(key, attribute)
    geometry.setIndex(indices)
    geometry.boundingBox = box
    geometry.boundingSphere = box.getBoundingSphere(new Sphere())
    const mesh = new Mesh(geometry, source.material)
    mesh.name = group.name
    mesh.layers.set(SUN_SHADOW_LAYER)
    mesh.receiveShadow = source.receiveShadow
    mesh.castShadow = true
    group.add(mesh)
  }
  source.castShadow = false
  source.add(group)
  const state = { group, opaque: false, casting: true }
  updateCells(source, state, true)
  return state
}

function updateCells(source: Mesh, cells: Cells, casting: boolean) {
  // During streaming retain the original transparent order. Once opaque,
  // three.js culls the same bounds independently for camera and sunlight.
  if (!cells.opaque && !(source.material as Material).transparent) {
    source.layers.set(SUN_SHADOW_LAYER)
    for (const mesh of cells.group.children) mesh.layers.enable(0)
    cells.opaque = true
  }
  if (cells.casting !== casting) {
    for (const mesh of cells.group.children) mesh.castShadow = casting
    cells.casting = casting
  }
  cells.group.visible = cells.opaque || casting
}

interface FadeBatch {
  materials: MeshStandardMaterial[]
  progress: number
}

const foliage = /^(?:F_)|leaf|foliage|tree|hedge|shrub|树|枝叶/i

/** Preserve the surveyed waterline and the artist's colour. Add small,
 * view-dependent ripples directly to the existing water pass. */
// Analytic ripples perturb the sky reflection. All light colours follow
// the existing day cycle. No reflection camera, cubemap or post-process.
const waterReflection = `
#if NUM_HEMI_LIGHTS > 0 && NUM_DIR_LIGHTS > 0
if (skyWater > .5) {
  vec3 sight = normalize(cameraPosition - vLake);
  vec2 uvWave = vLake.xz;
  float rippleMask = 1. - smoothstep(20.,115.,length(vViewPosition));
  vec2 slope = .042 * vec2(a+b,b-a) + .025 * rippleMask *
    sin(uvWave.xy * vec2(7.1,10.8) + c + waveSeconds * vec2(1.4,.85));
  vec3 surface = normalize(vec3(slope.x,1.,slope.y));
  vec3 ray = reflect(-sight,surface);
  vec3 key = directionalLights[0].direction * mat3(viewMatrix);
  vec3 duskSky = hemisphereLights[0].skyColor *
    mix(vec3(.41,.48,.55),vec3(.08,.24,.46),smoothstep(.05,.75,ray.y));
  float nearRim = 1.-smoothstep(.06,.32,abs(ray.y));
  float sunSide = pow(max(0.,dot(ray,key)),6.);
  vec3 source = directionalLights[0].color;
  float spark = pow(max(0.,dot(ray,key)),170.);
  float fresnel = pow(1.-clamp(dot(surface,sight),0.,1.),3.);
  float visibility = 1.;
  #ifdef PEACH_SHORE
    if (abs(vLake.y+15.65)<.05) {
      vec2 bank = textureLod(shoreField,(vLake.xz-vec2(680.,-450.))/vec2(280.,480.),0.).rg;
      visibility = smoothstep(.04,.32,bank.r)*smoothstep(.08,.78,bank.g);
    }
  #endif
  vec3 skyTone = duskSky * (.60 + .21*nearRim) + source * (.18*sunSide + .025*nearRim);
  float broken = smoothstep(.05,.95,.47*a+.36*c+.31*b+.5);
  outgoingLight = mix(outgoingLight,skyTone,visibility*(.12+.54*fresnel));
  #ifdef PEACH_SHORE
    ${reflectedBank}
  #endif
  outgoingLight += source * visibility * (spark * (.48+broken*1.46) + .074*sunSide*broken);
}
#endif
`

function waterSurface(material: MeshStandardMaterial, time: { value: number }, skyWater: { value: number }, lake: boolean, mirror: LakeMirror) {
  const shore = lake ? (typeof document === 'undefined' ? new Texture() : new TextureLoader().load(shoreURL)) : null
  if (shore) {
    shore.flipY = shore.generateMipmaps = false
    shore.minFilter = LinearFilter
    material.addEventListener('dispose', () => shore.dispose())
  }
  material.customProgramCacheKey = () => lake ? 'water/peach' : 'water/plain'
  material.onBeforeCompile = shader => {
    shader.uniforms.waveSeconds = time
    shader.uniforms.skyWater = skyWater
    if (shore) {
      shader.uniforms.bankMirror = mirror.image
      shader.uniforms.bankWeight = mirror.weight
      shader.vertexShader = 'varying vec4 mirrorClip;\n' + shader.vertexShader.replace(
        '#include <project_vertex>', '#include <project_vertex>\nmirrorClip=gl_Position;')
      shader.fragmentShader = 'uniform sampler2D bankMirror; uniform float bankWeight; varying vec4 mirrorClip;\n' + shader.fragmentShader
      shader.uniforms.shoreField = { value: shore }
      shader.fragmentShader = '#define PEACH_SHORE\nuniform sampler2D shoreField;\n' + shader.fragmentShader
    }
    shader.vertexShader = 'varying vec3 vLake;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\nvLake = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = 'varying vec3 vLake;\nuniform float waveSeconds, skyWater;\n' + shader.fragmentShader.replace(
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
      diffuseColor.rgb += distanceFade * (vec3(.012, .023, .031) * (a + b) + crest * vec3(.32, .27, .22));
      #ifdef PEACH_SHORE
        // Limit the field to this lake's water level, not the other ponds.
        if (abs(vLake.y + 15.65) < .05) {
          vec2 uv = (site - vec2(680.,-450.)) / vec2(280.,480.);
          vec2 field = textureLod(shoreField,uv,0.).rg;
          float rock = field.r*10. + a*.085 + b*.052;
          float sand = 1. - smoothstep(.25,6.7,rock);
          float shade = 1. - smoothstep(.94,3.25,field.g*4. + .068*b);
          float reed = sin(dot(site,vec2(.68,.53)) + a*.28 + b*.10);
          vec3 deep = diffuseColor.rgb * vec3(.26,.62,.72);
          vec3 shallow = vec3(.156,.342,.247) + vec3(.041,.035,.008)*reed;
          vec3 water = mix(deep,shallow,sand);
          float ripple = sin(site.x*3.7 + site.y*12.4 + waveSeconds*.85 + a + c);
          float glint = smoothstep(1.50,1.96,ripple + c);
          float wash = 1. - smoothstep(.02,.23,abs(rock-1.04));
          water += distanceFade * (vec3(.009,.018,.019)*(ripple + b)
            + vec3(.27,.26,.20)*(glint*.29 + wash*(.32+.22*b)));
          water *= 1. - .52*shade - .38*(1. - smoothstep(.2,1.31,rock));
          // Keep the distant sky rim. Let the bridge interrupt the reflection.
          diffuseColor.rgb = mix(water,diffuseColor.rgb,.47*sky*(1.-sand)*(1.-shade));
        }
      #endif`).replace('#include <opaque_fragment>',waterReflection + '#include <opaque_fragment>')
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

interface ProfileGroup { large: number[], small: number[] }

// Preserve the original distance buckets. Subdivide only dense, broad groups
// for Three's per-view frustum test. Local translations pick a split plane,
// never the bounds: bin() still measures the full transformed geometry.
function splitProfiles(source: InstancedMesh, group: ProfileGroup, triangles: number, out: ProfileGroup[]) {
  const { large, small } = group
  const values = source.instanceMatrix.array
  if ((large.length + small.length) * triangles >= 27_000) {
    let left = Infinity, right = -Infinity, near = Infinity, far = -Infinity
    for (const list of [large, small]) for (const id of list) {
      const x = values[id * 16 + 12], z = values[id * 16 + 14]
      left = Math.min(left, x)
      right = Math.max(right, x)
      near = Math.min(near, z)
      far = Math.max(far, z)
    }
    const width = right - left, depth = far - near
    const span = source.name === 'Bedding/flowers' ? 6 : source.name.startsWith('Joinery/') ? 18 : 40
    if (Math.max(width, depth) > span) {
      const axis = width > depth ? 12 : 14
      const mid = width > depth ? (left + right) / 2 : (near + far) / 2
      const a: ProfileGroup = { large: [], small: [] }, b: ProfileGroup = { large: [], small: [] }
      for (const key of ['large', 'small'] as const) {
        for (const id of group[key]) (values[id * 16 + axis] < mid ? a : b)[key].push(id)
      }
      splitProfiles(source, a, triangles, out)
      splitProfiles(source, b, triangles, out)
      return
    }
  }
  out.push(group)
}

function partition(source: InstancedMesh, separateCollision: boolean, ground?: () => Material): Bin[] {
  // Keep the original whole-bed / facade distance test even when only
  // a subset is in the view. Only static, independently rendered detail
  // is eligible. No mutation of live destruction slots or physics data.
  const decorative = separateCollision && !source.children.length && /^(Bedding\/flowers$|Joinery\/|F_Shoots_)/.test(source.name)
  if (!source.parent || (!decorative && !source.name.startsWith('B_Profiles_'))) return [bin(source)]
  const trimEligible = /^B_Profiles_(?:box|tube.*|taper.*)$/i.test(source.name)
  const matrix = new Matrix4(), center = new Vector3()
  const groups = new Map<string, ProfileGroup>()
  // Keep the expensive tread shader off the many tiny window components.
  // The two subsets continue to share their original LOD and fog bounds.
  const paving = new Map<ProfileGroup, ProfileGroup>()
  source.geometry.computeBoundingBox()
  const geometryBox = source.geometry.boundingBox
  if (!geometryBox) return [bin(source)]
  const pivot = geometryBox.getCenter(new Vector3())
  const size = geometryBox.getSize(new Vector3())
  const span = new Vector3()
  const triangles = Math.max(1, Math.round((source.geometry.index?.count ?? source.geometry.getAttribute('position')?.count ?? 0) / 3))
  // Only short trim uses the original spatial distance buckets.
  // Campus tube/taper prototypes are intentionally low-poly. Bucket them by
  // the total triangle budget represented by the source, rather than by the
  // triangle count of one prototype.
  const highFaceSmall = source.name.toLowerCase() === 'b_profiles_box'
    || triangles * source.count >= 120_000
  const color = source.instanceColor
  for (let i = 0; trimEligible && i < source.count; i++) {
    source.getMatrixAt(i, matrix)
    matrix.premultiply(source.matrixWorld)
    span.setFromMatrixScale(matrix).multiply(size)
    center.copy(pivot).applyMatrix4(matrix)
    const small = Math.max(span.x, span.y, span.z) <= 4
    const key = !small || !highFaceSmall ? 'large'
      : `${Math.floor(center.x / CELL_METRES)},${Math.floor(center.z / CELL_METRES)}`
    let group = groups.get(key)
    if (!group) groups.set(key, group = { large: [], small: [] })
    if (ground && color && span.y < .86 && Math.min(span.x,span.z) > .13 &&
        Math.max(span.x,span.z) > .46 && color.getY(i) > .135 &&
        Math.abs(color.getX(i)-color.getY(i)) < .13 && Math.abs(color.getY(i)-color.getZ(i)) < .13) {
      let units = paving.get(group)
      if (!units) paving.set(group, units = { large: [], small: [] })
      group = units
    }
    ;(small ? group.small : group.large).push(i)
  }
  if (!trimEligible) {
    if (source.count * triangles < 27_000) return [bin(source)]
    groups.set('large', { large: Array.from({ length: source.count }, (_, i) => i), small: [] })
  }
  const batches: Bin[] = []
  const orderedGroups = [...groups.values()].sort((a, b) =>
    (a.large.length ? 0 : 1) - (b.large.length ? 0 : 1))
  for (const group of orderedGroups) {
    const parts: ProfileGroup[] = []
    const units = paving.get(group)
    if (group.large.length + group.small.length) splitProfiles(source, group, triangles, parts)
    const firstUnit = parts.length
    if (units) splitProfiles(source, units, triangles, parts)
    if (!units && groups.size === 1 && parts.length === 1 && (!group.large.length || !group.small.length)) {
      return [bin(source, group.large.length)]
    }
    // Hysteresis and fog must use the whole original group's bounds.
    const shared = new Box3()
    for (const [part, { large, small }] of parts.entries()) {
      const count = large.length + small.length
      if (!count) continue
      const material = part >= firstUnit && ground ? ground() : source.material
      const mesh = new InstancedMesh(source.geometry, material, count)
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
      const batch = bin(mesh, large.length)
      shared.union(mesh.boundingBox!)
      batch.bounds = shared
      batches.push(batch)
    }
    shared.applyMatrix4(source.matrixWorld)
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
  private readonly windowNight = {value:0}
  constructor(private readonly greenery?: Greenery) {}

  readonly clearance = new InteriorClearance()
  private readonly finish = new FacadeFinish()
  readonly mirror = new LakeMirror()
  private readonly skyWater = { value: 1 }
  private readonly paving = new Paving()
  private readonly walls = new WallSurfaces(()=>this.paving.stone)
  private readonly waveTime = { value: 0 }
  private readonly bins: Bin[] = []
  private readonly depths = new Map<Material, MeshDepthMaterial>()

  private readonly tiles: Array<{ mesh: Mesh, bounds: Box3, detail: boolean, caster: boolean, shadows?: Cells }> = []
  private readonly materials = new Set<Material>()
  private readonly glow = new Map<MeshStandardMaterial, number>()
  private readonly halos: Array<NonNullable<ReturnType<typeof lampGlow>>> = []
  private readonly fading: FadeBatch[] = []
  private readonly position = new Vector3()
  private tier: QualityTier = 'medium'
  private evening = 0
  private meshCount = 0
  private triangleCount = 0

  // Only the dense stone assemblies pay back an early depth draw. Use the
  // same project_vertex and interior cuts as the colour pass. No additional
  // depth target, vertex data or instance matrix uploads.
  private stoneDepth(bin: Bin, rooms: boolean) {
    const src = bin.mesh, m = src.material
    if (src.name !== 'B_Profiles_stoneBox' || !(m instanceof MeshStandardMaterial) ||
        !m.depthWrite || m.alphaTest || m.alphaMap || m.displacementMap || m.polygonOffset) return
    let mat = this.depths.get(m)
    if (!mat) {
      mat = new MeshDepthMaterial({ side: m.side, colorWrite: false })
      if (rooms) this.clearance.apply(mat)
      this.depths.set(m, mat)
    }
    const depth = new InstancedMesh(src.geometry, mat, 0)
    depth.name = 'Stone depth'
    depth.instanceMatrix = src.instanceMatrix
    depth.boundingSphere = src.boundingSphere
    depth.count = src.count
    depth.matrixAutoUpdate = false
    depth.renderOrder = -1
    depth.visible = false
    src.add(depth)
    bin.depth = depth
  }

  add(root: Object3D, replaced?: Set<Mesh>, smoothFade = false, separateCollision = false): void {
    root.updateWorldMatrix(true, true)
    if (separateCollision) {
      separateFacadeLayers(root)
      addWindowJoinery(root)
      addCornices(root)
    }
    const firstTile = this.tiles.length
    const variants = new Map<Material, Map<string, Material>>()
    const instanced: InstancedMesh[] = []
    const fadeMaterials: MeshStandardMaterial[] = []
    const variant = (original: Material, key: string): Material => {
      // A separate variant keeps the ground masks off signs, monuments,
      // field markings and round mouldings sharing the same GLB material.
      const role = key === 'ground' || key === 'box' ? 'base' : key
      let cache = variants.get(original)
      if (!cache) {
        cache = new Map()
        variants.set(original, cache)
      }
      const cached = cache.get(key)
      if (cached) return cached
      const material = key === 'base' ? original : original.clone()
      cache.set(key, material)
      prepare(material, role === 'leaves')
      this.materials.add(material)
      if (material instanceof MeshStandardMaterial) {
        if (role === 'water') waterSurface(material, this.waveTime, this.skyWater, root.name === 'Campus/peach_lake_east', this.mirror)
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
        this.finish.apply(material, role)
        if (role === 'pane') shadePanes(material, this.windowNight, () => this.tier !== 'low')
        this.greenery?.apply(material, role)
        this.paving.apply(material, key)
        this.walls.apply(material,key)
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
      const role = mesh instanceof InstancedMesh && roundColumn(mesh) ? 'column'
        : mesh.name === 'S_Stadium' || mesh.name === 'S_TrackFinish' ? 'sports'
        : mesh.name === 'Plaza/risers' ? 'plaza'
        : mesh.name === 'B_Profiles_quad' ? 'pane'
        : separateCollision && mesh.name === 'B_Profiles_box' && mesh instanceof InstancedMesh ? 'box'
        : mesh.name === 'B_Timber' || mesh.name === 'D_Peach_Joinery' ? 'wood'
        : mesh.name === 'B_Pigment' ? 'ground'
        : mesh.name === 'S_Water' ? 'water' : /^D_(Glow|Lantern)/.test(mesh.name) ? 'lamp'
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
    // Never add render-only meshes to a root that doubles as collision data.
    if (separateCollision && this.tier !== 'low') {
      for (let i = firstTile; i < this.tiles.length; i++) {
        const tile = this.tiles[i]
        if (tile.caster) tile.shadows = shadowCells(tile.mesh)
      }
    }
    // Mutate the scene graph only after traversal. No spare matrix/colour
    // arrays are kept once the immutable GPU batches have been constructed.
    for (const source of instanced) {
      const paint = source.material
      const ground = source.name === 'B_Profiles_box' && !Array.isArray(paint) && paint.name === 'HNU_trim'
        ? () => variant(paint, 'ground') : undefined
      const batches = partition(source, separateCollision, ground)
      this.meshCount += batches.length - 1
      if (separateCollision) {
        for (const batch of batches) this.stoneDepth(batch, !!root.userData.interiorZones?.length)
      }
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
    this.finish.setQuality(tier)
    this.skyWater.value = tier === 'low' ? 0 : 1
    this.mirror.setQuality(tier)
    this.walls.setQuality(tier)
    this.paving.setQuality(tier)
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
    this.finish.follow(position)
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
      this.windowNight.value = evening
      this.finish.setEvening(evening)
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
    for (const { mesh, bounds, detail, caster, shadows } of this.tiles) {
      const range = detail ? trim : mesh.name.startsWith('S_') ? surfaceRange : architecture
      const distance = bounds.distanceToPoint(this.position)
      mesh.visible = distance <= range
      // Chunk spheres can span hundreds of metres beyond the near shadow camera.
      if (shadows) updateCells(mesh, shadows, distance <= 85 && this.tier !== 'low')
      else mesh.castShadow = caster && distance <= 85
    }
    const profileRange = Math.min(trim, TRIM_RANGE[this.tier])
    for (const bin of this.bins) {
      const { mesh, bounds, profiles, distantCount, far } = bin
      const distance = bounds.distanceToPoint(this.position)
      const inFog = distance <= (far ? architecture : effectiveFog * 1.05)
      if (mesh.name === 'Plaza/risers') {
        mesh.visible = this.tier !== 'low' && distance < 137
        mesh.castShadow = false
        continue
      }
      if (mesh.name.startsWith('Bedding/')) {
        mesh.visible = this.tier !== 'low' && distance < 52
        mesh.castShadow = false
        continue
      }
      if (mesh.name.startsWith('Joinery/')) {
        mesh.visible = this.tier !== 'low' && distance < (this.tier === 'high' ? 128 : 85)
        mesh.castShadow = this.tier === 'high' && distance < 34
        continue
      }
      if (mesh.name === 'F_ShoreTufts') {
        mesh.visible = this.tier !== 'low' && distance < 36
        mesh.castShadow = false
        continue
      }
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
      if (bin.depth) {
        bin.depth.visible = this.tier !== 'low' && !(mesh.material as Material).transparent
        bin.depth.count = mesh.count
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
    this.finish.dispose()
    this.mirror.dispose()
    this.walls.dispose()
    this.paving.dispose()
    this.materials.clear()
    this.glow.clear()
    this.tiles.length = 0
    this.depths.clear()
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

