// Simulated BLE Heart Rate Monitor plugin implementing the exact native `BleHeartRate`
// Capacitor plugin contract. Used ONLY in development builds when explicitly toggled
// (`?bleMock=1` or `localStorage['opengym_ble_mock'] === '1'`) and in automated tests.
// Never imported or activated in production builds (guarded by `import.meta.env.DEV`).

const MOCK_DEVICES = [
  { id: 'mock-fitbit-charge-6', name: 'Fitbit Charge 6 (Mock)', rssi: null, alreadyConnected: true },
  { id: 'mock-polar-h10', name: 'Polar H10 (Mock)', rssi: -58, alreadyConnected: false },
]

export function createMockBleHrPlugin () {
  const listeners = { stateChange: new Set(), deviceFound: new Set(), heartRate: new Set() }
  const emit = (ev, data) => {
    for (const fn of listeners[ev] || []) {
      try { fn(data) } catch { /* ignore */ }
    }
  }

  let state = 'idle'
  let device = null
  let autoReconnect = false
  let recordingWid = null
  let recordingStart = null
  let contactLostUntil = 0
  let tick = 0
  let beatIv = null
  let scanTm = null
  let dropTm = null
  const buffers = new Map() // wid -> [[ms, bpm], ...]

  const snapshot = (error = null) => ({
    supported: true,
    permission: 'granted',
    bluetooth: 'on',
    state,
    device: device ? { id: device.id, name: device.name } : null,
    recordingWid,
    recordingStart,
    ...(error ? { error } : {}),
  })

  const setState = (next, error = null) => {
    state = next
    emit('stateChange', snapshot(error))
  }

  const nextBpm = () => {
    tick++
    const base = recordingWid ? 128 : 76
    const swing = recordingWid ? 22 : 6
    const wave = Math.sin(tick / 6) * swing + Math.cos(tick / 13) * 5
    return Math.max(45, Math.min(200, Math.round(base + wave)))
  }

  const startBeats = () => {
    stopBeats()
    beatIv = setInterval(() => {
      if (state !== 'connected' || !device) return
      const now = Date.now()
      if (contactLostUntil > now) {
        emit('heartRate', { bpm: 0, at: now, device: device.name, contact: false })
        return
      }
      const bpm = nextBpm()
      if (recordingWid) {
        const list = buffers.get(recordingWid) || []
        list.push([now, bpm])
        buffers.set(recordingWid, list)
      }
      emit('heartRate', { bpm, at: now, device: device.name, contact: true })
    }, 1000)
  }

  const stopBeats = () => {
    if (beatIv) { clearInterval(beatIv); beatIv = null }
  }

  const stopScanNow = () => {
    if (scanTm) { clearTimeout(scanTm); scanTm = null }
    if (state === 'scanning') setState(device && beatIv ? 'connected' : 'idle')
  }

  return {
    async status () {
      return snapshot()
    },

    async startScan ({ includeConnected = true, timeoutMs = 12_000 } = {}) {
      stopScanNow()
      setState('scanning')
      if (includeConnected) {
        const connected = MOCK_DEVICES.filter(d => d.alreadyConnected)
        setTimeout(() => { if (state === 'scanning') connected.forEach(d => emit('deviceFound', { ...d })) }, 120)
      }
      const adv = MOCK_DEVICES.filter(d => !d.alreadyConnected)
      setTimeout(() => { if (state === 'scanning') adv.forEach(d => emit('deviceFound', { ...d })) }, 550)
      scanTm = setTimeout(stopScanNow, Math.max(1000, Number(timeoutMs) || 12_000))
      return { ok: true }
    },

    async stopScan () {
      stopScanNow()
      return { ok: true }
    },

    async connect ({ deviceId, name, autoReconnect: ar = true } = {}) {
      stopScanNow()
      const known = MOCK_DEVICES.find(d => d.id === deviceId)
      device = { id: deviceId, name: name || known?.name || 'Mock HR Sensor' }
      autoReconnect = !!ar
      setState('connecting')
      await new Promise(r => setTimeout(r, 200))
      setState('connected')
      startBeats()
      return { ok: true, device: { id: device.id, name: device.name } }
    },

    async disconnect ({ forget = false } = {}) {
      if (dropTm) { clearTimeout(dropTm); dropTm = null }
      stopScanNow()
      stopBeats()
      autoReconnect = false
      if (forget) device = null
      setState('idle')
      return { ok: true }
    },

    async startRecording ({ wid, startedAt } = {}) {
      if (!wid) return { ok: false, reason: 'missing_wid' }
      if (!device) return { ok: false, reason: 'no_device' }
      recordingWid = wid
      recordingStart = Number(startedAt) || Date.now()
      if (!buffers.has(wid)) buffers.set(wid, [])
      autoReconnect = true
      if (state !== 'connected') {
        setState('connecting')
        setTimeout(() => {
          if (recordingWid === wid) {
            setState('connected')
            startBeats()
          }
        }, 200)
      }
      return { ok: true, wid, startedAt: recordingStart }
    },

    async stopRecording ({ wid, keepSamples = false } = {}) {
      const target = wid || recordingWid
      const out = target ? [...(buffers.get(target) || [])] : []
      if (target && !keepSamples) buffers.delete(target)
      if (!target || target === recordingWid) {
        recordingWid = null
        recordingStart = null
        autoReconnect = false
        stopBeats()
        setState('idle')
      }
      return { ok: true, samples: out }
    },

    async samples ({ wid, since } = {}) {
      const target = wid || recordingWid
      const all = target ? (buffers.get(target) || []) : []
      const s = Number(since)
      return { samples: Number.isFinite(s) ? all.filter(([t]) => t >= s) : [...all] }
    },

    async clearSamples ({ wid } = {}) {
      const target = wid || recordingWid
      if (target) buffers.delete(target)
      return { ok: true }
    },

    async addListener (event, fn) {
      if (!listeners[event]) listeners[event] = new Set()
      listeners[event].add(fn)
      return { remove: () => listeners[event].delete(fn) }
    },

    /* ---------- Dev fault-injection helpers (mock mode only) ---------- */

    _simulateDrop (reconnectDelayMs = 3000) {
      if (state !== 'connected' || !device) return false
      stopBeats()
      if (autoReconnect || recordingWid) {
        setState('reconnecting')
        if (dropTm) clearTimeout(dropTm)
        dropTm = setTimeout(() => {
          if (state === 'reconnecting' && device) {
            setState('connected')
            startBeats()
          }
        }, reconnectDelayMs)
      } else {
        setState('idle')
      }
      return true
    },

    /** Backfills `seconds` of buffered samples ending now, simulating readings gathered while locked. */
    _simulateBackgroundGap (seconds = 30) {
      const target = recordingWid
      if (!target) return 0
      const list = buffers.get(target) || []
      const now = Date.now()
      const start = now - seconds * 1000
      let added = 0
      for (let t = start; t <= now; t += 1000) {
        if (!list.some(([x]) => Math.abs(x - t) < 500)) {
          list.push([t, nextBpm()])
          added++
        }
      }
      list.sort((a, b) => a[0] - b[0])
      buffers.set(target, list)
      return added
    },

    _simulateContactLost (durationMs = 5000) {
      contactLostUntil = Date.now() + durationMs
      if (state === 'connected' && device) {
        emit('heartRate', { bpm: 0, at: Date.now(), device: device.name, contact: false })
      }
      return true
    },
  }
}
