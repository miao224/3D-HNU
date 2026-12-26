import type { PerspectiveCamera } from 'three'
import type { AvatarPoseState, CameraMode } from './avatar'
import type { IPhysicsWorld, MoveInput } from './physics'

export interface ControlFrame extends MoveInput {
  /** Positive pitch looks up. Jump is consumed on the first sample after a press. */
  pitch: number
  flyUp?: number
  interactHold?: boolean
  sosPressed?: boolean
  chatPressed?: boolean
  pointerLocked?: boolean
  aimingThrow?: boolean
}

/** Shared keyboard, pointer and touch input. Controls alone own the camera transform. */
export interface IControls {
  init(canvas: HTMLCanvasElement, camera: PerspectiveCamera, physics: IPhysicsWorld): void
  /** Release held inputs on deactivation, blur or loss of focus. */
  setEnabled(enabled: boolean): void
  setCameraMode(mode: CameraMode): void
  setLook(yaw: number, pitch: number): void
  setPointerLockEnabled?(locked: boolean): void
  isPointerLocked?(): boolean
  setChatTyping?(typing: boolean): void
  sample(dt: number): ControlFrame
  updateCamera(pose: AvatarPoseState, dt: number): void
  dispose(): void
}
