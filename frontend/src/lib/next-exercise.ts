// When the next exercise comes up after the last set of one (Settings → Workout, #1017, #1360).
//
// `autoNextExercise: false` is off, as it always was; absent or true is on. `autoNextNow: true` on
// top of it moves on with the last set instead of at the end of its rest: a key of its own, so an
// app from before it reads the setting as "when the rest ends" and not as something it never heard of.

export type NextExerciseMode = 'off' | 'rest' | 'now'
interface NextExerciseSettings { autoNextExercise?: boolean; autoNextNow?: boolean }

export const nextExerciseMode = (S: NextExerciseSettings | null | undefined): NextExerciseMode =>
  S?.autoNextExercise === false ? 'off' : S?.autoNextNow === true ? 'now' : 'rest'

/** Writes the choice into a store draft; the default leaves nothing behind. */
export function setNextExerciseMode (s: NextExerciseSettings, mode: NextExerciseMode): void {
  delete s.autoNextNow
  delete s.autoNextExercise
  if (mode === 'off') s.autoNextExercise = false
  else if (mode === 'now') s.autoNextNow = true
}
