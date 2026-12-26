import type { IEventBus } from '../types/events'
import type { GameplayState, IGameplaySystem } from '../types/gameplay'

export function createGameplaySystem(bus: IEventBus): IGameplaySystem {
  let state: GameplayState = {
    mode: 'free-roam',
    demolitionDamage: {},
    hideSeek: { phase: 'lobby', timeLeft: 0, seekerIds: [], caughtIds: [], scores: {}, soloBotsCount: 0 },
  }
  return {
    async init() {},
    setMode(mode) {
      state = { ...state, mode }
      bus.emit('gameplay:state', state)
    },
    handleAction() {},
    applyDemolitionEvent() {},
    applySnapshot({ mode, demolitionDamage, hideSeek }) {
      state = { mode, demolitionDamage, hideSeek }
      bus.emit('gameplay:state', state)
    },
    getState: () => state,
    getRole: () => 'spectator',
    getDebrisMeshes: () => [],
    update() {},
    dispose() {},
  }
}
