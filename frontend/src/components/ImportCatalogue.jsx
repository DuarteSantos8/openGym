import { useRef, useState } from 'react'
import { t } from '../lib/i18n.js'

export default function ImportCatalogue() {
  const input = useRef(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  async function importFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy) return
    setBusy(true)
    setStatus(t('Importing catalogue…'))
    try {
      const { installExternalCatalogue } = await import('../lib/external-catalogue.js')
      await installExternalCatalogue(file, (n, total) => setStatus(t('Importing catalogue…') + ' ' + n + ' / ' + total))
      window.location.reload()
    } catch (error) {
      setStatus(t('Catalogue import failed') + ': ' + (error?.message || String(error)))
      setBusy(false)
    }
  }
  return <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
    <button type="button" className="chip" disabled={busy} onClick={() => input.current?.click()}>{t('Import catalogue from file')}</button>
    <input ref={input} type="file" accept=".zip,application/zip" hidden onChange={importFile} />
    {status && <span role="status" className="small dim">{status}</span>}
  </div>
}
