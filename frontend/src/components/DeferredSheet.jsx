import { Component, lazy, Suspense, useMemo, useState } from 'react'
import { t } from '../lib/i18n.js'
import { Button } from './ui.jsx'
import RouteLoading from './RouteLoading.jsx'

// Modals live outside the page's error boundary. A missing on-demand chunk must leave the
// workout and shell mounted, with a way to retry or close just this sheet.
class SheetBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <>
      <h3>{t('Could not load')}</h3>
      <p className="muted" role="alert">{t('Something went wrong. Try again.')}</p>
      <Button variant="primary" onClick={this.props.retry}>{t('Try again')}</Button>
      <div style={{ height: 8 }} />
      <Button variant="ghost" onClick={this.props.close}>{t('Close')}</Button>
    </>
  }
}

export default function DeferredSheet({ load, close, title, ...props }) {
  const [attempt, setAttempt] = useState(0)
  // Recreate a rejected lazy import only on Retry. Ordinary parent renders retain editor state.
  const View = useMemo(() => lazy(load), [load, attempt])
  // Modals takes its accessible name from the heading on mount, before a chunk can arrive.
  return <>
    {title && <h3>{title}</h3>}
    <SheetBoundary key={attempt} retry={() => setAttempt(value => value + 1)} close={close}>
      <Suspense fallback={<RouteLoading />}><View {...props} close={close} /></Suspense>
    </SheetBoundary>
  </>
}
