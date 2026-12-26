export const ROOM_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 4

export function generateRoomCode(random = Math.random): string {
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += ROOM_CHARSET[Math.floor(random() * ROOM_CHARSET.length)]
  }
  return code
}

export function sanitizeRoomCode(value?: string | null): string {
  return (value ?? '').toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, CODE_LENGTH)
}

/** Pasting a formatted code is fine. Never silently join a different, truncated room. */
export function parseRoomCode(value: string | null): string | null {
  const code = value?.trim().replace(/[\s-]/g, '').toUpperCase()
  return code?.length === CODE_LENGTH && sanitizeRoomCode(code) === code ? code : null
}

export function readRoomCodeFromUrl(value: string | URL = globalThis.location?.href ?? ''): string | null {
  try {
    return parseRoomCode(new URL(value, 'https://localhost/').searchParams.get('room'))
  } catch {
    return null
  }
}

/** Share only the public path and code. Never forward unrelated query parameters. */
export function buildInviteUrl(roomCode: string, location: Pick<Location, 'href'> = window.location): string {
  const code = parseRoomCode(roomCode)
  if (!code) throw new Error('请输入有效的 4 位房间码')
  const url = new URL(location.href)
  url.search = ''
  url.searchParams.set('room', code)
  url.hash = ''
  return url.href
}

export function updateRoomUrl(roomCode: string | null): void {
  if (typeof window === 'undefined') return
  try {
    const url = new URL(window.location.href)
    if (roomCode) url.searchParams.set('room', roomCode)
    else url.searchParams.delete('room')
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url.href)
  } catch {
    // Some embedded browsers disallow replaceState. The active room remains usable.
  }
}
