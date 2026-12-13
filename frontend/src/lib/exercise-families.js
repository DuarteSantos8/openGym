import data from './exercise-families.json'

// Downstream catalogue enrichment. Unknown and custom exercises keep their own name.
export function compactExerciseName(id, fallback) {
  return Object.hasOwn(data.entries, id) ? data.families[data.entries[id]] || fallback : fallback
}
