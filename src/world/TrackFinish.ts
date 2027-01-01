import { BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshStandardMaterial, type Group, type Object3D } from 'three'

// The visible stadium has the lane paint but no running surface beneath
// it. S_Sports retains the original track, six courts and football field
// as eight disconnected indexed components. Read it before collider
// disposal and never reuse its buffers, edit physics or duplicate paint.
export function addTrackFinish(scene: Group, collision: Object3D) {
  const bed = collision.getObjectByName('S_Sports')
  const stadium = scene.getObjectByName('S_Stadium')
  if (!(bed instanceof Mesh) || !(stadium instanceof Mesh)
    || !(stadium.material instanceof MeshStandardMaterial) || !bed.geometry.index) return
  const { index, attributes: { position } } = bed.geometry
  const parent = Array.from({ length: position.count }, (_, i) => i)
  function root(i: number) {
    while (i !== parent[i]) i = parent[i]
    return i
  }
  for (let i = 0; i < index.count; i += 3) {
    const a = root(index.getX(i))
    parent[root(index.getX(i + 1))] = a
    parent[root(index.getX(i + 2))] = a
  }
  // Only the track reaches the west edge of the stadium. Reject a
  // changed export rather than colouring a new field or court by mistake.
  const west = parent.findIndex((_, i) => position.getX(i) < 114)
  if (west < 0) return
  const ring = root(west), xyz: number[] = [], colors: number[] = [], indices: number[] = []
  const remap = new Map<number, number>()
  const rubber = new Color(116 / 255, 19 / 255, 10 / 255)
  for (let i = 0; i < index.count; i++) {
    const id = index.getX(i)
    if (root(id) !== ring) continue
    if (!remap.has(id)) {
      remap.set(id, remap.size)
      // Leave the full painted strips (including their mitres) above
      // this finish. The underlying terrain is lower still.
      xyz.push(position.getX(id), position.getY(id) - .006, position.getZ(id))
      colors.push(rubber.r, rubber.g, rubber.b)
    }
    indices.push(remap.get(id)!)
  }
  if (remap.size !== 186 || indices.length !== 186 * 3) return
  const geometry = new BufferGeometry()
  geometry.setIndex(indices)
  geometry.setAttribute('position', new Float32BufferAttribute(xyz, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  const track = new Mesh(geometry, stadium.material)
  track.name = 'S_TrackFinish'
  track.matrix.copy(bed.matrix)
  track.matrixAutoUpdate = false
  scene.add(track)
}
