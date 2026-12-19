import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('deletion-only changes still check parity without claiming a review', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'locale-deletion-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const git = (...args) => execFileSync('git', args, { cwd })
  const commit = () => {
    git('add', '.')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture')
  }
  const scripts = join(cwd, 'frontend/scripts')
  const locales = join(cwd, 'frontend/src/locales')
  mkdirSync(scripts, { recursive: true })
  mkdirSync(locales, { recursive: true })
  copyFileSync(new URL('../frontend/scripts/check-locales.mjs', import.meta.url), join(scripts, 'check-locales.mjs'))
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('review-locales.mjs', import.meta.url))], { cwd, encoding: 'utf8' })
  const pack = 'export default {\n  "Save": "Save",\n  "Open": "Open"\n}\n'
  const reduced = pack.replace('  "Save": "Save",\n', '')
  git('init', '-q')
  for (const file of ['de.js', 'fr.js']) writeFileSync(join(locales, file), pack)
  commit()
  git('branch', 'origin/main')
  writeFileSync(join(locales, 'de.js'), reduced)
  commit()
  const missing = run()
  assert.equal(missing.status, 3, missing.stderr)
  assert.match(missing.stdout + missing.stderr, /Save/)
  writeFileSync(join(locales, 'fr.js'), reduced)
  commit()
  const synced = run()
  assert.equal(synced.status, 2, synced.stderr)
  assert.match(synced.stdout + synced.stderr, /in sync/)
})
