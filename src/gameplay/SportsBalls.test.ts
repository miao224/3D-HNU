import { describe, expect, it, vi } from 'vitest'
import { SportsBalls } from './SportsBalls'
import { fixture, pose } from './testFixture'

describe('Free Roam sports balls', () => {
  it('allows dribbling at both wide pitch spawns and sends the movement to physics', async () => {
    const f = await fixture()
    const posts = [-41, -141].flatMap(z => [164.44, 157.12].map(x =>
      ({ tag: 'goal-upright', position: [x, -2.32, z] })))
    Object.assign(f.context.world, { getExtraSolidColliders: () => posts })
    const setBallPose = vi.fn()
    Object.assign(f.context.physics, { setBallPose })
    const balls = new SportsBalls(f.context, f.bus)
    for (const ball of balls.footballs.slice(1)) {
      const [x, y, z] = ball.start
      balls.update(.016, { ...pose([x, y - .9, z]), speed: 4 })
      expect(ball.position[2]).toBeLessThan(z)
      expect(setBallPose).toHaveBeenCalledWith(ball.id, ball.start, ball.velocity)
      expect(balls.hud?.prompt).toBe('按 F / 点击 射门')
    }
    balls.dispose()
    f.game.dispose()
  })

  it('holds the physics body at the visible ball and aims at the hoop on its own court', async () => {
    const f = await fixture()
    const bases = [220, 240].flatMap(x => [-45, -75].map((z, i) =>
      ({ tag: 'facility-base', position: [x, -3.4, z], halfExtents: [.4, .14, .4], rotationY: i * Math.PI })))
    Object.assign(f.context.world, { getExtraSolidColliders: () => bases })
    const setBallPose = vi.fn()
    Object.assign(f.context.physics, { setBallPose })
    const balls = new SportsBalls(f.context, f.bus)
    const ball = balls.basketballs[1]
    const at = pose(ball.start)
    balls.interact(at)
    balls.update(.016, at)
    expect(balls.hud).toMatchObject({ holdingBall: true, score: 0, prompt: '按 F / 点击 投篮' })
    expect(setBallPose).toHaveBeenCalledWith(ball.id, ball.mesh.position.toArray(), [0, 0, 0], true)
    balls.shoot(ball, [0, .16, -1])
    expect(ball.velocity[0]).toBeCloseTo(0)
    expect(ball.velocity[2]).toBeLessThan(0)
    balls.dispose()
    f.game.dispose()
  })

  it('detects a fast descending shot that crosses the whole rim between ticks', async () => {
    const f = await fixture()
    const balls = new SportsBalls(f.context, f.bus)
    const [x, y, z] = balls.basketballRims[0]
    const ball = balls.basketballs[0]
    ball.shot = true
    balls.setBallState(ball.id, { position: [x, y + .22, z], velocity: [0, -10, 0] })
    balls.update(.05, pose())
    expect(balls.scores.basketball).toBe(1)
    balls.dispose()
    f.game.dispose()
  })

  it('pools three footballs, detects front goal crossings, rejects rear entries and resets out of bounds', async () => {
    const f = await fixture()
    const balls = new SportsBalls(f.context, f.bus)
    expect(balls.footballs).toHaveLength(3)
    const scores: unknown[] = []
    f.bus.on('sports:score', value => scores.push(value))
    balls.setBallState('football-0', { position: [162.84, -2.3, -41.6], velocity: [0, 0, 7] })
    balls.update(.1, pose([162, -1, -80]))
    expect(scores).toHaveLength(1)
    expect(scores[0]).toMatchObject({ sport: 'football', label: '进球啦！⚽', score: 1 })
    balls.setBallState('football-0', { position: [162.84, -2.3, -40.6], velocity: [0, 0, -7] })
    balls.update(.1, pose([162, -1, -80]))
    expect(scores).toHaveLength(1)
    balls.setBallState('football-1', { position: [200, -1, -80], velocity: [0, 0, 0] })
    balls.update(.01, pose([162, -1, -80]))
    expect(balls.getBallState('football-1')?.position).toEqual(balls.footballs[1].start)
    balls.dispose()
    f.game.dispose()
  })

  it('picks up a nearby basketball and launches a parabolic shot with a short interaction path', async () => {
    const f = await fixture()
    const balls = new SportsBalls(f.context, f.bus)
    const ball = balls.basketballs[0]
    const at = pose([ball.start[0], ball.start[1] - .9, ball.start[2]])
    balls.update(.016, at)
    expect(balls.holdingBall).toBe(false)
    balls.interact(at)
    expect(balls.holdingBall).toBe(true)
    balls.interact(at)
    expect(balls.holdingBall).toBe(false)
    const state = balls.getBallState(ball.id)!
    expect(state.velocity[1]).toBeGreaterThan(0)
    expect(state.sport).toBe('basketball')
    balls.dispose()
    f.game.dispose()
  })

  it('uses the physics adapter when available without requiring it', async () => {
    const f = await fixture()
    const spawn = vi.fn(), impulse = vi.fn()
    Object.assign(f.context.physics, { spawnDynamicBall: spawn, applyBallImpulse: impulse })
    const balls = new SportsBalls(f.context, f.bus)
    expect(spawn).toHaveBeenCalled()
    balls.kick('football-0', [0, .15, -1])
    expect(impulse).toHaveBeenCalled()
    balls.dispose()
    f.game.dispose()
  })

  it('scores a descending hoop-cylinder transit once and requires the shot flag', async () => {
    const f = await fixture()
    const balls = new SportsBalls(f.context, f.bus)
    const scores: unknown[] = []
    f.bus.on('sports:score', value => scores.push(value))
    const rim = balls.basketballRims[0]
    const item = balls.basketballs[0]
    item.shot = true
    balls.setBallState(item.id, { position: [rim[0], rim[1] + .04, rim[2]], velocity: [0, -2, 0] })
    balls.update(.03, pose([rim[0], rim[1], rim[2]]))
    expect(scores).toHaveLength(1)
    expect(scores[0]).toMatchObject({ sport: 'basketball', label: '空心入网！🏀', score: 1 })
    balls.setBallState(item.id, { position: [rim[0], rim[1] + .04, rim[2]], velocity: [0, -2, 0] })
    balls.update(.03, pose([rim[0], rim[1], rim[2]]))
    expect(scores).toHaveLength(1)
    balls.dispose()
    f.game.dispose()
  })
})
