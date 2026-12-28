import {
  AdditiveBlending, BoxGeometry, CanvasTexture, CylinderGeometry, Float32BufferAttribute,
  Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, SphereGeometry, Sprite, SpriteMaterial,
  SRGBColorSpace, TorusGeometry, type Scene, type Vector3,
} from 'three'
import type { ISoundEngine } from '../types/gameplay'
import type { HideSeekArenaSpec, Vec3 } from '../types/world'
import type { IPhysicsWorld } from '../types/physics'
import { DEFAULT_HIDE_SEEK_ARENAS, isInsideArena } from './ArenaBoundary'
import { canMarkSurfaceAt, defaultRules } from './BlastRules'
import { PACK, type Gear } from './Gear'
import { disposeTree, Model, seededRandom, TAU } from './geometry'
import { MEME_LABELS, type MemeItem, type MemeItems } from './MemeItems'
import { PICKUP_LABELS } from './PickupDisplay'
import { PICKUP_SITES, type PowerUps } from './PowerUps'
import { layoutRandom } from './PropLayout'

export const TIERS = {
  common: { text: '📦 普通宝箱', color: '#3b82f6', height: 3.2, seconds: 24 },
  rare: { text: '🎁 稀有宝箱', color: '#a855f7', height: 4.2, seconds: 26 },
  epic: { text: '👑 史诗宝箱', color: '#f59e0b', height: 6.2, seconds: 28 },
  'mj-thunder': { text: '⚡ 雷霆 MJ 宝箱', color: '#9947ff', height: 5.5, seconds: 20 },
}
export type ChestRarity = keyof typeof TIERS
type Mode = 'demolition' | 'hide-and-seek'
export type ChestLoot = MemeItem | 'web-shooter' | 'jetpack' | 'speed-boost' | 'shield' | 'teleport-charge' | 'blast-boost'
export interface ChestSlot {
  id: string
  position: Vec3 // feet
  rarity: ChestRarity
  active: boolean
  openings: number
  respawnInSec: number
}
export interface ChestSnapshot {
  seed: number
  mode: Mode
  arenaId?: HideSeekArenaSpec['id']
  elapsed: number
  slots: ChestSlot[]
  blastUntil: Record<string, number>
}
export interface ChestOpen { actorId: string; chestId: string; rarity: ChestRarity; loot: ChestLoot; position: Vec3 }
export interface ChestOptions {
  arena?: HideSeekArenaSpec
  isHost?: () => boolean
  /** Resolve living actors on the host. Required for untrusted open-by-ID requests. */
  positionOf?: (actorId: string) => Vec3 | undefined
  physics?: Pick<IPhysicsWorld, 'raycast'>
  camera?: { position: Vector3 }
  sound?: Pick<ISoundEngine, 'playChestOpen'>
  rewards?: { powerUps: Pick<PowerUps, 'grant'>; gear: Pick<Gear, 'giveWeb' | 'snapshot' | 'apply'>; memes: Pick<MemeItems, 'grant'> }
  onOpen?: (event: ChestOpen) => void
}

export const labels: Record<ChestLoot, string> = {
  ...PICKUP_LABELS, ...MEME_LABELS, 'blast-boost': '💥 爆破增强', jetpack: '🚀 喷气背包', 'web-shooter': '🕸 MJ 蛛丝发射器 (2发)',
}
const memes: MemeItem[] = ['miejianguo-hood', 'hechenguang-gun', 'westlake-fish']
const buffs: ChestLoot[] = ['speed-boost', 'shield', 'teleport-charge', 'blast-boost']

// Each opening has its own stream. Packet order and opens at other sites cannot change a roll.
function roll(slot: ChestSlot, mode: Mode): ChestLoot {
  const next = layoutRandom(Math.floor(seededRandom(slot.id)() * 2**32) ^ Math.imul(slot.openings, 0x9e3779b1))
  const choose = <T>(list: T[]) => list[Math.floor(next() * list.length)]
  switch (slot.rarity) {
    case 'mj-thunder': return 'web-shooter'
    case 'epic': return next() < .25 ? 'jetpack' : choose(memes)
    case 'rare': return next() < .72 ? choose(memes) : mode === 'demolition' ? 'shield' : 'teleport-charge'
    case 'common': return next() < .12 ? choose(memes) : choose(mode === 'demolition' ? buffs : buffs.slice(0, 3))
  }
}

// Extra feet coordinates verified with PhysicsWorld.findLanding on the two western collider chunks.
const west: Vec3[] = [
  [-144, 4.448, -166], [-90, 3.782, -160], [-132, 4.074, -148], [-72, 3.102, -148],
  [-54, 2.587, -136], [-72, 2.624, -124], [-90, 2.574, -112], [-60, 2.508, -106],
  [-114, 2.679, -100], [-54, 2.608, -82], [-144, 2.769, -46], [-132, 2.762, -28],
  [-144, 2.933, -10], [-120, 2.811, -4], [-90, 2.328, 2], [-66, 1.246, 8],
  [-144, 3.317, 14], [-90, 2.181, 26], [-72, 1.12, 38], [-126, 2.818, 50],
]

function layout(seed: number, arena?: HideSeekArenaSpec): ChestSlot[] {
  const next = layoutRandom(seed)
  function shuffle<T>(values: T[]) {
    for (let i = values.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1))
      const tmp = values[j]
      values[j] = values[i]
      values[i] = tmp
    }
    return values
  }
  const districts = PICKUP_SITES.map((sites, i) => {
    // A floating pickup fits above this ledge. Move the full chest to level paving.
    const feet = sites.map<Vec3>(([x,y,z]) => x === 130 && z === -12 ? [132,-3.548,-20] : [x,y - .89,z])
    if (i === 1) feet.push(...west)
    return shuffle(feet.filter(p => canMarkSurfaceAt(p) && !defaultRules.zone(p, .85) && isInsideArena(p, arena, 6)))
  })
  const positions: Vec3[] = []
  const goal = arena ? 16 : 31
  while (positions.length < goal && districts.some(list => list.length)) {
    for (const list of districts) {
      const p = list.pop()
      if (p && positions.length < goal && positions.every(q => Math.hypot(p[0]-q[0], p[2]-q[2]) >= 9)) positions.push([...p])
    }
  }
  const deck = shuffle(positions.map<ChestRarity>((_, i) =>
    i < Math.round(positions.length * .32) ? 'mj-thunder' : i < goal * .44 ? 'epic' : i < goal * .67 ? 'rare' : 'common'))
  return positions.map((position, i) => ({
    id: 'chest-' + seed.toString(36) + '-' + i, position, rarity: deck[i], openings: 0, active: true, respawnInSec: 0,
  }))
}

/** One per competitive round. Replicas animate locally, but only a host can award or reopen a slot. */
export class LootChests {
  private readonly arena?: HideSeekArenaSpec
  private readonly display: ChestDisplay
  private slots: ChestSlot[] = []
  private blast = new Map<string, number>()
  private elapsed = 0
  private seed = 1
  private disposed = false

  constructor(scene: Scene, readonly mode: Mode, private readonly options: ChestOptions = {}) {
    this.arena = mode === 'hide-and-seek' ? options.arena ?? DEFAULT_HIDE_SEEK_ARENAS[0] : undefined
    this.display = new ChestDisplay(scene)
  }

  spawn(seed = this.seed): ChestSlot[] {
    if (this.disposed) return []
    this.seed = seed >>> 0
    this.elapsed = 0
    this.blast.clear()
    this.slots = layout(this.seed, this.arena)
    this.display.reset(this.slots)
    this.draw()
    return this.getSnapshot().slots
  }

  private get host() { return this.options.isHost?.() ?? true }
  private draw() { this.display.draw(this.slots, this.mode, this.elapsed, this.options.camera?.position) }
  get activeCount() { return this.slots.filter(s => s.active).length }
  blastMultiplier(id: string) { return (this.blast.get(id) ?? 0) > this.elapsed ? 1.25 : 1 }
  removePeer(id: string) { this.blast.delete(id) }

  private inReach(p: Vec3, slot: ChestSlot) {
    const delta: Vec3 = [slot.position[0]-p[0], slot.position[1]-p[1], slot.position[2]-p[2]]
    const d = Math.hypot(...delta)
    return d <= 1.7 && canMarkSurfaceAt(p) && isInsideArena(p, this.arena) &&
      !defaultRules.crosses(p, slot.position) && (d < .05 ||
      !this.options.physics?.raycast([p[0], p[1]+.6, p[2]], delta.map(n => n/d) as Vec3, d))
  }

  near(pos: Vec3) { return this.slots.some(s => s.active && this.inReach(pos,s)) }

  tryOpen(actorId: string, pos: Vec3): ChestOpen | undefined {
    if (!this.host) return
    const p = this.options.positionOf ? this.options.positionOf(actorId) : pos
    const slot = p && this.slots.find(s => s.active && this.inReach(p, s))
    if (slot) return this.open(actorId, slot)
  }

  /** Without positionOf this is a trusted host operation, e.g. after a validated interact ray. */
  openById(actorId: string, chestId: string): ChestOpen | undefined {
    if (!this.host) return
    const slot = this.slots.find(s => s.id === chestId && s.active)
    if (!slot) return
    if (this.options.positionOf) {
      const p = this.options.positionOf(actorId)
      if (!p || !this.inReach(p, slot)) return
    }
    return this.open(actorId, slot)
  }

  private open(actorId: string, slot: ChestSlot): ChestOpen {
    slot.openings++
    slot.active = false
    slot.respawnInSec = TIERS[slot.rarity].seconds
    const loot = roll(slot, this.mode)
    const event: ChestOpen = { actorId, chestId: slot.id, position: [...slot.position], rarity: slot.rarity, loot }
    const rewards = this.options.rewards
    if (loot === 'blast-boost') this.blast.set(actorId, this.elapsed + 10)
    else if (rewards) {
      switch (loot) {
        case 'web-shooter': rewards.gear.giveWeb(actorId); break
        case 'jetpack': {
          const state = rewards.gear.snapshot()
          const p = state.players[actorId] ??= { pack:0, ammo:0, root:0, immune:0, cooldown:0 }
          p.pack = PACK[this.mode].duration
          rewards.gear.apply(state)
          break
        }
        case 'hechenguang-gun': case 'westlake-fish': case 'miejianguo-hood':
          rewards.memes.grant(actorId, loot, event.position)
          break
        default: rewards.powerUps.grant(actorId, loot)
      }
    }
    this.options.sound?.playChestOpen?.(slot.rarity, slot.position)
    this.draw()
    this.options.onOpen?.(event)
    return event
  }

  update(dt: number, actors: readonly { id: string; position: Vec3; alive: boolean }[] = []): boolean {
    if (this.disposed || !Number.isFinite(dt) || dt < 0) return false
    this.elapsed += dt
    let changed = false
    for (const s of this.slots) {
      if (s.active) continue
      s.respawnInSec = s.respawnInSec - dt > 1e-8 ? s.respawnInSec - dt : 0
      if (this.host && !s.respawnInSec) {
        s.active = true
        changed = true
      }
    }
    for (const [id, until] of this.blast) if (until <= this.elapsed) this.blast.delete(id)
    for (const actor of actors) if (actor.alive && this.tryOpen(actor.id, actor.position)) changed = true
    this.draw()
    return changed
  }

  getSnapshot(): ChestSnapshot {
    return { seed: this.seed, mode: this.mode, arenaId: this.arena?.id, elapsed: this.elapsed,
      slots: structuredClone(this.slots), blastUntil: Object.fromEntries(this.blast) }
  }

  applySnapshot(state: ChestSnapshot) {
    if (this.disposed || state.mode !== this.mode || state.arenaId !== this.arena?.id ||
      !Number.isFinite(state.elapsed) || !Array.isArray(state.slots)) return
    if (!this.slots.length || this.seed !== state.seed) this.spawn(state.seed)
    this.elapsed = state.elapsed
    this.blast = new Map(Object.entries(state.blastUntil))
    // Keep local, validated positions and tiers. Replication only moves the timers.
    for (const [i, slot] of this.slots.entries()) {
      const value = state.slots[i]
      if (value?.id !== slot.id || !Number.isFinite(value.respawnInSec) || !Number.isSafeInteger(value.openings)) continue
      const duration = TIERS[slot.rarity].seconds
      if (!value.active && value.openings > slot.openings && value.respawnInSec > duration - .5)
        this.options.sound?.playChestOpen?.(slot.rarity, slot.position)
      slot.openings = value.openings
      slot.active = value.active
      slot.respawnInSec = value.active ? 0 : Math.max(0, Math.min(duration, value.respawnInSec))
    }
    this.draw()
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.slots.length = 0
    this.blast.clear()
    this.display.dispose()
  }
}

function paint(w: number, h: number, draw: (p: CanvasRenderingContext2D) => void) {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const p = canvas.getContext?.('2d')
  if (!p) return null
  draw(p)
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  return map
}

function webPrint() {
  return paint(256, 256, p => {
    p.fillStyle = '#7833ca'
    p.fillRect(0, 0, 256, 256)
    p.translate(128, 128)
    p.strokeStyle = '#160d22'
    p.lineWidth = 7
    for (let i = 0; i < 12; i++) {
      p.rotate(TAU / 12)
      p.beginPath()
      p.moveTo(0, 0)
      p.lineTo(190, 0)
      for (let r = 34; r < 190; r += 37) {
        p.moveTo(r, 0)
        p.quadraticCurveTo(.7*r, .18*r, .866*r, .5*r)
      }
      p.stroke()
    }
  })
}

const gold = 0xffce38, ink = 0x211238, orange = 0xff7819
function chestModel(tier: ChestRarity) {
  const root = new Group(), lid = new Group()
  const mj = tier === 'mj-thunder', epic = tier === 'epic'
  const { color, height } = TIERS[tier]
  const base = new Model(), top = new Model()
  const trim = mj ? orange : color
  lid.name = 'hinge'
  lid.position.set(0, .55, -.39)
  root.add(lid)
  if (mj) {
    const map = webPrint()
    const material = new MeshLambertMaterial({ map, color: map ? 0xffffff : color })
    const box = new Mesh(new BoxGeometry(1.22, .46, .77), material)
    box.position.y = .31
    root.add(box)
    const cap = new Mesh(new BoxGeometry(1.23, .34, .78), material)
    cap.position.set(0,.18,.39)
    lid.add(cap)
  } else {
    for (let i = 0; i < 3; i++) {
      const wood = epic ? [0x752235,0x932f40] : tier === 'rare' ? [0x432461,0x5c3671] : [0x874628,0xa55c32]
      base.box(wood[i%2], [0,.16+i*.15,0], [1.22,.145,.77])
      top.box(wood[1-i%2], [0,.065+i*.105,.39], [1.22,.101,.78-i*.085])
    }
  }
  base.box(ink, [0,.55,0], [1.26,.045,.8])
  for (const y of [.075,.51]) base.box(trim,[0,y,0],[1.31,.084,.86])
  top.box(trim,[0,.036,.39],[1.31,.065,.86])
  for (const s of [-1,1]) {
    base.box(trim,[s*.49,.29,0],[.11,.48,.835])
    top.box(trim,[s*.49,.19,.39],[.11,.35,.8])
    for (const y of [.16,.43]) base.box(gold,[s*.49,y,.425],[.048,.048,.026],[0,0,.785])
    if (tier !== 'common') {
      for (const side of [-1,1]) base.rod(gold,[s*.32,.14,side*.4],[s*.45,.32,side*.4],.02)
      top.box(gold,[s*.49,.37,.39],[.135,.045,.77])
    }
    if (epic) {
      for (let i = 0; i < 3; i++)
        top.box(gold,[s*(.14+i*.115),.4,.39],[.082,.26-.05*i,.09],[0,0,-s*(.25+i*.23)])
    }
  }
  base.box(ink,[0,.36,.427],[.26,.27,.06],[0,0,.785])
  base.box(gold,[0,.36,.464],[.21,.21,.04],[0,0,.785])
  if (mj) {
    for (const s of [-1,1]) {
      const h = s < 0 ? .23 : .15
      const oval = (c: number, x: number, y: number, z: number, rx: number, ry: number) =>
        top.add(new SphereGeometry(1,16,10).scale(rx,ry,.055),c,[x,y,z],[0,0,s*.21])
      oval(ink,s*.245,.21,.83,.258,h+.04)
      oval(gold,s*.245,.21,.856,.23,h+.012)
      oval(0xfffbe6,s*.245,.21,.883,.217,h)
      oval(ink,s*.184,.205,.923,.08,h*.6)
      oval(0xffffff,s*.171,.243,.94,.027,.027)
    }
    const stalks = new Model()
    for (const s of [-1,1]) {
      stalks.rod(ink,[s*.2,0,0],[s*.34,.21,0],.025)
      stalks.add(new SphereGeometry(.065,10,8),gold,[s*.34,.21,0])
      base.rod(gold,[s*.38,.52,.422],[s*.24,.33,.422],.033)
      base.rod(gold,[s*.24,.33,.422],[s*.38,.35,.422],.033)
      base.rod(gold,[s*.38,.35,.422],[s*.23,.12,.422],.033)
    }
    const antenna = stalks.build('antennae')
    antenna.position.set(0,.34,.39)
    lid.add(antenna)
  } else {
    base.box(ink,[0,.36,.49],[.052,.105,.018])
    if (epic) top.box(gold,[0,.46,.39],[.11,.33,.09])
  }
  root.add(base.build('coffer'))
  lid.add(top.build('cap'))
  const beacon = new Group()
  beacon.name = 'beacon'
  const glow = new MeshBasicMaterial({ color, toneMapped:false, transparent:true, depthWrite:false, blending:AdditiveBlending })
  const ring = new Mesh(new TorusGeometry(.83,.032,6,36), glow)
  ring.rotation.x = Math.PI/2
  ring.position.y = .085
  beacon.add(ring)
  for (const radius of mj ? [.51,.29] : [.44]) {
    const column = new CylinderGeometry(radius*.7,radius,height,16,1,true)
    const verts = column.getAttribute('position')
    const rgba = []
    for (let i=0; i<verts.count; i++) rgba.push(1,1,1,verts.getY(i)>0 ? 0 : .51)
    column.setAttribute('color',new Float32BufferAttribute(rgba,4))
    const mat = glow.clone()
    mat.vertexColors = true
    if (radius === .29) mat.color.set(orange)
    const beam = new Mesh(column, mat)
    beam.position.y = height/2
    beacon.add(beam)
  }
  root.add(beacon)
  const sparks = new Model()
  for (let i=0; i<14; i++) {
    const a = i*TAU/14
    sparks.box(i%2 ? gold : color,[Math.sin(a),.4*Math.sin(a*3),Math.cos(a)],[.07,.16,.07],[0,a,.5])
  }
  root.add(sparks.build('burst'))
  return root
}

function view(model: Group, material: SpriteMaterial) {
  const root = model.clone()
  const badge = new Sprite(material)
  root.add(badge)
  const solids: Mesh[] = []
  root.traverse(node => { if (node instanceof Mesh && node.castShadow) solids.push(node) })
  return { root, badge, solids, lid:root.getObjectByName('hinge')!, beacon:root.getObjectByName('beacon')!,
    antenna:root.getObjectByName('antennae'), burst:root.getObjectByName('burst')! }
}

class ChestDisplay {
  private readonly templates = new Group()
  private readonly badges = new Map<string, SpriteMaterial>()
  private readonly views: ReturnType<typeof view>[] = []
  private readonly root = new Group()

  constructor(scene: Scene) {
    this.root.name = 'loot-chests'
    scene.add(this.root)
  }

  private badge(text: string, color: string) {
    let material = this.badges.get(text)
    if (material) return material
    const map = paint(576,104,p => {
      p.beginPath()
      if (p.roundRect) p.roundRect(5,5,566,94,44)
      else p.rect(5,5,566,94)
      p.fillStyle = '#18122eef'
      p.fill()
      p.lineWidth = 7
      p.strokeStyle = color
      p.stroke()
      p.font = '900 52px "Microsoft YaHei", sans-serif'
      p.textAlign = 'center'
      p.textBaseline = 'middle'
      p.fillStyle = '#fff8dd'
      p.fillText(text,288,55,526)
    })
    material = new SpriteMaterial({map, depthWrite:false, toneMapped:false})
    this.badges.set(text, material)
    return material
  }

  reset(slots: ChestSlot[]) {
    this.root.clear()
    this.views.length = 0
    for (const slot of slots) {
      let model = this.templates.children.find(t => t.name === slot.rarity) as Group | undefined
      if (!model) {
        model = chestModel(slot.rarity)
        model.name = slot.rarity
        this.templates.add(model)
      }
      const tier = TIERS[slot.rarity]
      const v = view(model, this.badge(tier.text,tier.color))
      v.root.name = slot.id
      v.root.position.set(...slot.position)
      this.root.add(v.root)
      this.views.push(v)
    }
  }

  draw(slots: ChestSlot[], mode: Mode, time: number, eye?: Vector3) {
    for (let i=0; i<slots.length; i++) {
      const s = slots[i], v = this.views[i], tier = TIERS[s.rarity]
      const age = tier.seconds - s.respawnInSec
      const distance = eye ? v.root.position.distanceToSquared(eye) : 0
      v.root.visible = distance < 60**2 && (s.active || age < 1.65)
      if (!v.root.visible) continue
      for (const mesh of v.solids) mesh.castShadow = distance < 15**2
      v.lid.rotation.x = s.active ? 0 : -1.96 * (1 - (1-Math.min(1,age/.29))**3)
      const wave = Math.sin(time*4+i)
      if (v.antenna) v.antenna.scale.y = 1+.22*Math.sin(time*9+i)
      v.beacon.visible = s.active
      v.beacon.scale.y = 1+.075*wave
      v.burst.visible = !s.active && age < .66
      if (v.burst.visible) {
        v.burst.position.y = .77 + age*2
        v.burst.rotation.y = age*3
        v.burst.scale.setScalar(.1 + Math.sin(age/.66*Math.PI)*.86)
      }
      const text = s.active ? tier.text : labels[roll(s, mode)]
      v.badge.material = this.badge(text, s.active ? tier.color : '#ffda55')
      v.badge.visible = distance < 32**2
      v.badge.userData.text = text
      v.badge.position.y = s.active ? 1.63+.06*wave : 1.15+1.28*Math.min(1,age*2)
      v.badge.scale.set(s.active ? 2.18 : 2.85,.45,1)
    }
  }

  dispose() {
    this.root.removeFromParent()
    this.root.clear()
    this.views.length = 0
    disposeTree(this.templates)
    for (const m of this.badges.values()) { m.map?.dispose(); m.dispose() }
    this.badges.clear()
  }
}
