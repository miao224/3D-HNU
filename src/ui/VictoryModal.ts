import type { AppEventMap } from '../types/events'
import { rankHunt, type HuntRound, type HuntStanding } from '../network/HuntRound'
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
  const badge = el('span', 'victory-badge')
  const mvp = el('div', 'kite-mvp')
  header.append(confetti, crown, badge, winner, reason, mvp)

  const board = el('div', 'victory-board')
  const ranking = el('table', 'victory-ranking')
  ranking.setAttribute('aria-label', '玩家排名')
  const head = el('thead')
  const columns = el('tr')
  function headings(titles: string[]) {
    columns.replaceChildren(...titles.map(title => {
      const heading = el('th', '', title)
      heading.scope = 'col'
      return heading
    }))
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
    if (state.gameplay.mode === 'hide-and-seek') {
      bus.emit('room:action', { type: 'start-round' })
      return
    }
    // One authoritative start resets buildings, trees and players together.
    // A standalone reset-damage request is forbidden in a connected room.
    bus.emit('room:action', { type: 'brawl-start', durationSec: match?.durationSec || 300, botsCount: isSolo(state) ? 4 : 0 })
  }, 'restore')
  const explore = button('返回自由探索', 'quiet return-explore', () => {
    open(null)
    bus.emit('room:action', { type: 'set-mode', mode: 'free-roam' })
  }, 'arrow')
  actions.append(rematch, explore)
  element.append(header, board, actions)

  let result: Result | undefined
  let shown = false
  let settled = false
  function presentHunt(round: HuntRound) {
    const rows = round.leaderboard?.slice() ?? []
    // A late join may still be viewing a V3 host. Preserve the settlement
    // without fabricating a sight-time award that host did not publish.
    if (!rows.length) {
      const ids = new Set([...round.seekerIds, ...round.caughtIds, ...Object.keys(round.scores)])
      for (const peerId of ids) rows.push({
        peerId, nickname: peerId === state.session.localId ? state.profile.nickname : peerId,
        team: round.seekerIds.includes(peerId) ? 'seeker' : 'hider',
        caught: round.caughtIds.includes(peerId), catches: 0, kiteRate: 0, kiteScore: 0, sightSeconds: 0,
      })
    }
    rows.sort(rankHunt)
    const best = rows.filter(row => row.team === 'hider')
      .sort((a, b) => b.sightSeconds - a.sightSeconds || rankHunt(a, b))[0]
    const points = (row: HuntStanding) => Number(row.kiteScore.toFixed(1)) + '分'
    const seekersWon = round.winner === 'seekers'
    winner.textContent = seekersWon ? '抓捕者全员捕获！' : '躲藏者大获全胜！'
    badge.textContent = '躲猫猫对局结算'
    reason.hidden = true
    mvp.hidden = !best || !round.leaderboard?.length
    if (!mvp.hidden) {
      mvp.replaceChildren(el('strong', '', '最强溜鬼王'), el('b', '', best.nickname),
        el('span', '', best.sightSeconds.toFixed(1) + 's · ' + points(best)))
    }
    headings(['排名', '玩家昵称', '阵营', '抓捕视野时长(s)', '溜鬼积分', '抓捕数或状态'])
    body.replaceChildren(...rows.map((entry, index) => {
      const seeker = entry.team === 'seeker'
      const tr = el('tr', entry === best && !mvp.hidden ? 'rank-winner' : '')
      if (entry.peerId === state.session.localId) tr.classList.add('rank-local')
      const name = el('th', '', entry.nickname)
      name.scope = 'row'
      name.title = entry.nickname
      tr.append(el('td', 'rank-number', String(index + 1)), name,
        el('td', '', seeker ? '抓捕者' : '躲藏者'),
        el('td', '', seeker || !round.leaderboard ? '—' : entry.sightSeconds.toFixed(1)),
        el('td', '', seeker || !round.leaderboard ? '—' : points(entry)),
        el('td', '', seeker ? (round.leaderboard ? '抓到 ' + entry.catches : '—') : entry.caught ? '已淘汰' : '存活'))
      return tr
    }))
  }
  function presentBrawl() {
    const match = state.gameplay.demolitionMatch
    badge.textContent = '大乱斗 · 校园冠军'
    headings(['排名', '玩家', 'HP', '淘汰数', '伤害', '救援', '拆迁分'])
    mvp.hidden = true
    reason.hidden = false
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
  }
  function present(hunt = false) {
    if (!state.ready || state.panel === 'lobby') return
    element.classList.toggle('hunt-settlement', hunt)
    element.setAttribute('aria-label', hunt ? '躲猫猫对局结算' : '大乱斗战绩')
    rematch.hidden = !state.session.isHost
    if (hunt) presentHunt(state.gameplay.hideSeek)
    else presentBrawl()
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
    const { mode, demolitionMatch, hideSeek } = state.gameplay
    if (mode === 'hide-and-seek' && hideSeek.phase === 'round-end' && hideSeek.winner) {
      settled = true
      result = undefined
      present(true)
    } else if (mode === 'demolition' && demolitionMatch?.phase === 'victory') {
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
