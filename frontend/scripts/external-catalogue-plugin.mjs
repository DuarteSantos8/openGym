// Replace generated catalogue modules in the offline build.
export function externalCataloguePlugin(enabled) {
  const virtual = '\0opengym-catalogue:'
  const globals = 'globalThis.__openGymCatalogue'
  return {
    name: 'opengym-external-catalogue',
    enforce: 'pre',
    transformIndexHtml() {
      if (enabled) return [{ tag: 'meta', attrs: { name: 'opengym-catalogue', content: 'external' }, injectTo: 'head' }]
    },
    resolveId(source) {
      if (!enabled) return null
      const m = /(?:^|\/)(exercise-muscle-map|catalogue-v13-ids)\.json$/.exec(source)
      return m ? virtual + (m[1] === 'exercise-muscle-map' ? 'muscleMap' : 'v13Ids') : null
    },
    transform(code, id) {
      if (!enabled || !id.replace(/\\/g, '/').split('?')[0].endsWith('/src/lib/exercises.ts')) return null
      // These imports resolve to JavaScript modules in the external build.
      return code.replace(/(from '\.\/(?:exercise-muscle-map|catalogue-v13-ids)\.json') with \{ type: 'json' \}/g, '$1')
    },
    load(id) {
      if (!enabled) return null
      if (id.startsWith(virtual)) {
        const key = id.slice(virtual.length)
        return 'export default ' + globals + '?.' + key + ' ?? ' + (key === 'v13Ids' ? '[]' : '{}')
      }
      const path = id.replace(/\\/g, '/').split('?')[0]
      if (path.endsWith('/src/lib/exercises-data.js'))
        return 'export const EXDB = ' + globals + '?.rows ?? []; export const EXALIAS = ' + globals + '?.aliases ?? {}'
      if (path.endsWith('/src/lib/catalogue-langs.js')) {
        const tr = globals + '?.translations ?? {}'
        return 'const t = ' + tr + '; export const INSTR_LANGS = ["en", ...Object.keys(t).filter(l => l !== "en" && Object.keys(t[l].instructions || {}).length)];' +
          'export const EXERCISE_NAME_LANGS = Object.keys(t).filter(l => l !== "en" && Object.keys(t[l].name || {}).length)'
      }
      const m = /\/src\/(instr|exercise-names|exercise-desc)\/([a-zA-Z-]+)\.js$/.exec(path)
      if (m) {
        const key = { instr: 'instructions', 'exercise-names': 'name', 'exercise-desc': 'description' }[m[1]]
        return 'export default ' + globals + '?.translations?.[' + JSON.stringify(m[2]) + ']?.' + key + ' ?? {}'
      }
      return null
    }
  }
}
