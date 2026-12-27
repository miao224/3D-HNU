import type { HideSeekState } from '../types/gameplay'

/** Public round statistics only. Never put a pose, prop or location here. */
export interface HuntStanding {
  peerId: string
  nickname: string
  team: 'hider' | 'seeker'
  caught: boolean
  sightSeconds: number
  kiteScore: number
  kiteRate: number
  catches: number
}

/** Additive fields on the existing host snapshot. V3 rounds omit both. */
export interface HuntRound extends HideSeekState {
  seekerId?: string
  leaderboard?: HuntStanding[]
}

export function seekerCount(total: number): number {
  if (total < 5) return 1
  if (total < 8) return 2
  if (total < 11) return 3
  return Math.max(1, Math.min(total - 1, Math.floor(total * .3)))
}

/** Draw on the authority only. A partial Fisher–Yates shuffle gives each
 * possible team the same probability, including when the initiator is a guest. */
export function drawSeekers(players: readonly string[], previous: readonly string[], random = Math.random): string[] {
  const pool = [...new Set(players)]
  const count = seekerCount(pool.length)
  if (pool.length <= 1) return pool
  const last = new Set(previous)
  for (let attempt = 0; attempt < 16; attempt++) {
    for (let i = 0; i < count; i++) {
      const j = i + Math.floor(random() * (pool.length - i))
      const pick = pool[j]
      pool[j] = pool[i]
      pool[i] = pick
    }
    const team = pool.slice(0, count)
    if (last.size !== count || team.some(id => !last.has(id))) return team
  }
  // A stuck random source must never stall a rematch.
  return pool.slice(1, count + 1)
}

/** Stable tie breaks keep the HUD, settlement and a migrated host in sync. */
export function rankHunt(a: HuntStanding, b: HuntStanding): number {
  return Number(a.team === 'seeker') - Number(b.team === 'seeker')
    || b.kiteScore - a.kiteScore || b.sightSeconds - a.sightSeconds || b.catches - a.catches
    || (a.peerId < b.peerId ? -1 : a.peerId > b.peerId ? 1 : 0)
}
