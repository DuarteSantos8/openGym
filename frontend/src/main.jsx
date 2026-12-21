import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Shell from './first-rep/shell.jsx'
import './assistants.css'
import './index.css'
import './adaptive.css'
import { hideBoot } from './lib/boot.js'
import { guardFocusZoom } from './lib/viewport-zoom.js'
import { applyDisplay } from './lib/display-prefs.js'

// App.jsx restores per-route scroll itself; the browser's own attempt races it.
// A script that dies before the app draws would otherwise leave the boot logo lifting forever.
window.addEventListener('error', hideBoot, { once: true })

if ('scrollRestoration' in history) history.scrollRestoration = 'manual'

// The web build lets people pinch to zoom; on iOS a focused small field must not zoom the page.
guardFocusZoom()

// Settings → Look & Home → Motion and Text size, before anything draws.
applyDisplay()

// The shell paints the first-rep screen for a first-run visitor and loads the app behind it
// (first-rep/shell.jsx). For anyone else it is the app, exactly as before. What used to start
// here with the store now starts when the app's chunk arrives (startup.js).
createRoot(document.getElementById('root')).render(<StrictMode><Shell /></StrictMode>)

// Not in the mobile build: the native shell already serves everything from disk.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {})
}
