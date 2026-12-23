import { useEffect, useRef } from 'react'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.js'

/* The main button of a sheet with something to type in. While a text field of the sheet has the
   focus it sticks to the sheet's foot (index.css, .kb-foot), and the sheet stands on the keyboard
   (.kb-lift), so Save is there without closing the keyboard first.

   The press must not take the focus off the field: that would unstick the button between finger
   down and finger up, and the tap would land on whatever is there then. */
export default function SaveFoot({ children }) {
  const ref = useRef(null)
  const sync = useSheetKeyboard(ref, true, { reveal: true })
  useEffect(() => {
    const sheet = ref.current?.closest?.('.sheet')
    if (!sheet) return
    sheet.addEventListener('focusin', sync)
    return () => sheet.removeEventListener('focusin', sync)
  }, [sync])
  return <div ref={ref} className="kb-foot kb-lift" onMouseDown={e => e.preventDefault()}>{children}</div>
}
