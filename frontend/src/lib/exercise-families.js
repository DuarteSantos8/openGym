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
  lateral: 'Lat',
  concentration: 'Conc',
  abduction: 'Abd',
  adduction: 'Add',
  kickback: 'Kickb',
  scapular: 'Scap',
  retraction: 'Retr',
  hamstring: 'Ham',
  quadriceps: 'Quad',
}
const abbreviationPattern = /\b(?:pull[ -]?down|push[ -]?down|triceps|reverse|extension|incline|decline|overhead|lateral|concentration|abduction|adduction|kickback|scapular|retraction|hamstring|quadriceps)\b/gi

export function compactExerciseName(id, fallback) {
  const family = Object.hasOwn(data.entries, id) ? data.families[data.entries[id]] : null
  return family ? family
    .replace(/\./g, '')
    .replace(/\b(?:shoulder )?(?:external|ext) rotation\b/gi, 'Ext Rot')
    .replace(/\b(?:shoulder )?(?:internal|int) rotation\b/gi, 'Int Rot')
    .replace(/\bstraight[ -]arm pull[ -]?down\b/gi, 'Str Arm Pull')
    .replace(/\bmountain climber\b/gi, 'Mtn Climber')
    .replace(/\bclose[ -]grip press\b/gi, 'Close Grip')
    .replace(/\bromanian deadlift\b/gi, 'RDL')
    .replace(/\btriceps push[ -]?down\b/gi, 'Tri Push')
    .replace(abbreviationPattern, term => abbreviations[term.toLowerCase().replace(/[ -]/g, '')])
    : fallback
}
