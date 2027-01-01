// One category of an exercise's settings (sheets.jsx ExConfig): a card whose head says what is set
// inside, and opens on a tap. Closed, its content stays in the page but hidden, so a value typed
// there and a menu's open state survive folding it away.
import { useId } from 'react'
import { t } from '../lib/i18n.js'
import { nameIn } from '../lib/a11y-name.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'

// `onReset` is given once something in here differs from what the sheet opened with.
// `custom`: something in here is the slot's own, said in the accent and with a dot, not by colour alone.
export default function ConfigGroup({ icon, title, summary, custom = false, open, onToggle, onReset, children }) {
  const id = useId()
  return <section className={'cfg-group' + (open ? ' open' : '')}>
    <button type="button" className="cfg-group-h" aria-expanded={open} aria-controls={id} onClick={onToggle}>
      <span className="cfg-group-i"><Icon name={icon} /></span>
      <span className="cfg-group-m">
        <span className="cfg-group-t">{title}</span>
        <span className={'cfg-group-s' + (custom ? ' own' : '')}>{summary}</span>
      </span>
      {custom && <span className="cfg-group-dot" role="img" aria-label={t('Changed')} />}
      <Icon name="chevronDown" className="cfg-group-c" />
    </button>
    <div id={id} className="cfg-group-b" hidden={!open}>
      {children}
      {onReset && <Button size="sm" variant="ghost" className="cfg-reset" aria-label={nameIn(title, t('Reset'))} onClick={onReset}>{t('Reset')}</Button>}
    </div>
  </section>
}
