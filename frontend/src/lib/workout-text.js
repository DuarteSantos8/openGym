// A finished workout as plain text, for "Copy as text" in its detail sheet (Discord 'Improvement
// ideas'): something to paste into a chat, a coach's spreadsheet or a notes app. The sets are the
// same labels the history shows, so a drop-set or a rest-pause set reads the same in both.
// i18n-core rather than i18n, like history.js: nothing here needs the React half.
import { setLabel, setSpanAt, sessionSections, workoutVolume } from './history.ts'
import { EXIDX } from './exercises.ts'
import { hasCompletedWork, isWarmupRow } from './workout-model.ts'
import { fmtDate, fmtNum, fmtVol, durPart, capWords } from './format.ts'
import { t, exerciseNameClass } from './i18n-core.ts'
import { viewEntry, exUnitOf } from './ex-unit.js'
import { setNoteOf } from './set-notes.js'

/**
 * `unit` is the profile's, `nameOf(entry)` the exercise's display name, `speedUnit` the one cardio
 * is shown in (lib/speed.js; km/h when absent). Blocks are separated by a blank line: the heading,
 * then each exercise (a superset's under one "Superset" line, its members together), then the
 * session note. Every weight is written with its unit, "60 kg × 8". `state`, when given, is the
 * profile: an exercise in a weight unit of its own (#657) is then written in that one.
 */
export function workoutText(w, { unit, nameOf, speedUnit, warmups = false, state = null }) {
  const facts = [
    ...durPart((w.end || 0) - (w.start || 0)),
    // `warmups`: the profile counts warm-ups in volume (#719); the set list below stays work sets.
    fmtVol(warmups ? workoutVolume(w, { warmups }) : (w.vol ?? workoutVolume(w)), unit),
    ...(w.bw ? [t('Body weight') + ' ' + fmtNum(w.bw) + ' ' + unit] : []),
  ]
  const blocks = [[[w.name, fmtDate(w.d, true, true)].filter(Boolean).join(' · '), facts.join(' · ')].join('\n')]
  // Work sets only: the text is what you trained, the work the volume above counts. Warm-ups are
  // left out of volume, records and progression everywhere else, and listed here with nothing to
  // tell them apart they would read as sets of their own.
  const lines = stored => {
    const entry = state ? viewEntry(state, stored) : stored
    const rows = entry.sets || []
    const sets = rows.flatMap((row, i) => {
      if (!hasCompletedWork(row) || isWarmupRow(row)) return []
      const [start] = setSpanAt(rows, i)
      const first = rows[start]
      // A timed pair's note lives on the left row. Carry it over only if that row is skipped.
      const pairNote = start !== i && !hasCompletedWork(first) && !isWarmupRow(first) ? setNoteOf(first) : ''
      const rowNote = setNoteOf(row)
      const note = [pairNote, rowNote !== pairNote ? rowNote : ''].filter(Boolean).join(' · ')
      return [{ row, note }]
    })
    if (!sets.length) return null
    // Title case the way the screen shows it (exerciseNameClass): an English name gets it, a
    // translated one keeps its own casing, which German's capitalised nouns depend on.
    const name = nameOf(entry)
    // The unit goes next to each weight, so a pasted "60×8" is not left guessing which is which:
    // the exercise's own when it is pinned to one (#657), else the profile's.
    const wUnit = state ? exUnitOf(state, entry.id) : unit
    const labels = sets.map(({ row, note }) => {
      const label = setLabel(entry.id, row, entry.target, speedUnit, wUnit)
      return note ? `${label} (${note})` : label
    })
    return [exerciseNameClass(EXIDX[entry.id]) ? capWords(name) : name, labels.join(sets.some(s => s.note) ? '\n' : ', '), ...(entry.note ? [entry.note] : [])]
  }
  // Grouped the way the detail sheet groups it (sessionSections): per routine first, so a
  // superset is only ever paired inside one routine's section, in the order the sheet lists them.
  const entries = w.entries || []
  for (const group of sessionSections(entries).flatMap(section => section.units)) {
    const members = group.map(i => lines(entries[i])).filter(Boolean)
    if (!members.length) continue
    blocks.push([...(members.length > 1 ? [t('Superset')] : []), ...members.flat()].join('\n'))
  }
  if (w.note) blocks.push(w.note)
  return blocks.join('\n\n')
}
