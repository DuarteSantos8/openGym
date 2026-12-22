// The routines to choose from, laid out the way Plan lists them: one piece for every sheet and
// screen that offers routines (the Start sheet, the Start screen, a weekday, a date, the loop, the
// add sheets), so a folder is a folder everywhere (#2091, #1973, #1347).
//
// Starred routines first, then the ones in no folder, stretching ones under their heading, then the
// folders, each folding away, and the Archive last. A folder is open or folded as it was left on
// Plan; the Archive always starts folded here, since what is in it is not up for training. One that
// holds a routine already chosen (`chosen`) starts open, so a tick is never out of sight.
//
// From ROUTINE_SEARCH_FROM routines on a search field comes first (#2108): what it finds is one
// flat list, the folded folders included, each row saying its folder.
import { useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { folderOf, folderOpen, isArchive, pickerGroups, setFolderOpen } from '../lib/routine-folders.js'
import { ROUTINE_SEARCH_FROM, searchRoutines } from '../lib/routine-search.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.js'
import { isFavRoutine } from '../lib/routine-favs.js'
import Icon from './Icon.jsx'

/** The search field over a list of routines. In a sheet it stands on the keyboard (`.picker-search`). */
export function RoutineSearch({ q, setQ, sheet = false }) {
  const ref = useRef(null)
  const onFocus = useSheetKeyboard(ref, sheet)
  return <div className={sheet ? 'picker-search rg-search' : 'rg-search'}><div className={'search' + (q ? ' has-clear' : '')}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
    <input ref={ref} className="input" type="text" enterKeyHint="search" autoComplete="off" autoCorrect="off" value={q}
      placeholder={t('Search routines')} aria-label={t('Search routines')} onFocus={onFocus} onChange={e => setQ(e.target.value)} />
    {q && <button type="button" className="clear" onClick={() => { setQ(''); ref.current?.focus() }} aria-label={t('Clear')}><Icon name="xmark" /></button>}
  </div></div>
}

/** A routine's name in a list, a starred one with its star: it comes first, and this says why. */
export const RoutineName = ({ r }) => <>{isFavRoutine(r) && <Icon name="starFill" className="fav-star" />}{r.name}</>

/** What a search found nothing for. */
export const NoRoutineFound = () => <div className="empty" role="status">{t('Nothing matches that. Try fewer words.')}</div>

/**
 * `row(r, folder)` draws one routine; `folder` is its folder's name in search results, else ''.
 * `searchIn`: the routines a search looks through when they are more than the ones listed (the
 * Start sheet lists today's apart). `folderRow(folder, routines)`: an extra first row in a folder.
 */
export default function RoutineGroups({ routines, searchIn = routines, row, folderRow, chosen = [], heading, listClass = 'list', sheet = true }) {
  const [q, setQ] = useState('')
  const [opened, setOpened] = useState({})
  // As it was when the list came up: unticking the last one must not fold the folder under the finger.
  const [atStart] = useState(() => new Set(chosen))
  const isOpen = g => opened[g.folder.toLowerCase()]
    ?? (g.routines.some(r => atStart.has(r.id)) || (!isArchive(g.folder) && folderOpen(g.folder)))
  const toggle = (folder, open) => {
    if (!isArchive(folder)) setFolderOpen(folder, open)
    setOpened(o => ({ ...o, [folder.toLowerCase()]: open }))
  }
  const searchable = searchIn.length >= ROUTINE_SEARCH_FROM
  const query = searchable ? q.trim() : ''
  const found = query ? searchRoutines(searchIn, query) : null
  return <div className="rgroups">
    {searchable && <RoutineSearch q={q} setQ={setQ} sheet={sheet} />}
    {found ? (found.length ? <div className={listClass}>{found.map(r => row(r, folderOf(r)))}</div> : <NoRoutineFound />) : <>
      {routines.length > 0 && heading}
      {pickerGroups(routines).map(g => {
        if (g.stretch) return <div key="stretch" className="plan-folder-sect plan-stretch">
          <h4 className="sec plan-favs-h"><Icon name="stretch" />{t('Stretching & mobility')}</h4>
          <div className={listClass}>{g.routines.map(r => row(r, ''))}</div>
        </div>
        if (!g.folder) return <div key={g.fav ? 'favs' : 'loose'} className={listClass}>{g.routines.map(r => row(r, ''))}</div>
        const open = isOpen(g)
        return <div key={'f' + g.folder} className="plan-folder-sect" data-folder={g.folder}>
          <button type="button" className="plan-folder" aria-expanded={open} onClick={() => toggle(g.folder, !open)}>
            <Icon name="folder" /><span className="grow">{g.folder}</span><span className="n">{g.routines.length}</span>
            <Icon name="chevronRight" className="chev" />
          </button>
          {open && <div className={listClass}>{folderRow?.(g.folder, g.routines)}{g.routines.map(r => row(r, ''))}</div>}
        </div>
      })}
    </>}
  </div>
}
