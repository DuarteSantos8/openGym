#!/usr/bin/env node
// npm audit for each package directory, split the way it matters: what ships (runtime
// dependencies: in the images, the APK, the IPA) and what only builds and tests it (dev).
// Fails when an audit cannot complete or a shipped dependency has a high or critical advisory;
// dev findings are listed. An unavailable registry must never look like a clean dependency tree.
// Reads the lockfiles only, so it needs no `npm ci`.
//
//   node scripts/ci/deps-audit.mjs frontend api mcp
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

const dirs = process.argv.slice(2)
const SEV = ['critical', 'high', 'moderate', 'low', 'info']
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const validReport = r => object(r) && !Object.hasOwn(r, 'error') && object(r.vulnerabilities) &&
  object(r.metadata?.vulnerabilities) && [...SEV, 'total'].every(s => Number.isInteger(r.metadata.vulnerabilities[s]) && r.metadata.vulnerabilities[s] >= 0) &&
  Object.values(r.vulnerabilities).every(v => object(v) && SEV.includes(v.severity) && Array.isArray(v.via) &&
    v.via.every(x => typeof x === 'string' || (object(x) && typeof x.title === 'string' && typeof x.url === 'string')))
// Windows distributes npm as a .cmd file, which execFileSync cannot start
// directly. Only fixed arguments reach cmd. The directory stays in cwd.
const [program, ...prefix] = process.platform === 'win32' ? ['cmd.exe', '/d', '/c', 'npm.cmd'] : ['npm']
const audit = (dir, omitDev) => {
  let out
  try {
    out = execFileSync(program, [...prefix, 'audit', '--json', ...(omitDev ? ['--omit=dev'] : [])], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (e) {
    // Exit 1 is normal for findings, but only with a complete, valid report below. A signal,
    // missing executable or another failure cannot be rescued by partial stdout.
    if (e.status !== 1 || e.signal) return { error: 'npm did not complete' }
    out = e.stdout
  }
  try {
    const report = JSON.parse(out)
    return validReport(report) ? report : { error: 'npm returned an invalid or failed report' }
  } catch { return { error: 'npm returned invalid JSON' } }
}
const lines = ['### Dependency audit', '', '| Package dir | Shipped: critical / high / moderate / low | Dev only: critical / high / moderate / low |', '|---|---|---|']
const details = []
let auditFailed = false
let unsafe = false
for (const dir of dirs) {
  const prod = audit(dir, true)
  const all = audit(dir, false)
  for (const [scope, result] of [['shipped', prod], ['full', all]]) {
    if (!result.error) continue
    auditFailed = true
    details.push(`- ${dir}: ${scope} audit failed (${result.error}).`)
  }
  const count = (r) => SEV.slice(0, 4).map((s) => r?.metadata?.vulnerabilities?.[s] ?? '?').join(' / ')
  const devOnly = {}
  for (const s of SEV) devOnly[s] = Math.max(0, (all?.metadata?.vulnerabilities?.[s] || 0) - (prod?.metadata?.vulnerabilities?.[s] || 0))
  lines.push(`| ${dir} | ${prod.error ? 'audit failed' : count(prod)} | ${prod.error || all.error ? 'audit failed' : SEV.slice(0, 4).map((s) => devOnly[s]).join(' / ')} |`)
  if (prod.metadata?.vulnerabilities.high > 0 || prod.metadata?.vulnerabilities.critical > 0) unsafe = true
  const prodNames = new Set(Object.keys(prod?.vulnerabilities || {}))
  // Keep runtime findings even if the registry's full response changed between requests.
  for (const [name, v] of Object.entries({ ...all.vulnerabilities, ...prod.vulnerabilities })) {
    const via = (v.via || []).filter((x) => typeof x === 'object').map((x) => `${x.title} (${x.url})`)
    const shipped = prodNames.has(name)
    details.push(`- ${dir}: **${name}** ${v.severity}${shipped ? ' (shipped)' : ' (dev)'}${v.fixAvailable ? ', fix available' : ''}${via.length ? ': ' + via.slice(0, 2).join('; ') : ''}`)
    if (shipped && (v.severity === 'high' || v.severity === 'critical')) unsafe = true
  }
}
const md = [...lines, '', details.length ? details.join('\n') : 'No known advisories.', ''].join('\n')
console.log(md)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n')
if (auditFailed) console.log('::error::dependency audit failed; a complete registry report is required')
if (unsafe) console.log('::error::a shipped dependency has a high or critical advisory')
if (auditFailed || unsafe) process.exitCode = 1
