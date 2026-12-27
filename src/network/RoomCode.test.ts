import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildInviteUrl, generateRoomCode, parseRoomCode, readRoomCodeFromUrl, ROOM_CHARSET,
  isRoomCode, updateRoomUrl,
} from './RoomCode'

afterEach(() => vi.unstubAllGlobals())

describe('RoomCode', () => {
  it('generates exactly four readable characters across the entire alphabet', () => {
    expect(ROOM_CHARSET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ23456789')
    for (const [index, letter] of [...ROOM_CHARSET].entries()) {
      expect(generateRoomCode(() => (index + 0.5) / ROOM_CHARSET.length)).toBe(letter.repeat(4))
    }
    for (let i = 0; i < 128; i++) expect(generateRoomCode()).toMatch(/^[A-HJ-NP-Z2-9]{4}$/)
  })

  it('normalizes codes and pasted invitations without changing their destination', () => {
    expect(parseRoomCode(' ab-2z ')).toBe('AB2Z')
    expect(parseRoomCode(' ab-2zd')).toBe('AB2ZD')
    expect(parseRoomCode('  https://miao224.github.io/3D-HNU/?room=hNu%2066#top ')).toBe('HNU66')
    expect(parseRoomCode('?room=hnu666')).toBe('HNU666')
    expect(isRoomCode('hnu666')).toBe(false)
    for (const value of ['ABCD567', 'OABC', '0123', 'A', '', null, 'AB/C2D', 'HNU01Z',
      'https://example.org/?room=A', '?room=HNU2&room=HNU3', '?room=?room=HNU2']) {
      expect(parseRoomCode(value)).toBeNull()
    }
  })

  it('reads absolute and relative invite links and handles invalid URLs', () => {
    expect(readRoomCodeFromUrl('https://hnu.example/campus/play?room=ab2z')).toBe('AB2Z')
    expect(readRoomCodeFromUrl('?room=AF%32Z#here')).toBe('AF2Z')
    expect(readRoomCodeFromUrl('https://[')).toBeNull()
    expect(readRoomCodeFromUrl('?room=ABCD234')).toBeNull()
    expect(readRoomCodeFromUrl('?other=F4DX')).toBeNull()
  })

  it('retains the origin and nested Pages path, excluding unrelated private query data', () => {
    const location = { href: 'https://hnu.example:8080/campus/play/?token=abc#scene' }
    expect(buildInviteUrl('ab2z', location)).toBe('https://hnu.example:8080/campus/play/?room=AB2Z')
    expect(() => buildInviteUrl('A1Z', location)).toThrow(/房间码/)
  })

  it('changes only the local room parameter and tolerates locked history APIs', () => {
    const location = { href: 'https://hnu.example/project/?lang=zh#intro' }
    const history = {
      state: { route: 7 },
      replaceState: vi.fn((_state, _title, url: string) => { location.href = url }),
    }
    vi.stubGlobal('window', { location, history })
    updateRoomUrl('HNU2')
    expect(history.replaceState).toHaveBeenCalledWith(history.state, '', 'https://hnu.example/project/?lang=zh&room=HNU2#intro')
    updateRoomUrl(null)
    expect(location.href).toBe('https://hnu.example/project/?lang=zh#intro')
    history.replaceState.mockImplementation(() => { throw new Error('disabled') })
    expect(() => updateRoomUrl('HNU2')).not.toThrow()
  })
})
