import { describe, expect, it, vi } from 'vitest'
import { peerVisibility, resolveNameplateVisibility, sightCheck } from './PlayerVisibility'
import { fixture, player, pose } from '../gameplay/testFixture'
import type { GameplayState } from '../types/gameplay'

const alive = { lifeState: 'alive', role: 'spectator' } as const
const downed = { ...alive, lifeState: 'downed' } as const
const ghost = { ...alive, lifeState: 'ghost' } as const
const hider = { ...alive, role: 'hider' } as const
const seeker = { ...alive, role: 'seeker' } as const
const visible = { avatar: true, nameplate: true, mapDot: true, bubble: true, depthTest: true }

describe('nameplate and map privacy', () => {
  it('fades campus labels between 65 and 85 metres and preserves map dots', () => {
    const at = (d: number) => resolveNameplateVisibility(alive, alive, 'free-roam', d)
    expect(at(65)).toMatchObject({ ...visible, opacity: 1 })
    expect(at(75).opacity).toBeCloseTo(.5)
    expect(at(85)).toMatchObject({ nameplate: false, opacity: 0, mapDot: true })
  })

  it.each(['free-roam', 'demolition', 'hide-and-seek'] as const)('keeps ghosts private in %s', mode => {
    for (const viewer of [alive, downed, hider, seeker]) {
      expect(resolveNameplateVisibility(viewer, ghost, mode, 1)).toMatchObject({
        avatar: false, nameplate: false, mapDot: false, bubble: false,
      })
    }
    for (const target of [alive, hider, seeker, ghost]) {
      expect(resolveNameplateVisibility(ghost, target, mode, 45)).toMatchObject(visible)
    }
  })

  it.each([alive, downed, ghost])('only a downed combatant can signal through cover for $lifeState viewers', viewer => {
    expect(resolveNameplateVisibility(viewer, alive, 'demolition', 10)).toMatchObject({ ...visible, style: 'combat' })
    expect(resolveNameplateVisibility(viewer, downed, 'demolition', 10, false))
      .toMatchObject({ ...visible, style: 'downed', depthTest: false })
    expect(resolveNameplateVisibility(viewer, downed, 'free-roam', 10).depthTest).toBe(true)
  })

  it('recognizes teammates, range limits and occlusion in both directions', () => {
    const mode = 'hide-and-seek'
    expect(resolveNameplateVisibility(seeker, seeker, mode, 80)).toMatchObject({ ...visible, style: 'seeker' })
    expect(resolveNameplateVisibility(hider, hider, mode, 80)).toMatchObject({ ...visible, style: 'hider' })
    expect(resolveNameplateVisibility(hider, seeker, mode, 28)).toMatchObject({ ...visible, style: 'seeker' })
    expect(resolveNameplateVisibility(hider, seeker, mode, 28.01)).toMatchObject({ nameplate: false, mapDot: false })
    expect(resolveNameplateVisibility(hider, seeker, mode, 1, false)).toMatchObject({ nameplate: false, mapDot: false })
  })

  const state: GameplayState = {
    mode: 'hide-and-seek', demolitionDamage: {},
    hideSeek: { phase: 'seeking', timeLeft: 90, seekerIds: ['s'], caughtIds: ['g'], scores: {}, soloBotsCount: 0 },
  }
  it.each([null, 'desk'])('uses round roles even for stale poses, disguise %s', morphedPropId => {
    const peer = player('h')
    peer.role = 'seeker'
    peer.pose.morphedPropId = morphedPropId
    expect(peerVisibility(state, 's', 'alive', [0, 0, 0], peer)).toMatchObject({
      avatar: true, nameplate: false, mapDot: false, bubble: false,
    })
    expect(peerVisibility(state, 'h2', 'alive', [0, 0, 0], peer)).toMatchObject(visible)
    expect(peerVisibility(state, 'g', 'ghost', [0, 0, 0], peer)).toMatchObject(visible)
    expect(peerVisibility(state, 's', 'alive', [0, 0, 0], player('g')).avatar).toBe(false)
  })

  it.each(['free-roam', 'demolition'] as const)('shows distant living peers on the %s map independently of old roles', mode => {
    const peer = player('far', [800, 0, 50])
    peer.role = 'hider'
    const visibleTo = (life: 'alive' | 'ghost') => peerVisibility({ ...state, mode }, 's', life, [0, 0, 0], peer)
    expect(visibleTo('alive').mapDot).toBe(true)
    peer.pose.lifeState = 'ghost'
    expect(visibleTo('alive').mapDot).toBe(false)
    expect(visibleTo('ghost').mapDot).toBe(true)
  })

  it('keeps whistle and late-game positional cues for a hider hidden on the seeker map', async () => {
    const h = player('runner', [40, 0, 10])
    const f = await fixture([], [h])
    f.game.setMode('hide-and-seek')
    const draw = vi.spyOn(Math, 'random').mockReturnValueOnce(0)
    f.act({ type: 'start-round' })
    draw.mockRestore()
    const viewer = pose([30, 0, 10])
    f.advance(90, viewer)
    const visibility = () => peerVisibility(f.game.getState(), 'local', 'alive', viewer.position, h)
    expect(f.game.getRole('local')).toBe('seeker')
    expect(visibility()).toMatchObject({ avatar: true, mapDot: false })
    f.game.handleAction({ type: 'tag', targetId: h.peerId }, h.peerId)
    expect(f.sound.playCue).toHaveBeenCalledWith('whistle', h.pose.position)
    expect(f.game.getState().hideSeek.scores[h.peerId]).toBe(25)
    f.sound.play.mockClear()
    f.advance(1111, viewer)
    expect(f.sound.play).toHaveBeenCalledWith('chat-bubble', h.pose.position)
    expect(visibility().mapDot).toBe(false)
    f.game.dispose()
  })

  it('checks walls at eye height before showing a nearby seeker on either surface', () => {
    const raycast = vi.fn().mockReturnValueOnce({ distance: 1 }).mockReturnValue(null)
    const check = () => peerVisibility(state, 'h', 'alive', [0, 0, 0], player('s'), sightCheck({ raycast }))
    expect(check()).toMatchObject({ nameplate: false, mapDot: false })
    expect(raycast).toHaveBeenCalledWith([0, 1.54, 0], [0, 0, -5], 4.97)
    expect(check()).toMatchObject(visible)
  })
})
