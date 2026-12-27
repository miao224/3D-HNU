import { Scene } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { RoundProps } from './RoundProps'
import { defaultProps } from './PropModels'

describe('removable round prop solids', () => {
  it('registers tight oriented boxes in a namespace and removes every handle', () => {
    const scene = new Scene()
    const add = vi.fn(), remove = vi.fn()
    const physics = { addStaticBoxes: add, removeStatic: remove }
    const props = new RoundProps(scene, () => true, physics as never)
    const layout = {
      seed: 77,
      decorations: [
        { item: defaultProps[0], position: [2, 0, 3], yaw: .42, zone: 'outdoor', radius: .7, indoor: false },
        { item: defaultProps[1], position: [4, 1.5, 6], yaw: 1.2, zone: 'south_gym', radius: .45, indoor: true },
      ],
    }
    props.show(layout as never)
    expect(add).toHaveBeenCalledTimes(2)
    const boxes = add.mock.calls[0][0]
    expect(boxes).toHaveLength(1)
    expect(boxes[0].id).toMatch(/^props\/round\/77\//)
    expect(boxes[0].rotationY).toBe(.42)
    props.update()
    expect(add).toHaveBeenCalledTimes(2)
    props.clear()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(remove.mock.calls.flat()).toEqual(expect.arrayContaining(boxes.concat(add.mock.calls[1][0]).map((box: { id: string }) => box.id)))
    props.dispose()
    expect(scene.children).toHaveLength(0)
  })
})
