import './styles/main.css'
import { bootstrap } from './core/App'

const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas')!
const root = document.querySelector<HTMLElement>('#ui-root')!
void bootstrap(canvas, root).catch((error: unknown) => {
  const status = document.createElement('p')
  status.className = 'boot-status'
  status.setAttribute('role', 'alert')
  status.textContent = '校园加载失败，请检查 WebGL 2 支持并刷新页面。'
  root.replaceChildren(status)
  console.error(error)
})
