// The phone as a bubble level (lib/shake.js holds the sensor itself, so this file never touches
// the motion events directly: that is what keeps the shake-to-undo guard in ios-shake-undo.test.js).
//
// The reading is the angle between the screen and the floor: 0° lying flat, 90° standing up.
// Lay the phone on a bench and the number is the bench's incline.

import { askMotion, hasMotion, watchTilt } from './shake.js'

/** Ask for the motion sensor. Must be called from a tap on iOS, which is where the prompt lives. */
export const checkMotionPermission: () => Promise<boolean> = askMotion

/** Whether this device has a motion sensor the page can read at all. */
export const isLevelSupported: () => boolean = hasMotion

/** Calls `onAngle(deg)` for each reading until the returned function is called. */
export function watchLevel(onAngle: (deg: number) => void): () => void {
  return watchTilt(onAngle)
}
