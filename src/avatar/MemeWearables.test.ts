import { BufferGeometry, CanvasTexture, Group, Material, Mesh, Texture, Vector3 } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { disposeTree } from '../gameplay/geometry'
import { AnimeCharacterBuilder, setCharacterAnimation } from './AnimeCharacterBuilder'
import { attachBackwardGun, attachHood, attachVomit, createVinegarFish, gunTrace, hoodBurst } from './MemeWearables'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('procedural meme props', () => {
  for (const preset of ['tech-hoodie','lushan-photo','yuelu-hanfu','hnu-sakura','thunder-spider'] as const) {
    it('covers and restores the animated head on ' + preset, () => {
      const root = new AnimeCharacterBuilder().build(preset)
      const head = root.getObjectByName('head')!
      const before = head.children.map(o => [o.name,o.visible])
      const fat = preset === 'thunder-spider'
      const hood = attachHood(head,fat)
      expect(hood.root.parent).toBe(head)
      expect(hood.root.scale.x).toBe(fat ? 1.17 : 1)
      expect(hood.root.getObjectByName('visor')).toBeUndefined()
      const jaw = hood.root.getObjectByName('ribbed-chin') as Mesh
      jaw.geometry.computeBoundingBox()
      expect(jaw.geometry.boundingBox!.min.z).toBeLessThan(-.38)
      setCharacterAnimation(root,1,true,'none',.1)
      expect(head.children.filter(o => o.visible)).toEqual([hood.root])
      hood.dispose(); hood.dispose()
      expect(head.children.map(o => [o.name,o.visible])).toEqual(before)
      disposeTree(root)
    })
  }

  it('points the muzzle and arrow behind a turning torso and shares the print until the last user releases it', () => {
    const pen = new Proxy({}, {get:() => vi.fn()})
    const createElement = vi.fn(() => ({getContext:() => pen}))
    vi.stubGlobal('document',{createElement})
    const torso = new Group(), second = new Group()
    const a = attachBackwardGun(torso), b = attachBackwardGun(second,true)
    expect(createElement).toHaveBeenCalledTimes(1)
    expect(b.root.position.x).toBeGreaterThan(a.root.position.x)
    torso.rotation.y = .62
    const back = a.root.getObjectByName('laser')!.getWorldDirection(new Vector3())
    expect(back.dot(new Vector3(0,0,-1).applyQuaternion(torso.quaternion))).toBeCloseTo(-1)
    const arrows = a.root.children.filter(c => c instanceof Mesh && c.material.map) as Mesh[]
    expect(arrows).toHaveLength(2)
    for (const decal of arrows) expect(new Vector3(1,0,0).applyQuaternion(decal.quaternion).z).toBeCloseTo(1)
    const map = (arrows[0] as Mesh<BufferGeometry,Material & {map:CanvasTexture}>).material.map
    const disposed = vi.spyOn(map,'dispose')
    a.dispose()
    expect(disposed).not.toHaveBeenCalled()
    b.dispose(); b.dispose()
    expect(disposed).toHaveBeenCalledTimes(1)
    expect(torso.children).toHaveLength(0)
    expect(second.children).toHaveLength(0)
  })

  it('animates fish, bubbles, trace and fragments, restores posture, and frees shared resources once', () => {
    const scene = new Group(), head = new Group(), torso = new Group()
    torso.rotation.x = .04
    scene.add(head,torso)
    const vomit = attachVomit(head,torso,true)
    const fish = createVinegarFish(scene)
    const effects = [vomit,fish,hoodBurst(scene,[1,2,3]),gunTrace(scene,[0,1,0],[0,1,14])]
    const resources = new Set<BufferGeometry | Material | Texture>()
    scene.traverse(o => {
      if (!(o instanceof Mesh)) return
      resources.add(o.geometry)
      resources.add(o.material)
      if (o.material.map) resources.add(o.material.map)
    })
    const spies = [...resources].map(resource => vi.spyOn(resource,'dispose'))
    for (const effect of effects) effect.update(.04)
    const first = fish.root.getObjectByName('westlake-fish')!.rotation.y
    const halo = head.getObjectByName('dizzy-stars')!.parent!
    const angle = halo.rotation.y
    for (let i=1;i<25;i++) for (const effect of effects) effect.update(.02*i)
    expect(halo.rotation.y).not.toBe(angle)
    expect(fish.root.getObjectByName('westlake-fish')!.rotation.y).not.toBe(first)
    expect(torso.rotation.x).toBeGreaterThan(-.65)
    expect(torso.rotation.x).toBeLessThan(-.2)
    for (const effect of effects) { effect.dispose(); effect.dispose() }
    expect(torso.rotation.x).toBeCloseTo(.04)
    expect(scene.children).toEqual([head,torso])
    expect(head.children).toHaveLength(0)
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
  })
})
