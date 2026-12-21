// What used to run in main.jsx once the app was rendered and needs the app's store. It runs when
// the app's chunk arrives instead, so that none of it is in what the first paint waits for (IV07).
import { useStore } from './store/useStore.js'
import { startMediaSync } from './lib/media-sync.js'
import { startNativeKeyboard } from './lib/native-keyboard.js'
import { registerDailyFormSource } from './lib/daily-form.js'

export function start() {
  // The photos and videos of custom exercises, in every build (the phone and the demo included):
  // uploads of what the server lacks, the local clean-up, and the plan's files kept offline.
  startMediaSync(useStore)
  // Android 15 does not resize the page for the soft keyboard; the app says how much it covers and
  // this keeps the focused field above it. Idle everywhere else.
  startNativeKeyboard()
  // The daily-form check-in feeds the automatic deload suggestion (lib/deload-cycle.js).
  registerDailyFormSource()
  // Not in the mobile build: the native shell already serves everything from disk.
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // The plan's exercise media, kept by the worker for a workout opened without a network (#281).
    // It only fetches ahead while the page runs as the installed app; a tab keeps what it has shown.
    import('./lib/media-prefetch.js').then(m => m.startMediaPrefetch(useStore)).catch(() => {})
  }
}
