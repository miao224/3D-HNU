import { CanvasTexture, MeshBasicMaterial, SRGBColorSpace, type Texture } from 'three'

export function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): Texture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  draw(ctx)
  const texture = new CanvasTexture(canvas)
  texture.anisotropy = 4
  texture.colorSpace = SRGBColorSpace
  return texture
}

export type Artwork = 'sign' | 'exit' | 'menu' | 'chalk' | 'whiteboard' | 'notice' | 'score'
  | 'books' | 'sky' | 'window' | 'scope' | 'draft' | 'monitor' | 'tiles' | 'mail' | 'lockers'

// The largest union of two active rooms and one prepared room is 68
// distinct labels. Keep a single texture and stable UVs for all three.
const W = 512, H = 128, COLS = 4, ROWS = 18
const WIDTH = W * COLS, HEIGHT = H * ROWS, SLOTS = COLS * ROWS
const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif'
const blue = '#15425b', cream = '#fff6d5', gold = '#f9cd76', aqua = '#86dfce'

/** Draw once per distinct design. Everything in a cell, including text, is
 * clipped before the cell can be reused. The 4px gutter keeps mip edges clean. */
function draw(c: CanvasRenderingContext2D, art: Artwork, name: string) {
  function fill(x: number, y: number, w: number, h: number, color: string | CanvasGradient) {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  function line(ink: string, width: number, ...points: number[]) {
    c.strokeStyle = ink
    c.lineWidth = width
    c.beginPath()
    c.moveTo(points[0], points[1])
    for (let i = 2; i < points.length; i += 2) c.lineTo(points[i], points[i + 1])
    c.stroke()
  }
  function circle(x: number, y: number, r: number, color: string) {
    c.beginPath()
    c.arc(x, y, r, 0, 2 * Math.PI)
    c.fillStyle = color
    c.fill()
  }
  function text(str: string, x: number, y: number, size: number, color: string, width: number) {
    c.font = 'bold ' + size + 'px ' + FONT
    c.fillStyle = color
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(str, x, y, width)
  }
  function grid(ink: string, d: number) {
    for (let a = d; a < W; a += d) fill(a, 0, 1, H, ink)
    for (let a = d; a < H; a += d) fill(0, a, W, 1, ink)
  }

  switch (art) {
    case 'sky':
    case 'window': {
      const phase = Number(name) || 0
      const wash = c.createLinearGradient(0, 0, 0, H)
      wash.addColorStop(0, '#77bce4')
      wash.addColorStop(.78, '#fff9dc')
      wash.addColorStop(1, '#fff2ca')
      fill(0, 0, W, H, wash)
      for (let i = 0; i < 2; i++) {
        const x = (i * 281 + 58 + phase * 124) % 485, y = 38 + ((i + phase) % 3) * 11
        for (let j = 0; j < 17; j++) circle(x + j * 6, y + Math.abs(j - 6) * 1.2, 7 + (j * 13) % 8, '#fffef2aa')
        fill(x - 35, y + 9, 165, 1.5, '#fffef2')
      }
      if (art === 'sky') return
      for (let i = 0; i < 36; i++) {
        const y = 106 - Math.sin(i * .17 + phase) * 17 - Math.cos(i * .53 + phase) * 4
        circle(i * 16, y, 23, '#90bfd0')
        circle(i * 16 + 4, y + 6, 17, '#a5cbd0')
      }
      if (phase !== 2) {
        const x = phase * 103 + 51, y = 84 - phase * 6
        fill(x, y, 139, 65, '#efd9bb')
        fill(x - 6, y - 5, 151, 5, '#b37963')
        for (let j = 0; j < 3; j++) for (let i = 0; i < 8; i++) {
          fill(x + 5 + 17 * i, y + 4 + 12 * j, 11, 7, '#82a7b5')
        }
      }
      for (let i = 0; i < 90; i++) {
        const x = i * 6
        const y = 123 - Math.sin(i * .14 + phase * 2) * 12 + Math.cos(i * .48 - phase) * 3 - (i % 7) * 1.3
        circle(x, y, 14, phase % 2 ? '#64a397' : '#75ae8f')
        circle(x, y - 8, 9, i % 2 ? '#b7d88d' : '#a7ce90')
        circle(x + 4, y - 12, 3.5, '#d2e79d')
      }
      return
    }
    case 'books': {
      const palette = ['#bd5140', '#488b93', '#7399bd', '#22456a', '#cea559', '#f0d0a1', '#697866', '#9d514e']
      fill(0, 0, W, H, '#462e32')
      let x = 1
      for (let i = 0; x < W; i++) {
        const j = i + Number(name) * 19, w = 9 + (j * 7) % 13, y = 6 + (j * 31) % 25
        fill(x, y, w - 1, H - y, palette[(j * 5 + Math.floor(j / 3)) % palette.length])
        fill(x + 1, y, 2, H - y, '#ffffff42')
        fill(x + 2, y + 6, w - 4, 2, gold)
        if (j % 3) fill(x + 3, y + 14, w - 6, 23, '#fff1caad')
        fill(x + 2, 107, w - 4, 9, cream)
        x += w
      }
      return
    }
    case 'chalk': {
      fill(0, 0, W, H, '#18564c')
      for (let i = 0; i < 170; i++) fill((i * 53) % W, (i * 23) % H, 16 + i % 27, 1, '#f3ffef0a')
      text(name + '   /   03', 104, 26, 22, gold, 170)
      text(name === '力学' ? 'F = ma      E = ½mv²' : '∫ sin x  dx = −cos x + C', 126, 65, 19, '#e1f6db', 210)
      text(name === '力学' ? 'v = v₀ + at' : 'y = A sin (ωt + φ)', 105, 99, 18, '#f6efc4', 174)
      line('#d0e8de', 1.8, 248, 62, 380, 62)
      line('#d0e8de', 1.8, 258, 11, 258, 112)
      for (let i = 0; i < 119; i++)
        line(aqua, 2.5, 258 + i, 62 - Math.sin(i / 16) * 34, 259 + i, 62 - Math.sin((i + 1) / 16) * 34)
      line(cream, 2, 397, 99, 488, 99, 488, 41, 397, 99)
      line(gold, 2, 424, 81, 413, 65, 436, 51, 447, 67, 424, 81, 424, 22, 419, 31)
      text('F', 440, 24, 17, gold, 19)
      return
    }
    case 'whiteboard':
    case 'draft': {
      const paper = art === 'whiteboard'
      const ink = paper ? blue : '#e8f7ed'
      fill(0, 0, W, H, paper ? '#f6faf2' : '#326888')
      grid(paper ? '#d8e6e5' : '#5284a0', 16)
      text(paper ? name + '  /  方案' : 'A–03   1:100', 110, 30, 24, ink, 175)
      for (let i = 0; i < 3; i++) {
        circle(33, 61 + 18 * i, 4, '#e77c49')
        line(ink, 3, 45, 61 + i * 18, 193 - (i % 2) * 44, 61 + i * 18)
      }
      for (let i = 0; i < 3; i++) {
        const u = 242 + i * 69, v = 54 - i * 7
        line(ink, 2.6, u, v, u + 48, v - 19, u + 95, v, u + 47, v + 20, u, v, u, v + 37,
          u + 47, v + 59, u + 95, v + 37, u + 95, v)
        line(ink, 2, u + 47, v + 20, u + 47, v + 59)
      }
      return
    }
    case 'notice': {
      fill(0, 0, W, H, '#bb845c')
      for (let k = 0; k < 5; k++) {
        const x = 18 + 97 * k, y = 9 + (k * 7) % 12
        fill(x, y, 83, 97, k % 2 ? '#fff5cc' : '#fffcf4')
        fill(x, y, 83, 25, [blue, '#c56651', '#4a8e84'][k % 3])
        text(['公告', '社团招新', '运动会', '课程表', '读书会'][k], x + 42, y + 13, 16, cream, 70)
        for (let i = 0; i < 5; i++) fill(x + 9, y + 37 + 9 * i, i % 2 ? 54 : 63, 3, '#8e9da6')
        circle(x + 42, y + 1, 4, gold)
      }
      return
    }
    case 'score':
      fill(0, 0, W, H, '#122837')
      text('湖大     48', 93, 68, 48, gold, 141)
      text('08:24', 256, 56, 50, '#ff9660', 136)
      text('第 3 节', 256, 97, 21, cream, 95)
      text('42     客队', 419, 68, 48, aqua, 141)
      return
    case 'scope':
    case 'monitor':
      fill(0, 0, W, H, '#153c51')
      grid('#215669', 16)
      if (art === 'scope') {
        for (let i = 0; i < 64; i++) {
          const wave = (j: number) => 67 + 35 * Math.sin(j * .36) + 7 * Math.sin(j * .86)
          line(aqua, 4, 8 * i, wave(i), 8 * (i + 1), wave(i + 1))
        }
      } else {
        for (let i = 0; i < 9; i++) fill(20 + i % 3 * 15, 12 + i * 12, 100 + (i * 29) % 100, 5, i % 2 ? aqua : gold)
        for (let i = 0; i < 7; i++) fill(270 + i * 32, 103 - i * 12, 23, 15 + 12 * i, i % 2 ? aqua : '#63a4c5')
      }
      return
    case 'tiles':
      fill(0, 0, W, H, '#e2f2ed')
      grid('#96bcb9', 28)
      return
    case 'mail':
    case 'lockers': {
      const mail = art === 'mail', cols = mail ? 6 : 5, rows = mail ? 4 : 2
      fill(0, 0, W, H, '#324e5e')
      const w = W / cols, h = H / rows
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        const x = i * w, y = j * h
        fill(x + 2, y + 1, w - 4, h - 2, (i + j) % 2 ? '#79a7a5' : '#98b9b2')
        fill(x + 14, y + 8, w - 28, 3, blue)
        if (!mail) fill(x + 14, y + 13, w - 28, 2, blue)
        fill(x + w * .65, y + h * .46, 10, 6, gold)
        fill(x + 12, y + h * .5, 23, 5, cream)
      }
      return
    }
    case 'menu': {
      const dishes: Record<string, string> = {
        '湘味小炒': '辣椒炒肉  ¥ 8', '鲜汤米粉': '牛肉粉  ¥ 7', '现包水饺': '香菇水饺  ¥ 6',
        '家常盖饭': '番茄炒蛋  ¥ 6', '时令蔬菜': '清炒菜心  ¥ 3',
      }
      fill(0, 0, W, H, '#934733')
      fill(8, 7, W - 16, H - 14, '#fff1cc')
      circle(82, 64, 44, '#d36e44')
      circle(82, 64, 34, '#fffaf1')
      for (let i = 0; i < 8; i++) circle(70 + (i * 7) % 29, 50 + (i * 11) % 28, 8, i % 2 ? '#81a84a' : '#ea974c')
      text(name, 307, 40, 45, '#823c28', 272)
      text(dishes[name] ?? name, 307, 91, 32, '#47433d', 315)
      return
    }
    default:
      fill(0, 0, W, H, art === 'exit' ? '#267d6c' : blue)
      fill(12, 10, 7, 108, gold)
      fill(24, 10, 2, 108, '#f5c16c')
      fill(36, 108, 452, 2, '#669493')
      text(name, 265, 65, 64, cream, 433)
  }
}

interface Cell { slot: number; refs: number }

/** One texture and one draw shared by all the artwork of a loaded building.
 * UVs of the other building remain valid when a slot is recycled. */
export class InteriorAtlas {
  readonly material = new MeshBasicMaterial({ toneMapped: false })
  private cells = new Map<string, Cell>()
  private free = Array.from({ length: SLOTS }, (_, i) => SLOTS - 1 - i)
  private context?: CanvasRenderingContext2D

  acquire(art: Artwork, text: string, lease: Set<string>) {
    const key = art + '/' + text
    let entry = this.cells.get(key)
    if (!entry) {
      const slot = this.free.pop()
      if (slot === undefined) throw new Error('Interior atlas is full')
      this.cells.set(key, entry = { slot, refs: 0 })
      if (this.cells.size === 1) {
        this.material.map = canvasTexture(WIDTH, HEIGHT, ctx => { this.context = ctx })
        this.material.needsUpdate = true
      }
      const c = this.context
      if (c) {
        c.save()
        c.translate((slot % COLS) * W, Math.floor(slot / COLS) * H)
        c.beginPath()
        c.rect(0, 0, W, H)
        c.clip()
        draw(c, art, text)
        c.restore()
        this.material.map!.needsUpdate = true
      }
    }
    if (!lease.has(key)) {
      lease.add(key)
      entry.refs++
    }
    const x = (entry.slot % COLS) * W, y = Math.floor(entry.slot / COLS) * H
    return [(x + 4) / WIDTH, 1 - (y + H - 4) / HEIGHT, (x + W - 4) / WIDTH, 1 - (y + 4) / HEIGHT]
  }

  get size() { return this.cells.size }

  release(lease: Set<string>) {
    for (const key of lease) {
      const entry = this.cells.get(key)
      if (!entry || --entry.refs) continue
      this.cells.delete(key)
      this.free.push(entry.slot)
    }
    lease.clear()
    if (!this.cells.size) this.releaseTexture()
  }

  private releaseTexture() {
    this.material.map?.dispose()
    this.material.map = null
    this.context = undefined
  }

  dispose() {
    this.releaseTexture()
    this.material.dispose()
    this.cells.clear()
  }
}
