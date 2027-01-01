import { Color, InstancedMesh, Mesh } from 'three'
import type { Object3D } from 'three'

// In the two packed street fronts the exporter flattened the lower storeys
// (including the opaque "glass" cards) to the SAME two planes. Coordinates
// and palette below are measurements on the shipped GLBs, not survey data.
// The relief is deliberately small. Keep the wall and the upper floors fixed.
const nx = .6057, nz = .7957
function streetSide(x: number, y: number, z: number) {
  if (x > -62 || x < -178 || y > 7.6 || y < -.2) return 0
  const d = x * nx + z * nz
  return Math.abs(d + 4.77) < .008 ? 1 : Math.abs(d - 13.13) < .008 ? -1 : 0
}

const panes = new Set([0x45657d, 0x456883, 0x517188, 0x567a91, 0x658295, 0x353d40, 0x2a495f, 0x476880])
function relief(name: string, rgb: number) {
  switch (name) {
    case 'B_Masonry':
      if (rgb === 0x89857e) return .018 // stone dado
      if (rgb === 0x8c8d8a || rgb === 0xd0bea4) return .084
      break
    case 'B_Pigment':
      if (rgb === 0x989082) return .033 // belt above the dado
      if (rgb === 0x3b3d42) return .048 // dark window backing
      if (rgb === 0x474747 || rgb === 0x7a756c) return .102
      break
    case 'B_Windows_Glow': return .066
    case 'B_Metal': return rgb === 0xabb3b5 ? .119 : .102
    case 'B_Profiles_quad':
      if (rgb === 0x3b3d42) return .048
      if (panes.has(rgb)) return .066
      if (rgb === 0xabb3b5) return .119
  }
  return 0
}

// Large, different-colour faces confirmed by projecting triangle overlaps
// on the four decoded chunks. Offsets are along the exported quad's local Y
// (its normal), not the camera. Match centre and colour too: never rely on a
// stale instance number alone if a future exporter changes the order.
// [slot, world x, world z, sRGB, separation in metres]
const linings: Record<string, number[][]> = {
  'Campus/core_plaza': [
    [18091, 164.186, -323.699, 0xc0a887, .028],
    [10074, 248.15, 153.195, 0x9e6356, .024],
  ],
  'Campus/yuelu_academy': [
    [40899, -228.805, 237.824, 0xb76855, -.028],
    [66528, -159.275, 105.52, 0xc0a887, .026],
    [83127, -264.24, 224.086, 0xe0e0d6, .028],
    [66496, -471.484, 118.615, 0xc0a887, .028],
    [83671, -108.305, 56.596, 0xe0e0d6, .028],
    [83682, -104.115, 66.465, 0xe0e0d6, .028],
    [83672, -105.006, 43.154, 0xe0e0d6, .028],
    [66533, -436.815, 124.186, 0xc0a887, .028],
    [66515, -475.5, 112.965, 0xc0a887, .028],
    [83148, -102.715, 39.096, 0xe0e0d6, .028],
    [66558, -474.08, 103.92, 0xc0a887, .028],
    [83689, -449.24, 102.385, 0xe0e0d6, .028],
    [83146, -107.225, 47.205, 0xe0e0d6, .028],
    [83691, -446.815, 85.721, 0xe0e0d6, .028],
  ],
  'Campus/south_engineering': [
    [15738, 226.498, 318.957, 0xc8cacd, .032],
    [15648, 363.971, 313.721, 0xd1cdc4, .032],
    [15716, 307.231, 300.908, 0xc8cacd, .032],
    [11287, 216.785, 281.135, 0x968b7d, .028],
    [15761, 234.645, 344.701, 0xc8cacd, .032],
    [15786, 458.516, 277.311, 0xdddbd2, .028],
    [15715, 230.76, 293.342, 0xc8cacd, .032],
    [15694, 234.746, 293.986, 0xc8cacd, .032],
    [13403, 432.971, 211.5, 0xc0a887, .028],
  ],
}

function separatePanels(mesh: InstancedMesh, chunk: string, tint: Color) {
  if (!mesh.instanceColor) return
  // The GLB uses normalized byte colours. getColorAt reads their raw 0..255 values.
  const a = mesh.instanceMatrix.array
  function offset(i: number, d: number) {
    const k = 16*i
    a[k+12] += d*a[k+4]
    a[k+14] += d*a[k+6]
  }
  for (const [i,x,z,rgb,d] of linings[chunk]) {
    const k = 16*i
    if (i >= mesh.count || Math.abs(a[k+12]-x) > .003 || Math.abs(a[k+14]-z) > .003) continue
    tint.fromBufferAttribute(mesh.instanceColor, i)
    if (tint.getHex() === rgb && Math.abs(a[k+5]) < .001) offset(i,d)
  }
  if (chunk === 'Campus/core_plaza') {
    // Curved Fulin spandrel strips exactly on the translucent curtain wall.
    for (const first of [26520,26539,26560,26575,26590,26605,26614,26624,26633,26648,26657]) {
      for (let i = first; i < first+3 && i < mesh.count; i++) {
        const k = 16*i
        if (a[k+12] < 91 || a[k+12] > 102 || a[k+14] < 134 || a[k+14] > 152) continue
        tint.fromBufferAttribute(mesh.instanceColor, i)
        if (tint.getHex() === 0xc7c4bd && Math.abs(a[k+9]-.414) < .002) offset(i,-.018)
      }
    }
  }
  if (chunk === 'Campus/yuelu_academy') {
    // Two vertical stacks beyond the flattened ground floor.
    for (const i of [50714,51535,58857,59516,66783,23790]) {
      const k = 16*i
      if (i >= mesh.count || Math.abs(a[k+12]+155) > 1.6 || Math.abs(a[k+14]-131) > 1.5) continue
      tint.fromBufferAttribute(mesh.instanceColor, i)
      if (panes.has(tint.getHex()) || tint.getHex() === 0x496677 || tint.getHex() === 0x656660) offset(i,-.02)
    }
  }
}

// Both layers of the North Teaching apron share all four vertical edges.
// Recess just the dark backing under the kerb, leaving every tread in place.
function insetBacking(mesh: Mesh, tint: Color) {
  const {position: p, color} = mesh.geometry.attributes
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    if (x < 183 || x > 202 || y > -2.4 || y < -3.8 || z < 34 || z > 56) continue
    const u = .99956*x - .02955*z, v = .02955*x + .99956*z
    const du = Math.abs(u-182.194)<.006 ? 1 : Math.abs(u-200.094)<.006 ? -1 : 0
    const dv = Math.abs(v-40.695)<.006 ? 1 : Math.abs(v-60.495)<.006 ? -1 : 0
    if ((du || dv) && tint.fromBufferAttribute(color,i).getHex() === 0x89857e) {
      p.setXYZ(i, x + .012*(du*.99956 + dv*.02955), y, z + .012*(dv*.99956 - du*.02955))
    }
  }
}

// Only the visual scene with a separate collision file is eligible. Run once
// before the instance partition and before the shared shadow bounds are made.
export function separateFacadeLayers(root: Object3D) {
  if (!Object.hasOwn(linings, root.name)) return
  const street = root.name !== 'Campus/south_engineering'
  const tint = new Color()
  root.traverse(mesh => {
    if (!(mesh instanceof Mesh)) return
    if (mesh instanceof InstancedMesh) {
      if (mesh.name !== 'B_Profiles_quad' || !mesh.instanceColor) return
      separatePanels(mesh, root.name, tint)
      const a = mesh.instanceMatrix.array
      for (let i = 0; street && i < mesh.count; i++) {
        const k = i * 16
        const side = streetSide(a[k+12], a[k+13], a[k+14])
        // Extent normal to the street of the transformed unit XZ quad.
        if (!side || Math.abs(a[k]*nx + a[k+2]*nz) + Math.abs(a[k+8]*nx + a[k+10]*nz) > .006) continue
        tint.fromBufferAttribute(mesh.instanceColor, i)
        const distance = side * relief(mesh.name, tint.getHex())
        a[k+12] += nx * distance
        a[k+14] += nz * distance
      }
      mesh.instanceMatrix.needsUpdate = true
      mesh.boundingBox = mesh.boundingSphere = null
      return
    }
    if (!street || !/^B_(Pigment|Masonry|Windows_Glow|Metal)$/.test(mesh.name)) return
    const g = mesh.geometry, { position, color } = g.attributes
    if (!position || !color || !g.index) return
    if (root.name === 'Campus/core_plaza' && mesh.name === 'B_Pigment') insetBacking(mesh, tint)
    const side = new Int8Array(position.count)
    for (let i = 0; i < position.count; i++) {
      side[i] = streetSide(position.getX(i), position.getY(i), position.getZ(i))
    }
    // Only move vertices belonging to a fully collapsed triangle. Do not
    // displace a passing beam just because one end touches the same plane.
    const selected = new Set<number>(), ids = g.index.array
    for (let i = 0; i < ids.length; i += 3) {
      const a = ids[i], b = ids[i+1], c = ids[i+2]
      if (side[a] && side[a] === side[b] && side[a] === side[c]) selected.add(a).add(b).add(c)
    }
    for (const i of selected) {
      const d = side[i] * relief(mesh.name, tint.fromBufferAttribute(color, i).getHex())
      position.setXYZ(i, position.getX(i) + nx*d, position.getY(i), position.getZ(i) + nz*d)
    }
    position.needsUpdate = true
    g.boundingBox = g.boundingSphere = null
  })
}
