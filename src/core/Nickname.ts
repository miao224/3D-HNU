/** The lobby and P2P profile path share the same display limit. Count Unicode
 * code points so a 12-character name cannot end in half of a surrogate pair. */
export function campusNickname(value: string): string {
  const plain = value.normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, ' ')
    .trim().replace(/\s+/g, ' ')
  return Array.from(plain).slice(0, 12).join('').trim() || '湖大学子'
}
