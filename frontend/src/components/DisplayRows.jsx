// Settings → Look & Home: Motion and Text size (lib/display-prefs.js). Applied here at once and
// kept in the profile too (lib/device-prefs-sync.js), so another device signed in gets them.
// Desktop layout (Beta, lib/desktop-layout.ts) sits under them: this device only, never synced.
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { savePrefs } from '../lib/device-prefs-sync.js'
import { t } from '../lib/i18n.js'
import { readDisplay, applyDisplay, followsSystemText, systemTextScale } from '../lib/display-prefs.js'
import { useUI } from '../store/useUI.js'
import Icon from './Icon.jsx'
import { Button, Row, Segmented, Switch } from './ui.jsx'
import { currentLayout, applyLayout, layoutState, LAYOUT_EVENT } from '../lib/desktop-layout.ts'

export const TEXT_ORDER = ['smallest', 'small', 'default', 'large', 'larger', 'largest']

export function textSizeOptions(win = globalThis) {
  const phone = followsSystemText(win)
  const labels = {
    smallest: t('Smallest'), small: t('Small'),
    default: phone ? t('Like the phone') : t('Default'),
    large: t('Large'), larger: t('Larger'), largest: t('Largest'),
  }
  const subs = {
    // The phone's own size, as the percentage the page uses for it now.
    default: phone ? t('Follows your phone’s text size, now {0}.', Math.round(systemTextScale(win) * 100) + ' %') : null,
    larger: t('For reading mid-set without your glasses.'),
    largest: t('Big enough to read from the bench.'),
  }
  return TEXT_ORDER.map(value => ({ value, label: labels[value], subtitle: subs[value] || null }))
}

/**
 * The text size picker: a tap applies at once and the sheet stays open, so the preview on top
 * (and the sheet, and the app behind it) already shows the size before you leave. Done closes.
 */
export function TextSizeSheet({ value, onChange, close }) {
  const [cur, setCur] = useState(value)
  const opts = textSizeOptions()
  const pick = v => { setCur(v); onChange(v) }
  return <>
    <h3>{t('Text size')}</h3>
    <div className="tsz-preview" aria-live="polite" data-text-preview>
      <div className="tsz-p-t">{t('Heavy squats, then pizza.')}</div>
      <div className="tsz-p-s">{t('Set {0} of {1}', 2, 4)} · 80 kg × 8</div>
      <div className="tsz-p-f">{t('This is how the app reads now.')}</div>
    </div>
    <div className="sect-b" role="radiogroup" aria-label={t('Text size')}>
      {opts.map(o => (
        <button key={o.value} role="radio" aria-checked={o.value === cur} className="lrow tap" onClick={() => pick(o.value)}>
          <span className="lrow-m"><span className="lrow-t">{o.label}</span>
            {o.subtitle && <span className="lrow-s">{o.subtitle}</span>}</span>
          {o.value === cur && <Icon name="check" className="lrow-k" />}
        </button>
      ))}
    </div>
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
    <div style={{ height: 8 }} />
  </>
}

export default function DisplayRows() {
  const [d, setD] = useState(readDisplay)
  const set = patch => {
    const next = applyDisplay({ ...d, ...patch }, { save: true })
    setD(next)
    savePrefs(useStore.getState().update)
  }
  const cur = textSizeOptions().find(o => o.value === d.text)
  const openText = () => useUI.getState().openSheet(close => <TextSizeSheet value={d.text} onChange={v => set({ text: v })} close={close} />)
  return <>
    <Row icon="sparkles" iconTint="var(--teal)" title={t('Motion')} subtitle={t('Less: no sliding, bouncing or snow. Things just appear.')}>
      <Segmented className="seg-inline"
        options={[{ value: 'system', label: t('Like the phone') }, { value: 'less', label: t('Less') }]}
        value={d.motion} onChange={v => set({ motion: v })} />
    </Row>
    <Row icon="note" iconTint="var(--blue)" title={t('Text size')} value={cur?.label} accessory="chevron" onClick={openText} />
    <DesktopLayoutRow />
  </>
}

/**
 * Settings → Look & Home → Desktop layout (Beta). Off by default. Its line under the title says
 * what the switch does here and now: a phone screen, or a window too small for the sidebar, keeps
 * the usual layout even with it on, and the line follows a folding phone opening or a window
 * being resized.
 */
export function DesktopLayoutRow() {
  const [layout, setLayout] = useState(() => currentLayout())
  const [, redraw] = useState(0)
  useEffect(() => {
    const again = () => redraw(n => n + 1)
    const changed = () => { setLayout(currentLayout()); again() }
    window.addEventListener(LAYOUT_EVENT, changed)
    window.addEventListener('resize', again)
    return () => { window.removeEventListener(LAYOUT_EVENT, changed); window.removeEventListener('resize', again) }
  }, [])
  const state = layoutState(layout)
  const subtitle = state === 'off' ? t('Sidebar and side-by-side pages on wide screens. Only for desktop, folding phones and tablets: a phone screen keeps its usual layout.')
    : state === 'phone' ? t('Not in use on a phone screen. A folding phone switches when you open it.')
      : state === 'small' ? t('Not in use here: this window is too narrow.')
        : t('In use on this screen.')
  const set = on => setLayout(applyLayout(on ? 'desktop' : 'phone', { save: true }))
  return (
    <Row icon="layout" iconTint="var(--indigo)" subtitle={subtitle} className="lrow-layout"
      title={t('Desktop layout')} badge={<span className="tag acc beta-tag">{t('Beta')}</span>}>
      <Switch aria-label={t('Desktop layout')} checked={layout === 'desktop'} onChange={set} />
    </Row>
  )
}
