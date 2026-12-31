import { Component } from 'react'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { markDiscarded } from '../lib/watch-sync.ts'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'

/**
 * Last line of defence: one bad render used to blank the whole app, with no way back —
 * a workout referencing an exercise the build doesn't know would white-screen and, since
 * the running workout is persisted, do it again on every reload.
 *
 * Sits inside #app so the tab bar stays usable; the shell keys this subtree on the route,
 * so switching tabs re-mounts it and clears the error by itself.
 */
export default class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(err) { console.error('openGym render error:', err) }

  render() {
    if (!this.state.failed) return this.props.children
    const active = useStore.getState().S.active
    return (
      <div className="narrow">
        <div className="empty" style={{ marginTop: '18vh' }}>
          <div className="ico"><Icon name="info" /></div>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{t('Something went wrong')}</div>
          {t('This screen could not be drawn. Your data is safe on this device.')}
        </div>
        <Button variant="primary" icon="reset" onClick={() => location.reload()}>{t('Reload openGym')}</Button>
        {active && <>
          <div style={{ height: 8 }} />
          <Button variant="danger" icon="trash" onClick={() => {
            // The watch hears it was discarded, not finished (#776).
            markDiscarded(useStore.getState().S.active?.id)
            useStore.getState().update(s => { s.active = null })
            location.reload()
          }}>{t('Discard the running workout')}</Button>
        </>}
      </div>
    )
  }
}

/** Sheet-scoped boundary so a failed lazy chunk shows a closeable error instead of blanking the app. */
export class SheetErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(err) { console.error('openGym sheet error:', err) }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="empty">
        <div className="ico"><Icon name="info" /></div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>{t('Something went wrong')}</div>
        <p className="small dim" style={{ margin: '0 0 12px' }}>{t('This screen could not be drawn. Your data is safe on this device.')}</p>
        <Button variant="primary" onClick={this.props.close}>{t('Close')}</Button>
      </div>
    )
  }
}
