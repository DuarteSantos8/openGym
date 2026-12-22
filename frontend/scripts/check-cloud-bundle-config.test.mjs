import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const frontend = fileURLToPath(new URL('../', import.meta.url))
const vite = join(frontend, 'node_modules/vite/bin/vite.js')
const publishable = 'sb_publishable_bundle_check'
const privileged = 'sb_secret_' + 'x'.repeat(32)
// Synthetic JWT shape only: no signature or real project credential.
const serviceRole = [
  Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'),
  Buffer.from('{"iss":"supabase","role":"service_role"}').toString('base64url'),
  'not-a-real-signature',
].join('.')

function cloudBuild(key, inspect, { url = 'https://public-config.example', expected, release, edition = 'cloud', stale } = {}) {
  const out = mkdtempSync(join(tmpdir(), 'og-cloud-bundle-'))
  try {
    // A test that does not name a release or Cloud variable must not inherit one from the
    // process running Vitest; every one of them is set (or deleted) per test below.
    const inherited = { ...process.env }
    delete inherited.OPENGYM_CLOUD_RELEASE
    delete inherited.OPENGYM_EXPECTED_SUPABASE_URL
    delete inherited.VITE_EDITION
    delete inherited.VITE_SUPABASE_URL
    delete inherited.VITE_SUPABASE_PUBLISHABLE_KEY
    // Rehearses the release hazard: a rejected preflight must not leave an earlier bundle in
    // the output directory, ready for a deploy step to ship.
    if (stale) {
      mkdirSync(out, { recursive: true })
      writeFileSync(join(out, 'stale-bundle.js'), '// artifact from an earlier successful build\n')
    }
    // Each build writes to its own temporary folder, and Vitest runs these files in parallel: Vite's
    // one-build-per-project lock would fail whichever build starts second.
    const result = spawnSync(process.execPath, [vite, 'build', '--outDir', out, '--logLevel', 'error', '--bypass-lock'], {
      cwd: frontend,
      encoding: 'utf8',
      env: {
        ...inherited, NODE_ENV: 'production',
        ...(edition !== null ? { VITE_EDITION: edition } : {}),
        VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key,
        SUPABASE_SECRET_KEY: privileged, SUPABASE_SERVICE_ROLE_KEY: serviceRole,
        ...(expected !== undefined ? { OPENGYM_EXPECTED_SUPABASE_URL: expected } : {}),
        ...(release !== undefined ? { OPENGYM_CLOUD_RELEASE: release } : {}),
      },
    })
    if (result.error) throw result.error
    inspect(result, out)
  } finally { rmSync(out, { recursive: true, force: true }) }
}

describe('the Cloud build’s public configuration', () => {
  it('emits the public project config, never the server-only key canaries', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(0)
      // Cloud ships the same dependency notice as the default build; check the actual bytes.
      expect(readFileSync(join(out, 'pulsoicon-core-license.txt')).equals(
        readFileSync(join(frontend, 'node_modules/pulsoicon-core/LICENSE')),
      )).toBe(true)
      const js = readdirSync(out, { recursive: true }).filter(file => file.endsWith('.js'))
        .map(file => readFileSync(join(out, file), 'utf8')).join('\n')
      expect(js.includes(publishable)).toBe(true)
      expect(js.includes('https://public-config.example')).toBe(true)
      expect(js.includes(serviceRole)).toBe(false)
      expect(/\bsb_secret_[A-Za-z0-9_-]{20,}/.test(js)).toBe(false)
    })
  }, 60_000)

  it.each([
    ['secret key', privileged],
    ['legacy service-role JWT', serviceRole],
  ])('rejects a %s in public config before writing assets', (_kind, key) => {
    cloudBuild(key, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('Privileged Supabase credential in VITE_SUPABASE_PUBLISHABLE_KEY')).toBe(true)
      expect(result.stderr.includes(key)).toBe(false)
      expect(readdirSync(out)).toEqual([])
    })
  }, 60_000)

  it('rejects the known placeholder Supabase origin before writing assets', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('Known placeholder Supabase origin in VITE_SUPABASE_URL')).toBe(true)
      expect(result.stderr.includes('preview-placeholder.supabase.co')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    }, { url: 'https://preview-placeholder.supabase.co' })
  }, 60_000)

  it('rejects the placeholder origin spelled with a terminal dot, which parses to a different hostname', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('Known placeholder Supabase origin in VITE_SUPABASE_URL')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    }, { url: 'https://preview-placeholder.supabase.co.' })
  }, 60_000)

  it('refuses a wrong-project origin when an expected one is supplied', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('VITE_SUPABASE_URL does not match OPENGYM_EXPECTED_SUPABASE_URL')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    }, { url: 'https://wrong-project.supabase.co', expected: 'https://right-project.supabase.co' })
  }, 60_000)

  it.each([
    ['two matching malformed values', { url: 'not-a-url', expected: 'not-a-url' }],
    ['a path inside both pinned values', { url: 'https://right-project.supabase.co/auth', expected: 'https://right-project.supabase.co/auth' }],
    ['credentials inside the pinned URL', { url: 'https://key:word@right-project.supabase.co', expected: 'https://right-project.supabase.co' }],
  ])('rejects %s: string equality is not a usable Cloud origin', (_kind, opts) => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('bare HTTPS origin')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    }, opts)
  }, 60_000)

  it.each([
    ['an empty query delimiter', { url: 'https://right-project.supabase.co?' }],
    ['an empty fragment delimiter', { url: 'https://right-project.supabase.co#' }],
    ['a trailing slash followed by a space', { url: 'https://right-project.supabase.co/ ' }],
  ])('rejects a pinned origin with %s: the raw text, not the parsed URL, is what ships', (_kind, opts) => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('VITE_SUPABASE_URL must be a bare HTTPS origin')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    }, { expected: 'https://right-project.supabase.co', ...opts })
  }, 60_000)

  it.each([
    ['dot segments the parser collapses', { url: 'https://right-project.supabase.co/fixture/..' }],
    ['a backslash the parser rewrites', { url: 'https://right-project.supabase.co\\auth' }],
    ['leading whitespace', { url: ' https://right-project.supabase.co' }],
    ['a repeated trailing slash', { url: 'https://right-project.supabase.co//' }],
    ['a terminal dot the parser keeps', { url: 'https://right-project.supabase.co.' }],
  ])('rejects a pinned origin with %s', (_kind, opts) => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('bare HTTPS origin')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    }, { expected: 'https://right-project.supabase.co', ...opts })
  }, 60_000)

  it('rejects a pinned expected origin spelled with a terminal dot', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('OPENGYM_EXPECTED_SUPABASE_URL must be a bare HTTPS origin')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    }, { url: 'https://right-project.supabase.co.', expected: 'https://right-project.supabase.co.' })
  }, 60_000)

  it('refuses a pinned build with a blank publishable key', () => {
    cloudBuild('', (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('VITE_SUPABASE_PUBLISHABLE_KEY is missing or blank')).toBe(true)
      expect(result.stderr.includes('OPENGYM_EXPECTED_SUPABASE_URL is set but VITE_SUPABASE_PUBLISHABLE_KEY')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    }, { url: 'https://right-project.supabase.co', expected: 'https://right-project.supabase.co' })
  }, 60_000)

  it('builds when the origin matches the expected one, and never inlines the pin', async () => {
    const raw = 'https://right-project.supabase.co/'
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(0)
      const js = readdirSync(out, { recursive: true }).filter(file => file.endsWith('.js'))
        .map(file => readFileSync(join(out, file), 'utf8')).join('\n')
      expect(js.includes('https://right-project.supabase.co')).toBe(true)
      expect(js.includes('OPENGYM_EXPECTED_SUPABASE_URL')).toBe(false)
    }, { url: raw, expected: 'https://right-project.supabase.co' })
    // The bundle ships the raw text, so the runtime Cloud config must normalize that exact raw
    // value to the same bare origin and concatenate the auth endpoint onto it. Cloud code is
    // never statically imported from outside src/lib/cloud/ (ADR 0008), so load it dynamically,
    // exactly the way the app does behind isCloud().
    const { cloudConfig } = await import('../src/lib/cloud/auth.js')
    const config = cloudConfig({ VITE_SUPABASE_URL: raw, VITE_SUPABASE_PUBLISHABLE_KEY: publishable })
    expect(config.url).toBe('https://right-project.supabase.co')
    expect(`${config.url}/auth/v1`).toBe('https://right-project.supabase.co/auth/v1')
  }, 60_000)

  it('builds a pinned origin with the default port spelled out', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(0)
      const js = readdirSync(out, { recursive: true }).filter(file => file.endsWith('.js'))
        .map(file => readFileSync(join(out, file), 'utf8')).join('\n')
      expect(js.includes('https://right-project.supabase.co:443')).toBe(true)
      expect(js.includes('OPENGYM_EXPECTED_SUPABASE_URL')).toBe(false)
    }, { url: 'https://right-project.supabase.co:443', expected: 'https://right-project.supabase.co' })
  }, 60_000)

  it('fails closed: a production release build without the owner-approved pin writes nothing', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('OPENGYM_CLOUD_RELEASE=production requires OPENGYM_EXPECTED_SUPABASE_URL')).toBe(true)
      expect(existsSync(out)).toBe(false)
    }, { url: 'https://real-looking-project.supabase.co', release: 'production' })
  }, 60_000)

  it('fails closed: a rejected production build leaves no earlier bundle to deploy', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('OPENGYM_CLOUD_RELEASE=production requires OPENGYM_EXPECTED_SUPABASE_URL')).toBe(true)
      expect(existsSync(out)).toBe(false)
    }, { url: 'https://real-looking-project.supabase.co', release: 'production', stale: true })
  }, 60_000)

  it('removes the root-resolved output directory, not one beside the working directory', () => {
    // Vite runs with the project root as its own directory argument from anywhere; the cleanup
    // must resolve the relative outDir against that root, or "vite build frontend" from the
    // repository root would delete <repo>/dist and leave frontend/dist deployable.
    const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
    const rel = 'tmp-guard-out-dir-test'
    const besideRoot = join(frontend, rel)
    const besideCwd = join(repoRoot, rel)
    try {
      mkdirSync(besideRoot, { recursive: true })
      writeFileSync(join(besideRoot, 'stale-bundle.js'), '// artifact from an earlier successful build\n')
      mkdirSync(besideCwd, { recursive: true })
      writeFileSync(join(besideCwd, 'unrelated.txt'), 'this directory is not the build output\n')
      const inherited = { ...process.env }
      delete inherited.OPENGYM_CLOUD_RELEASE
      delete inherited.OPENGYM_EXPECTED_SUPABASE_URL
      delete inherited.VITE_EDITION
      delete inherited.VITE_SUPABASE_URL
      delete inherited.VITE_SUPABASE_PUBLISHABLE_KEY
      const result = spawnSync(process.execPath, [vite, 'build', 'frontend', '--outDir', rel, '--logLevel', 'error', '--bypass-lock'], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...inherited, NODE_ENV: 'production', VITE_EDITION: 'cloud',
          VITE_SUPABASE_URL: 'https://right-project.supabase.co',
          VITE_SUPABASE_PUBLISHABLE_KEY: publishable,
          OPENGYM_CLOUD_RELEASE: 'production' },
      })
      expect(result.status).toBe(1)
      expect(result.stderr.includes('OPENGYM_CLOUD_RELEASE=production requires OPENGYM_EXPECTED_SUPABASE_URL')).toBe(true)
      expect(existsSync(besideRoot)).toBe(false)
      expect(existsSync(join(besideCwd, 'unrelated.txt'))).toBe(true)
    } finally {
      rmSync(besideRoot, { recursive: true, force: true })
      rmSync(besideCwd, { recursive: true, force: true })
    }
  }, 60_000)

  it('fails closed: a production release build cannot bypass the pin with a wrong value', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('VITE_SUPABASE_URL does not match OPENGYM_EXPECTED_SUPABASE_URL')).toBe(true)
      expect(existsSync(out)).toBe(false)
    }, { url: 'https://wrong-project.supabase.co', expected: 'https://right-project.supabase.co', release: 'production' })
  }, 60_000)

  it.each([
    // null, not undefined: a default parameter fills in an explicitly passed undefined.
    ['unset', null],
    ['misspelled', 'Cloud'],
  ])('fails closed: a production release build with the edition %s offers no sign-in', (_kind, edition) => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('OPENGYM_CLOUD_RELEASE=production requires VITE_EDITION=cloud')).toBe(true)
      expect(existsSync(out)).toBe(false)
    }, { url: 'https://right-project.supabase.co', expected: 'https://right-project.supabase.co', release: 'production', edition })
  }, 60_000)

  it('rejects a publishable key with leading or trailing whitespace', () => {
    cloudBuild(` ${publishable} `, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('VITE_SUPABASE_PUBLISHABLE_KEY has leading or trailing whitespace')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    })
  }, 60_000)

  it('rejects an unpinned Cloud origin with a path: the raw text is what ships', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('VITE_SUPABASE_URL must be a bare HTTPS origin exactly as written, pinned or not')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    }, { url: 'https://public-config.example/auth' })
  }, 60_000)

  it.each([
    'prod', '', 'staging',
  ])('rejects a release flag that is not exactly "production" (%j)', value => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(1)
      expect(result.stderr.includes('OPENGYM_CLOUD_RELEASE, when set, must be exactly "production"')).toBe(true)
      expect(readdirSync(out)).toEqual([])
    }, { release: value })
  }, 60_000)

  it('builds a production release with the pin, the key and the matching origin', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(0)
      const js = readdirSync(out, { recursive: true }).filter(file => file.endsWith('.js'))
        .map(file => readFileSync(join(out, file), 'utf8')).join('\n')
      expect(js.includes('https://right-project.supabase.co')).toBe(true)
      expect(js.includes('OPENGYM_EXPECTED_SUPABASE_URL')).toBe(false)
      expect(js.includes('OPENGYM_CLOUD_RELEASE')).toBe(false)
    }, { url: 'https://right-project.supabase.co', expected: 'https://right-project.supabase.co', release: 'production' })
  }, 60_000)
})
