// One closed row that holds the settings of the page it sits on ("Set up this exercise" on the
// exercise page, "Routine settings" in the routine editor): the content comes first, the options
// are one tap away. The line under the title says what is in there. What is inside is first drawn
// when it is opened and stays drawn after that, so a half-typed field survives closing the row.
import { useId, useRef } from 'react'
import Icon from './Icon.jsx'

export default function OptionsFold({ icon = 'slider', title, summary, open, onToggle, tour, className = '', children }) {
  const id = useId()
  const opened = useRef(false)
  if (open) opened.current = true
  return <div className={'optfold' + (open ? ' open' : '') + (className ? ' ' + className : '')} data-optfold>
    <div className="sect-b">
      <button type="button" className="lrow tap" aria-expanded={!!open} aria-controls={id} data-tour={tour} onClick={onToggle}>
        <span className="lrow-i" style={{ '--tint': 'var(--grey)' }}><Icon name={icon} /></span>
        <span className="lrow-m"><span className="lrow-t">{title}</span>{summary && <span className="lrow-s">{summary}</span>}</span>
        <Icon name="chevronDown" className="lrow-c optfold-c" />
      </button>
    </div>
    <div id={id} className="optfold-b" hidden={!open}>{opened.current && children}</div>
  </div>
}
