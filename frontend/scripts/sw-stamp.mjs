// What vite.config.js writes into the built public/sw.js. Kept here so the worker's tests can
// stamp a copy exactly the way a build does.

// Language, instruction and exercise-name packs: a few hundred kB each, seventeen of them, and
// the worker already keeps the one in use once it has loaded. Everything else that is split off
// and loaded on demand (the photo and video ingest, the QR reader, the local Coach) is small,
// and offline it was simply missing until the page had needed it once with a network: the first
// photo after an update, added at the gym, failed.
const PACK = /[\\/]src[\\/](?:locales|instr|exercise-names)[\\/]/
// …except the English steps: every language falls back to them, they are no longer in the main
// bundle (i18n.js loads them on the first exercise opened), and left out, a phone that had not
// opened one with a network showed no steps at all offline. exercise-desc/ is not a PACK and
// stays in the list, English descriptions included.
const KEEP = /[\\/]src[\\/]instr[\\/]en\.js$/
// The Extension Lab's heavy optional library: ECharts (with zrender) for its one chart, about
// 490 kB. Most people never open it, so it is not fetched at every install; the worker's
// cache-first fetch keeps it after the first use, offline included. Only a chunk that holds it
// and no app code but the chart's own wrapper is left out: anything sharing a bundle with app
// code stays listed. sports-lib and fit-file-parser stay in the pattern for older builds: since
// N23 the app reads activity files with its own lib/fit-decode.js and lib/track-files.js, and
// the two libraries are development dependencies, used only by the parity tests.
const OPTIONAL = /[\\/]node_modules[\\/](?:echarts|zrender|@sports-alliance[\\/]sports-lib|fit-file-parser)[\\/]/
const OPTIONAL_LEAF = /[\\/]src[\\/]components[\\/]AddonTrendChart\.jsx$/
const appCode = id => !/[\\/]node_modules[\\/]/.test(id) && !OPTIONAL_LEAF.test(id)

/** The built files the worker fetches at install besides what index.html names: every chunk and
 *  stylesheet but the packs, as './assets/…' the way index.html writes them. */
export function lazyAssets(bundle) {
  const out = []
  for (const [file, item] of Object.entries(bundle)) {
    if (!/\.(?:js|css)$/.test(file)) continue
    const ids = item.type === 'chunk' ? (item.moduleIds?.length ? item.moduleIds : Object.keys(item.modules || {})) : []
    // The independent Motion studio is cached on first visit. Keep its renderer
    // and replay tools out of the tracker install even when they share vendors.
    if (file.includes('/recovery-worker-') || item.originalFileNames?.some(id => /[\\/]?kinelab[\\/]/.test(id))) continue
    if (ids.some(id => /[\\/]kinelab[\\/]/.test(id)) &&
        !ids.some(id => appCode(id) && !/[\\/]kinelab[\\/]/.test(id) && id.includes('/src/'))) continue
    if (ids.length && ids.every(id => PACK.test(id) && !KEEP.test(id))) continue
    if (ids.some(id => OPTIONAL.test(id)) && !ids.some(appCode)) continue
    out.push('./' + file)
  }
  return out.sort()
}

/** The worker with its build stamp and its list in place of the two placeholders. */
export function stampSw(source, { stamp, lazy = [] }) {
  return source
    .replace('__BUILD__', () => stamp)
    .replace("'__LAZY__'", () => JSON.stringify(JSON.stringify(lazy)))
}
