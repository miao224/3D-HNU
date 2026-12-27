import { Object3D, Vector3 } from 'three'

/** Bind once in the unparented avatar's rest pose. Weapon assets use metres
 * and face -Z even when a VRM was rotated and scaled during import. */
export function bindRightHandSocket(root: Object3D, hand: Object3D): Object3D {
  const socket = new Object3D()
  socket.name = 'rightHandSocket'
  hand.getWorldQuaternion(socket.quaternion).invert()
  const scale = hand.getWorldScale(new Vector3())
  if (scale.x && scale.y && scale.z) socket.scale.divide(scale)
  hand.add(socket)
  root.userData.rightHandSocket = socket
  return socket
}

/** Detach gameplay-owned models before either avatar disposer walks the rig. */
export function releaseRightHandSocket(root: Object3D): void {
  const socket = root.userData.rightHandSocket as Object3D | undefined
  socket?.clear().removeFromParent()
  delete root.userData.rightHandSocket
}
