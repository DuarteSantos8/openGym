import { useUI } from '../store/useUI.js'

// A fast start can put the confirmation directly over a choice in the
// next sheet. Keep equipment changes readable inside that sheet instead.
export function openStartSheet(render, opts) {
  const { openSheet, retireStarterToast } = useUI.getState()
  const fit = retireStarterToast()
  return openSheet(fit ? close => <>
    <p className="small dim" style={{ overflowWrap: 'anywhere' }}>{fit}</p>
    {render(close)}
  </> : render, opts)
}
