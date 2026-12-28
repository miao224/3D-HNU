/** Compile solids from the final packed profiles, after quantization.
 * Keep these in the existing fixed chunk compounds. No runtime mesh scan. */
import assert from 'node:assert/strict'
import { Matrix4, Vector3 } from 'three'

const core = 'core_plaza'
const round = n => Math.round(n * 1e6) / 1e6

// Four clipped parterres and two lower beds along the screen wall. Preserve
// the recessed corners around the plinth, and the sloping street edge.
function square(add) {
  for (const side of [-1,1]) {
    function rect(x1,x2,z1,z2,top) {
      add(core,2902,[(x1+x2)/2,(top-.04)/2,side*(z1+z2)/2],[x2-x1,top+.04,z2-z1])
    }
    function strip(x,z,u,v,depth,top) {
      const yaw = Math.atan2(side*(z-v),u-x)
      add(core,2902,[(x+u)/2,(top-.04)/2,side*(z+v)/2],
        [Math.hypot(x-u,z-v),top+.04,depth],yaw)
    }
    const rim = .388672, turf = .439453
    rect(8.91,23.14,5.971,12.74,rim)
    rect(6.16,9,8.68,13.9,rim)
    strip(6.25,13.64,22.99,11.93,2.12,rim)
    rect(-14.66,-8.91,6.17,15.93,rim)
    rect(-9,-6.16,8.74,15.93,rim)
    strip(-14.53,16.47,-6.25,15.10,1.94,rim)
    rect(9.996,22.053,7.056,12,turf)
    rect(7.248,10,9.77,12.6,turf)
    strip(7.32,12.73,21.97,11.19,1.64,turf)
    rect(-13.572,-9.996,7.256,15.15,turf)
    rect(-10,-7.248,9.828,15.15,turf)
    strip(-13.47,15.61,-7.33,14.60,1.18,turf)
    rect(-23.78,-18.98,9.36,17.91,.363281)
    strip(-23.75,17.89,-19.01,17.49,.84,.363281)
    // Follow the curved hedge instead of fencing off the full path.
    const curve = [[-21.25,9.3],[-20.89,10.68],[-20.89,12.07],
      [-21.27,13.41],[-22.19,15.68],[-22.42,16.87],[-22.37,17.96]]
    for (let i=1;i<curve.length;i++) strip(...curve[i-1],...curve[i],.60,.572266)
  }
}

export function plantedFixtures(campus, fixtures, footing = () => {}) {
  const result = fixtures.slice()
  const m = new Matrix4(), p = new Vector3(), size = new Vector3()
  function add(chunk,source,position,dimensions,rotationY=0,tag='planter',shape='fixture') {
    result.push({
      id:'campus/'+chunk+'/'+shape+'/'+source+'/'+result.length,
      name:'Fixture '+source+' '+result.length, position:position.map(round),
      halfExtents:dimensions.map(v => round(v/2)), rotationY:round(rotationY), tag,
    })
  }
  // Extend only the base down to the lowest surveyed corner. Each side
  // skirt and the corresponding solid use the very same transform.
  function base(chunk,source,pos,dims,yaw,drop) {
    footing(chunk,pos,dims,yaw,drop)
    add(chunk,source,[pos[0],pos[1]-drop/2,pos[2]],[dims[0],dims[1]+drop,dims[2]],yaw)
  }
  square(add)

  // Source 4517 was exported with world AABBs. Match the original centres
  // to recover the yaw of the soil, long base and individual coping stones.
  const key = pos => pos.map(v => Math.round(v*100)).join('/')
  const old = new Map()
  fixtures.forEach((box,i) => {
    if (box.tag==='planter') old.set(key(box.position),i)
  })
  let aligned=0, pits=0, shrubs=0
  for (const [chunk,{scene}] of Object.entries(campus)) {
    const mesh = scene.getObjectByName('B_Profiles_box')
    for (let i=0; i<mesh.count; i++) {
      mesh.getMatrixAt(i,m)
      m.premultiply(mesh.matrixWorld)
      p.setFromMatrixPosition(m)
      size.setFromMatrixScale(m)
      if (p.y>5.2 || size.y<.07) continue
      const yaw = Math.atan2(m.elements[8],m.elements[10])
      const pos = p.toArray(), dims = size.toArray()
      const previous = old.get(key(pos))
      if (previous!==undefined && Math.abs(size.y/2-fixtures[previous].halfExtents[1])<.002) {
        const box = { ...fixtures[previous], halfExtents:dims.map(d => round(d/2)), rotationY:round(yaw) }
        if (Math.abs(p.x-67.52)<.01 && size.z>13.9) {
          footing(chunk,pos,dims,yaw,.09)
          box.position = [pos[0],pos[1]-.045,pos[2]]
          box.halfExtents[1] += .045
        }
        result[previous] = box
        aligned++
      }
      const matches = (x,y,z) => Math.abs(size.x-x)<.003 && Math.abs(size.y-y)<.003 && Math.abs(size.z-z)<.003
      if (chunk===core && p.z> -59 && p.z< -45 && p.x>28 && p.x<68) {
        // Library planter bases, caps and planted layer.
        if (matches(6.498,1.121,8.606)) base(chunk,1755,pos,dims,yaw,p.x<46 ? .09 : .56)
        if (matches(6.535,.113,8.659) || matches(6.315,.404,8.5)) {
          add(chunk,1755,pos,dims,yaw)
        }
        // Clip the two deep side walls at the portal plane, exactly where
        // InteriorClearance cuts the original geometry for the live room.
        if (matches(10.87,10.092,3.949)) {
          const length = 5.75
          const center = new Vector3((length-size.x)/2,0,0)
            .applyAxisAngle(new Vector3(0,1,0),yaw).add(p)
          add(chunk,'library',center.toArray(),[length,size.y,size.z],yaw,'wall')
        }
        // The three portico piers, book gates and ornamental plinths.
        if (matches(3.582,5.102,.518) || matches(1.41,1.061,.309) || matches(3.639,.223,.588)) {
          add(chunk,'library',pos,dims,yaw,'wall')
        }
        if (matches(1.678,.17,1.475)) {
          add(chunk,'library',[p.x,2.12,p.z],[size.x,.83,size.z],yaw,'wall')
          add(chunk,'library',[p.x,3.08,p.z],[.94,1.1,.94],0,'wall','cylinder')
        }
      }
      if (chunk==='peach_lake_east' && p.x>647 && p.x<658 && p.z> -64 && p.z<0 &&
          (matches(1.81,.256,1.79) || matches(1.52,.074,1.56))) {
        if (size.y>.2) base(chunk,5715,pos,dims,yaw,.24)
        else add(chunk,5715,pos,dims,yaw)
        pits++
      }
      if (chunk==='south_engineering' && p.z>393 && p.z<396 && matches(.871,.406,.566)) {
        base(chunk,2711,pos,dims,yaw,.28)
        add(chunk,2711,[p.x,-5.6,p.z],[.83,1.72,.58],yaw)
      }
      if (chunk===core && p.x>83 && p.x<135 && matches(1.529,.725,1.516)) {
        base(chunk,2933,pos,dims,yaw,p.y>0 ? 1.15 : .28)
      }
      if (chunk===core && p.x>83 && p.x<135 && matches(1.59,.131,1.576)) {
        add(chunk,2933,pos,dims,yaw)
        add(chunk,2933,[p.x,p.y+.76,p.z],[1.34,1.4,1.34],0,'planter','cylinder')
      }
    }
  }

  // Library: the twelve individual round shrubs sit above the lower bed.
  const pigment = campus[core].scene.getObjectByName('B_Pigment').geometry
  const { position, color } = pigment.attributes
  const crowns = new Map()
  for (let i=0; i<position.count; i++) {
    if (color.array[i*4]!==30 || color.array[i*4+1]!==12 || color.array[i*4+2]!==11) continue
    p.fromBufferAttribute(position,i)
    if (p.x<29 || p.x>67 || p.z< -54 || p.z> -46 || p.y>3.11 || p.y<.77) continue
    const x = (p.x-46)*.99815-(p.z+57.758)*.0608
    const z = (p.x-46)*.0608+(p.z+57.758)*.99815
    const id = Math.round((x-(x<0?-12.635:15.82))/2.656)+(x<0?0:10)+(z>8.42?4:0)
    const crown = crowns.get(id) ?? { min:p.clone(),max:p.clone() }
    crown.min.min(p)
    crown.max.max(p)
    crowns.set(id,crown)
  }
  for (const {min,max} of crowns.values()) {
    const h = max.y-1.54
    add(core,1755,[(min.x+max.x)/2,1.54+h/2,(min.z+max.z)/2],[2.49,h,2.49],0,'planter','cylinder')
    shrubs++
  }
  // Fulin's long raised hedge and the circular brick tree well at the clinic.
  base(core,2933,[88.096,-.053,167.258],[2.664,1.832,23.539],0,.6)
  add(core,2933,[88.096,1.25,167.258],[2.4,.8,23.03])
  add('yuelu_academy',2717,[-191.578,4.109,84.901],[1.61,.19,1.61],0,'planter','cylinder')
  assert.equal(pits,30)
  assert.equal(shrubs,12)
  console.log('Fitted planting fixtures:',{ aligned, added:result.length-fixtures.length })
  return result
}
