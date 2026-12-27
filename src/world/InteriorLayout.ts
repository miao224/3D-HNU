import {
  around, contains, designOf, DIRECTORY, intersects, openings, portalDepth, stairPlan,
  type Building, type Rect,
} from './InteriorPlan'

type Kind =
  | 'reception' | 'case' | 'glass-office' | 'partition' | 'notice' | 'vending' | 'lockers'
  | 'shelves' | 'reading' | 'carrel' | 'podium' | 'chalk' | 'tier' | 'lecture-row' | 'aisle'
  | 'whiteboard' | 'worktop' | 'drafting' | 'meeting' | 'counter' | 'fridge' | 'returns'
  | 'dining' | 'cafe' | 'bleacher' | 'balls' | 'mats' | 'cones' | 'bunk' | 'wardrobe'
  | 'study' | 'mail' | 'curtain' | 'sofa' | 'hoop-base' | 'hoop-post'

/** Width and depth are in fixture space. footprint is in building space.
 * lift is measured from the finished floor, including a tier under a seat. */
export interface Fixture {
  kind: Kind
  x: number
  z: number
  w: number
  d: number
  h: number
  yaw: number
  lift: number
  footprint: Rect
  label: string
}

export interface FloorPlan {
  level: number
  openings: Rect[]
  fixtures: Fixture[]
  rooms: { area: Rect; label: string }[]
  label: string
}

const HALF = Math.PI / 2
const departments: Record<string, string> = {
  electrical_hall: '电子测量', business: '案例研讨', civil_eng: '结构设计', peach_lake_design: '设计工坊',
  mechanical: '机械设计', organic_chem: '有机化学', engineering_lab: '工程实训', green_building: '绿色建筑',
  yifu_hall: '创新实践',
}

/** Plan in metres before allocating any GPU resources. The catalog can thus
 * publish exactly the same floor anchors even on peers with no active rooms. */
export function planFloor(b: Building, level: number): FloorPlan {
  const style = designOf(b), stair = stairPlan(b)
  const front = b.depth / 2, back = -front + .4
  const left = -b.width / 2 + .4, right = stair.well.x1 - 1.8
  const span = right - left, mid = (left + right) / 2
  const floor: FloorPlan = {
    level, fixtures: [], rooms: [], openings: openings(b, level),
    label: DIRECTORY[style][level] ?? '楼层走廊',
  }
  const room = (area: Rect, label: string) => floor.rooms.push({ area, label })
  function add(kind: Kind, x: number, z: number, w: number, d: number, h: number,
    label = '', yaw = 0, lift = 0) {
    const rotated = Math.abs(Math.sin(yaw)) > .5
    const footprint = around(x, z, rotated ? d : w, rotated ? w : d)
    floor.fixtures.push({ kind, x, z, w, d, h, label, yaw, lift, footprint })
  }

  // Repeat only whole bays, preserving turning room at the cross aisles,
  // overlooking galleries, stair landings and off-centre entrance.
  function bays(area: Rect, columns: number, rows: number, w: number, d: number,
    place: (x: number, z: number, col: number, row: number) => void) {
    for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) {
      const x = area.x1 + (col + .5) * (area.x2 - area.x1) / columns
      const z = area.z1 + (row + .5) * (area.z2 - area.z1) / rows
      const footprint = around(x, z, w, d)
      if (floor.openings.some(hole => intersects(footprint, hole, 1.65))) continue
      if (!level && Math.abs(b.offset - x) < w / 2 + 1.9 && z + d / 2 > front - 5.2) continue
      place(x, z, col, row)
    }
  }

  function lectureHall(x: number, width: number, length: number, stepped: boolean) {
    const title = stepped ? '阶梯教室' : level === 1 ? '研讨教室' : '自习教室'
    const boardWidth = Math.min(6.2, width - 2.8)
    const start = back + (length < 6 ? 2.09 : 2.55)
    const end = back + length - (stepped && length < 6 ? .72 : 0)
    const rows = Math.max(2, Math.min(6, Math.floor((end - start) / 1.23)))
    const stride = (end - start) / rows
    const rise = stepped ? Math.min(.17, .84 / rows) : 0
    const bank = width - 3.4
    room({ x1: x - width / 2, x2: x + width / 2, z1: back - .2, z2: end + .15 }, title)
    add('chalk', x, back - .13, boardWidth, .16, 1.75, level === 1 ? '力学' : '高等数学', 0, .87)
    add('podium', x - boardWidth * .26, back + 1.1, 1.36, .76, 1.08)
    for (let i = 0; i < rows; i++) {
      const z = start + (i + .5) * stride, lift = (i + 1) * rise
      if (lift) add('tier', x, z, bank, stride, lift)
      add('lecture-row', x, z, bank - .24, Math.min(.96, stride - .2), .92, '', 0, lift)
    }
    if (stepped) {
      for (const s of [-1, 1]) {
        const u = x + s * (bank / 2 + .85), top = rows * rise
        add('aisle', u, (start + end) / 2, 1.7, end - start, top)
        // Turn the inclined aisle back down to lobby grade at the rear. A
        // platform lip here would otherwise exceed the capsule's autostep.
        add('aisle', u, end + top, 1.7, 2 * top, top, '', Math.PI)
      }
    }
    // A glazed acoustic screen at the back row leaves both side entrances open.
    if (front - end > Math.max(4.6, portalDepth(b) + .5)) {
      add('glass-office', x, end + .25, bank, .12, b.floorHeight - .17, title)
    }
  }

  if (style === 'library') {
    const limit = Math.max(back + 5, front - Math.min(22, b.depth * .68) - 1.42)
    const cols = Math.min(4, Math.floor(span / 4.05))
    const rows = Math.min(5, Math.floor((limit - back) / 3.7))
    room({ x1: left, x2: right, z1: back, z2: limit }, level === 2 ? '静读长廊' : '开架书库')
    bays({ x1: left, x2: right, z1: back, z2: limit }, cols, rows, 2.52, 2.12, (x, z, col, row) => {
      if ((row + col + level) % 3 === 1) add('reading', x, z, 2.52, 2.12, 1.19)
      else add('shelves', x, z, 2.44, .55, 2.03, '书架 ' + 'ABCDEFGH'[row] + (col + 1))
    })
    if (!level && b.depth >= 16) {
      add('reception', left + 3.8, front - 6.1, 4.1, 1.04, 1.13, '咨询 · 借还书')
      add('reading', left + 4.29, front - 10.55, 2.52, 2.12, 1.19)
      if (b.depth >= 36) add('reading', left + 4.29, front - 15.25, 2.52, 2.12, 1.19)
    }
    const booths = Math.min(5, Math.floor((front - limit - 2.2) / 3.4))
    for (let i = 0; i < booths; i++) {
      const z = front - 3.15 - i * 3.4
      if (!level && Math.abs(z - (front - 6.1)) < 1.68) continue
      add('carrel', left + .75, z, 1.74, 1.46, 1.42, '', HALF)
    }
    if (level) room({ x1: left, x2: left + 3.6, z1: limit, z2: front }, '静读席')
  }

  if (style === 'lecture') {
    const width = Math.min(15.9, span - .2)
    const x = Math.max(left + width / 2, Math.min(right - width / 2, b.offset))
    // Allow the whole capsule to leave the vestibule before it turns around
    // the acoustic screen, even in the short second-office lecture room.
    const length = Math.min(b.depth - Math.max(4.25, level ? 0 : portalDepth(b) + .94), b.depth >= 24 ? 13.5 : 10.6)
    const stepped = level === 0 || (b.buildingId === 'fulin_hall' && level === 1)
    lectureHall(x, width, length, stepped)
    const end = back + length
    if (front - end > 10) {
      const z = (front + end) / 2
      add('notice', left + .06, z, 3, .12, 1.62, '校园公告', HALF, .9)
      if (level) add('study', left + 2.55, z, 2.28, 1.58, 1.18)
      else add('case', left + 2.85, z, 2.7, .86, 1.32, '校园风采')
    }
    for (const [a, c] of [[left, x - width / 2], [x + width / 2, right]]) {
      if (c - a < 4.6) continue
      const centre = (a + c) / 2
      add('glass-office', centre, end, c - a - 3.6, .12, b.floorHeight - .17, '自习区')
      const divider = a === left ? c - .06 : a + .06
      add('partition', divider, back + length / 2, .12, length, b.floorHeight - .17)
      bays({ x1: a, x2: c, z1: back, z2: end }, Math.floor((c - a) / 4.3),
        Math.min(3, Math.floor(length / 4.6)), 2.28, 1.58, (u, z) => add('study', u, z, 2.28, 1.58, 1.18))
    }
    add('vending', left + .48, front - 1.21, 1.16, .87, 2.08, '冷饮', HALF)
    add('lockers', left + .28, front - 2.77, 1.88, .48, 1.94, '', HALF)
    const side = b.offset - left > 5.8 ? -1 : 1
    const noticeX = b.offset + side * 3.6
    if (noticeX + 1.32 < stair.well.x1 || front - stair.start > 2.7) {
      add('notice', noticeX, front - .23, 2.58, .14, 1.47, '校园公告', Math.PI, .9)
    }
  }

  if (style === 'lab') {
    const dept = departments[b.buildingId] ?? '实验室'
    const drawing = b.buildingId === 'civil_eng' || b.buildingId === 'peach_lake_design'
    const wing = !level && b.buildingId === 'civil_eng' && span >= 32
    const start = wing ? left + 15 : left
    if (wing) lectureHall(left + 6.85, 13.5, 11.6, true)
    const width = right - start, officeW = Math.min(10, width)
    const screenZ = back + Math.min(b.depth - 4.15, 5.5)
    add('whiteboard', start + officeW / 2, back - .13, Math.min(3.9, officeW - 2), .14, 1.42, dept, 0, 1)
    add('glass-office', start + (officeW - 2.45) / 2, screenZ, officeW - 2.45, .12, b.floorHeight - .17,
      (level + 1) + '01 · ' + dept)
    if (width >= 13) add('partition', start + officeW, (back + screenZ) / 2, .12, screenZ - back, b.floorHeight - .17)
    room({ x1: start, x2: start + officeW, z1: back, z2: screenZ }, dept + '室')
    if (b.buildingId === 'business') add('meeting', start + officeW / 2, back + 2.68, 4.3, 2.52, 1.05)
    else {
      const desks = Math.floor(officeW / 4.1)
      for (let i = 0; i < desks; i++) {
        add(drawing && i === 0 ? 'drafting' : 'worktop', start + (i + .5) * officeW / desks,
          back + Math.min((screenZ - back) * .45, screenZ - back - 2.72), 2.45, 1.68, 1.52)
      }
    }
    const work = (x: number, z: number, col: number) =>
      add(drawing && col % 2 === 0 ? 'drafting' : 'worktop', x, z, 2.45, 1.68, 1.52)
    if (width >= 14.3) {
      bays({ x1: start + officeW, x2: right, z1: back, z2: front - 4.4 },
        Math.min(5, Math.floor((width - officeW) / 4.35)), Math.min(4, Math.max(1, Math.floor((b.depth - 4.8) / 3.85))),
        2.45, 1.68, work)
    }
    if (front - screenZ >= 9.1) {
      bays({ x1: start, x2: start + officeW, z1: screenZ, z2: front - 4.2 },
        Math.floor(officeW / 4.2), Math.min(3, Math.floor((front - screenZ - 4.2) / 3.9)), 2.45, 1.68, work)
    }
    const caseX = Math.max(left + 1.6, Math.min(-3.9, right - 1.6))
    add('case', caseX, front - 1.18, 2.85, .92, 1.45, dept + ' · 作品展')
    if (b.width >= 23) add('sofa', left + 1.83, front - 2.12, 2.85, .86, 1.02, '', Math.PI)
  }

  if (style === 'canteen') {
    const kitchen = b.depth >= 16
    if (!level && kitchen) {
      const dishes = ['湘味小炒', '鲜汤米粉', '现包水饺', '家常盖饭', '时令蔬菜']
      const stalls = Math.min(dishes.length, Math.floor(span / 3.6))
      room({ x1: left, x2: right, z1: back, z2: back + 5 }, '取餐区')
      for (let i = 0; i < stalls; i++) {
        add('counter', left + (i + .5) * span / stalls, back + 1.2, span / stalls, 2.4, 2.95, dishes[i])
      }
    }
    const rear = back + (level || !kitchen ? 0 : 3.4), end = front - 4.55
    bays({ x1: left, x2: right, z1: rear, z2: end }, Math.min(5, Math.floor(span / 4.35)),
      Math.min(5, Math.floor((end - rear) / 4.25)), 2.12, 2.24, (x, z, col, row) => {
        const cafe = (col + row + level) % 3 === 0
        add(cafe ? 'cafe' : 'dining', x, z, cafe ? 1.76 : 2.12, 2.24, .82)
      })
    add('fridge', left + .51, front - 1.82, 1.74, .92, 2.18, '冷饮', HALF)
    if (kitchen) add('returns', left + 4, front - 1.1, 2.32, .93, 1.82, '餐具回收', Math.PI)
  }

  if (style === 'dorm') {
    const stop = Math.min(back + 5.65, front - 3.75)
    const count = Math.max(1, Math.floor(span / 6.1)), bay = span / count
    for (let i = 0; i < count; i++) {
      const a = left + i * bay, door = a + bay / 2
      const number = (level + 1) + '0' + (i + 1)
      room({ x1: a, x2: a + bay, z1: back, z2: stop }, number + ' 宿舍')
      if (i) add('partition', a, (back + stop - .06) / 2, .12, stop - back - .06, b.floorHeight - .17)
      const wing = (bay - 2.32) / 2
      for (const s of [-1, 1]) add('partition', door + s * (1.16 + wing / 2), stop, wing, .12, b.floorHeight - .17)
      add('partition', door, stop, 2.32, .12, b.floorHeight - 2.48, number, 0, 2.31)
      add('bunk', a + .78, back + 2.23, 2.15, 1.12, 2.13, '', HALF)
      add('wardrobe', a + bay - .95, back + 1.18, 1.47, .72, 2.18)
      add('study', door, back + 1.12, 2.34, 1.52, 1.22)
      add('curtain', door, back - .12, 3.46, .12, 2.25, '', 0, .41)
    }
    if (!level) {
      add('reception', left + 4.45, front - 1.11, 3.35, .94, 1.1, '宿舍值班', Math.PI)
      add('mail', left + 1.17, front - .44, 2.04, .48, 1.94, '信箱', Math.PI)
    } else room({ x1: left, x2: -2.6, z1: front - 1.6, z2: front }, '观景阳台')
  }

  if (style === 'gymnasium') {
    if (!level) {
      room(around(0, 0, 19, 32), '篮球场')
      for (const s of [-1, 1]) {
        add('hoop-base', 0, s * 15.7, 1.36, 1.72, .68)
        add('hoop-post', 0, s * 15.39, .484, .481, 2.13, '', 0, .68)
        room(around(s * 12.8, 0, 6.3, 29), '观众看台')
        for (let row = 0; row < 5; row++) {
          for (const end of [-1, 1]) {
            add('bleacher', s * (10.7 + row * 1.03), end * 7.5, 12.8, 1.03,
              (row + 1) * .29, String(row + 1), -s * HALF)
          }
        }
      }
      add('balls', -9.2, front - 5.4, 3.2, .87, 1.53, '器材室', Math.PI)
      add('mats', -13.35, front - 5.4, 3.1, .92, 1.65)
      add('cones', -5.5, front - 5.4, 2.65, .75, .64)
      room(around(-10, front - 5.4, 14, 6), '器材区')
    } else {
      for (const x of [-10, 10]) {
        add('sofa', x, back + 1.15, 3.75, .82, 1.02)
        add('sofa', x, front - 1.45, 3.75, .82, 1.02, '', Math.PI)
      }
    }
  }
  return floor
}

export function roomAt(b: Building, plan: FloorPlan, x: number, z: number) {
  if (contains(stairPlan(b).well, x, z, .03)) return '楼梯间'
  return plan.rooms.find(room => contains(room.area, x, z))?.label ?? plan.label
}
