// Settings → Watches → CMF Watch (Android, docs/CMF_WATCH.md):
// Direct local Bluetooth LE bridge to CMF Watch 3 Pro / Watch Pro 2 without Nothing cloud,
// root, or an external server. Disconnect Nothing X while direct BLE is connected.
import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'
import { Section, Row, Switch, Button } from '../components/ui.jsx'
import {
  readCmfPrefs,
  writeCmfPrefs,
  onCmfPrefs,
  onCmfRawButton,
  getLastCmfButton,
  loadCmfPlugin,
} from '../lib/cmf-watch.ts'

export default function CmfSettingsPage ({ pluginLoader = loadCmfPlugin }) {
  const [prefs, setPrefs] = useState(readCmfPrefs)
  const [status, setStatus] = useState(null)
  const [devices, setDevices] = useState([])
  const [busy, setBusy] = useState(false)
  const [lastBtn, setLastBtn] = useState(getLastCmfButton)

  const refresh = async () => {
    const p = await pluginLoader()
    if (!p) { setStatus({ supported: false }); return }
    setStatus(await p.status().catch(() => ({ supported: false })))
  }

  useEffect(() => {
    refresh()
    const offPrefs = onCmfPrefs(() => setPrefs(readCmfPrefs()))
    const offBtn = onCmfRawButton(info => setLastBtn(info))
    return () => { offPrefs(); offBtn() }
  }, [])

  const scan = async () => {
    setBusy(true)
    try {
      const p = await pluginLoader()
      if (!p) return
      const perm = await p.requestPermissions()
      if (!perm?.granted) { await refresh(); return }
      const res = await p.scan()
      setDevices(Array.isArray(res?.devices) ? res.devices : [])
      await refresh()
    } finally { setBusy(false) }
  }

  const connect = async dev => {
    setBusy(true)
    try {
      const p = await pluginLoader()
      if (!p) return
      await p.connect({ address: dev.address, name: dev.name })
      await refresh()
    } finally { setBusy(false) }
  }

  const unpair = async () => {
    setBusy(true)
    try {
      const p = await pluginLoader()
      if (p) await p.unpair()
      setDevices([])
      await refresh()
    } finally { setBusy(false) }
  }

  return <>
    <Section footer={t('Connect directly to a CMF Watch 3 Pro or Watch Pro 2 over Bluetooth LE. Disconnect Nothing X while connected so the watch accepts this session.')}>
      <Row icon="watch" iconTint="var(--orange)" title={t('Enable CMF Watch BLE bridge')}>
        <Switch
          checked={prefs.enabled}
          onChange={v => setPrefs(writeCmfPrefs({ enabled: v }))}
          aria-label={t('Enable CMF Watch BLE bridge')}
        />
      </Row>
    </Section>
    {prefs.enabled && <Section title={t('Bluetooth connection')} footer={t('Play/Pause logs the set (or starts today’s routine). Next skips rest or switches exercise. Previous adds 15 seconds or steps back. Volume adjusts load or reps.')}>
      <Row
        icon="watch"
        iconTint={status?.connected ? 'var(--green)' : 'var(--grey)'}
        title={status?.name || t('CMF Watch')}
        subtitle={status?.connected ? t('Connected') : status?.paired ? t('Paired, not connected') : t('Not paired')}
      >
        {status?.paired
          ? <Button size="sm" variant="tinted" disabled={busy} onClick={unpair}>{t('Unpair')}</Button>
          : <Button size="sm" variant="tinted" disabled={busy} onClick={scan}>{busy ? t('Scanning…') : t('Scan for watch')}</Button>}
      </Row>
      {devices.map(d => (
        <Row key={d.address} icon="watch" iconTint="var(--blue)" title={d.name || d.address} subtitle={d.address}>
          <Button size="sm" variant="tinted" disabled={busy} onClick={() => connect(d)}>{t('Connect')}</Button>
        </Row>
      ))}
      {lastBtn && <Row icon="info" iconTint="var(--grey)" title={t('Last watch button')} subtitle={`0x${lastBtn.raw.toString(16)} (${lastBtn.action})`} />}
    </Section>}
  </>
}
