import { describe, expect, it, vi } from 'vitest'
import { build as viteBuild } from 'vite'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openPoints } from '../src/lib/cloud/legal.js'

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

// The real path: the guard refuses a root reached through a link, and macOS keeps its temp directory behind one.
const sandbox = (prefix = 'og-outdir-guard-') => realpathSync(mkdtempSync(join(tmpdir(), prefix)))

function cloudBuild(key, inspect, { url = 'https://public-config.example', expected, release, edition = 'cloud', stale, legal, besideCwd, out: customOut } = {}) {
  // Production can only clear root/dist. Use a disposable Vite project for flagged tests, never
  // the real checkout’s dist. The unflagged tests still build and inspect the full frontend.
  const fixture = release === undefined ? null : sandbox('og-release-guard-')
  const root = fixture ? join(fixture, 'proj') : frontend
  const out = customOut ?? (fixture ? join(root, 'dist') : mkdtempSync(join(frontend, 'tmp-cloud-bundle-')))
  try {
    if (fixture) {
      fixtureApp(root)
      mkdirSync(out, { recursive: true })
      fixtureConfig(root)
    }
    if (besideCwd) sentinel(join(fixture, 'dist'), 'unrelated.txt')
    // A test that does not name a release or Cloud variable must not inherit one from the
    // process running Vitest; every one of them is set (or deleted) per test below.
    const inherited = { ...process.env }
    delete inherited.OPENGYM_CLOUD_RELEASE
    delete inherited.OPENGYM_EXPECTED_SUPABASE_URL
    delete inherited.VITE_EDITION
    delete inherited.VITE_LEGAL_EFFECTIVE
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
    const target = fixture && !customOut ? 'dist' : out
    const result = spawnSync(process.execPath, [vite, 'build', root, '--outDir', target, '--logLevel', 'error', '--bypass-lock',
      ...(fixture ? ['--configLoader', 'native'] : [])], {
      cwd: fixture ?? frontend,
      encoding: 'utf8',
      env: {
        ...inherited, NODE_ENV: 'production',
        ...(edition !== null ? { VITE_EDITION: edition } : {}),
        ...(legal !== undefined ? { VITE_LEGAL_EFFECTIVE: legal } : {}),
        VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key,
        SUPABASE_SECRET_KEY: privileged, SUPABASE_SERVICE_ROLE_KEY: serviceRole,
        ...(expected !== undefined ? { OPENGYM_EXPECTED_SUPABASE_URL: expected } : {}),
        ...(release !== undefined ? { OPENGYM_CLOUD_RELEASE: release } : {}),
      },
    })
    if (result.error) throw result.error
    inspect(result, out, fixture)
  } finally {
    if (fixture) rmSync(fixture, { recursive: true, force: true })
    else if (!customOut) rmSync(out, { recursive: true, force: true })
  }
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
    // A different CWD also has a dist. Only the Vite fixture’s root-relative dist may be cleared.
    cloudBuild(publishable, (result, out, fixture) => {
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('OPENGYM_CLOUD_RELEASE=production requires OPENGYM_EXPECTED_SUPABASE_URL')
      expect(existsSync(out)).toBe(false)
      expect(existsSync(join(fixture, 'dist', 'unrelated.txt'))).toBe(true)
    }, { release: 'production', stale: true, besideCwd: true })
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

// The fail-closed production cleanup may only clear a dedicated, disposable output directory:
// the directory a successful build would replace outright, and nothing else. These call the
// `publicCloudConfig` hook directly with synthetic sentinel directories under the system temp
// dir — the same way both review findings were reproduced — so every preservation setting can be
// expressed exactly, including `build.write: false`, which the vite CLI cannot pass. Sentinel
// files stand in for unrelated, shared, external and symlinked content that no rejected build may
// ever delete.
const { default: viteConfig } = await import('../vite.config.js')
const guard = viteConfig.plugins.find(plugin => plugin.name === 'opengym-public-cloud-config')

const sentinel = (dir, name = 'sentinel.txt') => {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  writeFileSync(file, 'synthetic sentinel; a rejected build must not delete this\n')
  return file
}
const pinnedEnv = {
  VITE_EDITION: 'cloud',
  VITE_SUPABASE_URL: 'https://right-project.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY: publishable,
}

// Runs the guard's configResolved hook the way Vite would, with the release flag and the pin
// taken from process env exactly as the real build reads them. Returns the thrown message, or
// null when the configuration was accepted. Pass null (not undefined) for "unset": a default
// parameter fills in an explicitly passed undefined.
function runGuard({ root, outDir, build = {}, release = 'production', expected = 'https://right-project.supabase.co', env = pinnedEnv }) {
  const savedRelease = process.env.OPENGYM_CLOUD_RELEASE
  const savedExpected = process.env.OPENGYM_EXPECTED_SUPABASE_URL
  try {
    if (release === null) delete process.env.OPENGYM_CLOUD_RELEASE
    else process.env.OPENGYM_CLOUD_RELEASE = release
    if (expected === null) delete process.env.OPENGYM_EXPECTED_SUPABASE_URL
    else process.env.OPENGYM_EXPECTED_SUPABASE_URL = expected
    guard.configResolved({ env, build: { outDir, ...build }, root })
    return null
  } catch (error) {
    return error.message
  } finally {
    if (savedRelease === undefined) delete process.env.OPENGYM_CLOUD_RELEASE
    else process.env.OPENGYM_CLOUD_RELEASE = savedRelease
    if (savedExpected === undefined) delete process.env.OPENGYM_EXPECTED_SUPABASE_URL
    else process.env.OPENGYM_EXPECTED_SUPABASE_URL = savedExpected
  }
}

// The reason a production build's output settings are refused: it may not clear that directory.
const refused = /dedicated disposable build output directory/

// Use the real, resolved Vite output settings with only synthetic HTML and a synthetic Cloud origin.
function buildFixture(root, build = {}, environments) {
  return viteBuild({ configFile: false, root, publicDir: false, logLevel: 'silent', plugins: [guard], build, environments })
}

function fixtureApp(root) {
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'index.html'), '<!doctype html><script type="module" src="/entry.js"></script>')
  writeFileSync(join(root, 'entry.js'), 'document.body.dataset.origin = import.meta.env.VITE_SUPABASE_URL')
}

// A config file with only the guard in it, for a fixture built by the vite command.
function fixtureConfig(root) {
  writeFileSync(join(root, 'vite.config.mjs'), `
    import app from ${JSON.stringify(new URL('../vite.config.js', import.meta.url).href)};
    export default { plugins: app.plugins.filter(p => p.name === 'opengym-public-cloud-config') };
  `)
}

describe('the production cleanup may only clear a dedicated, disposable output directory', () => {
  it.each([
    ['Rolldown override', out => ({ rolldownOptions: { output: { dir: out } } })],
    ['Rollup compatibility alias', out => ({ rollupOptions: { output: { dir: out } } })],
    ['output array', out => ({ rolldownOptions: { output: [{ dir: out }] } })],
  ])('refuses a production %s without removing its prior bundle or unrelated nominal dist', async (_label, options) => {
    const base = sandbox()
    try {
      const root = join(base, 'proj'), shared = join(base, 'shared'), dist = join(root, 'dist')
      fixtureApp(root)
      for (const [name, value] of Object.entries(pinnedEnv)) vi.stubEnv(name, value)
      vi.stubEnv('OPENGYM_CLOUD_RELEASE', undefined)
      vi.stubEnv('OPENGYM_EXPECTED_SUPABASE_URL', undefined)
      await buildFixture(root, options(shared))
      const bundle = join(shared, 'index.html'), prior = readFileSync(bundle)
      const unrelated = sentinel(dist)
      const marker = readFileSync(unrelated)
      vi.stubEnv('OPENGYM_CLOUD_RELEASE', 'production')
      // Check on disk before matching the error, to detect cleanup of the wrong directory.
      const failure = await buildFixture(root, options(shared)).catch(error => error)
      expect(existsSync(unrelated)).toBe(true)
      expect(readFileSync(unrelated)).toEqual(marker)
      expect(readFileSync(bundle)).toEqual(prior)
      expect(failure.message).toMatch(refused)
      expect(failure.message).toContain('output overrides')
      vi.stubEnv('OPENGYM_EXPECTED_SUPABASE_URL', pinnedEnv.VITE_SUPABASE_URL)
      await expect(buildFixture(root, options(shared))).rejects.toThrow(/output overrides/)
      expect(readFileSync(bundle)).toEqual(prior)
    } finally { vi.unstubAllEnvs(); rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('clears a real prior bundle from the reserved dist on a pin failure', async () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj'), dist = join(root, 'dist')
      fixtureApp(root)
      for (const [name, value] of Object.entries(pinnedEnv)) vi.stubEnv(name, value)
      vi.stubEnv('OPENGYM_CLOUD_RELEASE', 'production')
      vi.stubEnv('OPENGYM_EXPECTED_SUPABASE_URL', pinnedEnv.VITE_SUPABASE_URL)
      await buildFixture(root)
      expect(existsSync(join(dist, 'index.html'))).toBe(true)
      vi.stubEnv('OPENGYM_EXPECTED_SUPABASE_URL', undefined)
      await expect(buildFixture(root)).rejects.toThrow(/requires OPENGYM_EXPECTED_SUPABASE_URL/)
      expect(existsSync(dist)).toBe(false)
      expect(existsSync(join(root, 'entry.js'))).toBe(true)
    } finally { vi.unstubAllEnvs(); rmSync(base, { recursive: true, force: true }) }
  })

  it('refuses a client-only Vite output override before touching either location', async () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj'), alternate = join(base, 'shared')
      fixtureApp(root)
      const first = sentinel(join(root, 'dist')), second = sentinel(alternate)
      vi.stubEnv('OPENGYM_CLOUD_RELEASE', 'production')
      vi.stubEnv('OPENGYM_EXPECTED_SUPABASE_URL', undefined)
      await expect(buildFixture(root, {}, {
        client: { build: { rolldownOptions: { output: { dir: alternate } } } },
      })).rejects.toThrow(/output overrides/)
      expect(existsSync(first)).toBe(true)
      expect(existsSync(second)).toBe(true)
    } finally { vi.unstubAllEnvs(); rmSync(base, { recursive: true, force: true }) }
  })

  it('preserves the target of an in-root symlinked output ancestor', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj'), target = join(root, 'shared')
      const kept = sentinel(join(target, 'child'))
      symlinkSync(target, join(root, 'alias'), 'junction')
      const error = runGuard({ root, outDir: 'alias/child', expected: null })
      expect(existsSync(kept)).toBe(true)
      expect(error).toMatch(refused)
      expect(error).toContain('symbolic link')
    } finally { rmSync(base, { recursive: true, force: true }) }
  })

  it.each([
    ['a linked project root', 'linked-proj', base => [join(base, 'proj'), join(base, 'linked-proj')]],
    ['a project root below a linked directory', 'linked-base/proj', base => [join(base, 'real-base'), join(base, 'linked-base')]],
  ])('refuses %s, sparing the dist of the tree it leads to', async (_label, rootPath, link) => {
    const base = sandbox()
    try {
      const [target, alias] = link(base)
      const project = rootPath === 'linked-proj' ? target : join(target, 'proj')
      fixtureApp(project)
      const kept = sentinel(join(project, 'dist'))
      symlinkSync(target, alias, 'junction')
      vi.stubEnv('OPENGYM_CLOUD_RELEASE', 'production')
      vi.stubEnv('OPENGYM_EXPECTED_SUPABASE_URL', undefined)
      // Through the real Vite build, so the root is the one Vite hands the guard.
      const failure = await buildFixture(join(base, rootPath)).catch(error => error)
      expect(existsSync(kept)).toBe(true)
      expect(failure.message).toMatch(refused)
      expect(failure.message).toContain('reached through a symbolic link')
    } finally { vi.unstubAllEnvs(); rmSync(base, { recursive: true, force: true }) }
  })

  it('refuses a build run from inside a linked checkout, sparing its dist', () => {
    const base = sandbox()
    try {
      const project = join(base, 'proj'), alias = join(base, 'linked-proj')
      fixtureApp(project)
      fixtureConfig(project)
      const kept = sentinel(join(project, 'dist'))
      symlinkSync(project, alias, 'junction')
      // As `cd linked-proj && npm run build` starts it: no root argument, a working directory the
      // system has already resolved, and the link's name only in PWD.
      const result = spawnSync(process.execPath, [vite, 'build', '--logLevel', 'error', '--configLoader', 'native'], {
        cwd: alias, encoding: 'utf8',
        env: { ...process.env, NODE_ENV: 'production', PWD: alias, OPENGYM_CLOUD_RELEASE: 'production', OPENGYM_EXPECTED_SUPABASE_URL: '' },
      })
      expect(existsSync(kept)).toBe(true)
      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain('reached through a symbolic link')
      // The refusal names the path that works, and building from there gets past this check.
      expect(result.stderr).toContain(`Build from its real path instead: ${project}`)
      expect(runGuard({ root: project, outDir: 'dist' })).toBe(null)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it.each(['src', 'data', 'shared', 'nested/dist'])('refuses an arbitrary in-root %s instead of treating it as disposable', outDir => {
    const base = sandbox()
    try {
      const root = join(base, 'proj'), kept = sentinel(join(root, outDir))
      const error = runGuard({ root, outDir, expected: null })
      expect(existsSync(kept)).toBe(true)
      expect(error).toMatch(refused)
      expect(error).toContain('Vite root’s dist directory')
    } finally { rmSync(base, { recursive: true, force: true }) }
  })
  it('clears its own stale output when a production preflight fails', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      const stale = sentinel(join(root, 'dist'), 'stale-bundle.js')
      const keep = sentinel(root, 'unrelated-source.js')
      const error = runGuard({ root, outDir: 'dist', expected: null })
      expect(error).toContain('OPENGYM_CLOUD_RELEASE=production requires OPENGYM_EXPECTED_SUPABASE_URL')
      expect(existsSync(stale)).toBe(false)
      expect(existsSync(keep)).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('accepts a valid production build and touches nothing', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      const stale = sentinel(join(root, 'dist'), 'stale-bundle.js')
      expect(runGuard({ root, outDir: 'dist' })).toBeNull()
      expect(existsSync(stale)).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('rejects build.write: false without deleting anything', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      const kept = sentinel(join(root, 'dist'))
      const error = runGuard({ root, outDir: 'dist', build: { write: false } })
      expect(error).toMatch(refused)
      expect(error).toContain('build.write is false')
      expect(existsSync(kept)).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('rejects build.emptyOutDir: false without deleting anything', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      const kept = sentinel(join(root, 'dist'))
      const error = runGuard({ root, outDir: 'dist', build: { emptyOutDir: false } })
      expect(error).toMatch(refused)
      expect(error).toContain('build.emptyOutDir is false')
      expect(existsSync(kept)).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('rejects a shared or external output directory without deleting anything', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      mkdirSync(root, { recursive: true })
      const kept = sentinel(join(base, 'shared-dist'))
      const error = runGuard({ root, outDir: join(base, 'shared-dist') })
      expect(error).toMatch(refused)
      expect(error).toContain('outside the project root')
      expect(existsSync(kept)).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('rejects the project root itself as the output directory', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      const kept = sentinel(root, 'the-project-root.txt')
      const error = runGuard({ root, outDir: '.' })
      expect(error).toMatch(refused)
      expect(error).toContain('project root itself')
      expect(existsSync(kept)).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('rejects an output directory above the project root', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      mkdirSync(root, { recursive: true })
      const kept = sentinel(join(base, 'above'))
      const error = runGuard({ root, outDir: '..' })
      expect(error).toMatch(refused)
      expect(error).toContain('above the project root')
      expect(existsSync(kept)).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('rejects an output directory that is a symbolic link, sparing its target', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      mkdirSync(root, { recursive: true })
      const target = join(base, 'shared-target')
      const kept = sentinel(target)
      symlinkSync(target, join(root, 'dist'), 'dir')
      const error = runGuard({ root, outDir: 'dist' })
      expect(error).toMatch(refused)
      expect(error).toContain('symbolic link')
      expect(existsSync(kept)).toBe(true)
      expect(existsSync(join(root, 'dist'))).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('never removes a file a symlink inside the output directory points at', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      const outside = sentinel(join(base, 'outside'), 'outside.txt')
      const out = join(root, 'dist')
      mkdirSync(out, { recursive: true })
      writeFileSync(join(out, 'stale-bundle.js'), '// artifact from an earlier successful build\n')
      symlinkSync(outside, join(out, 'linked.txt'))
      const error = runGuard({ root, outDir: 'dist', expected: null })
      expect(error).toContain('OPENGYM_CLOUD_RELEASE=production requires OPENGYM_EXPECTED_SUPABASE_URL')
      expect(existsSync(out)).toBe(false)
      expect(existsSync(outside)).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('resolves a relative outDir against the project root, not the working directory', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      const underRoot = sentinel(join(root, 'dist'), 'stale-bundle.js')
      const besideCwd = sentinel(join(base, 'dist'), 'unrelated.txt')
      const error = runGuard({ root, outDir: 'dist', expected: null })
      expect(error).toContain('OPENGYM_CLOUD_RELEASE=production requires OPENGYM_EXPECTED_SUPABASE_URL')
      expect(existsSync(underRoot)).toBe(false)
      expect(existsSync(besideCwd)).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('leaves permissive non-production builds alone', () => {
    const base = sandbox()
    try {
      const root = join(base, 'proj')
      const kept = sentinel(join(root, 'dist'))
      const error = runGuard({
        root, outDir: 'dist', release: null, expected: null,
        build: { emptyOutDir: false },
        env: { ...pinnedEnv, VITE_SUPABASE_URL: 'https://preview-placeholder.supabase.co' },
      })
      expect(error).toContain('Known placeholder Supabase origin')
      expect(existsSync(kept)).toBe(true)
    } finally { rmSync(base, { recursive: true, force: true }) }
  }, 20_000)

  it('rejects a production build aimed at a shared external directory, end to end', () => {
    const shared = mkdtempSync(join(tmpdir(), 'og-shared-dist-'))
    try {
      writeFileSync(join(shared, 'stale-bundle.js'), '// artifact from an earlier successful build\n')
      cloudBuild(publishable, (result, out) => {
        expect(result.status).toBe(1)
        expect(result.stderr).toMatch(refused)
        expect(result.stderr).toContain('outside the project root')
        expect(existsSync(join(out, 'stale-bundle.js'))).toBe(true)
      }, {
        url: 'https://right-project.supabase.co', expected: 'https://right-project.supabase.co',
        release: 'production', out: shared,
      })
    } finally { rmSync(shared, { recursive: true, force: true }) }
  }, 60_000)
})

describe('the legal pages in a build', () => {
  const text = out => readdirSync(join(out, 'assets')).filter(f => f.endsWith('.js')).map(f => readFileSync(join(out, 'assets', f), 'utf8')).join('\n')
  it('are not in a build that does not ask for them', () => {
    cloudBuild(publishable, (result, out) => {
      expect(result.status).toBe(0)
      expect(text(out)).not.toContain('Effective date: ')
    })
  }, 120000)
  it('are refused as a draft in production, with a bad date, and while a point is open', () => {
    const url = 'https://public-config.example'
    cloudBuild(publishable, r => { expect(r.status).not.toBe(0); expect(r.stderr).toContain('draft legal pages') }, { legal: 'draft', release: 'production', expected: url })
    cloudBuild(publishable, r => { expect(r.status).not.toBe(0); expect(r.stderr).toContain('YYYY-MM-DD') }, { legal: 'soon' })
    if (openPoints().length) cloudBuild(publishable, r => { expect(r.status).not.toBe(0); expect(r.stderr).toContain('open points') }, { legal: '2027-01-31' })
  }, 120000)
})
