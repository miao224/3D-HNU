import { describe, expect, it } from 'vitest'
import {
  SHOTGUN_COOLDOWN_SEC, SHOTGUN_PELLET_COUNT, SHOTGUN_RANGE, Shotgun,
  pelletDirections,
} from './Shotgun'
import { canFireShotgun, canMarkSurfaceAt } from './BlastRules'

describe('Seeker shotgun', () => {
  it('emits a deterministic centre pellet and eight cone pellets', () => {
    const first = pelletDirections([0, 0, -1], 123)
    expect(first).toHaveLength(SHOTGUN_PELLET_COUNT)
    expect(first[0]).toEqual([0, 0, -1])
    expect(pelletDirections([0, 0, -1], 123)).toEqual(first)
    expect(first.slice(1).every(([x, y, z]) => Math.abs(Math.hypot(x, y, z) - 1) < 1e-6)).toBe(true)
    expect(SHOTGUN_RANGE).toBe(42)
  })

  it('allows firing in every sanctuary while protecting all surface marks', () => {
    const shotgun = new Shotgun()
    for (const point of [[0, 1, 0], [14, 1, 64], [-195, 8, 0]] as [number, number, number][]) {
      expect(canFireShotgun(point, [0, 0, -1])).toBe(true)
      expect(shotgun.canMarkSurfaceAt(point)).toBe(false)
    }
    expect(canMarkSurfaceAt([150, 1, 0])).toBe(true)
  })

  it('enforces pump cadence without changing the nine-pellet spread', () => {
    const shotgun = new Shotgun()
    expect(shotgun.fire([0, 1, 0], [0, 0, -1]).pellets).toHaveLength(9)
    expect(shotgun.fire([0, 1, 0], [0, 0, -1]).fired).toBe(false)
    shotgun.advance(SHOTGUN_COOLDOWN_SEC)
    expect(shotgun.fire([0, 1, 0], [0, 0, -1]).fired).toBe(true)
  })
})

