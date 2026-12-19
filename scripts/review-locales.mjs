import { spawnSync } from 'node:child_process'
import { review } from '@mattbusel/throng-review'

const check = [process.execPath, 'frontend/scripts/check-locales.mjs']
try {
  const report = await review({
    cwd: process.cwd(),
    base: 'origin/main',
    agents: ['claude', 'codex'],
    check
  })
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = { PASS: 0, BLOCK: 3, INCOMPLETE: 2 }[report.verdict] ?? 2
} catch (error) {
  console.error('Throng review incomplete:', error.message)
  process.exitCode = 2
  // The pinned reviewer rejects unsupported patches before starting the checker.
  // In particular, deleting a translation can leave no added lines to review.
  if (error.message.startsWith('Need a text patch with added lines')) {
    console.error('Running locale parity separately without reviewers.')
    const result = spawnSync(check[0], check.slice(1), { stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) process.exitCode = 3
  }
}
