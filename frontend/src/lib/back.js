import { useUI } from '../store/useUI.js'
import { t } from './i18n.js'

// How long a first back press stays armed as "press again to exit" (the toast shows 2.2s).
export const EXIT_WINDOW = 2000

// What a back press means, given what is on screen. Pure, so the table below is testable.
export function decideBack({ top, pathname, canGoBack, exitArmed }) {
  if (top) return top.locked ? 'ignore' : 'sheet'   // a locked sheet swallows back on purpose
  // A root tab must not replay older tabs or abandoned detail pages before it can exit.
  const atRoot = pathname === '/' || /^\/(home|plan|stats|library)\/?$/i.test(pathname)
  if (canGoBack && !atRoot) return 'history'
  return exitArmed ? 'exit' : 'arm-exit'
}

export function makeBackHandler({ getSheets, getLocation = () => ({}), closeSheet, toast, goBack, exit, now = Date.now }) {
  let armedAt = -Infinity, armedKey
  return (ev = {}) => {
    const sheets = getSheets()
    const { pathname, key } = getLocation()
    const action = decideBack({
      top: sheets[sheets.length - 1],
      pathname,
      canGoBack: !!ev.canGoBack,
      // A tab switch, even away and back, cancels the warning from the previous entry.
      exitArmed: key === armedKey && now() - armedAt < EXIT_WINDOW,
    })
    if (action !== 'arm-exit') armedAt = -Infinity
    if (action === 'sheet') closeSheet(sheets[sheets.length - 1].id)
    else if (action === 'history') goBack()
    else if (action === 'arm-exit') { armedAt = now(); armedKey = key; toast(t('Press back again to exit')) }
    else if (action === 'exit') exit()
    return action
  }
}

// A full-screen layer that is not a sheet (the circuit player, components/CircuitPlayer.jsx) takes a
// back press while it is up and no sheet sits on it: `fn` closes it and answers true.
let overlayBack = null
export function setOverlayBack(fn) { overlayBack = typeof fn === 'function' ? fn : null }
export function overlayTakesBack() {
  if (!overlayBack || useUI.getState().sheets.length) return false
  try { return overlayBack() === true } catch { return false }
}

// Registers the listener for the native shell. No-op in web builds, where the browser
// (or the PWA shell) walks history on its own and there is no plugin to talk to.
export async function initBackButton() {
  return () => {}
}
