import { Color, BufferGeometry, Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedMesh, Mesh, MeshStandardMaterial } from 'three'
import { expect, it } from 'vitest'
import { separateFacadeLayers } from './FacadeDepth'
import { CampusPresentation, disposeTree } from './presentation'

function street() {
  const root = new Group()
  root.name = 'Campus/core_plaza'
  const panels = new InstancedMesh(new BufferGeometry(), new MeshStandardMaterial(), 3)
  panels.name = 'B_Profiles_quad'
  panels.instanceColor = new InstancedBufferAttribute(new Uint8Array([
    11,12,14, 21,42,63, 21,42,63,
  ]), 3, true)
  // Coincident at export, but the second is a smaller pane in the first.
  for (let i = 0; i < 3; i++) {
    const span = i ? 1.3077 : 1.3952
    panels.instanceMatrix.array.set([
      i ? -1.7171 : -1.8321,0,span,0, .6059,0,.7956,0, 0,i ? 2.0782 : 2.2384,-.0001,0,
      -75.9668,i === 2 ? 15 : 3.5234,74.3301,1,
    ],i*16)
  }
  root.add(panels)
  const g = new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute([
    -77.4805,3.373,52.9883, -75.5215,4.8262,51.4961, -77.4805,4.8262,52.9883,
    -77.4805,3.373,52.9883, -75.5215,4.8262,55, -77.4805,4.8262,52.9883,
  ],3))
  g.setIndex([0,1,2,3,4,5])
  g.setAttribute('color',new Float32BufferAttribute(Array(6).fill(new Color(0x517188).toArray()).flat(),3))
  const glass = new Mesh(g,new MeshStandardMaterial())
  glass.name = 'B_Windows_Glow'
  root.add(glass)
  return {root,panels,g}
}

it('separates both sides of the street without moving upper floors, returns or emissive material data', () => {
  const {root,panels,g} = street()
  const before = panels.instanceMatrix.array.slice(), p = g.attributes.position
  const original = p.array.slice()
  separateFacadeLayers(root)
  const a = panels.instanceMatrix.array
  const depth = (i: number) => a[i*16+12]*.6057 + a[i*16+14]*.7957
  expect(depth(0)-depth(1)).toBeCloseTo(.018,4)
  expect(depth(0)).toBeLessThan(13.10)
  expect(a.slice(32)).toEqual(before.slice(32))
  expect(p.getX(0)-original[0]).toBeCloseTo(.066*.6057,4)
  expect(p.getZ(0)-original[2]).toBeCloseTo(.066*.7957,4)
  expect(p.array.slice(9)).toEqual(original.slice(9))
  expect(g.index!.count).toBe(6)
  expect(panels.count).toBe(3)
  disposeTree(root)
})

it('never changes visual vertices when the original scene also provides collision', () => {
  const {root,panels,g} = street()
  root.remove(panels)
  const before = g.attributes.position.array.slice()
  const presentation = new CampusPresentation()
  presentation.add(root, undefined, false, false)
  expect(g.attributes.position.array).toEqual(before)
  presentation.dispose()
  disposeTree(root)
  panels.dispose()
})
