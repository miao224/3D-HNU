import { CanvasTexture, Mesh, MeshBasicMaterial } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DemolitionEvent } from '../types/gameplay'
import type { DestructibleTargetSpec, Vec3 } from '../types/world'
import {
  DebrisPool, DESKTOP_DEBRIS_CAP, ExplosionVfx, MAX_ACTIVE_EXPLOSION_VFX, MAX_SCORCH_DECALS, MOBILE_DEBRIS_CAP,
} from './ExplosionVfx'
import { disposeWorldLabel, worldLabel } from './WorldLabel'
import { fixture, rangeHall } from './testFixture'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubCanvasDocument() {
  const ctx2d = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    textAlign: '',
    textBaseline: '',
    lineJoin: '',
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    strokeText: vi.fn(),
    fillText: vi.fn(),
  }
  const createElement = vi.fn(() => ({
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctx2d),
  }))
  vi.stubGlobal('document', { createElement })
  return { createElement, ctx2d }
}

describe('Zero-leak VFX pooling, bounded DebrisPool, scorch ring buffer & WorldLabel disposal', () => {
  it('survives a 60-explosion stress test with strictly bounded active VFX (<=24), scorch decals (<=48), and zero leaked geometries or CanvasTextures', async () => {
    stubCanvasDocument()
    const textureDisposeSpy = vi.spyOn(CanvasTexture.prototype, 'dispose')
    const materialDisposeSpy = vi.spyOn(MeshBasicMaterial.prototype, 'dispose')

    const f = await fixture([])
    f.camera.position.set(150, 2, 10)
    const vfx = new ExplosionVfx(f.context, f.bus)
    const effectsRoot = f.scene.getObjectByName('demolition-effects')!

    const seenGeometries = new Set<string>()
    let labelsCreated = 0

    for (let i = 0; i < 60; i++) {
      const origin: Vec3 = [150 + (i % 10) * 8, 0.5, -10 - Math.floor(i / 10) * 8]
      const event: DemolitionEvent = {
        id: `stress-${i}`, actorId: 'local', weapon: i % 2 ? 'shock-grenade' : 'c4',
        origin, radius: i % 2 ? 12 : 6.8, power: 145, timestamp: i,
      }
      vfx.spawn(event, i % 5 === 0)
      vfx.number(origin, 42 + i, i % 3)
      labelsCreated++
      vfx.update(0.05)

      expect(vfx.activeAnimationCount).toBeLessThanOrEqual(MAX_ACTIVE_EXPLOSION_VFX)
      expect(vfx.activeScorchCount).toBeLessThanOrEqual(MAX_SCORCH_DECALS)
      expect(vfx.totalScorchSlots).toBeLessThanOrEqual(MAX_SCORCH_DECALS)

      effectsRoot.traverse(node => {
        if (node instanceof Mesh && node.geometry) seenGeometries.add(node.geometry.uuid)
      })
    }

    // Shared primitive geometries are reused across all 60 explosions (no per-explosion geometry growth).
    expect(seenGeometries.size).toBeLessThanOrEqual(10)

    // Advance past all VFX & scorch lifetimes so every transient completes and disposes cleanly.
    for (let step = 0; step < 30; step++) vfx.update(1.0)
    expect(vfx.activeAnimationCount).toBe(0)
    expect(vfx.activeScorchCount).toBe(0)
    expect(effectsRoot.children).toHaveLength(0)

    // Every single WorldLabel CanvasTexture created across 60 blasts has been disposed!
    expect(textureDisposeSpy).toHaveBeenCalledTimes(labelsCreated)
    expect(materialDisposeSpy.mock.calls.length).toBeGreaterThanOrEqual(labelsCreated)

    vfx.dispose()
    f.game.dispose()
  })

  it('bounds DebrisPool.meshes strictly to 64 on desktop and 36 on mobile across 60+ demolitions without manual restore', async () => {
    const specs: DestructibleTargetSpec[] = Array.from({ length: 20 }, (_, i) => ({
      ...rangeHall,
      id: `target-${i}`,
      position: [150 + (i % 5) * 14, 1.5, -10 - Math.floor(i / 5) * 14] as Vec3,
      shardCount: 16,
    }))

    for (const [label, cap] of [['desktop', DESKTOP_DEBRIS_CAP], ['mobile', MOBILE_DEBRIS_CAP]] as const) {
      const f = await fixture(specs)
      const pool = new DebrisPool(f.context, specs, undefined, cap)
      const handlesRef = pool.meshes

      for (let i = 0; i < 60; i++) {
        const spec = specs[i % specs.length]
        pool.spawn(spec.id, {
          id: `${label}-${i}`, actorId: 'local', weapon: 'c4',
          origin: spec.position, radius: 6.8, power: 145, timestamp: i,
        })
        expect(pool.meshes).toBe(handlesRef)
        expect(pool.meshes.length).toBeLessThanOrEqual(cap)
        expect(pool.allocatedCount).toBeLessThanOrEqual(cap)
        pool.update(0.1)
      }
      expect(pool.allocatedCount).toBeLessThanOrEqual(cap)
      pool.dispose()
      expect(pool.meshes).toHaveLength(0)
      f.game.dispose()
    }
  })

  it('disposes WorldLabel CanvasTexture and material immediately on explicit disposeWorldLabel without disposing shared geometry', () => {
    stubCanvasDocument()
    const labelA = worldLabel('−68', 'damage')
    const labelB = worldLabel('−132 ×3', 'combo')
    expect(labelA.geometry).toBe(labelB.geometry)
    expect(labelA.material.map).toBeInstanceOf(CanvasTexture)

    const texSpyA = vi.spyOn(labelA.material.map!, 'dispose')
    const matSpyA = vi.spyOn(labelA.material, 'dispose')
    const geoSpy = vi.spyOn(labelA.geometry, 'dispose')

    disposeWorldLabel(labelA)
    expect(texSpyA).toHaveBeenCalledOnce()
    expect(matSpyA).toHaveBeenCalledOnce()
    expect(labelA.material.map).toBeNull()
    expect(geoSpy).not.toHaveBeenCalled()

    disposeWorldLabel(labelB)
    expect(labelB.material.map).toBeNull()
  })
})
