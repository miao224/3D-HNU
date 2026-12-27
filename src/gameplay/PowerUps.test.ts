import { CanvasTexture, Scene, Sprite, SpriteMaterial, Vector3 } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_HIDE_SEEK_ARENAS, isInsideArena } from './ArenaBoundary'
import { canMarkSurfaceAt } from './BlastRules'
import { PowerUps } from './PowerUps'
import { TeleportCooldown } from './TeleportCooldown'
import { PickupDisplay, PICKUP_LABELS } from './PickupDisplay'
import type { PowerUpKind } from '../types/powerups'
import type { Vec3 } from '../types/world'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('pools all nine Chinese nameplates and disposes each shared texture once', () => {
  const pen = { scale: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn(), stroke: vi.fn(), fillText: vi.fn() }
  const createElement = vi.fn(() => ({ width: 0, height: 0, getContext: () => pen }))
  vi.stubGlobal('document', { createElement })
  const textureDispose = vi.spyOn(CanvasTexture.prototype, 'dispose')
  const materialDispose = vi.spyOn(SpriteMaterial.prototype, 'dispose')
  const scene = new Scene(), display = new PickupDisplay(scene)
  const slots = (Object.keys(PICKUP_LABELS) as PowerUpKind[]).map((kind, i) => ({
    id: String(i), kind, active: true, position: [i, 0, 0] as Vec3, collectedAt: 0, respawnInSec: 0,
  }))
  const root = scene.getObjectByName('gameplay-powerups')!
  const labels = () => root.children.filter((child): child is Sprite => child instanceof Sprite)
  display.draw(slots, 0, new Vector3())
  expect(labels()).toHaveLength(48)
  expect(labels().filter(label => label.visible).map(label => label.userData.text)).toEqual([
    '⚡ 疾风汽水', '👟 弹簧跑鞋', '🩹 校园急救包', '🛡️ 护盾汽水',
    '🌀 传送充能器', '💨 彩烟掩护弹', '✨ 战术充能', '🔔 风铃轻响', '🕸 MJ 蛛丝发射器',
  ])
  expect(labels()[0].position.y).toBeCloseTo(1.15)
  expect(new Set(labels().map(label => label.material)).size).toBe(9)
  expect(createElement).toHaveBeenCalledTimes(9)
  for (let i = 0; i < 50; i++) {
    slots[0].active = false
    display.draw(slots, i)
    expect(labels()[0].visible).toBe(false)
    slots[0].active = true
    display.draw(slots, i)
  }
  expect(createElement).toHaveBeenCalledTimes(9)
  display.draw(slots, 0, new Vector3(45, 1.15, 0))
  expect(labels()[0].visible).toBe(false)
  display.draw(slots, 0, new Vector3(40, 1.15, 0))
  expect(labels()[0].visible).toBe(true)
  display.dispose()
  expect(textureDispose).toHaveBeenCalledTimes(9)
  expect(materialDispose).toHaveBeenCalledTimes(9)
  expect(scene.children).toHaveLength(0)
})

describe('balanced power-ups', () => {
  it('grants and replicates chest buffs without allocating pads or replaying teleport receipts', () => {
    const scene = new Scene()
    const host = new PowerUps(scene,'demolition',undefined,'chests')
    const guest = new PowerUps(scene,'demolition',undefined,'chests')
    const teleport = new TeleportCooldown(18)
    teleport.consume()
    guest.registerTeleportCooldown('p',teleport)
    expect(host.spawn(22)).toEqual([])
    host.grant('p','speed-boost')
    host.grant('p','teleport-charge')
    guest.applySnapshot(host.getSnapshot())
    guest.applySnapshot(host.getSnapshot())
    expect(teleport.remainingSec()).toBeCloseTo(10)
    expect(guest.getMovementModifiers('p').speedMultiplier).toBe(1.3)
    guest.update(8)
    expect(guest.getMovementModifiers('p').speedMultiplier).toBe(1)
    expect(scene.children).toHaveLength(0)
    host.dispose(); guest.dispose()
  })

  it('spawns deterministic protected-safe pickups inside a hide-and-seek arena', () => {
    const scene = new Scene()
    const arena = DEFAULT_HIDE_SEEK_ARENAS[0]
    const powerups = new PowerUps(scene, 'hide-and-seek', arena)
    const first = powerups.spawn(44).map(slot => slot.id)
    expect(first).toEqual(powerups.spawn(44).map(slot => slot.id))
    expect(powerups.activePickups.every(slot => canMarkSurfaceAt(slot.position) && isInsideArena(slot.position, arena, 6))).toBe(true)
    powerups.dispose()
    expect(scene.getObjectByName('gameplay-powerups')).toBeUndefined()
  })

  it('keeps multiple frequent two-shot launchers in every arena, away from protected sites', () => {
    for (const arena of DEFAULT_HIDE_SEEK_ARENAS) {
      const powerups = new PowerUps(new Scene(), 'hide-and-seek', arena)
      const slots = powerups.spawn(43)
      const webs = slots.filter(slot => slot.kind === 'web-shooter')
      expect(webs.length, arena.id).toBeGreaterThanOrEqual(2)
      expect(webs.every(slot => canMarkSurfaceAt(slot.position) && isInsideArena(slot.position, arena, 6))).toBe(true)
      powerups.collect('local', webs[0].id)
      powerups.update(19.99)
      expect(webs[0].active).toBe(false)
      powerups.update(.02)
      expect(webs[0].active).toBe(true)
      powerups.dispose()
    }
  })

  it('uses short fair buffs and a partial shield, then respawns pickups', () => {
    const scene = new Scene()
    const powerups = new PowerUps(scene)
    const slot = powerups.spawn(8)[0]
    expect(powerups.collect('local', slot.id)).toBeDefined()
    expect(powerups.getMovementModifiers('local').speedMultiplier).toBeLessThanOrEqual(1.3)
    expect(powerups.getMovementModifiers('local').jumpMultiplier).toBeLessThanOrEqual(1.45)
    expect(powerups.absorbDamage('local', 10)).toBeGreaterThanOrEqual(0)
    powerups.update(46)
    expect(powerups.activeCount).toBeGreaterThan(0)
    powerups.dispose()
  })

  it('reduces a linked teleport charge without making it instant again', () => {
    const scene = new Scene()
    const powerups = new PowerUps(scene)
    const cooldown = new TeleportCooldown(18)
    cooldown.consume()
    cooldown.advance(1)
    powerups.registerTeleportCooldown('local', cooldown)
    expect(powerups.reduceCooldown('local', 8)).toBeCloseTo(9)
    powerups.dispose()
  })
})

