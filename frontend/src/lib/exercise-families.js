import data from './exercise-families.json'

// Shared spellings for exercise family labels in compact workout navigation.
const abbreviations = {
  pulldown: 'PD',
  reverse: 'Rev',
  extension: 'Ext.',
  incline: 'Incl.',
  decline: 'Decl.',
  overhead: 'OH',
}
const abbreviationPattern = /\b(?:pull[ -]?down|reverse|extension|incline|decline|overhead)\b/gi

// Unknown and custom exercises keep their own name.
export function compactExerciseName(id, fallback) {
  const family = Object.hasOwn(data.entries, id) ? data.families[data.entries[id]] : null
  return family ? family.replace(abbreviationPattern, term => abbreviations[term.toLowerCase().replace(/[ -]/g, '')]) : fallback
}
