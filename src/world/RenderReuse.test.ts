import { expect, it, vi } from 'vitest'
import {
  BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PerspectiveCamera,
  PlaneGeometry, Scene, type WebGLRenderer,
} from 'three'
import { LakeMirror } from './LakeMirror'
import { CampusPresentation, disposeTree } from './presentation'

it('reuses lake albedo until projection, reflected visibility, instance data, size or context changes', () => {
  const scene = new Scene(), lake = new Group(), camera = new PerspectiveCamera(60, 1, .075, 2500)
  const water = new Mesh(new PlaneGeometry(50, 50).rotateX(-Math.PI / 2))
  water.name = 'S_Water'
  water.position.set(730, -15.65, -60)
  lake.name = 'Campus/peach_lake_east'
  scene.add(lake)
  lake.add(water)
  const tree = new InstancedMesh(new BoxGeometry(3, 5, 3), new MeshStandardMaterial(), 1)
  tree.name = 'F_Trees_test'
  tree.setMatrixAt(0, new Matrix4().makeTranslation(730, -13, -65))
  scene.add(tree)
  camera.position.set(730, -12, -36)
  camera.lookAt(730, -15.65, -60)
  const canvas = Object.assign(new EventTarget(), { width: 800, height: 600 })
  const draw = vi.fn()
  const r = {
    domElement: canvas, render: draw, getClearAlpha: () => 1, getClearColor: vi.fn(),
    getRenderTarget: () => null, setRenderTarget: vi.fn(), setClearColor: vi.fn(),
  } as unknown as WebGLRenderer
  const mirror = new LakeMirror()
  const original = scene.onBeforeRender
  mirror.mount(scene, r)
  function frame(count: number) {
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    Reflect.apply(scene.onBeforeRender, scene, [r, scene, camera])
    expect(draw).toHaveBeenCalledTimes(count)
  }
  frame(1)
  frame(1)
  expect(mirror.weight.value).toBeGreaterThan(0)
  const proxy = draw.mock.calls[0][0] as Scene
  expect((proxy.children[0] as InstancedMesh).instanceMatrix).toBe(tree.instanceMatrix)
  tree.instanceMatrix.needsUpdate = true
  frame(2)
  tree.visible = false
  frame(3)
  tree.visible = true
  frame(4)
  camera.position.x += .0001
  frame(5)
  camera.fov = 65
  camera.updateProjectionMatrix()
  frame(6)
  canvas.height = 500
  frame(7)
  frame(7)
  canvas.dispatchEvent(new Event('webglcontextrestored'))
  frame(8)
  const timber = new Mesh(new BoxGeometry())
  timber.position.set(731, -13, -60)
  timber.name = 'B_Timber'
  lake.add(timber)
  mirror.invalidateScene()
  frame(9)
  expect(proxy.children).toHaveLength(2)
  camera.lookAt(730, 10, -36)
  frame(9)
  expect(mirror.weight.value).toBe(0)
  camera.lookAt(730, -15.65, -60)
  mirror.setQuality('low')
  frame(9)
  expect(mirror.image.value).toBeNull()
  mirror.setQuality('high')
  frame(10)
  expect((mirror.image.value?.image as {width: number}).width).toBe(640)
  lake.visible = false
  frame(10)
  expect(mirror.weight.value).toBe(0)
  mirror.dispose()
  expect(scene.onBeforeRender).toBe(original)
  disposeTree(scene)
})

it('uses the same stone buffers and defers depth until the chunk is opaque', () => {
  const presentation = new CampusPresentation(), root = new Group()
  const stone = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 1)
  stone.name = 'B_Profiles_stoneBox'
  root.add(stone)
  presentation.add(root, undefined, true, true)
  presentation.update(0, .1)
  const depth = stone.getObjectByName('Stone depth') as InstancedMesh
  expect(depth.visible).toBe(false)
  expect(depth.castShadow).toBe(false)
  expect(depth.geometry).toBe(stone.geometry)
  expect(depth.instanceMatrix).toBe(stone.instanceMatrix)
  expect(depth.material).toMatchObject({ colorWrite: false, depthWrite: true })
  presentation.update(0, .5)
  expect(depth.visible).toBe(true)
  presentation.setQuality('low')
  presentation.update(0)
  expect(depth.visible).toBe(false)
  presentation.dispose()
  disposeTree(root)
})

it('keeps the original trim range while culling dense window subsets separately', () => {
  const presentation = new CampusPresentation(), root = new Group()
  const trim = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 2400)
  trim.name = 'Joinery/test'
  for (let i = 0; i < trim.count; i++) trim.setMatrixAt(i, new Matrix4().makeTranslation(i % 2 * 38, 0, 0))
  root.add(trim)
  presentation.add(root, undefined, false, true)
  presentation.setQuality('high')
  presentation.follow([-110, 0, 0])
  presentation.update(0)
  const cells = root.children as InstancedMesh[]
  expect(cells).toHaveLength(2)
  expect(cells.every(c => c.visible && !c.castShadow && c.count === 1200)).toBe(true)
  presentation.follow([0, 0, 0])
  presentation.update(0)
  expect(cells.every(c => c.castShadow)).toBe(true)
  presentation.follow([-135, 0, 0])
  presentation.update(0)
  expect(cells.every(c => !c.visible && !c.castShadow)).toBe(true)
  presentation.dispose()
  disposeTree(root)
})
