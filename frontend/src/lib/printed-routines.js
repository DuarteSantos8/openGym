// Which routines the whole plan prints (#1555), shared by the page (lib/plan-share.js) and the
// pictures it loads first (lib/print-pictures.js), so neither does work for a routine the other
// leaves out.
import { loopIds } from './queue.ts'
import { folderOf, isArchive } from './routine-folders.js'

/**
 * The routines the whole plan prints, in Plan's order: every one with exercises, except those
 * filed in the Archive folder (lib/routine-folders.js isArchive): last block's routines are kept,
 * not trained. One the week or the rotation still names prints all the same, so the schedule at
 * the top never names a routine missing from the pages below it.
 */
export function printedRoutines(S) {
  const scheduled = new Set([...Object.values(S?.week || {}).flatMap(v => [].concat(v || [])), ...loopIds(S)])
  return (S?.routines || []).filter(r => r?.ex && r.ex.length && (!isArchive(folderOf(r)) || scheduled.has(r.id)))
}
