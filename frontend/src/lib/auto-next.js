// Settings → Workout → "Move to the next exercise" (#1017, #1360): when Cards bring the next
// exercise up by themselves. 'rest' waits for the rest after the last set to run out; 'now' moves
// on the moment that set is ticked and lets the rest keep counting underneath it.
//
// A pure reader, because the screen that shows the choice and the screen that acts on it are not
// the same file, and a value stored before this was a choice has to be read the old way.
// The row was a switch when it shipped (#1017), so profiles carry `true`, and since #1149 the move
// is on by default: a profile that never touched the row carries nothing and moves on at the end of
// the rest. So only an explicit `false` — what the row writes for off, and what the switch wrote
// before it was on by default — turns it off, which is exactly the reading Workout.jsx used
// (`autoNextExercise !== false`). A value this app never writes therefore reads as the default
// rather than as off, so a half-written profile cannot quietly disable a feature it never disabled.
export function autoNextMode(value) {
  // 'off' is what the row calls the setting, `false` is what it stores: both mean off, so a profile
  // edited by hand to the name it sees on screen gets what it asks for rather than the default.
  if (value === false || value === 'off') return 'off'
  if (value === 'now') return 'now'
  return 'rest'
}
