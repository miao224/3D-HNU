import { describe, expect, it } from 'vitest'
import { fixture, pose } from '../gameplay/testFixture'
import { footstepFor } from './Footsteps'

describe('campus footsteps', () => {
  it('maps surfaces to three distinct cues with interior priority', () => {
    expect(footstepFor('stone')).toBe('footstep-stone')
    expect(footstepFor('road')).toBe('footstep-stone')
    expect(footstepFor('grass')).toBe('footstep-grass')
    expect(footstepFor('wood')).toBe('footstep-indoor')
    expect(footstepFor('tile')).toBe('footstep-indoor')
    expect(footstepFor('grass', true)).toBe('footstep-indoor')
  })

  it('uses actual stride distance, ground contact and surface, ignoring ghosts and teleports', async () => {
    const f = await fixture()
    const step = (x: number, ground = true, vy = 0, ghost = false) => {
      const p = { ...pose([x, 0, 0]), grounded: ground, speed: 3 }
      f.bus.emit('physics:player', { position: p.position, grounded: ground, velocity: [3, vy, 0], surface: 'grass' })
      f.advance(.016, ghost ? { ...p, lifeState: 'ghost' } : p)
    }
    step(150)
    step(150.3)
    step(150.8)
    expect(f.sound.play).not.toHaveBeenCalled()
    step(151.4)
    expect(f.sound.play).toHaveBeenLastCalledWith('footstep-grass')
    f.context.world.getSurfaceAt.mockReturnValue('stone')
    step(152.7)
    expect(f.sound.play).toHaveBeenLastCalledWith('footstep-stone')
    f.context.world.getSurfaceAt.mockReturnValue('wood')
    step(154)
    expect(f.sound.play).toHaveBeenLastCalledWith('footstep-indoor')
    step(154.1, false, 5)
    expect(f.sound.play).toHaveBeenLastCalledWith('jump')
    step(154.9, false, -6)
    step(155.1)
    expect(f.sound.play).toHaveBeenLastCalledWith('land')
    f.sound.play.mockClear()
    step(200)
    step(200)
    step(201.8, true, 0, true)
    expect(f.sound.play).not.toHaveBeenCalled()
    f.game.dispose()
  })

  it('applies absolute quiet-zone priority to the game loop with no repeated gain ramps', async () => {
    const f = await fixture()
    f.advance(.016, pose([150, 0, 0]))
    expect(f.sound.setBgmZone).toHaveBeenLastCalledWith('campus')
    f.context.world.isInsideDongfanghongBgmQuietZone.mockReturnValue(true)
    f.advance(.016, { ...pose([20.5, 0, 0]), lifeState: 'ghost' })
    f.advance(.016, pose([20.5, 0, 0]))
    expect(f.sound.setBgmZone).toHaveBeenLastCalledWith('quiet-dongfanghong')
    expect(f.sound.setBgmZone).toHaveBeenCalledTimes(2)
    f.game.dispose()
  })
})
