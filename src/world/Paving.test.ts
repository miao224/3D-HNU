import {
  BoxGeometry, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Texture, TextureLoader,
} from 'three'
import type { WebGLRenderer } from 'three'
import { expect, it, vi } from 'vitest'
import { Greenery } from './Greenery'
import { InteriorClearance } from './InteriorClearance'
import { Paving } from './Paving'
import { CampusPresentation, disposeTree } from './presentation'

function compile(m: MeshStandardMaterial, instancing = false) {
  const s = {
    uniforms: {}, instancing, vertexShader: '#include <project_vertex>',
    fragmentShader: '#include <clipping_planes_fragment>\n#include <color_fragment>\n#include <normal_fragment_begin>',
  } as Parameters<MeshStandardMaterial['onBeforeCompile']>[0]
  m.onBeforeCompile(s, {} as WebGLRenderer)
  return s
}

it('chains ground detail after room cutouts and turf, restores the low shader, and shares data', () => {
  const paving = new Paving(), turf = new Greenery()
  const m = new MeshStandardMaterial({ name: 'HNU_pigment' })
  new InteriorClearance().apply(m)
  turf.apply(m,'base')
  const key = m.customProgramCacheKey()
  paving.apply(m,'ground')
  const shader = compile(m)
  expect(shader.fragmentShader).toContain('roomPortal')
  expect(shader.fragmentShader).toContain('greenContact')
  expect(shader.fragmentShader).toContain('pavingField')
  expect(shader.fragmentShader).not.toContain('#define PAVE_BOX')
  const road = new MeshStandardMaterial({ name: 'HNU_asphalt' })
  paving.apply(road,'base')
  expect(compile(road).uniforms.stoneGrain.value).toBe(shader.uniforms.stoneGrain.value)
  const sign = new MeshStandardMaterial({ name: 'HNU_pigment' })
  paving.apply(sign,'base')
  expect(compile(sign).uniforms.pavingField).toBeUndefined()
  paving.setQuality('low')
  expect(m.customProgramCacheKey()).toBe(key)
  expect(compile(m).fragmentShader).not.toContain('pavingField')
  paving.setQuality('high')
  expect(compile(m).uniforms.pavingField.value).toBe(shader.uniforms.pavingField.value)
  paving.dispose()
  turf.dispose()
  for (const mat of [m,road,sign]) mat.dispose()
})

it('keeps curb units and window trim in the same LOD group without dropping or duplicating instances', ({ onTestFinished }) => {
  // The shared trim shader now also loads the elevation atlas. No DOM in Vitest.
  const atlas = new Texture<HTMLImageElement>()
  const request = vi.spyOn(TextureLoader.prototype, 'load').mockReturnValue(atlas)
  onTestFinished(() => { request.mockRestore() })
  const root = new Group(), presentation = new CampusPresentation()
  const original = new MeshStandardMaterial({ name:'HNU_trim' })
  const mesh = new InstancedMesh(new BoxGeometry(), original, 3)
  mesh.name = 'B_Profiles_box'
  const transform = new Matrix4()
  mesh.instanceColor = new InstancedBufferAttribute(Uint8Array.of(
    98,90,73,255, 98,90,73,255, 56,122,31,255),4,true)
  mesh.setMatrixAt(0,transform.makeScale(1,.24,.26).setPosition(2,0,0))
  mesh.setMatrixAt(1,transform.makeScale(.03,.7,.08).setPosition(90,0,0))
  mesh.setMatrixAt(2,transform.makeScale(3,.17,3).setPosition(92,0,0))
  root.add(mesh)
  presentation.add(root)
  const batches = root.children as InstancedMesh<BoxGeometry,MeshStandardMaterial>[]
  const active = () => batches.reduce((n,b)=>n+(b.visible ? b.count : 0),0)
  expect(batches).toHaveLength(2)
  const unit = batches.find(b=>b.material !== original)!
  expect(unit.count).toBe(1)
  expect(compile(unit.material,true).vertexShader).toContain('#define PAVE_BOX')
  const base = compile(original,true)
  expect(base.uniforms.pavingField).toBeUndefined()
  expect(base.uniforms.facadeContact.value).toBe(atlas)
  expect(request).toHaveBeenCalledTimes(1)
  unit.getMatrixAt(0,transform)
  expect(transform.elements[12]).toBe(2)
  expect(unit.instanceColor!.array).toEqual(Uint8Array.of(98,90,73,255))
  for (const [x, count] of [[-35,3], [220,0], [133,3]]) {
    presentation.follow([x,0,0])
    presentation.update(0,0,400)
    expect(active()).toBe(count)
  }
  presentation.dispose()
  disposeTree(root)
})

it('binds the shore field only on Peach Lake and releases it with the water', () => {
  const presentation = new CampusPresentation()
  const water = (id: string) => {
    const group = new Group()
    group.name = 'Campus/' + id
    const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial())
    mesh.name = 'S_Water'
    group.add(mesh)
    presentation.add(group)
    return { group, material: mesh.material }
  }
  const lake = water('peach_lake_east'), pond = water('core_plaza')
  expect(lake.material.customProgramCacheKey()).not.toBe(pond.material.customProgramCacheKey())
  expect(compile(pond.material).uniforms.shoreField).toBeUndefined()
  const map = compile(lake.material).uniforms.shoreField.value
  expect(map.flipY).toBe(false)
  expect(map.generateMipmaps).toBe(false)
  let released = 0
  map.addEventListener('dispose', () => { released++ })
  disposeTree(lake.group)
  disposeTree(pond.group)
  presentation.dispose()
  expect(released).toBe(1)
})
