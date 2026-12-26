import { CanvasTexture, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, Sprite, SpriteMaterial, SRGBColorSpace } from 'three'
import { ink } from './Effects'

let sharedLabelPlane: PlaneGeometry | undefined

function labelGeometry(): PlaneGeometry {
  if (!sharedLabelPlane) {
    sharedLabelPlane = new PlaneGeometry(1, .28)
    sharedLabelPlane.userData.shared = true
  }
  return sharedLabelPlane
}

/** Dispose a world label's CanvasTexture and material immediately without
 * touching the shared PlaneGeometry. Safe to call repeatedly. */
export function disposeWorldLabel(label: Object3D | undefined): void {
  if (!label) return
  label.removeFromParent()
  if (label instanceof Mesh || label instanceof Sprite) {
    const materials = Array.isArray(label.material) ? label.material : [label.material]
    for (const mat of materials) {
      if (!mat) continue
      if ((mat instanceof MeshBasicMaterial || mat instanceof SpriteMaterial) && mat.map) {
        mat.map.dispose()
        mat.map = null
      }
      if (!mat.userData?.shared) mat.dispose()
    }
    if (label.geometry && !label.geometry.userData?.shared) label.geometry.dispose()
  }
}

/** Camera-facing ink on a transparent plane. Keep dimensions and text
 * available to the headless simulation even without a canvas implementation. */
export function worldLabel(text: string, kind: 'damage' | 'combo' | 'bot' | 'sos') {
  const big = kind === 'damage' || kind === 'combo'
  const material = ink(0xffffff)
  material.depthTest = !big && kind !== 'sos'
  const mesh = new Mesh(labelGeometry(), material)
  mesh.name = 'label-' + kind
  mesh.userData.text = text
  mesh.renderOrder = kind === 'sos' ? 22 : 18
  if (typeof document === 'undefined') {
    mesh.visible = false
    return mesh
  }
  const canvas = document.createElement('canvas')
  if (typeof canvas?.getContext !== 'function') {
    mesh.visible = false
    return mesh
  }
  canvas.width = 512
  canvas.height = 144
  const pen = canvas.getContext('2d')
  if (!pen) return mesh
  if (!big) {
    pen.fillStyle = kind === 'sos' ? '#d32c4b' : '#19384bdd'
    pen.beginPath()
    if (typeof pen.roundRect === 'function') pen.roundRect(6, 9, 500, 111, 49)
    else pen.rect(6, 9, 500, 111)
    pen.fill()
    pen.beginPath()
    pen.moveTo(230, 113)
    pen.lineTo(256, 144)
    pen.lineTo(282, 113)
    pen.fill()
  }
  pen.font = big ? 'italic 1000 104px system-ui' : 'bold 52px system-ui'
  pen.textAlign = 'center'
  pen.textBaseline = 'middle'
  pen.lineJoin = 'round'
  if (big) {
    pen.strokeStyle = '#522133'
    pen.lineWidth = 15
    pen.strokeText(text, 256, 81, 460)
    pen.strokeStyle = '#ef722d'
    pen.lineWidth = 6
    pen.strokeText(text, 256, 75, 460)
  }
  pen.fillStyle = kind === 'combo' ? '#ffdf55' : '#fffce3'
  pen.fillText(text, 256, big ? 75 : 66, 460)
  material.map = new CanvasTexture(canvas)
  material.map.colorSpace = SRGBColorSpace
  return mesh
}
