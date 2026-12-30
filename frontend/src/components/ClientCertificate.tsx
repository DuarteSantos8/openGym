import { useEffect, useState } from 'react'
import { dateLocale, t } from '../lib/i18n.js'
import { testClientCertificate } from '../lib/api.js'
import { type CertificateInfo, certificateError, certificates, errorCode, systemPicker, usesCertificate } from '../lib/client-certificate.ts'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { Button } from './ui.jsx'

type Props = { server: string, close: () => void, onChange?: () => void, required?: boolean }

// Pairing has already ended. Only retry unbinding the original server.
export function reportCertificateRemoval(server?: string) {
  if (!server) return
  useUI.getState().openSheet((close: () => void) => <RetryRemoval server={server} close={close} />, { locked: true })
}

function RetryRemoval({ server, close }: Props) {
  const [busy, setBusy] = useState(false)
  const retry = async () => {
    if (busy) return
    setBusy(true)
    try { await useStore.getState().finishRemoval(server, true) }
    catch { setBusy(false); return }
    close()
  }
  return <div>
    <h3>{t('Remove')} · {t('Client certificate (mTLS)')}</h3>
    <p style={{ overflowWrap: 'anywhere' }}>{server}</p>
    {!busy && <p role="alert">{t('Something went wrong. Try again.')}</p>}
    <Button disabled={busy} onClick={retry}>{t('Retry')}</Button>
    <Button variant="ghost" disabled={busy} onClick={close}>{t('Done')}</Button>
  </div>
}

export default function ClientCertificate({ server, close, onChange, required }: Props) {
  const origin = new URL(server).origin
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [info, setInfo] = useState<CertificateInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let live = true
    setInfo(null)
    usesCertificate(origin).then(async selected => {
      if (!live) return
      setConfigured(selected)
      if (selected) {
        const details = await certificates().details({ server: origin })
        if (live) setInfo(details)
      }
    }).catch(() => { if (live) setMessage(certificateError('unavailable').message) })
    return () => { live = false }
  }, [origin, revision])

  const run = async (action: 'test' | 'clear' | 'select' | 'install') => {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      if (action === 'test') {
        await testClientCertificate(server)
        setMessage(t('Connected'))
        return
      }
      const plugin = certificates()
      if (action === 'clear') {
        await plugin.clear({ server: origin })
        await useStore.getState().finishRemoval(origin)
      } else {
        await useStore.getState().selectCertificate(origin, async () => {
          if (action === 'install' && systemPicker()) await plugin.install()
          await plugin.select({ server: origin, passwordLabel: t('Password'), cancelLabel: t('Cancel'), importLabel: t('Import') })
        })
      }
      setConfigured(null)
      setRevision(n => n + 1)
      onChange?.()
    } catch (error) {
      const code = errorCode(error)
      if (code === 'cancelled') return
      setMessage(action === 'test'
        ? code && code !== 'network' && error instanceof Error ? error.message : t('The server cannot be reached')
        : certificateError(code).message)
    } finally { setBusy(false) }
  }

  const remaining = info?.expires == null ? Infinity : info.expires - Date.now()
  const warning = remaining < 30 * 86400000
  const problem = info?.problem || (remaining <= 0 ? 'expired' : null)
  const picker = systemPicker()
  return <div>
    <h3>{t('Client certificate (mTLS)')}</h3>
    <div className="muted small" style={{ overflowWrap: 'anywhere' }}>
      {t('Sent only to {0}, never to another server.', origin)}
    </div>
    <div className="card small" style={{ margin: '14px 0', lineHeight: 1.45, overflowWrap: 'anywhere' }}>
      {configured === false && (required ? t('Client certificate required') : t('Not set'))}
      {info?.subject && <strong>{info.subject}</strong>}
      {info?.issuer && <div>{t('Issued by {0}', info.issuer)}</div>}
      {info?.expires != null && <div style={{ color: warning ? 'var(--red)' : undefined }}>
        {warning && '⚠ '}{t('Valid until {0}', new Date(info.expires).toLocaleDateString(dateLocale()))}
      </div>}
      {problem && <div role="alert">{certificateError(problem).message}</div>}
      {message && <div role="status">{message}</div>}
    </div>
    <div style={{ display: 'grid', gap: 10 }}>
      {picker && <Button icon="key" variant={configured ? 'tinted' : 'primary'} disabled={busy} onClick={() => run('select')}>
        {configured ? t('Change') : t('Select')}
      </Button>}
      <Button icon="key" variant={picker || configured ? 'tinted' : 'primary'} disabled={busy} onClick={() => run('install')}>{t('Import')} .p12 / .pfx</Button>
      <Button variant={configured ? 'primary' : 'plain'} disabled={busy || configured === null} onClick={() => run('test')}>{t('Test connection')}</Button>
      {configured && <Button icon="trash" variant="danger" disabled={busy} onClick={() => run('clear')}>{t('Remove')}</Button>}
      <Button variant="ghost" disabled={busy} onClick={close}>{t('Done')}</Button>
    </div>
  </div>
}
