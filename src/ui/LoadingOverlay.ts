import { el, type Context } from './dom'

const messages = ['一阵湘江的风，捎来麓山的春意。', '穿过校碑牌坊，听见书院的钟声。', '东方红广场见，今天一起逛湖大！']
const FADE_MS = 460

export function createLoadingOverlay({ on, signal }: Context) {
  const element = el('section', 'loading campus-scene')
  element.setAttribute('role', 'status')
  const panel = el('div', 'glass loading-panel')
  const flavor = el('p', '', messages[0])
  const progress = el('progress')
  progress.max = 1
  progress.value = 0
  progress.setAttribute('aria-label', '校园加载进度')
  const status = el('div', 'load-details')
  const chunk = el('span', '', '正在加载东方红广场与核心教学区…')
  const percent = el('strong', '', '0%')
  status.append(chunk, percent)
  panel.append(el('h1', '', '3D-HNU'), flavor, progress, status)
  element.append(panel)

  let fadeTimer: number | undefined
  const clearFade = () => {
    if (fadeTimer !== undefined) window.clearTimeout(fadeTimer)
    fadeTimer = undefined
  }
  signal.addEventListener('abort', clearFade, { once: true })

  on('app:progress', ({ fraction, label }) => {
    const amount = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0
    progress.value = amount
    flavor.textContent = messages[Math.min(messages.length - 1, Math.floor(amount * messages.length))]
    chunk.textContent = label || '正在加载东方红广场与核心教学区…'
    percent.textContent = Math.round(amount * 100) + '%'
  })
  on('app:ready', () => {
    progress.value = 1
    percent.textContent = '100%'
    chunk.textContent = '校园已就绪，欢迎来到湖大！'
    element.classList.add('is-fading')
    element.setAttribute('aria-hidden', 'true')
    clearFade()
    fadeTimer = window.setTimeout(() => {
      fadeTimer = undefined
      element.remove()
    }, FADE_MS)
  })
  return element
}
