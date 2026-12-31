// Settings → Watches → Heart rate sensor: pair and manage a standard Bluetooth Low Energy
// heart-rate monitor (0x180D / 0x2A37), such as Fitbit in Heart Rate Broadcast mode, Polar,
// Garmin or Wahoo. The chosen sensor stays strictly on this phone (opengym-ble-hr.json).
import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'
import { Section, Row, Switch, Button } from '../components/ui.jsx'
import { confirmSheet } from '../sheets.jsx'
import {
  loadBleHrConfig, onBleHrConfigChange, bleConnectionState, onBleStateChange,
  bleHrStatus, bleHrStartScan, bleHrStopScan, bleHrConnect, bleHrDisconnect,
  bleHrSetEnabled, onBleDeviceFound,
} from '../lib/ble-hr.js'
import { liveHeartRate, onLiveHeartRate } from '../lib/live-hr.js'
import { getBleHrPlugin } from '../lib/ble-hr-plugin.js'

function statusSubtitle (conn, live, hasDevice) {
  if (conn.permission === 'denied') return t('Bluetooth permission is off in iPhone Settings.')
  if (conn.bluetooth === 'off') return t('Turn on Bluetooth to connect your sensor.')
  if (conn.state === 'connected') {
    if (conn.contact === false) return t('Connected · No skin contact')
    if (live?.source === 'ble') return t('Connected · {0} bpm', live.bpm)
    return t('Connected')
  }
  if (conn.state === 'connecting') return t('Connecting…')
  if (conn.state === 'reconnecting') return t('Reconnecting…')
  if (hasDevice) return t('Connects automatically when a workout starts')
  return t('No sensor paired yet')
}

export default function BleHrSettingsPage () {
  const [cfg, setCfg] = useState({ enabled: false, device: null })
  const [conn, setConn] = useState(bleConnectionState)
  const [live, setLive] = useState(() => liveHeartRate())
  const [mockMode, setMockMode] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [found, setFound] = useState([])
  const [scanError, setScanError] = useState(null)
  const [busyId, setBusyId] = useState(null)

  useEffect(() => {
    let gone = false
    loadBleHrConfig().then(c => { if (!gone) setCfg(c) }).catch(() => {})
    bleHrStatus().then(st => {
      if (gone) return
      setMockMode(!!st?.mock)
      setScanning(st?.state === 'scanning')
    }).catch(() => {})

    const offCfg = onBleHrConfigChange(c => { if (!gone) setCfg(c) })
    const offState = onBleStateChange(s => {
      if (gone) return
      setConn(s)
      setScanning(s.state === 'scanning')
    })
    const offLive = onLiveHeartRate(() => { if (!gone) setLive(liveHeartRate()) })
    let offFound = () => {}
    onBleDeviceFound(dev => {
      if (gone || !dev?.id) return
      setFound(prev => {
        const idx = prev.findIndex(x => x.id === dev.id)
        if (idx >= 0) {
          const next = [...prev]
          next[idx] = { ...next[idx], ...dev }
          return next
        }
        // OS-connected peripherals (e.g. Fitbit in HR broadcast mode) lead the list.
        return dev.alreadyConnected ? [dev, ...prev] : [...prev, dev]
      })
    }).then(fn => { if (gone) fn(); else offFound = fn })

    return () => {
      gone = true
      offCfg()
      offState()
      offLive()
      offFound()
      bleHrStopScan().catch(() => {})
      // Release preview/test links when leaving Settings with no active workout so the sensor
      // does not stay connected in the background (and watches can stop HR broadcast cleanly).
      const cur = bleConnectionState()
      if (!cur.recordingWid && cur.state !== 'idle') {
        bleHrDisconnect({ forget: false }).catch(() => {})
      }
    }
  }, [])

  const startScan = async () => {
    setScanError(null)
    setFound([])
    const res = await bleHrStartScan({ includeConnected: true, timeoutMs: 12_000 })
    if (!res?.ok) {
      setScanning(false)
      if (res?.reason === 'denied') setScanError(t('Allow Bluetooth access for openGym in Settings.'))
      else if (res?.reason === 'bluetooth_off') setScanError(t('Turn on Bluetooth to scan for sensors.'))
      else setScanError(t('Bluetooth heart-rate sensors are not available on this device.'))
    } else {
      setScanning(true)
    }
  }

  const stopScan = async () => {
    await bleHrStopScan()
    setScanning(false)
  }

  const toggleEnabled = async v => {
    if (v && !cfg.device) {
      await startScan()
      return
    }
    await bleHrSetEnabled(v)
  }

  const pickDevice = async dev => {
    setBusyId(dev.id)
    setScanError(null)
    try {
      const res = await bleHrConnect(dev, { autoReconnect: false })
      if (!res?.ok) setScanError(t('Could not connect to {0}.', dev.name || t('Heart rate sensor')))
      else setFound([])
    } finally {
      setBusyId(null)
    }
  }

  const forgetSensor = () => {
    confirmSheet({
      title: t('Forget sensor?'),
      message: t('openGym will stop connecting to this heart-rate sensor on this phone.'),
      confirmText: t('Forget'),
      danger: true,
      onConfirm: () => { bleHrDisconnect({ forget: true }) },
    })
  }

  const runMockAction = async fn => {
    const p = await getBleHrPlugin()
    if (p?.mock && p.BLE) fn(p.BLE)
  }

  const isConnected = conn.state === 'connected' || conn.state === 'connecting' || conn.state === 'reconnecting'

  return <>
    <Section footer={t('Records live heart rate per set and for the workout from any Bluetooth heart-rate sensor (0x180D). Readings stay in openGym and are never duplicated in Apple Health.')}>
      <Row icon="heart" iconTint="var(--red)" title={t('Bluetooth heart-rate sensor')}
        subtitle={statusSubtitle(conn, live, !!cfg.device)}>
        <Switch checked={cfg.enabled} onChange={toggleEnabled} aria-label={t('Bluetooth heart-rate sensor')} />
      </Row>
    </Section>

    {cfg.device && <Section title={t('Paired sensor')}>
      <Row icon="heart" iconTint={conn.state === 'connected' ? 'var(--green)' : 'var(--grey)'}
        title={cfg.device.name}
        subtitle={statusSubtitle(conn, live, true)}>
        {live?.source === 'ble' && conn.state === 'connected' && <span className="dev-bpm">{t('{0} bpm', live.bpm)}</span>}
      </Row>
      <Row icon={isConnected ? 'xmark' : 'bolt'} iconTint={isConnected ? 'var(--grey)' : 'var(--blue)'}
        title={isConnected ? t('Disconnect') : t('Test connection')}
        accessory="chevron"
        onClick={() => (isConnected ? bleHrDisconnect({ forget: false }) : pickDevice(cfg.device))} />
      <Row icon="trash" iconTint="var(--red)" title={t('Forget sensor')} accessory="chevron" onClick={forgetSensor} />
    </Section>}

    <Section title={t('Find a sensor')}
      footer={t('If your Fitbit or watch is already paired to your iPhone, turn on Heart Rate Broadcast on the watch and tap Scan.')}>
      <Row icon={scanning ? 'xmark' : 'repeat'} iconTint="var(--blue)"
        title={scanning ? t('Stop scanning') : t('Scan for sensors')}
        subtitle={scanning ? t('Looking for nearby and connected sensors…') : undefined}
        accessory="chevron"
        onClick={scanning ? stopScan : startScan} />
      {scanError && <div className="small muted" style={{ padding: '8px 16px' }} role="alert">{scanError}</div>}
      {found.map(d => (
        <Row key={d.id} icon="heart" iconTint={d.alreadyConnected ? 'var(--green)' : 'var(--blue)'}
          title={d.name || t('Heart rate sensor')}
          subtitle={d.alreadyConnected ? t('Connected to iPhone') : (d.rssi != null ? t('Nearby Bluetooth ({0} dBm)', d.rssi) : t('Nearby Bluetooth'))}
          value={busyId === d.id ? t('Connecting…') : undefined}
          accessory="chevron"
          onClick={() => pickDevice(d)} />
      ))}
    </Section>

    {mockMode && <Section title={t('Simulator controls')} footer={t('Development mock mode only. Never active in production builds.')}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '10px 16px' }}>
        <Button onClick={() => runMockAction(b => b._simulateDrop(3000))}>{t('Simulate drop')}</Button>
        <Button onClick={() => runMockAction(b => b._simulateBackgroundGap(30))}>{t('Simulate background gap')}</Button>
        <Button onClick={() => runMockAction(b => b._simulateContactLost(4000))}>{t('Simulate no contact')}</Button>
      </div>
    </Section>}
  </>
}
