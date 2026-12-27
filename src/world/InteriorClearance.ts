import { Vector4 } from 'three'
import type { MeshStandardMaterial } from 'three'
import type { Building } from './InteriorPlan'
import { INTERIOR_MAX_ACTIVE } from './InteriorStreamer'

/**
 * A chunk batch can contain many facades, window instances and old floors.
 * Reserve only the space behind the finish of each resident room. This keeps
 * the original courtyard, roof and distant facade intact when a room evicts.
 * The same oriented dimensions are used by scripts/blender/fit-rooms.mjs.
 */
export class InteriorClearance {
  private readonly centers = Array.from({ length: INTERIOR_MAX_ACTIVE }, () => new Vector4())
  private readonly sizes = this.centers.map(() => new Vector4())
  private readonly portals = this.centers.map(() => new Vector4())
  private readonly count = { value: 0 }

  update(buildings: Building[], active: (id: string) => boolean) {
    let n = 0
    for (const b of buildings) {
      if (!b.portal || !active(b.id)) continue
      const { position, cutoutBounds, normal } = b.portal
      const axis = Math.abs(normal[0]) > Math.abs(normal[2]) ? 0 : 2
      const edge = normal[axis] > 0 ? cutoutBounds.max[axis] : cutoutBounds.min[axis]
      const outward = (Math.abs(edge - position[axis]) - b.doorWidth / 2 * Math.abs(normal[2 - axis])) / Math.abs(normal[axis])
      this.centers[n].set(...b.center, Math.sin(b.entranceYaw))
      this.sizes[n].set(b.width / 2 - .09, b.floors * b.floorHeight - .09, b.depth / 2 - .09, Math.cos(b.entranceYaw))
      this.portals[n].set(b.offset, b.doorWidth / 2, b.depth / 2 + outward, b.portal.height)
      if (++n === INTERIOR_MAX_ACTIVE) break
    }
    this.count.value = n
  }

  apply(material: MeshStandardMaterial) {
    material.onBeforeCompile = program => {
      program.uniforms.roomCount = this.count
      program.uniforms.roomCenter = { value: this.centers }
      program.uniforms.roomSize = { value: this.sizes }
      program.uniforms.roomPortal = { value: this.portals }
      program.vertexShader = 'varying vec3 vCampusPoint;\n' + program.vertexShader.replace(
        '#include <project_vertex>', `#include <project_vertex>
        vec4 campusPoint = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          campusPoint = instanceMatrix * campusPoint;
        #endif
        vCampusPoint = (modelMatrix * campusPoint).xyz;`)
      program.fragmentShader = `varying vec3 vCampusPoint;
        uniform int roomCount;
        uniform vec4 roomCenter[${INTERIOR_MAX_ACTIVE}], roomSize[${INTERIOR_MAX_ACTIVE}], roomPortal[${INTERIOR_MAX_ACTIVE}];
        ` + program.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        for (int i = 0; i < roomCount; ++i) {
          vec4 center = roomCenter[i], size = roomSize[i], portal = roomPortal[i];
          vec3 p = vCampusPoint - center.xyz;
          if (p.y <= -.105 || p.y >= size.y) continue;
          float x = p.x * size.w - p.z * center.w;
          float z = p.x * center.w + p.z * size.w;
          if (abs(x) < size.x && abs(z) < size.z) discard;
          float jamb = abs(x - portal.x);
          if (z >= size.z && z < portal.z && jamb < portal.y && p.y > .02 && p.y < portal.w) discard;
          // The vestibule's 68 cm lintel sits behind projecting profile
          // instances on several facades. Reserve its face and sight line.
          if (z > size.z + .5 && z < size.z + 2.1 && jamb < portal.y + .98
            && p.y >= portal.w && p.y < portal.w + .68) discard;
        }`)
    }
  }
}
