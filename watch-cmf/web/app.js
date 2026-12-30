import { redeemPairingCode } from '../lib/relay.js'
import { bytesToHex, hexToBytes } from '../lib/protocol.js'
import { SimWatch, CmfWatchClient, CmfRelayRunner } from '../lib/sim.js'
import { WebBleTransport } from './web-ble.js'

const $ = id => document.getElementById(id)
const logEl = $('log')
const log = msg => {
  const ts = new Date().toLocaleTimeString()
  logEl.textContent = `[${ts}] ${msg}\n` + logEl.textContent.slice(0, 6000)
}

const STORE = { server: 'cmf_og_server', token: 'cmf_og_token', authkey: 'cmf_og_authkey' }
$('server').value = localStorage.getItem(STORE.server) || ''

let simWatch = null
let client = null
let runner = null
let pollTimer = null

function updateServerUi() {
  const tok = localStorage.getItem(STORE.token)
  $('serverStatus').textContent = tok ? `Paired with ${localStorage.getItem(STORE.server)}` : 'Not paired with openGym server yet.'
}

function attachRunner() {
  if (pollTimer) clearInterval(pollTimer)
  if (runner) runner.stop()
  const server = localStorage.getItem(STORE.server)
  const token = localStorage.getItem(STORE.token)
  if (!client || !server || !token) return
  runner = new CmfRelayRunner({
    client,
    server,
    token,
    onState: (_st, evt) => {
      if (evt?.type === 'button') log(`Button raw=0x${(evt.raw ?? 0).toString(16)} action=${evt.action}`)
      if (evt?.type === 'hr') log(`Heart rate: ${evt.bpm} bpm`)
      if (simWatch) {
        $('line1').textContent = simWatch.state.music.track || 'openGym'
        $('line2').textContent = simWatch.state.music.artist || ''
      }
    },
  })
  const tick = async () => {
    const res = await runner.syncOnce()
    if (res.unpaired) log('Server rejected watch token (401). Pair again.')
    else if (res.error) log(`Sync error: ${res.error}`)
    else {
      const s = await runner.render()
      $('line1').textContent = s.status.line1
      $('line2').textContent = s.status.line2
    }
  }
  tick()
  pollTimer = setInterval(tick, 4000)
}

$('pairServer').addEventListener('click', async () => {
  const res = await redeemPairingCode($('server').value, $('code').value)
  if (!res.ok) {
    log(`Pairing failed: ${res.error || res.status}`)
    return
  }
  localStorage.setItem(STORE.server, res.server)
  localStorage.setItem(STORE.token, res.token)
  $('code').value = ''
  updateServerUi()
  log(`Paired with ${res.server} as ${res.name}`)
  attachRunner()
})

$('unpairServer').addEventListener('click', () => {
  localStorage.removeItem(STORE.token)
  updateServerUi()
  log('Cleared server token.')
})

$('syncNow').addEventListener('click', () => runner?.syncOnce())

$('connectBle').addEventListener('click', async () => {
  try {
    simWatch = null
    $('simButtons').style.display = 'none'
    const ble = new WebBleTransport()
    const name = await ble.connect()
    client = new CmfWatchClient(ble, { model: name })
    const saved = localStorage.getItem(STORE.authkey)
    if (saved) {
      $('watchStatus').textContent = `Logging into ${name}…`
      await client.login(hexToBytes(saved))
    } else {
      $('watchStatus').textContent = `Pairing ${name} — confirm on watch screen…`
      const key = await client.pair()
      localStorage.setItem(STORE.authkey, bytesToHex(key))
    }
    $('watchStatus').textContent = `Connected to ${name}`
    log(`Connected to ${name} over Web Bluetooth`)
    attachRunner()
  } catch (err) {
    log(`BLE error: ${err.message}`)
    $('watchStatus').textContent = err.message
  }
})

$('connectSim').addEventListener('click', async () => {
  simWatch = new SimWatch()
  client = new CmfWatchClient(simWatch, { model: 'CMF Watch 3 Pro (Sim)' })
  await client.pair()
  $('watchStatus').textContent = 'Connected to in-browser simulator'
  $('simButtons').style.display = 'flex'
  log('Simulator paired over AES-128-CBC')
  attachRunner()
})

document.querySelectorAll('#simButtons button').forEach(btn => {
  btn.addEventListener('click', () => simWatch?.pressButton(btn.dataset.btn))
})

updateServerUi()
