// What vite.config.js writes into the built public/sw.js. Kept here so the worker's tests can
// stamp a copy exactly the way a build does.

// Language, instruction and exercise-name packs: a few hundred kB each, seventeen of them, and
// the worker already keeps the one in use once it has loaded. Everything else that is split off
// and loaded on demand (the photo and video ingest, the QR reader, the local Coach) is small,
// and offline it was simply missing until the page had needed it once with a network: the first
// photo after an update, added at the gym, failed.
const PACK = /[\\/]src[\\/](?:locales|instr|exercise-names|exercise-desc)[\\/]/
// …except the English steps and descriptions: every language falls back to them, they are no
// longer in the main bundle (i18n.js loads them on the first exercise opened), and left out, a
// phone that had not opened one with a network showed no steps or descriptions offline.
const KEEP = /[\\/]src[\\/](?:instr|exercise-desc)[\\/]en\.js$/

// The admin's and the trainer's screens: few people have them, and without the server they show
// nothing. App.jsx fetches them ahead for those people, and the worker keeps them from then on.
const FEW = /[\\/]src[\\/]views[\\/](?:Admin|Trainer)\.jsx$/

/** The files only the FEW screens load: their chunks, and the code and styles nothing else uses. */
function onlyForFew(bundle) {
  const isFew = f => FEW.test(bundle[f]?.facadeModuleId || '')
  const reach = (start, skip) => {
    const seen = new Set(start)
    for (const f of seen) {
      const c = bundle[f]
      for (const next of [...(c?.imports || []), ...(c?.dynamicImports || []), ...(c?.viteMetadata?.importedCss || [])]) if (!skip(next)) seen.add(next)
    }
    return seen
  }
  const files = Object.keys(bundle)
  const others = reach(files.filter(f => bundle[f].isEntry), isFew)
  return new Set([...reach(files.filter(isFew), () => false)].filter(f => !others.has(f)))
}

/** The built files the worker fetches at install besides what index.html names: every chunk and
 *  stylesheet but the packs and the screens few people have, as './assets/…' the way index.html writes them. */
export function lazyAssets(bundle) {
  const out = [], few = onlyForFew(bundle)
  for (const [file, item] of Object.entries(bundle)) {
    if (!/\.(?:js|css)$/.test(file) || few.has(file)) continue
    // A dynamic stylesheet import leaves an empty JS facade chunk in pre-post bundles; skip it
    // since Vite does not emit a file for it.
    if (item.type === 'chunk' && typeof item.code === 'string' && !item.code.trim()) continue
    const ids = item.type === 'chunk' ? (item.moduleIds?.length ? item.moduleIds : Object.keys(item.modules || {})) : []
    if (ids.length && ids.every(id => PACK.test(id) && !KEEP.test(id))) continue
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
