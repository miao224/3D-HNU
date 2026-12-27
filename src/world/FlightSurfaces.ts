import { BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, Vector3, type Object3D } from 'three'
import type { IEventBus } from '../types/events'
import type { Vec3 } from '../types/world'

const CELL = 6
const MARGIN = 2
const ID = 'campus/flight/roof'
const key = (x: number, z: number) => x * 65536 + z

/** The ground export sections historic and district walls at torso height.
 * Keep elevated roof and canopy faces from the original world-space batches
 * in a spatial index, registering only the nearby tile with Rapier. */
export class FlightSurfaces {
  private readonly cells = new Map<number, { mesh: Mesh; faces: Uint32Array }[]>()
  private readonly material = new MeshBasicMaterial()
  private active?: Mesh
  private tile?: number
  private level = 0
  constructor(private readonly bus: IEventBus) {}

  add(root: Object3D, replaced?: Set<Mesh>) {
    root.updateWorldMatrix(true, true)
    const a = new Vector3(), b = new Vector3(), c = new Vector3()
    root.traverse(mesh => {
      if (!(mesh instanceof Mesh) || replaced?.has(mesh) || 'isInstancedMesh' in mesh || !/^(B_|S_Stadium)/.test(mesh.name)) return
      const p = mesh.geometry.attributes.position, indices = mesh.geometry.index?.array
      if (!indices) return
      const groups = new Map<number, number[]>()
      for (let i = 0; i < indices.length; i += 3) {
        a.fromBufferAttribute(p, indices[i]).applyMatrix4(mesh.matrixWorld)
        b.fromBufferAttribute(p, indices[i+1]).applyMatrix4(mesh.matrixWorld)
        c.fromBufferAttribute(p, indices[i+2]).applyMatrix4(mesh.matrixWorld)
        const area = (b.z-a.z)*(c.x-a.x)-(b.x-a.x)*(c.z-a.z)
        if (Math.abs(area) < .16) continue
        const x0 = Math.floor((Math.min(a.x,b.x,c.x)-MARGIN)/CELL)
        const z0 = Math.floor((Math.min(a.z,b.z,c.z)-MARGIN)/CELL)
        const x1 = Math.floor((Math.max(a.x,b.x,c.x)+MARGIN)/CELL)
        const z1 = Math.floor((Math.max(a.z,b.z,c.z)+MARGIN)/CELL)
        for (let x=x0;x<=x1;x++) for (let z=z0;z<=z1;z++) {
          const id = key(x,z)
          let faces = groups.get(id)
          if (!faces) groups.set(id, faces=[])
          faces.push(i)
        }
      }
      // Keep one 32-bit index per triangle/tile pair. The mesh already owns
      // its vertex data, including faces that span many adjacent tiles.
      for (const [id, faces] of groups) {
        let cell = this.cells.get(id)
        if (!cell) this.cells.set(id, cell=[])
        cell.push({ mesh, faces: new Uint32Array(faces) })
      }
    })
    this.clear()
    this.tile = undefined
  }

  follow([x,y,z]: Vec3, floor: number | null, interior: boolean) {
    const tile = !interior && floor!==null && y-floor>.4 ? key(Math.floor(x/CELL),Math.floor(z/CELL)) : undefined
    if (this.tile===tile && (tile===undefined || Math.abs(this.level-y)<2)) return
    this.clear()
    this.tile = tile
    this.level = y
    if (tile===undefined || floor===null) return
    const cell = this.cells.get(tile)
    if (!cell) return
    const positions: number[] = []
    const a = new Vector3(), b = new Vector3(), c = new Vector3()
    for (const { mesh, faces } of cell) {
      const p = mesh.geometry.attributes.position, indices = mesh.geometry.index!.array
      for (const i of faces) {
        a.fromBufferAttribute(p, indices[i]).applyMatrix4(mesh.matrixWorld)
        b.fromBufferAttribute(p, indices[i+1]).applyMatrix4(mesh.matrixWorld)
        c.fromBufferAttribute(p, indices[i+2]).applyMatrix4(mesh.matrixWorld)
        if (Math.max(a.y,b.y,c.y) < Math.max(floor+1.9,y-4) || Math.min(a.y,b.y,c.y) > y+6) continue
        positions.push(a.x,a.y,a.z,b.x,b.y,b.z,c.x,c.y,c.z)
      }
    }
    if (!positions.length) return
    const geometry = new BufferGeometry()
    geometry.setAttribute('position',new Float32BufferAttribute(positions,3))
    this.active = new Mesh(geometry,this.material)
    this.active.userData.tag = 'roof'
    this.bus.emit('world:collider-added',{id:ID,mesh:this.active})
  }

  private clear() {
    if (this.active) {
      this.bus.emit('world:collider-removed',ID)
      this.active.geometry.dispose()
      this.active = undefined
    }
  }

  dispose() {
    this.clear()
    this.cells.clear()
    this.material.dispose()
  }
}
