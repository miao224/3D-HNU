/** Decode the shipped, quantized GLBs with the exact Three.js loaders used by the site. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Box3, DoubleSide, Raycaster, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

export const assets = new URL('../../public/assets/', import.meta.url)
export const CHUNK_IDS = ['core_plaza', 'yuelu_academy', 'peach_lake_east', 'south_engineering']
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)

// Node lacks an image decoder. GLTFLoader still reads embedded blob views and
// the browser smoke test covers the actual WebP decode and GPU upload.
globalThis.self = globalThis
globalThis.createImageBitmap = async blob => {
  assert(blob.size > 0)
  return { width: 1, height: 1 }
}

export async function decode(path) {
  const file = await readFile(new URL(path, assets))
  assert.equal(file.toString('ascii', 0, 4), 'glTF')
  assert.equal(file.readUInt32LE(4), 2)
  assert.equal(file.readUInt32LE(8), file.length)
  const json = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)))
  assert(json.extensionsRequired?.includes('EXT_meshopt_compression'))
  assert(json.buffers.every(b => !b.uri))
  for (const image of json.images ?? []) {
    assert(!image.uri && image.bufferView != null)
    const view = json.bufferViews[image.bufferView]
    assert(view.byteLength > 0 && (view.byteOffset ?? 0) + view.byteLength <= json.buffers[view.buffer].byteLength,
      path + ' invalid embedded image ' + image.name)
  }
  const { scene } = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.length), '')
  scene.updateMatrixWorld(true)
  const meshes = []
  let drawTriangles = 0
  scene.traverse(mesh => {
    if (!mesh.isMesh) return
    assert(mesh.geometry.index && mesh.geometry.attributes.position)
    assert(mesh.geometry.index.count % 3 === 0)
    const positions = mesh.geometry.attributes.position
    const indices = mesh.geometry.index.array
    for (const index of indices) assert(index < positions.count)
    if (mesh.material.map) assert(mesh.material.map.image)
    mesh.material.side = DoubleSide
    meshes.push(mesh)
    drawTriangles += indices.length / 3 * (mesh.isInstancedMesh ? mesh.count : 1)
  })
  assert(meshes.length)
  const triangles = json.meshes.reduce((sum, mesh) =>
    sum + mesh.primitives.reduce((n, prim) => n + json.accessors[prim.indices].count / 3, 0), 0)
  const bounds = new Box3().setFromObject(scene)
  assert([...bounds.min, ...bounds.max].every(Number.isFinite))
  const stats = { path, bytes: file.length, meshes: json.meshes.length, primitives: meshes.length,
    triangles, drawTriangles, images: json.images?.length ?? 0 }
  return { stats, scene, bounds, meshes }
}

export async function readCampus() {
  const result = {}
  for (const id of CHUNK_IDS) {
    result[id] = await decode('campus/chunk_' + id + '.glb')
  }
  return result
}

export async function readColliders() {
  const result = {}
  for (const id of CHUNK_IDS) {
    result[id] = await decode('campus/chunk_' + id + '_collider.glb')
  }
  return result
}

export function surfaces(campus) {
  return Object.values(campus).flatMap(c => c.meshes.filter(m => !m.isInstancedMesh && !m.name.startsWith('F_')))
}

const ray = new Raycaster()
const down = new Vector3(0, -1, 0)
export function probe(meshes, x, z, from = 80, distance = 150) {
  ray.set(new Vector3(x, from, z), down)
  ray.far = distance
  return ray.intersectObjects(meshes, false)
}

export const round = n => (Math.round(n * 1000) / 1000) + 0
export const xyz = v => v.toArray().map(round)
