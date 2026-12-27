import { Box3, Group, Line3, Matrix4, Mesh, PerspectiveCamera, Ray, Scene, Triangle, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/EventBus'
import { disposeTree } from '../gameplay/geometry'
import type { AvatarPresetId, EmoteId } from '../types/avatar'
import type { RemotePlayerState } from '../types/network'
import { AnimeCharacterBuilder, resetSkirtPose, setCharacterAnimation } from './AnimeCharacterBuilder'
import { AvatarSystem } from './index'

const presets: AvatarPresetId[] = ['hnu-sakura', 'yuelu-hanfu', 'lushan-photo']
const modes: Array<{ name: string; speed: number; grounded: boolean; emote: EmoteId; life?: 'downed' }> = [
  { name: 'idle', speed: 0, grounded: true, emote: 'none' },
  { name: 'walk', speed: 5.8, grounded: true, emote: 'none' },
  { name: 'sprint', speed: 9.6, grounded: true, emote: 'none' },
  { name: 'air', speed: 9.6, grounded: false, emote: 'none' },
  { name: 'sit', speed: 0, grounded: true, emote: 'sit' },
  { name: 'downed', speed: 1.8, grounded: true, emote: 'none', life: 'downed' },
  { name: 'dance', speed: 0, grounded: true, emote: 'dance' },
  { name: 'wave+walk', speed: 5.8, grounded: true, emote: 'wave' },
  { name: 'cheer+sprint', speed: 9.6, grounded: true, emote: 'cheer' },
]
const steps = [1 / 30, 1 / 60, 1 / 120, .18]
const ink = .004
const clearance = .012
const triangle = new Triangle(), edge = new Line3(), point = new Vector3()

// Independent of the garment solver. The closest segment/triangle features
// are a face crossing, an endpoint and a face, or a pair of edges.
function distance(axis: Line3, ray: Ray | undefined) {
  const { a, b, c } = triangle
  const { start, end } = axis
  const first = triangle.closestPointToPoint(start, point).distanceToSquared(start)
  if (!ray) return Math.sqrt(first)
  if (ray.intersectTriangle(a, b, c, false, point) && point.distanceToSquared(start) <= axis.distanceSq()) return 0
  return Math.sqrt(Math.min(first, triangle.closestPointToPoint(end, point).distanceToSquared(end),
    axis.distanceSqToLine3(edge.set(a, b)), axis.distanceSqToLine3(edge.set(b, c)), axis.distanceSqToLine3(edge.set(c, a))))
}

function bounds(root: Group) {
  const p = root.userData.parts as Record<string, Group>
  const hipSpace = p.hips.matrixWorld.clone().invert()
  const limbs: { axis: Line3; box: Box3; radius: number; ray?: Ray }[] = []
  const shoes: Matrix4[] = []
  function add(joint: Group, top: number, bottom: number, radius: number) {
    const axis = new Line3(new Vector3(0, -top, 0), new Vector3(0, -bottom, 0))
      .applyMatrix4(new Matrix4().multiplyMatrices(hipSpace, joint.matrixWorld))
    const box = new Box3().expandByPoint(axis.start).expandByPoint(axis.end).expandByScalar(radius + ink + .03)
    const ray = top !== bottom ? new Ray(axis.start, axis.delta(new Vector3()).normalize()) : undefined
    limbs.push({ axis, box, radius: radius + ink, ray })
  }
  for (const side of ['left', 'right']) {
    const leg = p[side + 'Leg'], knee = p[side + 'Knee'], ankle = p[side + 'Ankle']
    // Conservative capsules enclosing the actual cuffs, tapered thighs,
    // knee ellipsoids and calves, including their inverted ink hulls.
    add(leg, -.002, .126, .086)
    add(leg, .1225, .3335, .075)
    add(leg, .328, .328, .066)
    add(knee, .003, .300, .069)
    add(ankle, -.048, .016, .082)
    if (root.userData.presetId !== 'yuelu-hanfu') continue
    const foot = ankle.matrixWorld.clone().invert().multiply(p.hips.matrixWorld)
    // Unit-space triangle tests for the toe and sole. By Cauchy-Schwarz
    // these enlarged ellipsoids enclose the original plus a margin ball.
    const pad = ink + .01, t = pad / .07
    const expand = (r: number) => Math.sqrt((1 + t) * r * r + (1 + 1 / t) * pad * pad)
    for (const [y, z, rx, ry, rz] of [[.016, .043, .081, .065, .138], [.065, .046, .083, .029, .143]]) {
      shoes.push(new Matrix4().makeScale(1 / expand(rx), 1 / expand(ry), 1 / expand(rz))
        .multiply(new Matrix4().makeTranslation(0, y, z)).multiply(foot))
    }
  }
  return { limbs, shoes }
}

// Make the conservative bounds fail loudly if a preset ever gets wider
// cuffs or a different knee. All vertices of each rigid limb section and
// its ink must fit the corresponding convex primitive in joint space.
function checkModels(root: Group) {
  const parts = root.userData.parts as Record<string, Group>
  root.updateMatrixWorld(true)
  const { limbs } = bounds(root)
  const inv = parts.hips.matrixWorld.clone().invert()
  const vertex = new Vector3()
  for (const [i, side] of ['left', 'right'].entries()) {
    const leg = parts[side + 'Leg'], knee = parts[side + 'Knee']
    for (const joint of [leg, knee]) {
      const meshes = joint.children.filter(child => child instanceof Mesh)
      expect(meshes.map(mesh => mesh.name)).toEqual([side + (joint === leg ? '-thigh' : '-calf'), 'ink'])
      for (const mesh of meshes) {
        const transform = new Matrix4().multiplyMatrices(inv, mesh.matrixWorld)
        const pos = mesh.geometry.attributes.position
        const membership = new Uint8Array(pos.count)
        for (let k = 0; k < pos.count; k++) {
          vertex.fromBufferAttribute(pos, k).applyMatrix4(transform)
          for (let section = joint === knee ? 3 : 0; section <= (joint === knee ? 3 : 2); section++) {
            const { axis, radius } = limbs[i * 5 + section]
            if (axis.closestPointToPoint(vertex, true, point).distanceTo(vertex) <= radius + 1e-6) membership[k] |= 1 << section
          }
        }
        const index = mesh.geometry.index!.array
        for (let j = 0; j < index.length; j += 3) {
          if (!(membership[index[j]] & membership[index[j + 1]] & membership[index[j + 2]])) {
            throw new Error(mesh.name + ' triangle ' + j / 3 + ' exceeds the tested leg envelope')
          }
        }
      }
    }
  }
}

class ClearanceProbe {
  readonly cloth: Mesh
  readonly shell: Mesh
  private readonly previous: Float32Array[]
  private last?: ReturnType<typeof bounds>
  private lastGap = 0
  minimum = Infinity
  swept = Infinity
  shoeGap = Infinity

  constructor(private readonly root: Group) {
    checkModels(root)
    this.cloth = root.getObjectByName('skirt') as Mesh
    this.shell = root.getObjectByName('skirt-ink') as Mesh
    for (const mesh of [this.cloth, this.shell]) {
      expect(mesh.parent).toBe(root.userData.parts.hips)
      expect(mesh.geometry.index!.count).toBeGreaterThan(48 * 6 * 5)
    }
    expect(this.cloth.geometry.index!.count).toBe(this.shell.geometry.index!.count * 2 + 48 * 6)
    this.previous = [this.cloth, this.shell].map(m => new Float32Array(m.geometry.attributes.position.count * 3))
  }

  sample(continuous: boolean) {
    this.root.updateMatrixWorld(true)
    const current = bounds(this.root)
    const { a, b, c } = triangle
    let minimum = .03, limbMotion = 0, clothMotion = 0
    if (continuous && this.last) {
      for (let i = 0; i < current.limbs.length; i++) {
        const axis = current.limbs[i].axis, old = this.last.limbs[i].axis
        limbMotion = Math.max(limbMotion, axis.start.distanceToSquared(old.start), axis.end.distanceToSquared(old.end))
      }
    }
    // Signed containment at both hip joints. With a connected leg axis
    // and no side or hem crossings, only an open end can release the leg.
    const rays = [-1, 1].map(side => new Ray(new Vector3(side * .091, 0, 0), new Vector3(side, 0, 0)))
    const inside = [false, false]
    for (const mesh of [this.cloth, this.shell]) {
      const pos = mesh.geometry.attributes.position, index = mesh.geometry.index!.array
      const prev = this.previous[mesh === this.cloth ? 0 : 1]
      const data = pos.array
      if (mesh === this.shell) {
        const outer = this.cloth.geometry.attributes.position.array
        for (let k = 0; k < data.length; k += 3) {
          const dx = data[k] - outer[k], dy = data[k + 1] - outer[k + 1], dz = data[k + 2] - outer[k + 2]
          if (Math.abs(Math.sqrt(dx * dx + dy * dy + dz * dz) - ink) > 1e-6) {
            throw new Error('Ink drifted from the pleat at vertex ' + k / 3)
          }
        }
      }
      if (continuous && this.last) {
        for (let k = 0; k < data.length; k += 3) {
          const dx = data[k] - prev[k], dy = data[k + 1] - prev[k + 1], dz = data[k + 2] - prev[k + 2]
          clothMotion = Math.max(clothMotion, dx * dx + dy * dy + dz * dz)
        }
      }
      prev.set(data)
      for (let i = 0; i < index.length; i += 3) {
        a.fromBufferAttribute(pos, index[i])
        b.fromBufferAttribute(pos, index[i + 1])
        c.fromBufferAttribute(pos, index[i + 2])
        const xl = Math.min(a.x, b.x, c.x), xh = Math.max(a.x, b.x, c.x)
        const yl = Math.min(a.y, b.y, c.y), yh = Math.max(a.y, b.y, c.y)
        const zl = Math.min(a.z, b.z, c.z), zh = Math.max(a.z, b.z, c.z)
        if (mesh === this.shell && yl <= 0 && yh >= 0 && zl <= 0 && zh >= 0) {
          for (let s = 0; s < 2; s++) {
            if (rays[s].intersectTriangle(c, b, a, true, point) && Math.abs(point.x) > .091 + .086 + ink + clearance) {
              inside[s] = true
            }
          }
        }
        for (const limb of current.limbs) {
          const { box } = limb
          if (xl > box.max.x || xh < box.min.x || yl > box.max.y || yh < box.min.y || zl > box.max.z || zh < box.min.z) continue
          minimum = Math.min(minimum, distance(limb.axis, limb.ray) - limb.radius)
        }
      }
      for (const transform of current.shoes) {
        const local = pos.clone().applyMatrix4(transform)
        const origin = new Vector3()
        for (let i = 0; i < index.length; i += 3) {
          a.fromBufferAttribute(local, index[i])
          b.fromBufferAttribute(local, index[i + 1])
          c.fromBufferAttribute(local, index[i + 2])
          this.shoeGap = Math.min(this.shoeGap, triangle.closestPointToPoint(origin, point).lengthSq() - 1)
        }
      }
    }
    if (!inside[0] || !inside[1]) throw new Error('A hip lies outside the open skirt')
    // Every interpolated point moves by at most the largest displacement
    // of its vertices. Bound the continuous gap from both ends of the step.
    if (continuous && this.last) {
      this.swept = Math.min(this.swept, .5 * (this.lastGap + minimum - Math.sqrt(limbMotion) - Math.sqrt(clothMotion)))
    }
    this.last = current
    this.lastGap = minimum
    this.minimum = Math.min(this.minimum, minimum)
  }
}

describe('pose-driven skirt clearance', () => {
  it.each(presets)('keeps all %s cloth, trim, hem, lining and ink triangles clear through a full cycle', preset => {
    const root = new AnimeCharacterBuilder().build(preset)
    try {
      const probe = new ClearanceProbe(root)
      const pos = probe.cloth.geometry.attributes.position.array
      for (const mode of modes) {
        resetSkirtPose(root)
        root.userData.animSpeed = mode.speed
        root.userData.lifeState = mode.life ?? 'alive'
        const rate = 7 + 6 * Math.min(1, mode.speed / 8)
        for (let degree = 0; degree <= 360; degree++) {
          const phase = degree * Math.PI / 180
          const dt = degree ? steps[degree % steps.length] : 0
          root.userData.stride = phase - dt * rate
          root.userData.animationTime = phase / 6 - dt
          setCharacterAnimation(root, mode.speed, mode.grounded, mode.emote, dt)
          probe.sample(degree > 0)
        }
        expect(probe.minimum, mode.name + ' limb gap in metres').toBeGreaterThan(clearance)
        expect(probe.swept, mode.name + ' swept gap in metres').toBeGreaterThan(0)
        expect(probe.shoeGap, mode.name + ' shoe intersection').toBeGreaterThan(0)
        expect(probe.cloth.geometry.attributes.position.array).toBe(pos)
      }
    } finally {
      disposeTree(root)
    }
  }, 30000)

  it('checks remote interpolation, acceleration, landing, morphs, teleports, ghost transitions and preset swaps', async () => {
    const noop = () => {}
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({
      clearRect: noop, beginPath: noop, roundRect: noop, fill: noop, fillText: noop,
    }) }) })
    const scene = new Scene(), avatars = new AvatarSystem(new EventBus())
    const peer: RemotePlayerState = {
      peerId: 'peer', nickname: 'peer', presetId: presets[0], updatedAt: 0,
      pose: { position: [75, 0, 0], speed: 0, yaw: 0, pitch: 0, emote: 'none', grounded: true, morphedPropId: null, lifeState: 'alive' },
    }
    try {
      await avatars.init(scene, new PerspectiveCamera())
      let previous: Group | undefined
      for (const preset of presets) {
        peer.presetId = preset
        avatars.syncRemotePlayers([peer], .016)
        const root = avatars.getRemoteHitTargets()[0]
        expect(root).not.toBe(previous)
        previous = root
        const probe = new ClearanceProbe(root)
        for (let i = 0; i < 300; i++) {
          const mode = modes[Math.floor(i / 11) % modes.length]
          Object.assign(peer.pose, { speed: mode.speed, grounded: mode.grounded, emote: mode.emote, lifeState: mode.life ?? 'alive' })
          peer.pose.position = [75 + i / 12, 0, .5]
          peer.pose.yaw = i / 30
          avatars.syncRemotePlayers([peer], steps[i % steps.length])
          probe.sample(false)
        }
        peer.pose.morphedPropId = 'desk'
        avatars.syncRemotePlayers([peer], .016)
        expect(root.userData.parts.hips.visible).toBe(false)
        peer.pose.morphedPropId = null
        peer.pose.lifeState = 'ghost'
        avatars.syncRemotePlayers([peer], .016)
        expect(avatars.getRemoteHitTargets()).toHaveLength(0)
        peer.pose.lifeState = 'alive'
        peer.pose.position = [15, 0, 15]
        peer.pose.speed = 0
        avatars.syncRemotePlayers([peer], .016)
        expect(root.position.toArray()).toEqual(peer.pose.position)
        expect(root.userData.parts.hips.visible).toBe(true)
        expect(root.userData.animSpeed).toBe(0)
        probe.sample(false)
        expect(probe.minimum, preset).toBeGreaterThan(clearance)
        expect(probe.shoeGap, preset).toBeGreaterThan(0)
      }
    } finally {
      avatars.dispose()
      vi.unstubAllGlobals()
    }
  }, 30000)
})
