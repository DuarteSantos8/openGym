import { laddersSheet } from '../components/Ladders.jsx'
import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { useUI } from '../store/useUI.js'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { searchWithBrands } from '../lib/brand-search.js'
import { EXDB, BODYPARTS, allExercises, byCategories, byEquipment, togglePick, warmSearch, similarExercises } from '../lib/exercises.ts'
import { MUSCLE_NAME } from '../lib/muscles.ts'
import { activeProfile, exAvailable } from '../lib/equipment.js'
import { NotHereButton } from '../components/MachinePicker.jsx'
import { bestWeights } from '../lib/history.ts'
import { fmtNum, exCount, exerciseNameText, capFirst } from '../lib/format.ts'
import { t, tn, exerciseNameFor, exerciseNameClass, useLang, getWordsVersion } from '../lib/i18n.js'
import { said } from '../lib/a11y-name.js'
import { Thumb } from '../components/Media.jsx'
import { exerciseDetailSheet, addToRoutineSheet, customExSheet } from '../sheets.jsx'
import Icon from '../components/Icon.jsx'
import ExerciseViewToggle from '../components/ExerciseViewToggle.jsx'
import GymHiddenLine from '../components/GymHiddenLine.jsx'
import { Button } from '../components/ui.jsx'
import { tappable, useRevealActiveChip } from '../lib/use-sheet-keyboard.js'
import { useAutoMore } from '../lib/use-auto-more.js'
import { isFav, sortForBrowsing, sortYoursFirst, usageOf } from '../lib/favourites.js'
import { SeasonDeco } from '../components/Seasonal.jsx'
import { libraryOn } from '../lib/shared-api.js'
import { isOn } from '../lib/modules.js'

export default function Library() {
  const nav = useNavigate()
  useLang()
  const langV = getWordsVersion()   // names and words, not the instructions that land after them
  const S = useStore(s => s.S)
  // The server's community library (views/Community.jsx), where it has one.
  const community = useStore(s => libraryOn(s.config, s.user)) && isOn(S, 'community')
  const [q, setQ] = useState('')
  const [bp, setBp] = useState('')
  // Several picks each (Discord): cables or dumbbells, strength or stretching.
  const [eq, setEq] = useState([])
  const [cat, setCat] = useState([])
  const [showAll, setShowAll] = useState(false)   // ignore the active equipment profile for this session
  const [shown, setShown] = useState(40)
  const bpStrip = useRef(null)
  const moreRef = useAutoMore(() => setShown(s => s + 40))
  const profile = useMemo(() => activeProfile(S), [S])
  // Your own exercises, counted the way the list below shows them (allExercises puts every
  // custom entry in front of the catalogue; deleting one removes it from customEx outright).
  const ownCount = (S.customEx || []).filter(c => c && c.id).length
  // The search words of every exercise, built while the keyboard comes up, before the first letter.
  // Not when the tab opens: that was a third of its work, also for whoever only looks.
  const warm = () => warmSearch(all)
  // By name, and by the machine brand you gave it at a gym (#1082, lib/brand-search.js).
  // Kept while neither the state nor the filters change: typing draws the page twice per letter
  // (qLate below), and the whole catalogue was searched both times.
  const all = useMemo(() => allExercises(S), [S])
  const inPart = useMemo(() => searchWithBrands(all.filter(e => !bp || e.bp === bp), S, q), [all, bp, S, q, langV]) // eslint-disable-line react-hooks/exhaustive-deps
  // Kind of exercise (strength, stretching, cardio...), the same fallback as equipment below: a
  // choice the search or body part has narrowed away is ignored for now, never a dead end.
  const { on: catOn, list: base } = useMemo(() => byCategories(inPart, cat), [inPart, cat])
  const eqFiltered = useMemo(() => ((profile && !showAll) ? base.filter(e => exAvailable(S, e)) : base),
    [base, profile, showAll, S])
  // What a search found that the gym leaves out, counted under the results.
  const gymHidden = q.trim() ? base.length - eqFiltered.length : 0
  // An equipment pick the search narrowed away is dropped for this view, so you never hit a dead end.
  const { on: eqOn, list: narrowedList } = useMemo(() => byEquipment(eqFiltered, eq), [eqFiltered, eq])
  // Favourites float to the top of whatever the filters left (issue #6), the exercises you have
  // logged or planned follow right after them. A search keeps its own order after that, a list
  // nobody searched goes on with the everyday lifts and then from A to Z.
  const usage = useMemo(() => usageOf(S), [S])
  const searching = !!q.trim()
  const f = useMemo(() => (searching ? sortYoursFirst(narrowedList, S, usage) : sortForBrowsing(narrowedList, S, usage)),
    [searching, narrowedList, usage, S, langV]) // eslint-disable-line react-hooks/exhaustive-deps
  // One pass over the workouts, not one for each row on screen.
  const best = useMemo(() => bestWeights(S), [S])
  useRevealActiveChip(bpStrip, bp)
  // Type and equipment live in the Filters sheet (P7). It works out its own options from the same
  // search and body part, so a choice it offers is never a dead end either.
  const sheetOn = catOn.length + eqOn.length
  const filtersFor = (c, e) => {
    const by = byCategories(inPart, c)
    const pool = (profile && !showAll) ? by.list.filter(x => exAvailable(S, x)) : by.list
    const ex = byEquipment(pool, e)
    return { catOpts: by.opts, catOn: by.on, eqOpts: ex.opts, eqOn: ex.on }
  }
  const openFilters = () => useUI.getState().openSheet(close => <LibraryFilters close={close} cat={cat} eq={eq} filtersFor={filtersFor}
    onChange={(c, e) => { setCat(c); setEq(e); setShown(40) }} />)
  // A live count at the end of the search field while a search or filter narrows the list
  // (idea and first version: GitLab !31) — how many are left, before scrolling to find out.
  const narrowed = !!(q.trim() || bp || eqOn.length || catOn.length)
  // Close but not exact (a typo too many, most of the words, a similar name), under the results
  // once they are all on screen, so a search almost never ends on "No match".
  // Worked out a beat behind the typing (useDeferredValue): the list itself never waits for it.
  const qLate = useDeferredValue(q)
  const settled = searching && qLate === q && f.length <= shown
  const similar = useMemo(() => (settled
    ? similarExercises(all.filter(e => (!bp || e.bp === bp) && (!profile || showAll || exAvailable(S, e))), q, f, f.length ? 12 : 30)
    : []), [settled, q, f, all, bp, profile, showAll, S, langV]) // eslint-disable-line react-hooks/exhaustive-deps
  const row = e => {
    const top = best.get(e.id)
    // The row is not a button: its name is, stretched over the row (.tap-main), with Add to my plan
    // a sibling above it (card dismiss pass), so neither tap can land on the other.
    return <div key={e.id} className="item tap-host">
      <Thumb ex={e} />
      <button type="button" className="grow item-open tap-main" aria-haspopup="dialog" onClick={() => exerciseDetailSheet(e)}><span className={`tt ${exerciseNameClass(e)}`}>{isFav(S, e.id) && <Icon name="starFill" className="fav-star" />}<bdi>{exerciseNameFor(e)}</bdi></span><span className="ss">{capFirst(t(MUSCLE_NAME[e.tg] || e.tg || e.bp))} · {capFirst(t(e.eq))}</span></button>
      {top > 0 && <span className="tag acc">{fmtNum(top)}</span>}
      {/* "Not at my gym" (#923): this machine off the active gym's list, with Undo. */}
      {profile && !showAll && <NotHereButton profile={profile} ex={e} />}
      {/* a quiet trailing button (P7): the accent stays on the one action of the screen */}
      <button type="button" className="iconbtn lib-add" aria-label={t('Add “{0}” to my plan', said(exerciseNameText(e)))} title={t('Add to my plan')}
        onClick={() => addToRoutineSheet(e)}><Icon name="plus" /></button>
    </div>
  }

  return <>
    {/* in season, a string of lights or a few bats along the header (components/Seasonal.jsx) */}
    <div className="hdr lib-hdr"><SeasonDeco spot="header-bats" /><div><h1>{t('Exercises')}</h1></div>
      <div className="row lib-hdr-btns" style={{ gap: 6 }}>
        {community && <Button size="sm" variant="tinted" icon="globe" onClick={() => nav('/community')}>{t('Community')}</Button>}
        <Button size="sm" variant="tinted" icon="figureStrength" onClick={() => nav('/muscles')}>{t('By muscle')}</Button>
        {/* Bodyweight skill chains, easiest to hardest (components/Ladders.jsx). */}
        <Button size="sm" variant="tinted" icon="stairs" onClick={laddersSheet} data-ladders>{t('Ladders')}</Button>
      </div>
      <div className="sub lib-count">{ownCount
        ? tn('{1} animated exercises + 1 of your own', '{1} animated exercises + {0} of your own', ownCount, EXDB.length)
        : t('{0} exercises with animations', EXDB.length)}</div>
    </div>
    <div className="search-row" data-tour="lib-search" style={{ marginBottom: 10 }}><div className={'search' + (narrowed ? ' has-count' : '') + (q ? ' has-clear' : '')}><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
      <input className="input" placeholder={t('Search…')} value={q} onFocus={warm} onChange={e => { setQ(e.target.value); setShown(40) }} />
      {narrowed && <span className="search-count" role="status" aria-label={exCount(f.length)}>{fmtNum(f.length)}</span>}
      {q && <button className="clear" onClick={() => { setQ(''); setShown(40) }} aria-label={t('Clear')}><Icon name="xmark" /></button>}</div>
      <ExerciseViewToggle /></div>
    {profile && <div className="small dim row" style={{ margin: '-4px 2px 10px', gap: 6, alignItems: 'center' }}>
      <Icon name="kettlebell" style={{ fontSize: 'var(--fs-footnote)' }} />
      {showAll ? t('Showing all equipment') : t('Showing what you have in "{0}"', profile.name)}
      <button className="chip nocap" style={{ marginInlineStart: 'auto', padding: '3px 10px', fontSize: 'var(--fs-caption)' }} onClick={() => setShowAll(v => !v)}>
        {showAll ? t('Filter by "{0}"', profile.name) : t('Show all equipment')}
      </button>
    </div>}
    {/* One row of filters (redesign 1.4.5, P7), where there were three: Filters opens the sheet with
        the kind of exercise and the equipment, any choice made there sits beside it as a chip you
        can clear, then the body parts. Nothing is filled while nothing is chosen, and a chosen chip
        is a neutral fill, not the accent. Tapping the chosen body part again shows them all (the
        old "All" chip). Changing body part keeps the equipment filter (issue #71): the eqOn
        fallback above drops it only for the current view if the new body part has nothing under
        it, without forgetting the choice. */}
    <div className="chips lib-filters" data-tour="lib-filters" ref={bpStrip}>
      <button type="button" className={'chip nocap ichip lib-fbtn' + (sheetOn ? ' on' : '')} aria-haspopup="dialog" onClick={openFilters}>
        <Icon name="slider" />{t('Filters')}{sheetOn ? <span className="lib-fn">{sheetOn}</span> : null}
      </button>
      {catOn.map(x => <button key={'c' + x} type="button" className="chip on ichip" aria-label={t('Clear') + ': ' + t(x)} onClick={() => { setCat(c => c.filter(y => y !== x)); setShown(40) }}>{capFirst(t(x))}<Icon name="xmark" /></button>)}
      {eqOn.map(x => <button key={'e' + x} type="button" className="chip on ichip" aria-label={t('Clear') + ': ' + t(x)} onClick={() => { setEq(e => e.filter(y => y !== x)); setShown(40) }}>{capFirst(t(x))}<Icon name="xmark" /></button>)}
      {BODYPARTS.map(b => <button key={b} className={'chip' + (bp === b ? ' on ichip' : '')} aria-pressed={bp === b}
        onClick={() => { setBp(bp === b ? '' : b); setShown(40) }}>{capFirst(t(b))}{bp === b && <Icon name="xmark" />}</button>)}
    </div>
    <div className={'list' + (S.exerciseView === 'cards' ? ' ex-grid' : '')}>
      <div className="item ex-new" data-tour="lib-new" {...tappable(() => customExSheet(null, ex => exerciseDetailSheet(ex), q.trim()))}>
        <div className="thumb thumb-x"><Icon name="plusCircle" /></div>
        <div className="grow"><div className="tt">{t('Create your own exercise')}</div><div className="ss">{t('name + body part, and a photo or video if you like')}</div></div><Icon name="plus" className="chev" />
      </div>
      {f.slice(0, shown).map(row)}
      {f.length === 0 && !similar.length && <div className="empty"><div className="ico"><Icon name="magnifier" /></div>{t('No match')}</div>}
      {f.length <= shown && <GymHiddenLine count={gymHidden} profile={profile} onShowAll={() => setShowAll(true)} />}
      {similar.length > 0 && <h4 className="sec similar-label">{f.length ? t('Similar exercises') : t('No exact match. These come close:')}</h4>}
      {similar.map(row)}
    </div>
    {f.length > shown && <><div style={{ height: 10 }} /><Button ref={moreRef} onClick={() => setShown(s => s + 40)}>{t('Show more')}</Button></>}
  </>
}


// The Library's Filters sheet (P7): the kind of exercise and the equipment, as wrapping chips. Every
// tap filters the list behind it at once; Done only closes.
function LibraryFilters({ close, cat, eq, filtersFor, onChange }) {
  const [c, setC] = useState(cat)
  const [e, setE] = useState(eq)
  const { catOpts, catOn, eqOpts, eqOn } = filtersFor(c, e)
  const set = (nc, ne) => { setC(nc); setE(ne); onChange(nc, ne) }
  return <div className="lib-fsheet">
    <h3>{t('Filters')}</h3>
    {catOpts.length > 1 && <>
      <h4 className="sec">{t('Exercise type')}</h4>
      <div className="chips wrap">
        <button type="button" className={'chip nocap' + (!catOn.length ? ' on' : '')} aria-pressed={!catOn.length} onClick={() => set([], e)}>{t('Any type')}</button>
        {catOpts.map(x => <button type="button" key={x} className={'chip' + (catOn.includes(x) ? ' on' : '')} aria-pressed={catOn.includes(x)} onClick={() => set(togglePick(c, x), e)}>{capFirst(t(x))}</button>)}
      </div>
    </>}
    {eqOpts.length > 1 && <>
      <h4 className="sec">{t('Equipment')}</h4>
      <div className="chips wrap">
        <button type="button" className={'chip nocap' + (!eqOn.length ? ' on' : '')} aria-pressed={!eqOn.length} onClick={() => set(c, [])}>{t('Any equipment')}</button>
        {eqOpts.map(x => <button type="button" key={x} className={'chip' + (eqOn.includes(x) ? ' on' : '')} aria-pressed={eqOn.includes(x)} onClick={() => set(c, togglePick(e, x))}>{capFirst(t(x))}</button>)}
      </div>
    </>}
    <div style={{ height: 16 }} />
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
    {(catOn.length > 0 || eqOn.length > 0) && <Button variant="ghost" className="dim" style={{ marginTop: 6 }} onClick={() => set([], [])}>{t('Clear filters')}</Button>}
  </div>
}
