import type { LifeState } from '../types/avatar'
import type { GameplayState } from '../types/gameplay'

type Round = Pick<GameplayState, 'mode' | 'demolitionMatch' | 'hideSeek'>

/** The host may have changed a player's life state before their next pose arrives. */
export function roundLife(round: Round | undefined, peerId: string): LifeState | undefined {
  if (round?.mode === 'demolition') return round.demolitionMatch?.players[peerId]?.lifeState
  if (round?.mode === 'hide-and-seek' && round.hideSeek.caughtIds.includes(peerId)) return 'ghost'
}

export function localLife(gameplay: GameplayState, peerId: string): LifeState {
  return gameplay.localLifeState ?? roundLife(gameplay, peerId) ?? 'alive'
}
