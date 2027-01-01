import { Color, type Group } from 'three'
import { Model } from '../core/Model'

// The existing kiosk is an opaque shell, including the door. Work in the
// four measured frontage frames without cutting a new entrance or glazing
// through the solid building. All trim shares one opaque draw.
export function addKioskTrim(root: Group) {
  const model = new Model()
  const aluminium = 0xc5ced0, gasket = 0x243d4c, navy = 0x193449, sill = 0x849799
  const glass = 0x477b95
  for (let side = 0; side < 4; side++) {
    const yaw = side * Math.PI / 2, a = Math.sin(yaw), b = Math.cos(yaw)
    const length = side % 2 ? 6.473 : 7.92
    const face = side % 2 ? 3.96 : 3.236
    const pitch = side % 2 ? 1.239 : 1.522
    function bar(color: number, x: number, y: number, z: number, w: number, h: number, d: number) {
      model.box(color, [b*x+a*(face+z), y, b*(face+z)-a*x], [w,h,d], [0,yaw,0])
    }

    // Drip edge, recessed reveal and a slim fascia fillet under the roof.
    bar(gasket, 0, 3.12, .427, length+.839, .044, .076)
    bar(aluminium, 0, 3.16, .449, length+.895, .042, .073)
    bar(0x658695, 0, 2.617, .414, length+.79, .041, .039)
    bar(navy, 0, 2.527, .361, length+.752, .051, .163)
    for (const sign of [-1,1]) {
      bar(sill, sign*(length/2-.049), 1.272, .012, .095, 2.47, .056)
      bar(aluminium, sign*(length/2-.052), 1.279, .044, .045, 2.452, .031)
    }
    for (let bay = -2; bay <= 2; bay++) {
      const x = bay*pitch, door = side === 0 && bay === 0
      const bottom = door ? .048 : .995, height = 2.347-bottom
      const w = pitch-.052
      // Reuse the dark blue, retaining the original high transom bar.
      bar(glass, x, bottom+height/2, .153, w-.025, height-.016, .023)
      for (const sign of [-1,1]) {
        bar(gasket, x+sign*(w/2-.022), bottom+height/2, .169, .048, height, .041)
        bar(aluminium, x+sign*(w/2-.009), bottom+height/2, .193, .03, height, .042)
      }
      bar(sill,x,2.348,.144,w+.012,.058,.177)
      bar(navy,x,2.312,.17,w-.064,.027,.054)
      if (door) {
        bar(navy,x,.164,.177,w,.222,.064)
        bar(sill,x,.24,.214,w-.059,.052,.021)
        for (const h of [.899,1.253]) bar(gasket,.551,h,.209,.068,.063,.128)
        bar(aluminium,.551,1.076,.276,.038,.419,.041)
        continue
      }
      // Recessed blinds behind the top light and projecting rain hood.
      for (let l=0; l<4;l++) bar(0x718d97,x,2.23-.074*l,.191,w-.17,.03,.044)
      bar(navy,x,2.408,.278,w,.062,.401)
      bar(aluminium,x,2.427,.472,w+.015,.078,.036)
      for (const s of [-1,1]) bar(sill,x+s*(w/2-.079),2.334,.297,.059,.084,.277)
      bar(gasket,x,.923,.085,w+.04,.071,.184)
      bar(aluminium,x,.982,.106,w+.045,.076,.273)
      // Local panel joints and a deeper splash course. Stop at the jambs.
      bar(0xa4aba8,x,.426,.015,pitch-.016,.423,.049)
      bar(0xc8c9bf,x,.757,.014,pitch-.016,.209,.046)
      bar(0x606f76,x,.103,.019,pitch-.007,.193,.085)
      bar(sill,x,.205,.038,pitch-.004,.032,.084)
    }
  }
  // The platform has a different yaw from the walls. Its exposed front
  // is shallow at the left end, so keep the edge within the upper 45 mm.
  model.box(0x596569, [0,-.032,5.346], [10.12,.025,.059], [0,.0061,0])
  model.box(0xa3a49b,[0,-.009,5.347],[10.12,.016,.071],[0,.0061,0])
  const batch = model.build('D_KioskTrim')
  const { position, color } = batch.geometry.attributes
  const tint = new Color(glass)
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i)
    if (Math.abs(color.getX(i)-tint.r) < .0001 && Math.abs(color.getZ(i)-tint.b) < .0001) {
      // Stylised sky falloff, no reflective second scene or alpha overdraw.
      const k = .32 + Math.max(0,y-1)*.85
      color.setXYZ(i, tint.r*k, tint.g*k, tint.b*k)
    }
  }
  batch.castShadow = false
  batch.rotation.y = -.012
  batch.position.set(306.748, -4.051, -8.0664)
  root.add(batch)
}
