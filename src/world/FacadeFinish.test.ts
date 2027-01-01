import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { BufferGeometry, Float32BufferAttribute, InstancedMesh, MeshStandardMaterial, Texture, TextureLoader } from 'three'
import type { WebGLRenderer } from 'three'
import type { InteriorZoneSpec } from '../types/world'
import { FacadeFinish, roundColumn } from './FacadeFinish'
import { InteriorClearance } from './InteriorClearance'

afterEach(() => { vi.restoreAllMocks() })

function compile(m: MeshStandardMaterial) {
  const shader = {
    uniforms: {}, vertexShader: '#include <project_vertex>',
    fragmentShader: '#include <clipping_planes_fragment>\n#include <aomap_fragment>\n#include <opaque_fragment>',
  } as Parameters<MeshStandardMaterial['onBeforeCompile']>[0]
  m.onBeforeCompile(shader, {} as WebGLRenderer)
  return shader
}

it('shares one depth atlas, retains room cutouts and restores the low shader', () => {
  const atlas = new Texture<HTMLImageElement>()
  const load = vi.spyOn(TextureLoader.prototype, 'load').mockReturnValue(atlas)
  const dispose = vi.spyOn(atlas, 'dispose')
  const zones: InteriorZoneSpec[] = JSON.parse(readFileSync('public/assets/campus/manifest.json', 'utf8')).interiors
  const finish = new FacadeFinish()
  finish.setQuality('low')
  for (const [i, id] of ['main_library', 'dorm_14', 'north_teaching'].entries()) {
    const m = new MeshStandardMaterial({ name: 'HNU_glass', opacity: .48, roughness: .59 })
    new InteriorClearance().apply(m)
    const key = m.customProgramCacheKey()
    finish.apply(m, 'glass')
    finish.follow(zones.find(zone => zone.id === id)!.entrancePosition)
    expect(m.customProgramCacheKey()).toBe(key)
    expect(compile(m).fragmentShader).not.toContain('facadeContact')
    if (!i) expect(load).not.toHaveBeenCalled()
    finish.setQuality('medium')
    const shader = compile(m)
    expect(m.customProgramCacheKey()).not.toBe(key)
    expect(shader.fragmentShader).toContain('roomPortal')
    expect(shader.fragmentShader).toContain('hemisphereLights')
    expect(shader.uniforms.facadeAxes?.value?.z).toBe([12, 12, 8][i])
    expect(shader.uniforms.facadeOrigin?.value?.w).toBe(1)
    finish.setEvening(.8)
    expect(shader.uniforms.doorLight.value).toBe(.8)
    finish.follow([1500, 0, 50])
    expect(shader.uniforms.facadeOrigin.value.w).toBe(0)
    expect(m.opacity).toBe(.64)
    finish.setQuality('low')
    expect(m.opacity).toBe(.48)
    expect(m.roughness).toBe(.59)
    expect(m.customProgramCacheKey()).toBe(key)
    expect(compile(m).fragmentShader).toContain('discard')
  }
  expect(load).toHaveBeenCalledTimes(1)
  expect(atlas.flipY).toBe(false)
  finish.dispose()
  expect(dispose).toHaveBeenCalledTimes(1)
})

it('reserves masonry relief for high and respects authored normals and unrelated materials', () => {
  const finish = new FacadeFinish()
  const brick = new MeshStandardMaterial({ name: 'HNU_brick', map: new Texture() })
  const stone = new MeshStandardMaterial({ name: 'HNU_masonry', map: new Texture() })
  const authored = brick.clone()
  authored.normalMap = new Texture()
  const other = new MeshStandardMaterial({ map: new Texture() })
  for (const m of [brick, stone, authored, other]) finish.apply(m, 'base')
  expect(stone.bumpMap).toBeNull()
  expect(brick.bumpMap).toBe(brick.map)
  finish.setQuality('high')
  expect(stone.bumpMap).toBe(stone.map)
  expect(authored.bumpMap).toBeNull()
  expect(other.bumpMap).toBeNull()
  finish.setQuality('low')
  expect(brick.bumpMap).toBeNull()
  expect(stone.bumpMap).toBeNull()
  expect(stone.roughness).toBe(1)
  finish.dispose()
})

it('uses the recessed gate model only at Yuelu while keeping the night spill and tier switch', () => {
  vi.spyOn(TextureLoader.prototype, 'load').mockReturnValue(new Texture<HTMLImageElement>())
  const finish = new FacadeFinish()
  const m = new MeshStandardMaterial({name:'HNU_trim'})
  finish.apply(m,'base')
  const shader = compile(m)
  finish.follow([-192.4,5.38,-84.64])
  expect(shader.uniforms.facadeAxes.value.w).toBe(-1)
  expect(shader.fragmentShader).toContain('overhang')
  expect(shader.fragmentShader).toContain('doorLight * intensity')
  finish.follow([-160.87,3.53,-64.75])
  expect(shader.uniforms.facadeAxes.value.w).toBe(0)
  finish.setQuality('low')
  expect(compile(m).fragmentShader).not.toContain('overhang')
  finish.dispose()
})

it('rounds cylinder sides while preserving caps, indices in space and shared originals', () => {
  const points: number[] = [], ids: number[] = []
  for (let i = 0; i < 24; i += 2) {
    const a = i * Math.PI / 12
    for (const y of [-.5, .5]) points.push(Math.cos(a), y, Math.sin(a))
    const j = (i + 2) % 24
    ids.push(i, i + 1, j + 1, i, j + 1, j)
    if (i && j) ids.push(0, i, j, 1, j + 1, i + 1)
  }
  const source = new BufferGeometry()
  source.setAttribute('position', new Float32BufferAttribute(points, 3))
  source.setIndex(ids)
  const mesh = new InstancedMesh(source, new MeshStandardMaterial(), 2)
  mesh.name = 'B_Profiles_taper12'
  expect(roundColumn(mesh)).toBe(false)
  mesh.name = 'B_Profiles_tube12'
  expect(roundColumn(mesh)).toBe(true)
  expect(roundColumn(mesh)).toBe(false)
  expect(source.getAttribute('normal')).toBeUndefined()
  const { normal, position } = mesh.geometry.attributes
  expect(mesh.geometry.index!.count).toBe(ids.length)
  const indices = Array.from(mesh.geometry.index!.array)
  expect(indices.map(i => i % 24)).toEqual(ids)
  expect(normal.getY(0)).toBe(0)
  expect(normal.getX(0)).toBe(1)
  expect(normal.getY(indices[12])).toBe(-1)
  expect(normal.getY(indices[15])).toBe(1)
  expect(position.getX(indices[12])).toBe(position.getX(0))
})
