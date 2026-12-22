import { createReadStream, readFileSync, writeFileSync, existsSync, lstatSync, realpathSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { bootAssets, lazyAssets, stampSw } from './scripts/sw-stamp.mjs'
import { noMediapipeTelemetry } from './scripts/vite-no-mediapipe-telemetry.mjs'
import { picturesFor } from './src/lib/exercise-pictures.js'
import { legalProblem } from './src/lib/cloud/legal.js'

const backend = process.env.API_TARGET || 'http://127.0.0.1:3000'
// The API refuses a state-changing request that a browser sent from anywhere other than its own
// ORIGIN (the CSRF guard in api/server.js). The dev server is on a different port, so the page's
// real Origin is not ORIGIN — modern browsers get through on Sec-Fetch-Site: same-origin, and
// presenting the expected Origin here covers the ones that don't send it. Match your .env if you
// changed ORIGIN: API_ORIGIN=https://gym.example.com npm run dev
const apiOrigin = process.env.API_ORIGIN || 'http://localhost:8080'
// Exercise media: served straight from catalogue/media in dev (see catalogueMedia below), or
// proxied to a server of your choice with MEDIA_TARGET.
const media = process.env.MEDIA_TARGET
const catalogue = resolve(fileURLToPath(new URL('.', import.meta.url)), '../catalogue')

// In dev use the same validated rows as the sheet. Resolve paths from those
// records only, never by appending arbitrary URLs to the catalogue directory.
function extraMedia(folder) {
  const root = join(catalogue, folder)
  const path = join(root, 'index.json')
  if (!existsSync(path)) return
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  const index = {}
  const files = new Map()
  for (const id of Object.keys(manifest)) {
    if (!/^\d{4,5}$/.test(id) || !existsSync(join(catalogue, 'exercises', id + '.json'))) continue
    for (const row of picturesFor(manifest, id)) {
      if (row.kind === 'video' && folder !== 'demos') continue
      const names = [row.f, row.poster].filter(Boolean)
      if (!names.every(name => lstatSync(join(root, name), { throwIfNoEntry: false })?.isFile())) continue
      for (const name of names) files.set(name, join(root, name))
      ;(index[id] ||= []).push(row)
    }
  }
  return { files, json: JSON.stringify(index) }
}

function serveExtra(req, res, assets, name) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
  if (!assets) return res.writeHead(404).end()
  res.setHeader('Cache-Control', 'no-cache')
  if (name === 'index.json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Content-Length', Buffer.byteLength(assets.json))
    return res.end(req.method === 'HEAD' ? undefined : assets.json)
  }
  const path = assets.files.get(name)
  const stat = path && lstatSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile()) return res.writeHead(404).end()
  const { size } = stat
  let start = 0, end = size - 1
  res.setHeader('Accept-Ranges', 'bytes')
  const range = req.method === 'GET' && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
    if (range[1] && range[2]) end = Math.min(end, Number(range[2]))
    if (start > end) return res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end()
    res.statusCode = 206
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
  }
  res.setHeader('Content-Type', name.endsWith('.webp') ? 'image/webp' : name.endsWith('.webm') ? 'video/webm' : 'video/mp4')
  res.setHeader('Content-Length', end - start + 1)
  if (req.method === 'HEAD') return res.end()
  const stream = createReadStream(path, { start, end })
  res.on('close', () => stream.destroy())
  stream.on('error', () => res.destroy()).pipe(res)
}

const catalogueMedia = {
  name: 'opengym-catalogue-media',
  configureServer(server) {
    const cloud = server.config.env.VITE_EDITION === 'cloud'
    const extras = new Map()
    const dirs = { '/exercise-media/still/': ['still', '.webp'], '/exercise-media/clip/': ['clip', '.mp4'] }
    const root = join(catalogue, 'media')
    server.middlewares.use((req, res, next) => {
      const path = req.url.split('?')[0]
      if (!/^\/exercise-(media|photos|demos)(\/|$)/.test(path)) return next()
      // No commercial manifest is approved here. Block before the optional proxy too.
      if (cloud) return res.writeHead(404).end()
      const extra = /^\/exercise-(photos|demos)\/(.*)$/.exec(path)
      if (extra) {
        const [, folder, name] = extra
        if (!extras.has(folder)) extras.set(folder, extraMedia(folder))
        return serveExtra(req, res, extras.get(folder), name)
      }
      if (media) return next()
      const prefix = Object.keys(dirs).find(p => req.url.startsWith(p))
      if (!prefix) return next()
      const [dir, ext] = dirs[prefix]
      const name = path.slice(prefix.length)
      const file = join(root, dir, name)
      if (!/^\d{4,5}\.(webp|mp4)$/.test(name) || !name.endsWith(ext) || !existsSync(file)) { res.statusCode = 404; return res.end() }
      res.setHeader('Content-Type', ext === '.mp4' ? 'video/mp4' : 'image/webp')
      res.end(readFileSync(file))
    })
  }
}

// Ship the pinned saved-check dependency's full ISC license and third-party notices with
// each build, including Cloud and custom outDirs. Missing package notice fails the build.
const pulsoiconNotice = {
  name: 'opengym-pulsoicon-notice',
  apply: 'build',
  buildStart() {
    this.emitFile({
      type: 'asset', fileName: 'pulsoicon-core-license.txt',
      source: readFileSync(new URL('./node_modules/pulsoicon-core/LICENSE', import.meta.url)),
    })
  },
}

// Optional web analytics (Umami). Injected only when BOTH vars are set at build time,
// so a plain `npm run build` — and every self-hosted install — stays telemetry-free.
// Set for the public instance: VITE_UMAMI_SRC=https://stats.example/script.js VITE_UMAMI_ID=<uuid>
const umamiSrc = process.env.VITE_UMAMI_SRC
const umamiId = process.env.VITE_UMAMI_ID

const umami = {
  name: 'opengym-umami',
  transformIndexHtml() {
    if (!umamiSrc || !umamiId) return
    return [{
      tag: 'script',
      attrs: { defer: true, src: umamiSrc, 'data-website-id': umamiId },
      injectTo: 'head'
    }]
  }
}

// The service worker's cache is named after the build (public/sw.js carries a `__BUILD__`
// placeholder): a deploy is then a new worker with its own cache, and the previous build's
// shell and chunks are dropped on activate instead of piling up under one fixed name. The
// stamp is a hash of the built index.html — it changes exactly when the bundle does.
// The directory is the one this build wrote to (`--outDir` included), not a fixed ./dist/: a
// build into a private outDir left `__BUILD__` unstamped in its sw.js.
// The worker also gets the build's code that loads on demand (`__LAZY__`, scripts/sw-stamp.mjs),
// so it is there offline before the page has ever needed it.
let outDir = fileURLToPath(new URL('./dist/', import.meta.url))
let lazy = [], boot = []
const swStamp = {
  name: 'opengym-sw-stamp',
  apply: 'build',
  configResolved(config) { outDir = resolve(config.root, config.build.outDir) },
  // After Vite's own CSS step, which drops the chunks that held only a stylesheet: listed here,
  // such a chunk is a 404 at install, and a required one keeps the worker from ever installing.
  generateBundle: { order: 'post', handler(_, bundle) { lazy = lazyAssets(bundle); boot = bootAssets(bundle) } },
  closeBundle() {
    const html = join(outDir, 'index.html'), sw = join(outDir, 'sw.js')
    if (!existsSync(html) || !existsSync(sw)) return
    const stamp = createHash('sha256').update(readFileSync(html)).digest('hex').slice(0, 10)
    writeFileSync(sw, stampSw(readFileSync(sw, 'utf8'), { stamp, lazy, boot }))
  }
}

// The version people are asked for in #install-help and on every bug report. Read from
// package.json so it cannot drift from the release it was built in, and inlined at build
// time so no runtime fetch is involved.
//
// APP_BUILD, when the build sets it, is appended as "1.3.8+<build>". A packaged build carries a
// version its package.json cannot know — every image built between two releases reports the same
// number, so the one question a bug report turns on, "which build were you running?", had no
// answer from inside the app. Unset (the ordinary case, and every upstream build) it changes
// nothing: the string is exactly package.json's version.
const pkgVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const appVersion = process.env.APP_BUILD ? `${pkgVersion}+${process.env.APP_BUILD}` : pkgVersion

// Vite inlines public env at build time, before the runtime Cloud config can reject a key.
// Check resolved env (including .env files) before any public assets can be written.

// A Cloud origin pin is a bare HTTPS origin exactly as written: scheme, host, optional port and
// at most one trailing slash. WHATWG URL silently drops empty '?' and '#' delimiters, trims
// whitespace, rewrites '\' as '/', collapses dot segments and removes the default port, while
// the runtime Cloud config ships the raw text and builds its auth endpoints onto it. Accept
// only raw text the parser would not change at all; the default port may be spelled out,
// because the runtime keeps it as written.
const httpsOrigin = raw => {
  if (typeof raw !== 'string' || !raw) return null
  let u
  try { u = new URL(raw) } catch { return null }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null
  // A terminal dot survives parsing and still resolves in DNS, so "project.supabase.co." is a
  // second spelling of the same host. No real project origin carries one; reject it.
  if (u.hostname.endsWith('.')) return null
  if (u.pathname !== '/' && u.pathname !== '') return null
  const forms = [`https://${u.hostname}`, `https://${u.hostname}/`, `https://${u.hostname}:443`, `https://${u.hostname}:443/`]
  if (u.port) forms.push(`https://${u.hostname}:${u.port}`, `https://${u.hostname}:${u.port}/`)
  return forms.includes(raw) ? u.origin : null
}

// Production has one reserved output, <Vite root>/dist (also the Worker's assets directory).
// Being somewhere inside root does not make a directory safe to delete. Vite can also replace
// build.outDir via Rolldown, so reject that entire output configuration rather than guess which
// destinations it will use. Check the path itself, not merely where a symlink ultimately leads.
const disposableOutputDir = (root, build) => {
  if (build.write === false)
    return { refuse: 'build.write is false: the build writes no output of its own to clear' }
  if (build.emptyOutDir === false)
    return { refuse: 'build.emptyOutDir is false: what the output directory holds is preserved on purpose' }
  if (build.rolldownOptions?.output != null || build.rollupOptions?.output != null)
    return { refuse: 'Rolldown/Rollup output overrides (including arrays) are unsupported for production' }
  const out = resolve(root, build.outDir)
  const below = relative(root, out)
  if (!below) return { refuse: 'build.outDir is the project root itself' }
  const parts = below.split(sep)
  if (isAbsolute(below) || parts[0] === '..') {
    const back = relative(out, root)
    return { refuse: !isAbsolute(back) && back.split(sep)[0] !== '..'
      ? 'build.outDir is above the project root' : 'build.outDir is outside the project root' }
  }
  let component = realpathSync(root)
  for (const part of parts) {
    component = join(component, part)
    const stat = lstatSync(component, { throwIfNoEntry: false })
    if (!stat) break
    if (stat.isSymbolicLink()) return { refuse: 'build.outDir contains a symbolic link below the project root' }
    if (!stat.isDirectory()) return { refuse: 'build.outDir contains a non-directory path below the project root' }
  }
  if (below !== 'dist') return { refuse: 'build.outDir must be the Vite root’s dist directory, reserved for build artifacts' }
  return { outDir: out }
}

// A root named through a symbolic link, or below one, would put the reserved dist in some other tree.
// No exception for links the system itself makes, such as /tmp on macOS: nothing here can tell them from
// one that leads to another checkout, and the refusal names the path that works.
const linked = path => { const named = resolve(path); return realpathSync(named) !== named }
// The shell's own name for the project root, when the build was started from inside it. The working
// directory is already resolved by then, so a link the shell went through shows only in PWD.
const shellRoot = root => {
  const pwd = process.env.PWD
  try { return pwd && realpathSync(pwd) === realpathSync(root) ? pwd : root } catch { return root }
}

const publicCloudConfig = {
  name: 'opengym-public-cloud-config',
  apply: 'build',
  configResolved({ env, build, root, environments = {}, inlineConfig = {} }) {
    const releaseFlag = process.env.OPENGYM_CLOUD_RELEASE
    if (releaseFlag !== undefined && releaseFlag !== 'production')
      throw new Error('OPENGYM_CLOUD_RELEASE, when set, must be exactly "production"')
    let output
    if (releaseFlag === 'production') {
      // Vite follows links before it sets `root`, so the root the build was started with counts too.
      if ([root, inlineConfig.root ?? root, shellRoot(root)].some(linked))
        throw new Error(`OPENGYM_CLOUD_RELEASE=production requires a dedicated disposable build output directory: the project root is reached through a symbolic link; nothing was deleted. Build from its real path instead: ${realpathSync(root)}`)
      // Vite uses per-environment build options when provided. Validate all destinations
      // before a failed configuration can clear even the nominal one.
      for (const options of [build, ...Object.values(environments).map(environment => environment.build)]) {
        output = disposableOutputDir(root, options)
        if (output.refuse)
          throw new Error(`OPENGYM_CLOUD_RELEASE=production requires a dedicated disposable build output directory: ${output.refuse}; nothing was deleted`)
      }
    }
    const failClosed = message => {
      if (output) {
        try { rmSync(output.outDir, { recursive: true, force: true }) }
        catch (cause) { throw new Error(`${message}; could not clear prior production output, do not package or deploy it`, { cause }) }
      }
      throw new Error(message)
    }
    for (const [name, value] of Object.entries(env)) {
      if (typeof value !== 'string') continue
      const key = value.trim()
      let privileged = key.startsWith('sb_secret_')
      const jwt = /^[\w-]+\.([\w-]+)\.[\w-]+$/.exec(key)
      if (jwt) {
        try { privileged ||= JSON.parse(Buffer.from(jwt[1], 'base64url').toString()).role === 'service_role' }
        catch { /* not a JWT payload */ }
      }
      if (privileged) failClosed(`Privileged Supabase credential in ${name}; use only publishable config in a browser build`)
    }
    // The legal pages go in force only with a date, and only once nothing in them is still open
    // for the lawyer or the owner (src/lib/cloud/legal.js).
    const legal = env.VITE_EDITION === 'cloud' ? legalProblem(env.VITE_LEGAL_EFFECTIVE, { production: releaseFlag === 'production' }) : null
    if (legal) failClosed('VITE_LEGAL_EFFECTIVE: ' + legal)
    // A Cloud build's Supabase origin must be a real project. The deployed production bundle of
    // 2026-12-21 inlined https://preview-placeholder.supabase.co, a host that does not resolve,
    // because nothing compared the build environment against the deployment target
    // (docs/release/RELEASE-GATE-EVIDENCE-2026-12-21.md). Known placeholder origins fail
    // outright. A pinned build (OPENGYM_EXPECTED_SUPABASE_URL, process env only, never inlined)
    // must carry exactly that bare HTTPS origin and a public key to sign in with, so a build
    // against the wrong project, a malformed value or a sign-in-less bundle cannot ship. The
    // bare-origin contract is on the raw text, not the parsed URL: the runtime ships the raw
    // string, and a URL parser silently rewrites empty delimiters, whitespace, dot segments and
    // backslashes that break the concatenated auth endpoints. Staging and default builds set
    // no pin and are unaffected; an unpinned build's unparseable origin stays the runtime
    // Cloud config's to reject, as before, but a parseable HTTPS one must still be bare raw
    // text for the same concatenation reason.
    //
    // OPENGYM_CLOUD_RELEASE=production marks the explicit production release path
    // (cloudflare/ironvane-preview/README.md "Deploy production"): it fails closed and requires
    // the Cloud edition and the owner-approved pin, so an unpinned production build, a
    // default-edition artifact without sign-in or a build against an unverified origin cannot
    // produce artifacts. A failed Cloud-configuration check also clears the reserved output.
    // Refused output settings and an invalid flag leave existing files alone. No other flag
    // value is accepted, so a typo or blank flag cannot silently downgrade the guard.
    const urlRaw = typeof env.VITE_SUPABASE_URL === 'string' ? env.VITE_SUPABASE_URL : ''
    const expectedRaw = process.env.OPENGYM_EXPECTED_SUPABASE_URL
    const expected = typeof expectedRaw === 'string' ? expectedRaw.trim() : ''
    const keyRaw = env.VITE_SUPABASE_PUBLISHABLE_KEY
    const key = typeof keyRaw === 'string' ? keyRaw.trim() : ''
    if (urlRaw.trim() && typeof keyRaw === 'string' && keyRaw !== key)
      failClosed('VITE_SUPABASE_PUBLISHABLE_KEY has leading or trailing whitespace; the bundle inlines the raw text, so pass the key exactly')
    if (urlRaw.trim()) {
      let parsed = null
      try { parsed = new URL(urlRaw.trim()) } catch { /* an unpinned build's malformed origin is the runtime Cloud config's to reject */ }
      // A terminal dot is a second spelling of the same host; compare without it.
      if (parsed && parsed.hostname.replace(/\.$/, '') === 'preview-placeholder.supabase.co')
        failClosed('Known placeholder Supabase origin in VITE_SUPABASE_URL (preview-placeholder.supabase.co does not resolve); build with a real project origin')
      // An unpinned Cloud build ships the raw origin text too: a parseable HTTPS URL with a
      // path, a query or a parser-rewritten spelling still concatenates broken auth endpoints.
      // http on loopback stays the runtime Cloud config's to allow, for local development.
      if (parsed && !expected && parsed.protocol === 'https:' && !httpsOrigin(urlRaw))
        failClosed('VITE_SUPABASE_URL must be a bare HTTPS origin exactly as written, pinned or not: no credentials, path, query or fragment delimiters, whitespace, dot segments or other text a URL parser rewrites')
    }
    if (expectedRaw !== undefined && !expected)
      failClosed('OPENGYM_EXPECTED_SUPABASE_URL is set but blank; supply the expected HTTPS origin or unset it')
    if (releaseFlag === 'production') {
      if (!expectedRaw)
        failClosed('OPENGYM_CLOUD_RELEASE=production requires OPENGYM_EXPECTED_SUPABASE_URL: the owner-approved Supabase origin this release is built against')
      if (env.VITE_EDITION !== 'cloud')
        failClosed('OPENGYM_CLOUD_RELEASE=production requires VITE_EDITION=cloud: a production artifact without the Cloud edition offers no sign-in')
    }
    if (expected) {
      const expectedOrigin = httpsOrigin(expectedRaw)
      if (!expectedOrigin)
        failClosed('OPENGYM_EXPECTED_SUPABASE_URL must be a bare HTTPS origin exactly as written: no credentials, path, query or fragment delimiters, whitespace, dot segments or other text a URL parser rewrites')
      const urlOrigin = urlRaw.trim() ? httpsOrigin(urlRaw) : null
      if (!urlOrigin)
        failClosed(urlRaw.trim()
          ? 'VITE_SUPABASE_URL must be a bare HTTPS origin exactly as written when a build is pinned: no credentials, path, query or fragment delimiters, whitespace, dot segments or other text a URL parser rewrites'
          : 'OPENGYM_EXPECTED_SUPABASE_URL is set but VITE_SUPABASE_URL is missing; a pinned build must carry the expected origin')
      if (urlOrigin !== expectedOrigin)
        failClosed('VITE_SUPABASE_URL does not match OPENGYM_EXPECTED_SUPABASE_URL; refusing to build against the wrong project')
      if (!key)
        failClosed('OPENGYM_EXPECTED_SUPABASE_URL is set but VITE_SUPABASE_PUBLISHABLE_KEY is missing or blank; a pinned build must offer sign-in')
    }
  },
}

export default defineConfig({
  // __SEASON_CLOCK__: the seasonal QA date hook (src/lib/season-clock.js), only in a build made
  // with VITE_SEASON_CLOCK=1 for screenshots. false everywhere else, so the hook is compiled out.
  define: { __APP_VERSION__: JSON.stringify(appVersion), __SEASON_CLOCK__: JSON.stringify(process.env.VITE_SEASON_CLOCK === '1') },
  plugins: [publicCloudConfig, react(), umami, pulsoiconNotice, swStamp, catalogueMedia, noMediapipeTelemetry()],
  // Vite builds the second pose worker with a separate plugin pipeline.
  worker: { plugins: () => [noMediapipeTelemetry()] },
  // The Movement Lab's MediaPipe bundle goes through the plugins in dev too (no pre-bundling), so its
  // usage logging is stripped there as well (scripts/vite-no-mediapipe-telemetry.mjs).
  optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
  base: './',
  server: {
    // The domain code (the streak walk, starter plans, plan generator and validator, exercise
    // library, sync stamps) lives in ../api/domain and ../api; the phone build imports it. vite
    // build and vitest already reach it; the dev server needs to be told the workspace is wider
    // than frontend/.
    fs: { allow: ['..'] },
    proxy: {
      '/api': { target: backend, changeOrigin: true, headers: { Origin: apiOrigin } },
      ...(media ? {
        '/exercise-media': { target: media, changeOrigin: true }
      } : {})
    }
  },
  // The web app supports Safari 15.5 and later (iPhones that cannot update past iOS 15).
  // Vite's own default is Safari 16.4: syntax newer than 15.5 went out unlowered and one regex
  // lookbehind kept 1.4.2 on its splash there. What the transpiler cannot lower,
  // scripts/check-bundle-syntax.mjs catches (its test builds the bundle).
  build: {
    chunkSizeWarningLimit: 1500, target: ['safari15', 'chrome100', 'firefox100', 'edge100'],
    rolldownOptions: {
      input: ['index.html', 'kinelab/index.html', 'kinelab/export.html']
        .map(file => fileURLToPath(new URL(file, import.meta.url))),
    },
  },
  // Gives happy-dom tests a working localStorage on Node 24+ (#733).
  // 20 s a test, not the default 5: CI runners differ by half in speed, and tests that take 2 to 4 s
  // on one timed out on the next. A test that hangs still fails.
  // Console output goes straight out, not as a message to the main process: one still on its way when
  // a worker closed failed a run in which every test passed. Unhandled errors still fail the run.
  test: { setupFiles: ['./src/test-setup.js'], testTimeout: 20000, disableConsoleIntercept: true }
})
