// Prints the udid of an iPhone simulator for ios.yml: `node pick-simulator.mjs phone` (an ordinary
// iPhone) or `duo` (iPhone Duo). The runner carries several iOS runtimes, some newer than the Xcode
// in use: the newest one that Xcode's own SDK covers is taken, so a run does not change with the image.
import { execFileSync } from 'node:child_process'

const run = (...a) => execFileSync('xcrun', a, { encoding: 'utf8', maxBuffer: 1 << 26 })
const num = v => { const [a, b = 0] = v.split(/[.-]/).map(Number); return a * 100 + b }

const duo = process.argv[2] === 'duo'
const sdk = num(run('--sdk', 'iphonesimulator', '--show-sdk-version').trim())
const picks = Object.entries(JSON.parse(run('simctl', 'list', 'devices', 'available', '-j')).devices)
  .map(([k, list]) => ({ os: num(k.match(/\.iOS-(\d+-\d+)/)?.[1] || '999'), list }))
  .filter(r => r.os <= sdk)
  .sort((a, b) => a.os - b.os)
  .flatMap(r => r.list.filter(d => /^iPhone/.test(d.name) && /^iPhone Duo/.test(d.name) === duo))
const pick = picks.pop()
if (!pick) { console.error(`no ${duo ? 'iPhone Duo' : 'iPhone'} simulator`); process.exit(1) }
console.error(pick.name)
process.stdout.write(pick.udid)
