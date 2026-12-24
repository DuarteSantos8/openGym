// Making an exercise of the user's own from a name: its id, its body part, its limits. Small on
// purpose: Duplicate (lib/exercise-copy.ts) needs it at every start, the importer does not.
import type { CustomExercise } from './log-workout.ts'

export const BODY_PARTS = ['back', 'cardio', 'chest', 'lower arms', 'lower legs', 'neck', 'shoulders', 'upper arms', 'upper legs', 'waist']
/** The longest name a user's own exercise is made with, here and in the routine tools. */
export const CUSTOM_NAME_MAX = 80

/** Two spellings of a name that are the same name: case and spaces aside. */
export const nameKey = (n: unknown): string => String(n || '').toLowerCase().replace(/\s+/g, ' ').trim()

// Hevy exports no category column, so every invented exercise fell through to the
// 'upper legs' default and a third of an imported history was attributed to the legs in
// the muscle map. When there is no category, read the body part off the name instead.
// Order is the rule: the first match wins, so the specific word has to come before the broad one.
// A grip is a modifier on a row or a pulldown, never the movement ("Chest Supported T Row Neutral
// Grip" is a back exercise); a wrist or reverse curl is a forearm exercise that happens to say
// "curl"; a leg curl is not an arm curl; and a Romanian or stiff-leg deadlift trains the legs where
// the conventional pull is filed under the back. "grip" alone still reads as forearms — last.
const NAME_BP: [RegExp, string][] = [
  [/\b(wrist|forearm|forearms|reverse curl)\b/, 'lower arms'],
  [/\b(leg curl|leg curls|hamstring curl|nordic)\b/, 'upper legs'],
  [/\b(romanian|rdl|stiff leg|stiff legged|straight leg)\b.*\bdeadlifts?\b|\brdl\b/, 'upper legs'],
  [/\b(curl|curls|bicep|biceps|tricep|triceps|skullcrusher|pushdown)\b/, 'upper arms'],
  [/\bchest supported\b/, 'back'],   // where the chest rests, not what it trains
  [/\b(bench|chest|pec|fly|flye|crossover|crossovers|dip)\b/, 'chest'],
  [/\b(row|rows|pulldown|pullup|pull up|chin up|lat|lats|back|deadlift|deadlifts|shrug)\b/, 'back'],
  [/\b(shoulder|delt|delts|overhead|lateral raise|front raise|face pull|press up)\b/, 'shoulders'],
  [/\b(calf|calves)\b/, 'lower legs'],
  [/\b(squat|lunge|leg|glute|hamstring|quad|hip thrust)\b/, 'upper legs'],
  [/\b(ab|abs|core|plank|crunch|sit up|oblique|russian twist)\b/, 'waist'],
  [/\b(run|running|jog|bike|cycling|rope|ropes|jump|jacks|burpee|sprint|treadmill|stair)\b/, 'cardio'],
  [/\bneck\b/, 'neck'],
  [/\bgrip\b/, 'lower arms'],
]
// Hyphens, underscores and slashes read as spaces first: "Stiff-Legged Deadlift" and
// "Chest-Supported Row" are the same names the rules above spell with a space, and the
// matcher (wordsOf) already treats the two spellings as one exercise — the body part has to agree.
export const bpFromName = (name: unknown): string | null => {
  const n = String(name || '').toLowerCase().replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim()
  return NAME_BP.find(([re]) => re.test(n))?.[1] ?? null
}

// Ids of what an import makes, from what it is rather than at random: the same file imported on
// two devices before they synced made every session and custom exercise twice (two random ids
// each), and the merge, which unites by id, kept both. The same session from the same app now has
// the same id wherever it is imported, and the merge keeps one. (cyrb53, 53 bits, base 36.)
export function importId(prefix: string, text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return prefix + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/**
 * One of the profile's own exercises made from a name the library does not have (log_workout's and
 * the routine tools' create_custom, and create_exercise), or the problem with it. The body part is
 * the one given, else read off the name. The id comes from the name, like an import's, so the same
 * name made twice before a sync, or by two of the tools, is one exercise.
 */
export function newCustomExercise(name: unknown, bodyPart?: unknown): { custom: CustomExercise; problem?: undefined } | { problem: string; custom?: undefined } {
  const n = String(name ?? '').trim().slice(0, CUSTOM_NAME_MAX)
  const bp = (bodyPart ?? bpFromName(n)) as string | null
  if (!BODY_PARTS.includes(bp as string)) return { problem: `needed for a new exercise: one of ${BODY_PARTS.join(', ')}` }
  return { custom: { id: importId('mc', nameKey(n)), n, custom: true, eq: 'custom', tg: '', desc: '', bp } }
}
