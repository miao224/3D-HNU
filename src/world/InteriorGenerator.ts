import { Mesh } from 'three'
import type { Group } from 'three'
import type { Vec3 } from '../types/world'
import { buildingGroup, CollisionBatch, InteriorResources, Paint, releaseBatch } from './InteriorMeshes'
import type { Building } from './InteriorCatalog'
import { worldPoint } from './InteriorCatalog'

export interface GeneratedInterior {
  building: Building
  visual: Group
  collision: Mesh
  colliders: Array<{ id: string; position: Vec3; halfExtents: Vec3; rotationY?: number; tag?: string }>
  doors: Mesh[]
  extraColliders: Array<{ id: string; position: Vec3; halfExtents: Vec3; rotationY?: number; tag?: string }>
  dispose(): void
}

const colors = {
  wall: 0xffdfc0, floor: 0xd8c5a6, trim: 0x446e7d, glass: 0x79b8d0, wood: 0x9b613f, desk: 0xb2774f,
  chair: 0x5e9fb1, book: 0xffc45d, green: 0x4b957f, dark: 0x294858, white: 0xf5f1df,
  metal: 0x708a94, red: 0xd14f4f, plant: 0x62a65b, tile: 0xddd8d2, night: 0xffc767,
}

const row = (p: Paint, count: number, x: number, z: number, sx: number, sz: number, y: number, color: number): void => {
  for (let i = 0; i < count; i++) p.box(x + (i - (count - 1) / 2) * sx, y, z, .75, 1.45, sz, color, 'box')
}

function seedStep(seed: number): number {
  let x = seed || 1
  x ^= x << 13
  x ^= x >>> 17
  x ^= x << 5
  return (x >>> 0) / 0xffffffff
}

function furnishing(b: Building, p: Paint): void {
  const scale = Math.min(1.2, Math.max(.78, Math.min(b.width, b.depth) / 18))
  const roomW = Math.max(5.2, b.width - 3.4), roomD = Math.max(5.2, b.depth - 3.6)
  for (let floor = 0; floor < b.floors; floor++) {
    const y = floor * b.floorHeight + .8
    const side = floor % 2 ? -1 : 1
    switch (b.archetype) {
      case 'academic':
        p.box(-roomW * .24, y, -roomD * .27, 5.8, .14, .76, colors.green)
        for (let i = 0; i < 4; i++) row(p, Math.max(4, Math.floor(roomW / 3.5)), roomW * .2, -roomD * .12 + i * 1.35,
          1.95, .58, y, colors.desk)
        p.box(0, y + .72, roomD * .18, 1.4, 1.35, .6, colors.wood)
        p.box(-roomW * .24, y + 1.35, -roomD * .27, 5.8, .08, .08, colors.white)
        p.box(side * roomW * .38, y + .44, 1.2, 1.4, .85, .35, colors.trim)
        break
      case 'library':
        for (let j = -1; j <= 1; j++) {
          p.box(j * roomW * .22, y + .9, -roomD * .12, .64, 1.8, Math.max(3, roomD * .52), colors.wood)
          for (let k = 0; k < 8; k++) p.box(j * roomW * .22, y + .24 + (k % 4) * .37, -roomD * .12 - roomD * .22 + (k >> 2) * roomD * .38,
            .72, .24, .55, [colors.book, colors.red, colors.green, colors.chair][k % 4])
        }
        for (let k = 0; k < 3; k++) {
          p.box((k - 1) * 2.6, y + .42, roomD * .27, 2.1, .15, 1, colors.wood)
          p.box((k - 1) * 2.6, y + .8, roomD * .27, .12, .38, .05, colors.night)
        }
        break
      case 'lab':
        for (let k = -1; k <= 1; k++) {
          p.box(k * roomW * .25, y + .65, -roomD * .18, Math.min(10, roomW * .25), .1, 1.1, colors.white)
          for (let n = -1; n <= 1; n++) p.box(k * roomW * .25 + n * 1.35, y + .98, -roomD * .18, .35, .62, .35, colors.metal)
        }
        p.box(side * roomW * .4, y + .9, roomD * .24, .62, 1.8, 1.2, colors.dark)
        p.box(-side * roomW * .4, y + .72, roomD * .24, .4, 1.1, .4, colors.red)
        p.box(0, y + 1.5, roomD * .2, 2.4, .8, .05, colors.white)
        break
      case 'cafe-club':
        p.box(0, y + .62, -roomD * .4, roomW * .56, 1.25, .8, colors.wood)
        for (let k = -1; k <= 1; k++) {
          p.box(k * 2.6, y + .36, roomD * .1, 1.3, .12, 1.3, colors.wood, 'round')
          p.box(k * 2.6, y + .63, roomD * .1, .35, .42, .35, colors.chair, 'round')
        }
        for (let k = -1; k <= 1; k++) p.box(k * roomW * .36, y + 1.1, roomD * .32, .22, .22, .22, colors.night, 'round')
        p.box(side * roomW * .38, y + .7, -roomD * .03, .85, 1.2, .65, colors.green)
        break
      case 'dorm':
        p.box(-roomW * .28, y + .34, -roomD * .2, 2.2, .12, 1.6, colors.wood)
        p.box(-roomW * .28, y + .95, -roomD * .2, 2.1, .8, .12, colors.white)
        p.box(roomW * .28, y + .36, roomD * .18, 1.25, .13, 1.2, colors.desk)
        p.box(roomW * .28, y + .76, roomD * .18, .42, .62, .42, colors.chair, 'round')
        p.box(0, y + .65, roomD * .43, .6, 1.3, .4, colors.metal)
        break
      case 'shop':
        p.box(0, y + .7, -roomD * .42, roomW * .62, 1.4, .7, colors.wood)
        for (let k = -2; k <= 2; k++) p.box(k * 1.05, y + .95, roomD * .25, .55, 1.75, .45, [colors.book, colors.green, colors.red][(k + 2) % 3])
        for (let k = -1; k <= 1; k++) p.box(k * 1.35, y + .38, roomD * .4, .6, .52, .6, colors.chair, 'round')
        break
    }
    // A landing and an alternating flight of stairs give every storey a
    // contiguous route. The open edge is protected by a full-height rail.
    const sx = side * roomW * .38
    p.box(sx, y + .02, -roomD * .35, 2.1, .12, 1.4, colors.floor)
    for (let i = 0; i < 7; i++) p.box(sx, y + .12 + i * .25, -roomD * .35 + i * .18, 1.8, .24, .55, colors.wood)
    p.box(sx + 1.0, y + .9, -roomD * .04, .22, 1.8, .22, colors.trim)
  }
}

function shell(b: Building, pool: InteriorResources, mounted: Group): { collision: Mesh, doors: Mesh[] } {
  const visual = new Paint()
  const collision = new CollisionBatch(b)
  const w = b.width, d = b.depth, h = b.floors * b.floorHeight, t = .32
  visual.box(0, h / 2, -d / 2 + t / 2, w, h, t, colors.wall)
  visual.box(-w / 2 + t / 2, h / 2, 0, t, h, d, colors.wall)
  visual.box(w / 2 - t / 2, h / 2, 0, t, h, d, colors.wall)
  const doorHalf = b.doorWidth / 2
  visual.box(-w / 2 + (w / 2 - doorHalf) / 2, h / 2, d / 2, w / 2 - doorHalf, h, t, colors.wall)
  visual.box(w / 2 - (w / 2 - doorHalf) / 2, h / 2, d / 2, w / 2 - doorHalf, h, t, colors.wall)
  visual.box(0, h - .3, d / 2, b.doorWidth, .6, t, colors.trim)
  for (let floor = 0; floor < b.floors; floor++) {
    const y = floor * b.floorHeight + 1.6
    for (let i = -Math.floor(w / 5); i <= Math.floor(w / 5); i++) {
      visual.box(i * 4, y, d / 2 - .03, 2.5, 1.5, .05, colors.glass, 'glass')
      visual.box(i * 4, y, -d / 2 + .03, 2.5, 1.5, .05, colors.glass, 'glass')
    }
  }
  visual.flush(mounted, pool)
  collision.box(0, .04, 0, w, .12, d)
  collision.box(0, h + .12, 0, w, .24, d)
  collision.box(0, h / 2, -d / 2, w, h, t)
  collision.box(-w / 2, h / 2, 0, t, h, d)
  collision.box(w / 2, h / 2, 0, t, h, d)
  collision.box(-w / 4 - doorHalf / 2, h / 2, d / 2, w / 2 - doorHalf, h, t)
  collision.box(w / 4 + doorHalf / 2, h / 2, d / 2, w / 2 - doorHalf, h, t)
  collision.box(0, h - .3, d / 2, b.doorWidth, .6, t)
  const doors: Mesh[] = []
  for (const side of [-1, 1]) {
    const door = new Mesh(pool.face, pool.pane)
    door.name = mounted.name + '/glass-door'
    door.position.set(side * b.doorWidth / 4, 1.28, d / 2 + .02)
    door.rotation.y = Math.PI
    mounted.add(door)
    doors.push(door)
  }
  return { collision: collision.finish(pool, 'shell'), doors }
}

function anchors(b: Building): Vec3[] {
  const out: Vec3[] = []
  const roomW = Math.max(5.2, b.width - 3.4), roomD = Math.max(5.2, b.depth - 3.6)
  for (let floor = 0; floor < b.floors; floor++) {
    const y = floor * b.floorHeight + .03
    const n = Math.min(4, Math.max(2, Math.floor(roomW / 10)))
    for (let i = 0; i < n; i++) out.push(worldPoint(b, -roomW * .3 + i * roomW * .6 / Math.max(1, n - 1), y, -roomD * .13))
    out.push(worldPoint(b, roomW * .28, y, roomD * .28))
  }
  return out.slice(0, 18)
}

export function generateInterior(input: Building, pool = new InteriorResources()): GeneratedInterior {
  const building: Building = { ...input, propAnchors: anchors(input) }
  const visual = buildingGroup(building, 'interior')
  const shellResult = shell(building, pool, visual)
  const paint = new Paint()
  furnishing(building, paint)
  paint.flush(visual, pool)
  const doors: Mesh[] = []
  doors.push(...shellResult.doors)
  const colliders: GeneratedInterior['extraColliders'] = []
  const roomW = Math.max(5.2, building.width - 3.4)
  const roomD = Math.max(5.2, building.depth - 3.6)
  for (let floor = 0; floor < building.floors; floor++) {
    const y = floor * building.floorHeight
    const side = floor % 2 ? -1 : 1
    const sx = side * roomW * .38
    for (let i = 0; i < 7; i++) {
      colliders.push({
        id: visual.name + '/step/' + floor + '/' + i,
        position: worldPoint(building, sx, y + .12 + i * .25, -roomD * .35 + i * .18),
        halfExtents: [.9, .12, .275], rotationY: building.entranceYaw, tag: 'interior-stair',
      })
    }
    colliders.push({
      id: visual.name + '/stair-rail/' + floor,
      position: worldPoint(building, sx + 1, y + .9, -roomD * .04),
      halfExtents: [.11, .9, .11], rotationY: building.entranceYaw, tag: 'interior-railing',
    })
  }
  return {
    building, visual, collision: shellResult.collision, colliders, doors,
    extraColliders: colliders,
    dispose() { releaseBatch(visual); shellResult.collision.geometry.dispose() },
  }
}
