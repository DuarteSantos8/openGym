// stage-media.mjs copies the licensed exercise media next to a build. Only an app package may
// carry the larger animations from APP_MEDIA_DIR (catalogue/media/NOTICE.md); a web build, a
// self-hosted server or an e2e run must stay on the repository's 180 px copies.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SCRIPT = path.join(ROOT, 'scripts/catalogue/stage-media.mjs')
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8')

test('a web staging run refuses APP_MEDIA_DIR and copies nothing', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-media-'))
  const appDir = path.join(tmp, 'app-media')
  fs.mkdirSync(appDir)
  fs.writeFileSync(path.join(appDir, 'squat.mp4'), 'licensed app-size animation')
  const out = path.join(tmp, 'dist')
  try {
    const run = spawnSync(process.execPath, [SCRIPT, out, '--web'],
      { env: { ...process.env, APP_MEDIA_DIR: appDir }, encoding: 'utf8' })
    assert.notEqual(run.status, 0, 'the run fails')
    assert.match(run.stderr, /APP_MEDIA_DIR/, 'and says why')
    assert.equal(fs.existsSync(path.join(out, 'exercise-media')), false, 'nothing was staged')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('every web build and the e2e run stage media with --web; the app build does not', () => {
  const pkg = JSON.parse(read('frontend/package.json')).scripts
  const vercel = JSON.parse(read('frontend/vercel.json')).buildCommand
  const web = {
    'frontend/package.json test:e2e': pkg['test:e2e'],
    'frontend/vercel.json buildCommand': vercel,
    'cloudflare/build.sh': read('cloudflare/build.sh'),
    '.gitlab-ci.yml': read('.gitlab-ci.yml'),
    '.github/workflows/pages.yml': read('.github/workflows/pages.yml'),
  }
  for (const [where, text] of Object.entries(web)) {
    const calls = text.split('\n').filter(l => l.includes('stage-media.mjs') && !l.trim().startsWith('#'))
    assert.ok(calls.length > 0, `${where} stages media`)
    for (const call of calls) assert.match(call, /stage-media\.mjs\s+\S+\s+--web\b/, `${where}: ${call.trim()}`)
  }
  assert.match(pkg['build:mobile'], /stage-media\.mjs dist(?! --web)/, 'the app build may still use APP_MEDIA_DIR')
})
