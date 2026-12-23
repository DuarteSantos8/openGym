// Haptics adapter over @system.vibrator (gracefully guarded).
import vibrator from '@system.vibrator'

function safeVibrate (mode) {
  try {
    vibrator.vibrate({ mode: mode })
  } catch (e) {
    // ignore if unavailable
  }
}

export function vibrateTap () {
  safeVibrate('short')
}

export function vibrateNudge10s () {
  safeVibrate('short')
  setTimeout(function () { safeVibrate('short') }, 180)
}

export function vibrateRestOver () {
  safeVibrate('long')
  setTimeout(function () { safeVibrate('long') }, 450)
}
