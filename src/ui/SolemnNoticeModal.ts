import { button, el } from './dom'
import type { Context } from './dom'

export const SOLEMN_NOTICE_KEY = '3dhnu_solemn_notice_accepted_v1'
export function createSolemnNoticeModal(context: Context) {
  const veil = el('div', 'solemn-veil')
  const card = el('section', 'solemn-modal')
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-modal', 'true')
  const title = el('h1', '', '铭记历史 · 尊敬革命先烈告示与免责声明')
  const notice = el('div', 'solemn-copy')
  notice.innerHTML = '<h2>缅怀革命先烈 · 文明漫游告示</h2><p>岳麓山下，忠魂永驻；千年学府，薪火相传。东方红广场矗立着中华民族伟大领袖毛泽东同志雕像，岳麓山与爱晚亭长眠着众多革命先烈。校一办公楼（红楼/原科学馆）为1945年抗战受降旧址，老图书馆遗址与特藏分馆、岳麓书院、自卑亭、大礼堂及胜利斋、二院、工程馆、一舍、七舍、老九舍等湖南大学早期建筑群、肖劲光故居及校碑牌坊均受永久保护。</p><p>严禁爆破、破坏、焦黑特效与攀爬台基，瞻仰区禁止娱乐动作及道具变身。请铭记历史、尊敬革命先烈、文明理性体验。</p><h2>严谨免责声明</h2><p>本项目系个人及爱好者制作的非官方、非营利网页演示，并非湖南大学官方出品，未获校方或文物机构背书。场景仅作数字化致敬展示。炸校园仅作用于远离纪念与文保区域的现代临时设施，纯属虚构。</p><p>玩家须遵守法律法规（含《英雄烈士保护法》）与公序良俗。玩家做出任何出格动作或不当言行，包括动作、VRM显示或聊天，均由玩家本人自行承担一切后果与法律责任，与本项目作者无关。</p><p>数据来自 DigitalHNU、OpenStreetMap、Copernicus DEM、Poly Haven / Tevy CC0 等公开数据，存在艺术化误差，不得作测绘或工程参考。大厅预连公共中继，联机数据经公共中继传输，支持 WebRTC 直连。请勿透露敏感信息。</p>'
  const accept = button('我已认真阅读并承诺遵守', 'solemn-accept', () => close())
  const reopenClose = button('关闭告示', 'solemn-close', () => close())
  const countdown = el('div', 'solemn-countdown', '请认真阅读以上告示与免责声明 · 15 秒后自动进入')
  const bar = el('div', 'solemn-progress')
  const close = () => {
    if (!accepted) return
    localStorage.setItem(SOLEMN_NOTICE_KEY, '1')
    veil.hidden = true
    context.bus.emit('controls:enabled', false)
  }
  let accepted = localStorage.getItem(SOLEMN_NOTICE_KEY) === '1'
  card.append(title, notice, countdown, bar, accept, reopenClose)
  let timer: number | undefined
  if (!accepted) {
    accept.hidden = true
    reopenClose.hidden = true
    // Start on the first tick after the veil is mounted, so creating the rest
    // of the lobby never consumes any of the visitor's 15 seconds.
    let started: number | undefined
    timer = window.setInterval(() => {
      started ??= performance.now()
      const left = Math.max(0, 15 - (performance.now() - started) / 1000)
      countdown.textContent = left > 0 ? '请认真阅读以上告示与免责声明 · ' + Math.ceil(left) + ' 秒后自动进入' : '正在进入大厅…'
      bar.style.transform = 'scaleX(' + (1 - left / 15) + ')'
      if (!left) {
        window.clearInterval(timer)
        accepted = true
        close()
      }
    }, 100)
  } else { countdown.hidden = true; bar.hidden = true; reopenClose.hidden = false }
  veil.append(card)
  veil.hidden = accepted
  return {
    element: veil,
    open: () => {
      if (!accepted) return
      veil.hidden = false
      accept.hidden = false
      reopenClose.hidden = false
      countdown.hidden = true
      bar.hidden = true
    },
    dispose: () => { if (timer) window.clearInterval(timer) },
  }
}
