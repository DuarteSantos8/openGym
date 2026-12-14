import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { routeVersion } from '../lib/nav.js'

// Preserve the public sheet entry points while keeping import parsers out of the first load.
// A slow chunk must not open the previous person's file after an account switch.
let latestRequest = 0
let loaded
const load = () => (loaded ||= import('./ImportSheets.jsx').catch(error => { loaded = null; throw error }))
async function openImport(method, args) {
  const request = ++latestRequest
  const owner = useStore.getState().user?.id
  const route = globalThis.location?.hash
  const visit = routeVersion()
  const sheetsAtStart = useUI.getState().sheets
  let navigated = false
  const cancel = () => { navigated = true }
  globalThis.addEventListener?.('hashchange', cancel)
  const current = () => request === latestRequest && !navigated
    && useStore.getState().user?.id === owner && globalThis.location?.hash === route
    && routeVersion() === visit
    && useUI.getState().sheets === sheetsAtStart
  try {
    const sheets = await load()
    if (current()) return await sheets[method](...args, current)
  } catch {
    if (current()) useUI.getState().toast(t('Could not load'))
  } finally {
    globalThis.removeEventListener?.('hashchange', cancel)
  }
}

export const importFromApp = (file, onDone) => openImport('importFromApp', [file, onDone])
export const importFromHevy = () => openImport('importFromHevy', [])
