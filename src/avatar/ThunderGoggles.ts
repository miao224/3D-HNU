import { Shape, ShapeGeometry, SphereGeometry } from 'three'
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Model } from '../core/Model'

/** One continuous ski goggle with a mirrored pair of lightning flashes. */
export function thunderGoggles(model: Model, scale: number, y: number, z: number, facing: 1 | -1) {
  const oval = (w: number, h: number, d: number, color: number, offset: number) => {
    model.add(new SphereGeometry(1,32,18).scale(w*scale,h*scale,d*scale),color,[0,y,z+offset*facing*scale])
  }
  oval(.335,.169,.118,0x1d4ed8,0)
  oval(.324,.152,.116,0x101827,.021)
  for (const side of [-1,1]) {
    const shape = new Shape()
    const height = side === facing ? .86 : 1
    const points = [[.036,-.05],[.137,.097],[.227,.097],[.155,.018],[.229,.018],[.067,-.112],[.117,-.034]]
    points.forEach(([x,v],i) => {
      if (i) shape.lineTo(side*x*scale,height*v*scale)
      else shape.moveTo(side*x*scale,height*v*scale)
    })
    shape.closePath()
    // Subdivide before projecting so the inside of each flash follows the lens.
    const outline = new ShapeGeometry(shape)
    const flash = new TessellateModifier(.04*scale,8).modify(outline)
    outline.dispose()
    const position = flash.getAttribute('position')
    for (let i=0;i<position.count;i++) {
      const x = position.getX(i)/scale, v = position.getY(i)/scale
      const depth = .117*Math.sqrt(Math.max(.03,1-(x/.324)**2-(v/.152)**2))
      position.setZ(i, (.029+depth)*scale)
    }
    if (facing < 0) flash.rotateY(Math.PI)
    flash.computeVertexNormals()
    model.add(mergeVertices(flash),0xf8fafc,[0,y,z])
    flash.dispose()
  }
}
