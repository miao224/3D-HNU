import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildInviteUrl, generateRoomCode, parseRoomCode, readRoomCodeFromUrl, ROOM_CHARSET,
  sanitizeRoomCode, updateRoomUrl,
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

  it('cleans partial input without allowing ambiguous or truncated invites', () => {
    expect(sanitizeRoomCode(' a-o/1i2! ')).toBe('A2')
    expect(sanitizeRoomCode(null)).toBe('')
    expect(sanitizeRoomCode(' ab-2zd')).toBe('AB2Z')
    expect(parseRoomCode(' ab-2z ')).toBe('AB2Z')
    for (const value of ['ABCD5', 'OABC', '0123', 'A', '', null]) expect(parseRoomCode(value)).toBeNull()
  })

  it('reads absolute and relative invite links and handles invalid URLs', () => {
    expect(readRoomCodeFromUrl('https://hnu.example/campus/play?room=ab2z')).toBe('AB2Z')
    expect(readRoomCodeFromUrl('?room=AF%32Z#here')).toBe('AF2Z')
    expect(readRoomCodeFromUrl('https://[')).toBeNull()
    expect(readRoomCodeFromUrl('?room=ABCD2')).toBeNull()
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
