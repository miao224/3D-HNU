import { Scene } from 'three'
import { describe, expect, it } from 'vitest'
import { DEFAULT_HIDE_SEEK_ARENAS, isInsideArena } from './ArenaBoundary'
import { canMarkSurfaceAt } from './BlastRules'
import { PowerUps } from './PowerUps'
import { TeleportCooldown } from './TeleportCooldown'

describe('balanced power-ups', () => {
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

