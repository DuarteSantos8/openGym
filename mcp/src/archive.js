/* The archive folder's name in each profile's own language, for the tools that leave archived
   routines out. The locale packs are read once here and never through the app's shared language
   state, so two profiles in two languages cannot affect each other. A profile's language is
   S.lang; an unknown one means English, where the folder is simply "Archive". */
import { readdirSync } from 'node:fs'
import { activeRoutines, inArchive } from '../../frontend/src/lib/routine-folders.js'

const dir = new URL('../../frontend/src/locales/', import.meta.url)
const WORDS = {}
let files = []
try { files = readdirSync(dir) } catch { /* no packs on disk: every profile reads "Archive" */ }
for (const f of files) {
  if (!f.endsWith('.js')) continue
  try {
    const pack = (await import(new URL(f, dir).href)).default
    if (typeof pack?.Archive === 'string') WORDS[f.slice(0, -3)] = pack.Archive
  } catch { /* a pack that will not load: that language falls back to "Archive" */ }
}
// Swiss German is German with ß written ss; "Archiv" has none.
WORDS['de-CH'] ??= WORDS.de

export const archiveLabelOf = S => WORDS[S?.lang] || 'Archive'
export const isArchived = (S, r) => inArchive(r, archiveLabelOf(S))
export const activeOf = S => activeRoutines(S?.routines, archiveLabelOf(S))
