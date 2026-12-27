/** One multiplier for stored settings, live slider input and direct bus updates. */
export function normalizeLookSensitivity(value: unknown): number {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return 1
  return Math.round(Math.max(.2, Math.min(3, n)) * 20) / 20
}
