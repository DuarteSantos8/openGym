import { useEffect, useRef } from 'react'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.js'

/* The main button of a sheet with something to type in. While a text field of the sheet has the
   focus it sticks to the sheet's foot (index.css, .kb-foot), and the sheet stands on the keyboard
   (.kb-lift), so Save is there without closing the keyboard first.

   The press must not take the focus off the field: that would unstick the button between finger
   down and finger up, and the tap would land on whatever is there then.

   `err`: why the last press did not work. It stands on the button and not after the field: the
   keyboard is still up then, and there it would be behind this very foot. */
export default function SaveFoot({ err, children }) {
  const ref = useRef(null)
  const sync = useSheetKeyboard(ref, true, { reveal: true })
  useEffect(() => {
    const sheet = ref.current?.closest?.('.sheet')
    if (!sheet) return
    sheet.addEventListener('focusin', sync)
    return () => sheet.removeEventListener('focusin', sync)
  }, [sync])
  // The foot got taller: keep the field above it.
  useEffect(() => { if (err) sync() }, [err, sync])
  return <div ref={ref} className="kb-foot kb-lift" onMouseDown={e => e.preventDefault()}>
    {err && <div className="small kb-err" role="alert">{err}</div>}
    {children}
  </div>
}
