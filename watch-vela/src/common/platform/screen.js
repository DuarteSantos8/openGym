// Screen keep-awake adapter over @system.brightness (gracefully guarded).
import brightness from '@system.brightness'

var currentKeepOn = false

export function setKeepScreenOn (keepOn) {
  var next = !!keepOn
  if (currentKeepOn === next) return
  currentKeepOn = next
  try {
    if (typeof brightness.setKeepScreenOn === 'function') {
      brightness.setKeepScreenOn({
        keepScreenOn: next,
        fail: function () { /* unsupported firmware */ }
      })
    }
  } catch (e) {
    // ignore if firmware does not support setKeepScreenOn
  }
}
