import {
  BoxGeometry, CylinderGeometry, Group, IcosahedronGeometry, Mesh, MeshStandardMaterial,
} from 'three'
import type { CampusChunkManifest, Vec3 } from '../types/world'

export const FALLBACK_MANIFEST: CampusChunkManifest = {
  version: 1,
  origin: [0, 0, 0],
  chunks: [{
    id: 'fallback_plaza', name: '校园广场', url: 'chunk_dongfanghong.glb',
    center: [0, 0, 0], radius: 30, priority: 1,
  }],
  landmarks: [{
    id: 'dongfanghong_square', name: '东方红广场', subtitle: '校园离线广场',
    position: [0, .024, 5], lookAt: [0, 3, -6], chunkId: 'fallback_plaza',
  }],
  destructibles: [
    { id: 'square_kiosk', name: '广场纪念岗亭', landmarkId: 'dongfanghong_square',
      position: [-9, 1.5, 2], size: [3.2, 3, 2.8], maxHp: 90, shardCount: 20, colorHex: '#C55742' },
    { id: 'campus_board', name: '湖大文化宣传墙', landmarkId: 'dongfanghong_square',
      position: [9, 1.25, 0], size: [1, 2.5, 5], maxHp: 105, shardCount: 22, colorHex: '#CA905F' },
  ],
  propCatalog: [
    { id: 'bike', name: '校园单车', fallbackShape: 'bike', scale: 1, colliderSize: [1.87, 1.16, .63] },
    { id: 'bench', name: '后湖长椅', fallbackShape: 'bench', scale: 1, colliderSize: [1.92, .94, .62] },
    { id: 'stall', name: '长沙米粉摊', fallbackShape: 'stall', scale: 1, colliderSize: [2.2, 2.52, 1.4] },
    { id: 'planter', name: '兰芷路花箱', fallbackShape: 'planter', scale: 1, colliderSize: [1.28, 1.84, 1.31] },
    { id: 'trashbin', name: '分类垃圾桶', fallbackShape: 'trashbin', scale: 1, colliderSize: [.63, 1.06, .54] },
    { id: 'cone', name: '校园路锥', fallbackShape: 'cone', scale: 1, colliderSize: [.44, .74, .44] },
  ],
}

/** Local landing pad used only when the corresponding network load fails. */
export function fallbackPlaza(position: Vec3, lookAt: Vec3, full: boolean): Group {
  const plaza = new Group()
  const [x, y, z] = position
  plaza.position.set(x, y - .024, z)
  plaza.rotation.y = Math.atan2(x - lookAt[0], z - lookAt[2])
  const colors = new Map<number, MeshStandardMaterial>()
  function paint(color: number) {
    if (!colors.has(color)) colors.set(color, new MeshStandardMaterial({ color, roughness: .83 }))
    return colors.get(color)!
  }
  function add(mesh: Mesh, name: string, p: Vec3) {
    mesh.name = name
    mesh.position.set(...p)
    plaza.add(mesh)
    return mesh
  }
  const unit = new BoxGeometry()
  function block(name: string, p: Vec3, dimensions: Vec3, color: number) {
    const mesh = add(new Mesh(unit, paint(color)), name, p)
    mesh.scale.set(...dimensions)
    return mesh
  }

  const width = full ? 48 : 18
  block('S_FallbackPaving', [0, -.18, 0], [width, .36, width], 0xdecfba)
  if (!full) return plaza
  block('S_StoneWalk', [0, .006, -2], [7, .012, 43], 0xeae2d6)
  const jade = 0x315756
  const red = 0xb84232
  const gold = 0xf7c56e
  const pillar = new CylinderGeometry(.27, .32, 5.8, 12)
  const lantern = new CylinderGeometry(.23, .23, .54, 8)
  const crown = new IcosahedronGeometry(1, 1)
  for (const side of [-1, 1]) {
    for (const offset of [3.1, 6.4]) {
      const dx = side * offset
      add(new Mesh(pillar, paint(red)), 'B_Pillar', [dx, 2.9, -11])
      block('B_Foot', [dx, .35, -11], [.95, .7, .95], 0x969999)
      block('D_Capital', [dx, 5.35, -11], [1.25, .32, .95], gold)
      add(new Mesh(lantern, paint(0xff5a39)), 'D_Lantern', [dx * .8, 4.48, -11])
    }
    for (const dz of [-16, -8, 0, 8, 16]) {
      const dx = side * 16
      block('B_Planter', [dx, .35, dz], [3.8, .7, 3.8], 0xb6a899)
      block('B_Trunk', [dx, 2.3, dz], [.45, 4.6, .45], 0x745444)
      for (const i of [-1, 0, 1]) {
        const tree = add(new Mesh(crown, paint(i === 0 ? 0x98c657 : 0x579d66)), 'F_Crown',
          [dx + i * 1.35, i === 0 ? 6.4 : 5.1, dz + i * .42])
        tree.scale.set(2.6, 2.35, 2.7)
      }
    }
  }
  block('B_Lintel', [0, 5.65, -11], [14.8, .96, .84], red)
  block('D_Plaque', [0, 5.8, -10.5], [3.6, 1.25, .2], gold)
  block('D_Inset', [0, 5.8, -10.36], [3.4, 1.05, .1], jade)
  for (const [level, width] of [[6.34, 16], [7.56, 8.2]]) {
    block('B_Eaves', [0, level, -11], [width, .23, 2.75], jade)
    block('B_Ridge', [0, level + .58, -11], [width * .75, .26, 1.32], jade)
    for (const side of [-1, 1]) {
      block('D_Tile', [0, level + .29, -11 + side * .63], [width - .9, .22, 1.6], 0x436765)
        .rotation.x = side * .36
      block('D_Corner', [side * (width / 2 - .45), level + .22, -11], [1.85, .25, 2.6], jade)
        .rotation.z = side * .34
    }
  }
  return plaza
}
