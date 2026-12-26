import type { AppEventMap } from '../types/events'
import { button, el, isSolo, type Context } from './dom'
import { icon } from './icons'

type Result = AppEventMap['gameplay:victory']

export function createVictoryModal({ bus, state, open, on }: Context) {
  const element = el('section', 'modal victory-modal')
  element.setAttribute('role', 'dialog')
  element.setAttribute('aria-label', '大乱斗战绩')
  element.setAttribute('aria-modal', 'true')
  element.tabIndex = -1
  const header = el('header', 'victory-header')
  const confetti = el('div', 'victory-confetti')
  confetti.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < 24; i++) {
    const piece = el('i')
    piece.style.setProperty('--i', String(i))
    piece.style.setProperty('--x', (i * 43) % 100 + '%')
    confetti.append(piece)
  }
  const crown = el('div', 'victory-crown')
  crown.append(icon('crown'))
  const winner = el('h2', 'victory-winner')
  const reason = el('p', 'victory-reason')
  header.append(confetti, crown, el('span', 'victory-badge', '大乱斗 · 校园冠军'), winner, reason)

  const board = el('div', 'victory-board')
  const ranking = el('table', 'victory-ranking')
  ranking.setAttribute('aria-label', '玩家排名')
  const head = el('thead')
  const columns = el('tr')
  for (const title of ['排名', '玩家', 'HP', '淘汰数', '伤害', '救援', '拆迁分']) {
    const heading = el('th', '', title)
    heading.scope = 'col'
    columns.append(heading)
  }
  head.append(columns)
  const body = el('tbody')
  ranking.append(head, body)
  board.append(ranking)
  const actions = el('footer', 'victory-actions')
  const rematch = button('再来一局', 'primary rematch', () => {
    if (!state.session.isHost) return
    const match = state.gameplay.demolitionMatch
    open(null)
    // One authoritative start resets buildings, trees and players together.
    // A standalone reset-damage request is forbidden in a connected room.
    bus.emit('room:action', { type: 'brawl-start', durationSec: match?.durationSec || 300, botsCount: isSolo(state) ? 4 : 0 })
  }, 'restore')
  const explore = button('返回探索', 'quiet return-explore', () => {
    open(null)
    bus.emit('room:action', { type: 'set-mode', mode: 'free-roam' })
  }, 'arrow')
  actions.append(rematch, explore)
  element.append(header, board, actions)

  let result: Result | undefined
  let shown = false
  let settled = false
  function present() {
    if (!state.ready || state.panel === 'lobby') return
    const match = state.gameplay.demolitionMatch
    rematch.hidden = !state.session.isHost
    const id = result?.winnerId ?? match?.winnerId
    const name = result?.winnerName ?? match?.winnerName ?? (id && match?.players[id]?.nickname)
    winner.textContent = name || '本局结束'
    const win = result?.reason ?? match?.winnerReason
    reason.textContent = win === 'highest-hp' ? '时间结束 · 血量最高获胜！' : '最后生还者称霸校园！'
    const players = Object.values(match?.players ?? {}).sort((a, b) =>
      Number(b.peerId === id) - Number(a.peerId === id) || b.hp - a.hp
      || b.eliminations - a.eliminations || b.damageDealt - a.damageDealt
      || b.revives - a.revives || b.demolitions - a.demolitions)
    body.replaceChildren()
    for (const [index, player] of players.entries()) {
      const row = el('tr', player.peerId === id ? 'rank-winner' : '')
      if (player.peerId === state.session.localId) row.classList.add('rank-local')
      const name = el('th', '', player.nickname)
      name.scope = 'row'
      name.title = player.nickname
      row.append(el('td', 'rank-number', String(index + 1)), name)
      for (const value of [player.hp, player.eliminations, player.damageDealt, player.revives, player.demolitions]) {
        row.append(el('td', '', String(Math.round(value))))
      }
      body.append(row)
    }
    if (!shown) {
      shown = true
      board.scrollTop = 0
      open('victory')
    }
  }
  // An event and the final snapshot may arrive in either order. Late joiners
  // see the same settlement, without reopening it on each state refresh.
  on('gameplay:victory', next => {
    result = next
    present()
  })
  function refresh() {
    const { mode, demolitionMatch } = state.gameplay
    if (mode === 'demolition' && demolitionMatch?.phase === 'victory') {
      settled = true
      present()
    } else if (settled || mode !== 'demolition') {
      result = undefined
      shown = settled = false
      if (state.panel === 'victory') open(null)
    }
  }
  return { element, refresh }
}
