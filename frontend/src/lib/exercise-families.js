import data from './exercise-families.json'

// Compact navigation uses movement words, not opaque initialisms. Only catalogue
// labels are abbreviated; user-defined exercise names remain untouched.
const abbreviations = {
  pulldown: 'Pull',
  pushdown: 'Tri Push',
  triceps: 'Tri',
  reverse: 'Rev',
  extension: 'Ext',
  incline: 'Incl',
  decline: 'Decl',
  overhead: 'OH',
}
const abbreviationPattern = /\b(?:pull[ -]?down|push[ -]?down|triceps|reverse|extension|incline|decline|overhead)\b/gi

export function compactExerciseName(id, fallback) {
  const family = Object.hasOwn(data.entries, id) ? data.families[data.entries[id]] : null
  return family ? family
    .replace(/\btriceps push[ -]?down\b/gi, 'Tri Push')
    .replace(abbreviationPattern, term => abbreviations[term.toLowerCase().replace(/[ -]/g, '')])
    .replace(/\./g, '') : fallback
}
