import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BoxGeometry, BufferGeometry, DirectionalLight, Float32BufferAttribute, Fog, Group, HemisphereLight, InstancedBufferAttribute, InstancedMesh,
  Matrix4, Mesh, MeshStandardMaterial, Raycaster, Scene, ShaderMaterial, Texture, Vector3,
} from 'three'
import type { WebGLRenderer } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { EventBus } from '../core/EventBus'
import { QUALITY_CONFIG } from '../core/QualityConfig'
import type { CampusChunkManifest, TimeOfDay } from '../types/world'
import { AnimeAtmosphere, ATMOSPHERE_PRESETS, FOG_FAR_BY_TIER, SUN_SHADOW_LAYER } from './AnimeAtmosphere'
import { CampusLoader, FALLBACK_MANIFEST, validateManifest } from './CampusLoader'
import { createWorldSystem } from './index'
import { InstancedTrees } from './InstancedTrees'
import { LandmarkMarkers } from './LandmarkMarkers'
import { assetURL, manifestURL } from './manifest'
import { CampusPresentation, disposeTree } from './presentation'

const campus = validateManifest(JSON.parse(readFileSync('public/assets/campus/manifest.json', 'utf8')))
const renderer = () => ({ toneMappingExposure: .9 } as WebGLRenderer)
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function profileFixture(name: string, matrices: Matrix4[], triangles = 12): { root: Group, mesh: InstancedMesh } {
  const geometry = triangles === 12 ? new BoxGeometry() : new BufferGeometry()
  if (triangles !== 12) {
    const positions = new Float32Array(triangles * 9)
    for (let i = 0; i < triangles; i++) {
      positions[i * 9 + 3] = 1
      positions[i * 9 + 7] = 1
    }
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  }
  const mesh = new InstancedMesh(geometry, new MeshStandardMaterial(), matrices.length)
  mesh.name = name
  matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix))
  const root = new Group()
  root.add(mesh)
  return { root, mesh }
}

describe('R2 profile partition and hysteresis regressions', () => {
  it('spatially buckets realistic low-poly tube8 and tube18 sources by total triangles', () => {
    for (const name of ['B_Profiles_tube8', 'B_Profiles_tube18']) {
      const matrices = Array.from({ length: 5_000 }, (_, i) => new Matrix4().makeTranslation(i % 500, 0, Math.floor(i / 500)))
      const fixture = profileFixture(name, matrices, 28)
      const presentation = new CampusPresentation()
      presentation.add(fixture.root)
      expect(fixture.mesh.parent).toBeNull()
      expect(fixture.root.children.length).toBeGreaterThan(1)
      expect((fixture.root.children as InstancedMesh[]).reduce((sum, mesh) => sum + mesh.count, 0)).toBe(5_000)
      presentation.dispose()
      disposeTree(fixture.root)
    }
  })

  it('merges all large members of a bucketed source into one large bin', () => {
    const matrices = [
      ...Array.from({ length: 5_000 }, (_, i) => new Matrix4().makeTranslation(i % 500, 0, Math.floor(i / 500))),
      new Matrix4().makeScale(500, 1, 1), new Matrix4().makeTranslation(500, 0, 0).scale(new Vector3(500, 1, 1)),
    ]
    const fixture = profileFixture('B_Profiles_tube18', matrices, 28)
    const presentation = new CampusPresentation()
    presentation.add(fixture.root)
    const bins = fixture.root.children as InstancedMesh[]
    expect(bins.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(5_002)
    expect(bins.filter(mesh => mesh.count === 2)).toHaveLength(1)
    presentation.dispose()
    disposeTree(fixture.root)
  })

  it('keeps an all-small single-group source at distantCount zero and trims it', () => {
    const fixture = profileFixture('B_Profiles_tube20', [
      new Matrix4().makeTranslation(0, 0, 0), new Matrix4().makeTranslation(20, 0, 0),
    ], 68)
    const original = fixture.mesh
    const presentation = new CampusPresentation()
    presentation.add(fixture.root)
    expect(fixture.root.children).toEqual([original])
    presentation.setQuality('low')
    presentation.follow([100, 0, 0]); presentation.update(0)
    expect(original.count).toBe(0)
    expect(original.visible).toBe(false)
    presentation.dispose()
    disposeTree(fixture.root)
  })

  it('applies bidirectional hysteresis identically at every quality tier', () => {
    for (const [tier, profileRange] of [['low', 70], ['medium', 95], ['high', 120]] as const) {
      const fixture = profileFixture('B_Profiles_tube8', [new Matrix4(), new Matrix4().makeTranslation(1, 0, 0)], 68)
      const presentation = new CampusPresentation()
      presentation.add(fixture.root)
      const batch = fixture.root.children[0] as InstancedMesh
      presentation.setQuality(tier)
      presentation.follow([profileRange + 4, 0, 0]); presentation.update(0)
      expect(batch.count).toBe(2)
      presentation.follow([profileRange + 12, 0, 0]); presentation.update(0)
      expect(batch.count).toBe(0)
      presentation.follow([profileRange + 4, 0, 0]); presentation.update(0)
      expect(batch.count).toBe(0)
      presentation.follow([profileRange, 0, 0]); presentation.update(0)
      expect(batch.count).toBe(2)
      presentation.follow([profileRange + 4, 0, 0]); presentation.update(0)
      expect(batch.count).toBe(2)
      presentation.dispose()
      disposeTree(fixture.root)
    }
  })
})

describe('R2 profile boundary cases', () => {
  it('treats B_Profiles_box small geometry as high-face spatial data', () => {
    const fixture = profileFixture('B_Profiles_box', [
      new Matrix4().makeTranslation(0, 0, 0), new Matrix4().makeTranslation(500, 0, 0),
    ], 68)
    const presentation = new CampusPresentation()
    presentation.add(fixture.root)
    expect(fixture.root.children).toHaveLength(2)
    presentation.dispose(); disposeTree(fixture.root)
  })

  it('keeps near and far small-profile buckets independently visible', () => {
    const fixture = profileFixture('B_Profiles_box', [
      new Matrix4().makeTranslation(0, 0, 0), new Matrix4().makeTranslation(500, 0, 0),
    ], 68)
    const presentation = new CampusPresentation()
    presentation.add(fixture.root)
    presentation.setQuality('low')
    const bins = fixture.root.children as InstancedMesh[]
    presentation.follow([0, 0, 0]); presentation.update(0, 0, 340)
    expect(bins.map(bin => bin.visible)).toEqual([true, false])
    presentation.dispose(); disposeTree(fixture.root)
  })

  it('preserves a 500m tube20 large instance without splitting its bucket', () => {
    const fixture = profileFixture('B_Profiles_tube20', [new Matrix4().makeScale(500, 1, 1)])
    const presentation = new CampusPresentation()
    presentation.add(fixture.root)
    expect(fixture.root.children).toHaveLength(1)
    expect((fixture.root.children[0] as InstancedMesh).count).toBe(1)
    presentation.dispose(); disposeTree(fixture.root)
  })

  it('keeps a profile bin trimmed after an actual fog excursion', () => {
    const fixture = profileFixture('B_Profiles_tube8', [new Matrix4(), new Matrix4().makeTranslation(1, 0, 0)], 68)
    const presentation = new CampusPresentation()
    presentation.add(fixture.root)
    const batch = fixture.root.children[0] as InstancedMesh
    presentation.setQuality('low'); presentation.follow([400, 0, 0]); presentation.update(0)
    expect(batch.visible).toBe(false)
    expect((presentation as unknown as { bins: Array<{ trimmed: boolean }> }).bins[0].trimmed).toBe(true)
    presentation.follow([75, 0, 0]); presentation.update(0)
    expect(batch.count).toBe(0)
    expect(batch.visible).toBe(false)
    expect((presentation as unknown as { bins: Array<{ trimmed: boolean }> }).bins[0].trimmed).toBe(true)
    presentation.dispose(); disposeTree(fixture.root)
  })
})
describe('profile frustum cells', () => {
  it('keeps mixed long and short members, colours and the original trim distance', () => {
    const matrices = Array.from({ length: 2400 }, (_, i) => {
      const x = i % 2 ? 140 : 0
      const long = i % 4 < 2
      return new Matrix4().makeScale(long ? 8 : 1, 1, 1).setPosition(x, 0, i / 1000)
    })
    const { root, mesh } = profileFixture('B_Profiles_tube8', matrices)
    const colors = new Uint8Array(matrices.length * 3)
    for (let i = 0; i < matrices.length; i++) {
      colors[3 * i] = i & 255
      colors[3 * i + 1] = i >> 8
    }
    mesh.instanceColor = new InstancedBufferAttribute(colors, 3, true)
    root.position.set(15, 0, 40)
    const presentation = new CampusPresentation()
    presentation.add(root)
    const cells = root.children as InstancedMesh[]
    expect(cells).toHaveLength(2)
    const seen = new Set<number>()
    for (const cell of cells) {
      expect(cell.geometry).toBe(mesh.geometry)
      expect(cell.boundingSphere!.radius).toBeLessThan(10)
      expect(cell.instanceColor!.normalized).toBe(true)
      const rgb = cell.instanceColor!.array
      for (let i = 0; i < cell.count; i++) {
        const id = rgb[3 * i] + 256 * rgb[3 * i + 1]
        seen.add(id)
        const m = new Matrix4()
        cell.getMatrixAt(i, m)
        if (m.elements.some((v, j) => v !== Math.fround(matrices[id].elements[j]))) throw Error('matrix/colour mismatch')
        if ((id % 4 < 2) !== (i < 600)) throw Error('large members must form a prefix')
      }
    }
    expect(seen.size).toBe(matrices.length)
    for (const [tier, range] of [['low', 70], ['medium', 95], ['high', 120]] as const) {
      presentation.setQuality(tier)
      // The right cell lies beyond the detail horizon even when the player
      // stands beside the left cell. Both must follow the unsplit bounds.
      for (const [distance, expected] of [[0, 1200], [range + 5, 1200], [range + 12, 600],
        [range + 5, 600], [range - 1, 1200]]) {
        presentation.follow([15, 0, 40 - distance])
        presentation.update(0)
        expect(cells.map(c => c.count)).toEqual([expected, expected])
        expect(cells.every(c => c.visible && !c.castShadow)).toBe(true)
      }
    }
    presentation.dispose()
    disposeTree(root)
  })

  it('keeps quad panels at the architecture horizon and compact groups intact', () => {
    for (const span of [10, 160]) {
      const { root } = profileFixture('B_Profiles_quad', Array.from({ length: 2400 }, (_, i) =>
        new Matrix4().makeTranslation(i % 2 ? span : 0, 0, 0)))
      const presentation = new CampusPresentation()
      presentation.add(root)
      presentation.follow([0, 0, 250])
      presentation.update(0)
      const cells = root.children as InstancedMesh[]
      expect(cells).toHaveLength(span > 40 ? 2 : 1)
      expect(cells.every(c => c.visible)).toBe(true)
      expect(cells.reduce((n, c) => n + c.count, 0)).toBe(2400)
      presentation.dispose()
      disposeTree(root)
    }
  })
})

describe('campus manifest', () => {
  it('ships a 4-chunk 1:1 South Campus manifest with colliders, minimap, real trees and arenas', () => {
    expect(campus.origin.slice(0, 2)).toEqual([-549.25, 329])
    expect(campus.origin[2]).toBeCloseTo(.12)
    expect(campus.chunks.map(c => c.id)).toEqual([
      'core_plaza', 'yuelu_academy', 'peach_lake_east', 'south_engineering',
    ])
    expect(campus.chunks.map(c => c.priority)).toEqual([4, 3, 2, 1])
    expect(campus.chunks.every(c => Boolean(c.colliderUrl) && Boolean(c.bounds))).toBe(true)
    expect(campus.landmarks.map(p => p.id)).toEqual(expect.arrayContaining([
      'dongfanghong_square', 'school_arch', 'south_campus_lawn', 'yuelu_gate',
      'grand_auditorium', 'south_stadium', 'peach_lake',
    ]))
    expect(campus.destructibles.length).toBeGreaterThanOrEqual(12)
    expect(campus.destructibles.length).toBeLessThanOrEqual(16)
    expect(campus.interiors?.length).toBeGreaterThanOrEqual(10)
    expect(campus.interiors?.length).toBe(18)
    expect(campus.landmarks).toHaveLength(32)
    expect(campus.fenceSegments?.filter(f => f.kind === 'chain-link')).toHaveLength(98)
    expect(campus.fenceSegments?.filter(f => f.kind === 'railing')).toHaveLength(9)
    expect(campus.facilityColliders?.length).toBeGreaterThanOrEqual(32)
    expect(campus.minimap).toEqual({
      url: 'assets/campus/minimap.webp',
      bounds: { minX: -420, maxX: 1010, minZ: -470, maxZ: 440 },
      northUp: true,
    })
    expect(campus.treePrototypes?.map(t => t.id)).toEqual(['camphor', 'courtyard', 'ginkgo', 'willow'])
    expect(campus.trees?.length).toBeGreaterThanOrEqual(600)
    expect(campus.trees?.length).toBeLessThanOrEqual(900)
    expect(campus.hideSeekArenas?.map(a => a.id)).toEqual(['core-academic', 'yuelu-hall', 'full-campus'])
    expect(campus.propCatalog.map(p => p.fallbackShape).sort()).toEqual(
      ['bench', 'bike', 'bookshelf', 'box-stack', 'chair', 'coffee-table', 'cone', 'desk',
        'dispenser', 'extinguisher', 'locker', 'planter', 'stall', 'trashbin'])
    expect(campus.propCatalog.filter(p => p.url)).toHaveLength(4)
    expect(validateManifest(FALLBACK_MANIFEST)).toEqual(FALLBACK_MANIFEST)
  })

  it('resolves both site-relative and manifest-local references under nested hosting', () => {
    for (const base of ['./', '/hnu/', '/hnu']) {
      const url = manifestURL(base, 'https://example.test/hnu/index.html?room=demo')
      expect(url.href).toBe('https://example.test/hnu/assets/campus/manifest.json')
      for (const path of ['chunk.glb', './chunk.glb', 'assets/campus/chunk.glb', './assets/campus/chunk.glb']) {
        expect(assetURL(path, url)).toBe('https://example.test/hnu/assets/campus/chunk.glb')
      }
      expect(assetURL('../props/bike.glb', url)).toBe('https://example.test/hnu/assets/props/bike.glb')
    }
  })

  it('rejects bad numeric data, duplicate IDs, unsafe paths and broken references', () => {
    const changes: Array<(data: CampusChunkManifest) => void> = [
      m => { m.origin[2] = Infinity },
      m => { m.chunks[0].url = 'data:text/html,test' },
      m => { m.chunks.push(m.chunks[0]) },
      m => { m.landmarks[0].chunkId = 'unknown' },
      m => { m.landmarks[1].position[1] = NaN },
      m => { m.destructibles[0].landmarkId = 'unknown' },
      m => { m.destructibles[0].size[0] = 0 },
      m => { m.destructibles[1].colorHex = 'orange' },
      m => { m.destructibles[1].shardCount = 1.1 },
      m => { m.propCatalog[0].scale = -1 },
    ]
    for (const change of changes) {
      const data = structuredClone(campus)
      change(data)
      expect(() => validateManifest(data)).toThrow()
    }
  })
})

describe('daylight, instanced trees, and wayfinding', () => {
  it('shares opaque cells across views without duplicating triangles or extending caster range', () => {
    const root = new Group(), presentation = new CampusPresentation()
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute([
      0, 0, 0, 70, 0, 0, 1, 1, 0, 260, 0, 0, 261, 0, 0, 260, 1, 0,
    ], 3))
    geometry.setIndex(Array.from({ length: 300_000 }, (_, i) => i % 6))
    const wall = new Mesh(geometry, new MeshStandardMaterial())
    wall.name = 'B_Pigment'
    root.add(wall)
    presentation.add(root, undefined, false, true)
    const cells = wall.children[0]
    expect(wall.layers.isEnabled(0)).toBe(false)
    expect(cells.children).toHaveLength(2)
    expect(wall.castShadow).toBe(false)
    expect(wall.geometry.index!.count).toBe(300_000)
    for (const [i, mesh] of (cells.children as Mesh[]).entries()) {
      expect(mesh.castShadow).toBe(true)
      expect(mesh.layers.isEnabled(0)).toBe(true)
      expect(mesh.receiveShadow).toBe(true)
      expect(mesh.layers.isEnabled(SUN_SHADOW_LAYER)).toBe(true)
      expect(mesh.geometry.attributes.position).toBe(geometry.attributes.position)
      expect(mesh.geometry.index!.count).toBe(150_000)
      expect(mesh.geometry.index!.array.every((id, j) => id === i * 3 + j % 3)).toBe(true)
      for (let k = i * 3; k < i * 3 + 3; k++) {
        const p = new Vector3().fromBufferAttribute(geometry.attributes.position, k)
        expect(mesh.geometry.boundingSphere!.containsPoint(p)).toBe(true)
      }
    }
    presentation.follow([-86, 0, 0]); presentation.update(0)
    expect(cells.visible).toBe(true)
    expect((cells.children as Mesh[]).every(m => !m.castShadow)).toBe(true)
    expect(wall.visible).toBe(true)
    presentation.follow([0, 0, 0]); presentation.setQuality('low'); presentation.update(0)
    expect(cells.visible).toBe(true)
    expect((cells.children as Mesh[]).every(m => !m.castShadow)).toBe(true)
    presentation.setQuality('high'); presentation.update(0)
    expect((cells.children as Mesh[]).every(m => m.castShadow)).toBe(true)
    expect(cells.visible).toBe(true)
    expect(wall.castShadow).toBe(false)
    presentation.dispose()
    disposeTree(root)
  })

  it('switches the camera to shared attributes only after the original streaming fade', () => {
    const root = new Group(), presentation = new CampusPresentation()
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute([0,0,0, 1,1,1, 0,2,1, 180,1,1, 181,2,1, 182,1,1],3))
    geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array(12),2))
    geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(18),3))
    geometry.setIndex(Array.from({ length: 300_000 }, (_, i) => i % 6))
    const wall = new Mesh(geometry, new MeshStandardMaterial())
    wall.name = 'B_Tile'
    root.add(wall)
    presentation.add(root, undefined, true, true)
    const cells = wall.children[0].children as Mesh[]
    presentation.update(0,.2)
    expect(wall.layers.isEnabled(0)).toBe(true)
    expect(cells.every(m => !m.layers.isEnabled(0))).toBe(true)
    presentation.update(0,.3)
    expect(wall.layers.isEnabled(0)).toBe(false)
    for (const m of cells) {
      expect(m.layers.isEnabled(0)).toBe(true)
      expect(m.geometry.attributes.color).toBe(geometry.attributes.color)
      expect(m.geometry.attributes.uv).toBe(geometry.attributes.uv)
      expect(m.material).toBe(wall.material)
    }
    presentation.dispose()
    disposeTree(root)
  })

  it('keeps foliage, glass and stone distinct even if the glTF shares a material', () => {
    const presentation = new CampusPresentation()
    const root = new Group()
    const common = new MeshStandardMaterial({ map: new Texture() })
    const geometry = new BoxGeometry()
    const make = (name: string) => {
      const mesh = new Mesh(geometry, common)
      mesh.name = name
      root.add(mesh)
      return mesh
    }
    const tree = make('F_Cedars')
    const glass = make('B_Hall_Glow')
    const wall = make('B_Hall')
    const moreGlass = make('B_Office_Glow')
    const textureDispose = vi.spyOn(common.map!, 'dispose')
    const geometryDispose = vi.spyOn(geometry, 'dispose')
    presentation.add(root)
    presentation.setQuality('low')
    presentation.update(1)
    expect(glass.material).toBe(moreGlass.material)
    expect(glass.material.emissiveIntensity).toBeGreaterThan(.5)
    expect(wall.material.emissive.getHex()).toBe(0)
    expect(wall.material.alphaTest).toBe(0)
    expect(tree.material.alphaTest).toBeGreaterThan(.3)
    expect(common.map!.anisotropy).toBe(1)
    presentation.update(0)
    expect(glass.material.emissiveIntensity).toBe(0)
    presentation.dispose()
    disposeTree(root)
    expect(textureDispose).toHaveBeenCalledOnce()
    expect(geometryDispose).toHaveBeenCalledOnce()
  })

  it('culls whole static bins without moving or uploading instances during travel and fog changes', () => {
    const presentation = new CampusPresentation()
    const root = new Group()
    const trees = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 3)
    trees.name = 'B_Profiles_box'
    trees.instanceColor = new InstancedBufferAttribute(
      Uint8Array.of(21, 101, 51, 255, 23, 124, 67, 255, 45, 85, 26, 255), 4, true)
    const matrix = new Matrix4()
    for (const [i, x] of [0, 20, 980].entries()) trees.setMatrixAt(i, matrix.makeTranslation(x, 0, 0))
    root.add(trees)
    presentation.add(root)
    expect(trees.parent).toBeNull()
    expect(trees.instanceMatrix.array.byteLength).toBe(0)
    expect(trees.instanceColor).toBeNull()
    presentation.setQuality('low')
    presentation.update(0, 0, 340)
    const bins = root.children as InstancedMesh[]
    expect(bins.map(m => m.count)).toEqual([2, 0])
    expect(bins.map(m => m.visible)).toEqual([true, false])
    const arrays = bins.map(m => [m.instanceMatrix.array.slice(), m.instanceColor!.array.slice()])
    expect([...arrays[0][1]]).toEqual([21, 101, 51, 255, 23, 124, 67, 255])
    expect([...arrays[1][1]]).toEqual([45, 85, 26, 255])
    for (let x = 0; x < 980; x += 4) {
      presentation.follow([x, -15, 53])
      presentation.update(0, 1 / 60, x % 8 ? 340 : 400)
    }
    expect(bins.map(m => m.visible)).toEqual([false, true])
    presentation.follow([0, 0, 0])
    presentation.update(0, 0, 340)
    expect(bins.map(m => m.visible)).toEqual([true, false])
    for (const [i, mesh] of bins.entries()) {
      expect(mesh.frustumCulled && mesh.boundingBox && mesh.boundingSphere).toBeTruthy()
      expect(mesh.instanceColor!.normalized).toBe(true)
      expect(mesh.instanceMatrix.version).toBe(0)
      expect(mesh.instanceColor!.version).toBe(0)
      expect([mesh.instanceMatrix.array, mesh.instanceColor!.array]).toEqual(arrays[i])
      mesh.getMatrixAt(0, matrix)
      expect(matrix.elements[12]).toBe(i ? 980 : 0)
    }
    presentation.dispose()
    disposeTree(root)
  })

  it('retains structural profiles and restores nearby fittings without repacking', () => {
    const presentation = new CampusPresentation()
    const root = new Group()
    const profiles = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 2)
    profiles.name = 'B_Profiles_tube6'
    profiles.instanceColor = new InstancedBufferAttribute(Uint8Array.of(1, 2, 3, 4, 5, 6), 3, true)
    profiles.setMatrixAt(0, new Matrix4().makeTranslation(3, 0, 0))
    profiles.setMatrixAt(1, new Matrix4().makeScale(1, 6, 1))
    root.add(profiles)
    presentation.add(root)
    const batch = root.children[0] as InstancedMesh
    presentation.follow([100, 0, 0])
    presentation.setQuality('low')
    presentation.update(0)
    expect(batch.visible).toBe(true)
    expect(batch.count).toBe(1)
    expect(batch.instanceMatrix.array[5]).toBe(6)
    expect([...batch.instanceColor!.array]).toEqual([4, 5, 6, 1, 2, 3])
    expect(presentation.getStats()).toEqual({ meshes: 1, triangles: 24 })
    presentation.setQuality('high')
    presentation.update(0)
    expect(batch.count).toBe(2)
    expect(batch.instanceMatrix.version).toBe(0)
    expect(batch.instanceColor!.version).toBe(0)
    presentation.follow([125, 0, 0])
    presentation.update(0)
    expect(batch.count).toBe(2)
    presentation.follow([140, 0, 0])
    presentation.update(0)
    expect(batch.count).toBe(1)
    presentation.dispose()
    disposeTree(root)
  })

  it('renders instanced trees in 4 draw calls and toggles visibility cleanly', async () => {
    const scene = new Scene()
    const trees = new InstancedTrees()
    trees.init(scene)
    const gltf = new GLTFLoader()
    vi.spyOn(gltf, 'loadAsync').mockRejectedValue(new Error('offline-fallback'))
    await trees.load(gltf, new URL('http://localhost/assets/campus/manifest.json'), [
      { id: 'camphor', url: 'assets/props/tree_camphor.glb', trunkHeight: 3.2, canopyRadius: 3.8 },
      { id: 'willow', url: 'assets/props/tree_willow.glb', trunkHeight: 2.6, canopyRadius: 3.7 },
    ], [
      { id: 't1', position: [10, 0, 10], height: 9, canopyRadius: 3.5, colorHex: '#3f8c49', trunkColorHex: '#5d4030', prototypeId: 'camphor', scale: 1, rotationY: 0 },
      { id: 't2', position: [20, 0, 20], height: 8, canopyRadius: 3.2, colorHex: '#57a85d', trunkColorHex: '#654d3b', prototypeId: 'willow', scale: 1.1, rotationY: 1 },
      { id: 't3', position: [30, 0, 30], height: 8, canopyRadius: 3.2, colorHex: '#57a85d', trunkColorHex: '#654d3b', prototypeId: 'willow', scale: 1.1, rotationY: 1 },
    ], new AbortController().signal)
    expect(trees.count).toBe(3)
    expect(trees.getStats().meshes).toBe(2)
    const camphorMesh = scene.getObjectByName('F_Trees_camphor') as InstancedMesh
    const trianglesPerCone = camphorMesh.geometry.index!.count / 3
    expect(trees.getStats().triangles).toBe(3 * trianglesPerCone)
    const m = new Matrix4()
    trees.setTreeVisible('t1', false)
    camphorMesh.getMatrixAt(0, m)
    expect(m.elements[0]).toBe(0)
    trees.restoreAllTreesVisual()
    camphorMesh.getMatrixAt(0, m)
    expect(m.elements[0]).toBeCloseTo(1)
    trees.dispose()
    expect(trees.count).toBe(0)
  })

  it('interpolates all four times, syncs fog horizon, and restores renderer state', () => {
    const atmosphere = new AnimeAtmosphere()
    const scene = new Scene()
    const prior = new Fog(0x223344, 0, 60)
    scene.fog = prior
    const gl = renderer()
    atmosphere.init(scene, gl)
    const sky = scene.getObjectByName('Campus sky') as Mesh<never, ShaderMaterial>
    const light = scene.getObjectByName('Campus sun') as DirectionalLight
    const fill = scene.children.find(o => o instanceof HemisphereLight) as HemisphereLight
    const start = gl.toneMappingExposure
    atmosphere.setTimeOfDay('night')
    atmosphere.update(.8)
    expect(gl.toneMappingExposure).toBeCloseTo((start + ATMOSPHERE_PRESETS.night.exposure) / 2)
    const before = light.color.clone()
    atmosphere.setTimeOfDay('sunset')
    atmosphere.update(0)
    expect(light.color).toEqual(before)
    for (const time of ['sunset', 'night', 'morning', 'noon'] as TimeOfDay[]) {
      atmosphere.setTimeOfDay(time)
      atmosphere.update(2)
      const target = ATMOSPHERE_PRESETS[time]
      expect(light.intensity).toBeCloseTo(target.sunIntensity)
      expect(fill.intensity).toBeCloseTo(target.hemiIntensity)
      expect(gl.toneMappingExposure).toBeCloseTo(target.exposure)
      expect(sky.material.uniforms.stars.value).toBeCloseTo(target.stars)
      expect(scene.fog.color.getHex()).toBe(target.horizon)
      expect(atmosphere.evening).toBeCloseTo(Math.min(1, target.stars * 2.4))
    }
    atmosphere.follow([975, -15.5, 53])
    expect(light.position.distanceTo(light.target.position)).toBeCloseTo(120)
    for (const [detail, tier] of (['low', 'medium', 'high'] as const).entries()) {
      atmosphere.setQuality(tier)
      const { camera, mapSize } = light.shadow
      const texel = (camera.right - camera.left) / mapSize.width
      const direction = light.position.clone().sub(light.target.position).normalize()
      const right = camera.up.clone().cross(direction).normalize()
      const up = direction.clone().cross(right)
      for (const axis of [right, up]) {
        const expected = Math.round(new Vector3(975, -15.5, 53).dot(axis) / texel)
        for (const point of [light.target.position, light.position]) {
          expect(point.dot(axis) / texel).toBeCloseTo(expected, 6)
        }
      }
      expect(light.shadow.mapSize.width).toBe(QUALITY_CONFIG[tier].shadowMapSize)
      expect(light.castShadow).toBe(QUALITY_CONFIG[tier].shadows)
      expect(camera.layers.isEnabled(0)).toBe(true)
      expect(camera.layers.isEnabled(SUN_SHADOW_LAYER)).toBe(true)
      expect(sky.material.uniforms.detail.value).toBe(detail)
      expect(scene.fog.far).toBeCloseTo(FOG_FAR_BY_TIER[tier] * ATMOSPHERE_PRESETS.noon.visibility)
      expect(atmosphere.fogFar).toBeCloseTo(scene.fog.far)
    }
    atmosphere.dispose()
    expect(scene.fog).toBe(prior)
    expect(gl.toneMappingExposure).toBe(.9)
    expect(scene.children).toHaveLength(0)
  })

  it('hides nearby beacons, fades them back in, and culls very distant ones', () => {
    const markers = new LandmarkMarkers()
    markers.setLandmarks(FALLBACK_MANIFEST.landmarks)
    expect(markers.group.children).toHaveLength(2)
    const beacon = markers.group.children[0] as InstancedMesh
    const brightness = () => beacon.geometry.attributes.intensity.getX(0)
    const move = (distance: number) => {
      markers.follow([distance, .024, 5])
      markers.update(0)
    }
    move(12)
    expect(beacon.visible).toBe(false)
    move(13)
    expect(beacon.visible).toBe(true)
    const faint = brightness()
    move(36)
    expect(brightness()).toBeGreaterThan(faint)
    move(250)
    expect(beacon.visible).toBe(false)
    markers.dispose()
    expect(markers.group.children).toHaveLength(0)
  })
})

function floor(id: string, x = 0) {
  const scene = new Group()
  const mesh = new Mesh(new BoxGeometry(12, 1, 12))
  mesh.name = 'S_' + id
  mesh.position.set(x, -.5, 5)
  scene.add(mesh)
  return { scene } as GLTF
}

describe('loading and teardown', () => {
  it('streams highest priority first with dedicated colliders, reports monotonic progress and no fallback', async () => {
    const manifest = structuredClone(campus)
    manifest.chunks.reverse()
    const fetchManifest = vi.fn().mockResolvedValue(Response.json(manifest))
    vi.stubGlobal('fetch', fetchManifest)
    const requests: string[] = []
    const gltf = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async (url, onProgress) => {
      requests.push(url)
      onProgress?.({ loaded: 3, total: 4 } as ProgressEvent)
      return floor('Loaded')
    })
    const loader = new CampusLoader(new EventBus())
    const scene = new Scene()
    loader.init(scene)
    const progress: number[] = []
    await loader.loadInitialChunks(p => progress.push(p))
    await loader.loadInitialChunks(() => {})
    expect(fetchManifest).toHaveBeenCalledOnce()
    // 4 chunks * (visual + collider) + 4 tree prototypes = 12 GLB requests
    expect(gltf).toHaveBeenCalledTimes(12)
    const expectedChunkRequests = campus.chunks.flatMap(c => [
      'http://localhost/' + c.url,
      'http://localhost/' + c.colliderUrl!,
    ])
    expect(requests.slice(0, 8)).toEqual(expectedChunkRequests)
    expect(progress[0]).toBe(0)
    expect(progress.at(-1)).toBe(1)
    expect(progress).toEqual(progress.slice().sort((a, b) => a - b))
    expect(scene.getObjectByName('S_FallbackPaving')).toBeUndefined()
    expect(loader.getColliderMeshes()).toHaveLength(4)
    expect(new Set(loader.getColliderMeshes().map(m => m.name)).size).toBe(4)
    expect(loader.getMinimapConfig()?.northUp).toBe(true)
    expect(loader.getHideSeekArenas()).toHaveLength(3)
    expect(loader.getMemoryStats().meshes).toBeGreaterThan(0)
    loader.dispose()
    expect(scene.children).toHaveLength(0)
  })

  it('keeps good chunks when another fails and builds a walkable replacement at its destination', async () => {
    const data = structuredClone(FALLBACK_MANIFEST)
    data.chunks.push({ ...data.chunks[0], id: 'gate', url: 'gate.glb', priority: 0 })
    data.landmarks.push({ ...data.landmarks[0], id: 'other', chunkId: 'gate', position: [160, 5.024, 5] })
    data.destructibles = []
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(data)))
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValueOnce(floor('Loaded'))
      .mockRejectedValueOnce(new Error('network'))
    const bus = new EventBus()
    const errors = vi.fn()
    bus.on('app:error', errors)
    const loader = new CampusLoader(bus)
    const scene = new Scene()
    loader.init(scene)
    await loader.loadInitialChunks(() => {})
    expect(errors).toHaveBeenCalledTimes(1)
    expect(scene.getObjectByName('S_Loaded')).toBeDefined()
    expect(scene.getObjectByName('S_FallbackPaving')).toBeDefined()
    const ray = new Raycaster(new Vector3(160, 5.5, 5), new Vector3(0, -1, 0))
    expect(ray.intersectObjects(loader.getColliderMeshes(), false)[0].point.y).toBeCloseTo(5.012)
    loader.dispose()
  })

  it.each(['manifest', 'chunk'])('provides an offline scene on %s failure, then releases it', async failed => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      failed === 'manifest' ? new Response(null, { status: 503 }) : Response.json(campus)))
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockRejectedValue(new Error('unavailable'))
    const bus = new EventBus()
    const scene = new Scene()
    const world = createWorldSystem(bus)
    await world.init(scene, renderer())
    await world.loadInitialChunks(() => {})
    bus.emit('physics:teleported', [0, .024, 5])
    world.setTimeOfDay('night')
    world.update(2)
    expect(world.getLandmarks()).toEqual(FALLBACK_MANIFEST.landmarks)
    expect(world.getPropCatalog()).toHaveLength(6)
    expect(world.getDestructibleSpecs()).toHaveLength(2)
    expect(world.getColliderMeshes().length).toBeGreaterThan(2)
    expect(scene.getObjectByName('B_Lintel')).toBeDefined()
    world.dispose()
    world.dispose()
    expect(scene.children).toHaveLength(0)
    expect(world.getColliderMeshes()).toHaveLength(0)
  })

  it('ignores a response arriving after teardown', async () => {
    let finish!: (response: Response) => void
    vi.stubGlobal('fetch', () => new Promise<Response>(resolve => { finish = resolve }))
    const scene = new Scene()
    const loader = new CampusLoader(new EventBus())
    loader.init(scene)
    const pending = loader.loadInitialChunks(() => {})
    loader.dispose()
    finish(Response.json(campus))
    await pending
    expect(loader.getLandmarks()).toHaveLength(0)
    expect(loader.getColliderMeshes()).toHaveLength(0)
    expect(scene.children).toHaveLength(0)
  })
})
