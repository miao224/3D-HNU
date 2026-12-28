import { describe, expect, it, vi } from 'vitest'
import { fixture, pose } from './testFixture'
import { MECHANICAL_PLAZA, WorstClassMode, doublePoints, timetable, type LessonAction } from './WorstClassMode'
import { validAction } from '../network/Protocol'

describe('mechanical engineering classroom', () => {
  it.each([['standard',60000],['midterm',90000],['night-study',60000]] as const)(
    'holds %s until the host starts, advances the AI teachers and settles once', (preset,duration) => {
      let time = 0
      const game = new WorstClassMode(() => time)
      const act = (a: LessonAction) => game.action(a,'a',new Map([['a','学子']]),'a')
      act({type:'lesson-select',preset})
      time = 120000
      expect(game.update()).toBe(false)
      expect(game.snapshot).toMatchObject({phase:'ready',elapsed:0,preset})
      act({type:'lesson-start'})
      expect(game.snapshot.teachers.map(t => t.name)).toEqual(['学子','张制图教授','王力学助教','李液压班主任'])
      const { seed,active } = game.snapshot
      expect(active).toEqual(timetable(preset,seed).slice(0,3))
      const tap = {type:'lesson-tap',seed,desk:active[0].desk,incident:active[0].id} as const
      expect(act(tap)).toBe(true)
      expect(act(tap)).toBe(false)
      expect(act({...tap,seed:0})).toBe(false)
      expect(game.snapshot.teachers[0]).toMatchObject({combo:1,maxCombo:1})
      time += duration/2
      game.update()
      expect(game.snapshot.teachers.slice(1).every(t => t.score > 0)).toBe(true)
      const scores = game.snapshot.teachers.map(t => t.score)
      time += duration/2
      expect(game.update()).toBe(true)
      expect(game.snapshot.phase).toBe('finished')
      expect(game.snapshot.teachers.slice(1).every((t,i) => t.score > scores[i+1])).toBe(true)
      expect(game.update()).toBe(false)
      expect(act(tap)).toBe(false)
      expect(act({type:'lesson-ready'})).toBe(true)
      expect(game.snapshot.teachers).toEqual([])
    })
  it('gives the whole class the same seeded timeline with two midterm raids and a quicker night study', () => {
    const midterm = timetable('midterm',53)
    for (const time of [30000,65000]) {
      const raid = midterm.filter(e => e.at === time && e.kind === 'phone')
      expect(new Set(raid.map(e => e.desk)).size).toBe(16)
      expect(doublePoints('midterm',time)).toBe(true)
    }
    expect(timetable('night-study',53).length).toBeGreaterThan(timetable('standard',53).length * 1.8)
    expect(doublePoints('standard',44999)).toBe(false)
    expect(doublePoints('standard',45000)).toBe(true)
    expect(doublePoints('night-study',0)).toBe(true)
  })
  it('carries a live round across a host clock change, rejecting starts and fabricated scores from guests', () => {
    let time = 77
    const host = new WorstClassMode(() => time)
    const guest = new WorstClassMode(() => time + 99999)
    const players = new Map([['a','甲'],['b','乙']])
    expect(host.action({type:'lesson-start'},'b',players,'a')).toBe(false)
    host.action({type:'lesson-start'},'a',players,'a')
    time += 17500
    host.update()
    guest.apply(host.snapshot)
    time += 5500
    guest.update()
    host.update()
    expect(guest.snapshot).toEqual(host.snapshot)
    const tap = {type:'lesson-tap',seed:11,desk:0,incident:1}
    expect(validAction({...tap,score:999})).toBe(false)
    expect(validAction({...tap,desk:16})).toBe(false)
    expect(validAction({type:'lesson-select',preset:'cheat'})).toBe(false)
  })
  it('routes the physical kiosk to a ready classroom, blocks travel and releases it on mode change', async () => {
    vi.useFakeTimers()
    const room = await fixture()
    try {
      room.advance(.01,pose(MECHANICAL_PLAZA))
      room.bus.emit('controls:interact')
      expect(room.game.getState()).toMatchObject({mode:'worst-class',lesson:{phase:'ready'}})
      expect(room.game.getTeleportPolicy().allowed).toBe(false)
      room.act({type:'lesson-start'})
      room.game.setMode('free-roam')
      vi.advanceTimersByTime(92000)
      room.advance(.1)
      expect(room.game.getState().lesson).toBeUndefined()
      expect(room.game.getTeleportPolicy().allowed).toBe(true)
      expect(room.scene.getObjectByName('🎓 机械院 · 《带过最差的一届》')).toBeDefined()
    } finally {
      room.game.dispose()
      vi.useRealTimers()
    }
  })
})
