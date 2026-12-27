export const ROOM_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 4
export const ROOM_CODE_ERROR = '请输入 4–6 位房间码（不含 0、O、1、I），或粘贴完整邀请链接。'

export function generateRoomCode(random = Math.random): string {
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += ROOM_CHARSET[Math.floor(random() * ROOM_CHARSET.length)]
  }
  return code
}

export function isRoomCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-HJ-NP-Z2-9]{4,6}$/.test(value)
}

function normalizeCode(value: string): string | null {
  const code = value.replace(/[\s-]/g, '').toUpperCase()
  return isRoomCode(code) ? code : null
}

/** Pasting a formatted code is fine. Never silently join a different, truncated room. */
export function parseRoomCode(value: string | null): string | null {
  if (!value) return null
  return value.includes('?') ? readRoomCodeFromUrl(value.trim()) : normalizeCode(value)
}

export function readRoomCodeFromUrl(value: string | URL = globalThis.location?.href ?? ''): string | null {
  try {
    const url = new URL(value, 'https://localhost/')
    const codes = url.searchParams.getAll('room')
    return /^https?:$/.test(url.protocol) && codes.length === 1 ? normalizeCode(codes[0]) : null
  } catch {
    return null
  }
}

/** Share only the public path and code. Never forward unrelated query parameters. */
export function buildInviteUrl(roomCode: string, location: Pick<Location, 'href'> = window.location): string {
  const code = parseRoomCode(roomCode)
  if (!code) throw new Error(ROOM_CODE_ERROR)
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
