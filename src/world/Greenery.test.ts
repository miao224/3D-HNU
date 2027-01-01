import { MeshStandardMaterial, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { Greenery } from './Greenery'

it('rebuilds the turf contact field without ghosting a hidden tree', () => {
  const greenery = new Greenery()
  const m = new MeshStandardMaterial()
  m.name = 'HNU_grass'
  greenery.apply(m, 'base')
  const shader = {
    uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <color_fragment>',
  }
  m.onBeforeCompile(shader as never, null as never)
  const { greenContact } = shader.uniforms as { greenContact: { value: { image: { data: Uint8Array } } } }
  const pixels = greenContact.value.image.data
  const tree = { center: new Vector3(.5,0,.5), radius: 3, visible: true }
  const k = 480 * 1536 + 480
  greenery.refresh([tree])
  expect(pixels[k]).toBe(255)
  expect(pixels[k+4]).toBe(0)
  greenery.refresh([{...tree, visible: false}, {...tree, center: new Vector3(1.5,0,.5)}])
  expect(pixels[k]).toBeGreaterThan(0)
  expect(pixels[k]).toBeLessThan(255)
  greenery.refresh([])
  expect(pixels[k]).toBe(0)
  greenery.dispose()
  m.dispose()
})
