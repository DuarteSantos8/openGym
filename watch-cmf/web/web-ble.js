// Chromium Web Bluetooth transport for CMF Watch 3 Pro / Watch Pro 2.
// Works directly in Chrome on Android and desktop without installing a native APK or cloud app.

import { GATT } from '../lib/protocol.js'

export class WebBleTransport {
  constructor() {
    this.mtu = 247
    this.device = null
    this._cmdWrite = null
    this._cmdNotify = null
    this._shellWrite = null
    this._shellNotify = null
    this._notify = null
  }

  onNotify(fn) { this._notify = fn }

  async connect() {
    if (!navigator.bluetooth) throw new Error('Web Bluetooth is not available in this browser')
    this.device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'CMF Watch' }],
      optionalServices: GATT.OPTIONAL_SERVICES,
    })
    const server = await this.device.gatt.connect()

    const cmdSvc = await server.getPrimaryService(GATT.SERVICE_CMD)
    this._cmdWrite = await cmdSvc.getCharacteristic(GATT.CHAR_CMD_WRITE)
    this._cmdNotify = await cmdSvc.getCharacteristic(GATT.CHAR_CMD_NOTIFY)
    await this._cmdNotify.startNotifications()
    this._cmdNotify.addEventListener('characteristicvaluechanged', ev => {
      const dv = ev.target.value
      const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)
      if (this._notify) this._notify('cmd', bytes)
    })

    // Shell service is optional for reconnects once authkey is already stored.
    try {
      const shellSvc = await server.getPrimaryService(GATT.SERVICE_SHELL)
      this._shellWrite = await shellSvc.getCharacteristic(GATT.CHAR_SHELL_WRITE)
      this._shellNotify = await shellSvc.getCharacteristic(GATT.CHAR_SHELL_NOTIFY)
      await this._shellNotify.startNotifications()
      this._shellNotify.addEventListener('characteristicvaluechanged', ev => {
        const dv = ev.target.value
        const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)
        if (this._notify) this._notify('shell', bytes)
      })
    } catch {
      // Shell service unavailable: reconnect still works with a stored authkey.
    }
    return this.device.name || 'CMF Watch'
  }

  async write(channel, bytes) {
    const ch = channel === 'shell' ? this._shellWrite : this._cmdWrite
    if (!ch) throw new Error(`BLE ${channel} channel not connected`)
    if (ch.properties.writeWithoutResponse) await ch.writeValueWithoutResponse(bytes)
    else await ch.writeValue(bytes)
  }

  disconnect() {
    try { this.device?.gatt?.disconnect() } catch { /* already disconnected */ }
  }
}
