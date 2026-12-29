import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { searchWithBrands } from '../lib/brand-search.js'
import { BODYPARTS, allExercises, byEquipment, togglePick } from '../lib/exercises.ts'
import { activeProfile, exAvailable } from '../lib/equipment.js'
import { bestWeights } from '../lib/history.ts'
import { fmtNum, exCount, exerciseNameText, capFirst } from '../lib/format.ts'
import { MUSCLES, MUSCLE_NAME, musclesOf } from '../lib/muscles.ts'
import { MUSCLE_GROUPS, groupTerm, groupOfTerm, matchesTerms, toggleTerm, shownMuscles, termsWeight } from '../lib/muscle-filter.js'
import { t, exerciseNameFor, exerciseNameClass, useLang } from '../lib/i18n.js'
import { nameIn, said } from '../lib/a11y-name.js'
import BodyMap from './BodyMap.jsx'
import { Thumb } from './Media.jsx'
import Icon from './Icon.jsx'
import ExerciseViewToggle from './ExerciseViewToggle.jsx'
import { Button, Segmented } from './ui.jsx'
import { useAutoMore } from '../lib/use-auto-more.js'
import { favIds, isFav, sortFavouritesFirst, sortForBrowsing, usageOf } from '../lib/favourites.js'

const FAV = '☆'

// One explorer for the Library and every catalogue picker. Supplying `onPick` turns
// a result into a selection; without it the explorer behaves like the normal Library.
export default function MuscleExplorer({ onPick, onDetail, onPlan, onBuild, pickIcon = 'plus', initial = null }) {
  const S = useStore(s => s.S)
  const langV = useLang()
  // The filter (#885, #900, lib/muscle-filter.js): muscles and groups, AND by default. A group
  // chip picks the whole group and opens its muscles in the strip below, to pick one instead.
  const [terms, setTerms] = useState(() => (initial ? [initial] : []))
  const [match, setMatch] = useState('all')
  const [openGroup, setOpenGroup] = useState(null)
  const [q, setQ] = useState('')
  const [bp, setBp] = useState('')
  const [eq, setEq] = useState([])   // several picks, as in the Library
  const [shown, setShown] = useState(40)
  const [showAll, setShowAll] = useState(false)   // ignore the active equipment profile for this session
  const moreRef = useAutoMore(() => setShown(s => s + 40))
  // Same rule as the Library and the picker: the active equipment profile narrows the catalogue
  // (and the per-muscle counts) unless the user asks for everything.
  const profile = activeProfile(S)
  const catalog = useMemo(() => {
    const all = allExercises(S)
    return (profile && !showAll) ? all.filter(e => exAvailable(S, e)) : all
  }, [S.customEx, S.equipFilterOn, S.activeEquipId, S.equipProfiles, showAll])
  // One pass over the catalogue: asking musclesOf again for each of the muscles (5,632 exercises
  // times every muscle) was a 450 ms freeze when the page opened, 1.8 s on a slow phone (QA 1.4.5).
  const counts = useMemo(() => {
    const n = Object.fromEntries(MUSCLES.map(m => [m, 0]))
    for (const e of catalog) {
      const hit = musclesOf(e)
      for (const m in hit) if (hit[m] && m in n) n[m]++
    }
    return n
  }, [catalog])
  const reset = () => { setEq([]); setShown(40) }
  const pick = muscle => { setTerms(cur => toggleTerm(cur, muscle)); reset() }
  const pickGroup = g => {
    // A group of one muscle is just that muscle.
    if (g.muscles.length === 1) { pick(g.muscles[0]); return }
    const term = groupTerm(g.id)
    const on = terms.includes(term)
    setTerms(cur => toggleTerm(cur, term))
    setOpenGroup(on && openGroup === g.id ? null : g.id)
    reset()
  }
  const clearAll = () => { setTerms([]); setOpenGroup(null); reset() }
  const selected = terms.length > 0
  const lit = shownMuscles(terms)
  const termName = term => { const g = groupOfTerm(term); return g ? t(g.name) : t(MUSCLE_NAME[term]) }
  const targeted = useMemo(() => {
    if (!terms.length) return []
    const hits = catalog.filter(e => matchesTerms(musclesOf(e), terms, match))
    // One muscle keeps the catalogue's order; a group or several rank by the most-worked of them.
    if (terms.length === 1 && !groupOfTerm(terms[0])) return hits
    return hits.map((e, i) => [e, termsWeight(musclesOf(e), terms), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(x => x[0])
  }, [catalog, terms, match])
  // The picker's Favourites chip (#669), here for the chosen muscle: '☆' in place of a body part.
  const favOn = bp === FAV
  const favHere = targeted.filter(e => isFav(S, e.id)).length
  const base = useMemo(() => searchWithBrands(targeted.filter(e => favOn ? isFav(S, e.id) : (!bp || e.bp === bp)), S, q), [targeted, favOn, bp, S, q, langV]) // eslint-disable-line react-hooks/exhaustive-deps
  const { opts: eqOpts, on: eqOn, list: byEq } = useMemo(() => byEquipment(base, eq), [base, eq])
  // Favourites float to the top of whatever the filters left (issue #6). Without a search text the
  // list goes on as in the Library, what trains the chosen muscles most leading in each part.
  const usage = useMemo(() => usageOf(S), [S])
  const searching = !!q.trim()
  const exercises = useMemo(() => (searching ? sortFavouritesFirst(byEq, S)
    : sortForBrowsing(byEq, S, usage, e => termsWeight(musclesOf(e), terms))), [searching, byEq, S, usage, terms, langV]) // eslint-disable-line react-hooks/exhaustive-deps
  const best = useMemo(() => bestWeights(S), [S])
  const choose = ex => onPick ? onPick(ex) : onDetail(ex)
  // The live count and the × of the Library's search (#338): the count while a search or a
  // filter narrows the muscle's list, the × while there is text.
  const narrowed = !!(q.trim() || bp || eqOn.length || terms.length > 1)

  return <>
    {profile && <div className="small dim row gym-line" style={{ margin: '-4px 2px 10px', gap: 6, alignItems: 'center' }}>
      <Icon name="kettlebell" style={{ fontSize: 'var(--fs-footnote)' }} />
      <span>{showAll ? t('Showing all equipment') : t('Showing what you have in "{0}"', profile.name)}</span>
      <button className="chip nocap" style={{ marginInlineStart: 'auto', padding: '3px 10px', fontSize: 'var(--fs-caption)' }} onClick={() => { setShowAll(v => !v); setEq([]); setShown(40) }}>
        {showAll ? t('Filter by "{0}"', profile.name) : t('Show all equipment')}
      </button>
    </div>}
    <div className="card">
      <BodyMap className="tappable" body={S.body} selected={lit} onMuscle={pick} />
      <div className="chips mx-groups" style={{ marginTop: 10 }} role="group" aria-label={t('Muscle groups')}>
        {MUSCLE_GROUPS.map(g => {
          const single = g.muscles.length === 1
          const on = single ? terms.includes(g.muscles[0]) : terms.includes(groupTerm(g.id))
          return <button key={g.id} className={'chip' + (on ? ' on' : '')} aria-pressed={on}
            aria-expanded={single ? undefined : openGroup === g.id} onClick={() => pickGroup(g)}>
            {capFirst(t(g.name))}{!single && <Icon name={openGroup === g.id ? 'chevronUp' : 'chevronDown'} className="mx-chev" />}
          </button>
        })}
      </div>
      <div className="chips" style={{ marginTop: 8 }}>
        {(MUSCLE_GROUPS.find(g => g.id === openGroup)?.muscles || MUSCLES).map(m => <button key={m} className={'chip' + (terms.includes(m) ? ' on' : '')}
          aria-pressed={terms.includes(m)} onClick={() => pick(m)}>
          {capFirst(t(MUSCLE_NAME[m]))} <span className="dim">{counts[m]}</span>
        </button>)}
      </div>
      {terms.length > 1 && <div style={{ marginTop: 10 }}>
        <Segmented value={match} onChange={v => { setMatch(v); setShown(40) }}
          options={[{ value: 'all', label: t('All of them') }, { value: 'any', label: t('Any of them') }]} />
      </div>}
      {/* Tap muscles, get a session (components/SessionBuilder.jsx), on the Library's explorer only. */}
      {onBuild && selected && <Button variant="primary" icon="dumbbell" className="mx-build" onClick={() => onBuild(terms)} data-build-session>
        {t('Build a session')}</Button>}
    </div>

    {!selected && onPick && <div className="empty"><div className="ico"><Icon name="figureStrength" /></div>{t('Choose a muscle to see exercises that train it.')}</div>}

    {selected && <>
      <div className="row between" style={{ margin: '2px 0 10px' }}>
        <h4 className="sec" style={{ margin: 0 }}>{t('Exercises for {0}', terms.map(termName).join(match === 'all' ? ' + ' : ' / '))}</h4>
        <Button size="sm" variant="ghost" onClick={clearAll}>{t('Clear selection')}</Button>
      </div>
      <div className="search-row" style={{ marginBottom: 10 }}><div className={'search' + (narrowed ? ' has-count' : '') + (q ? ' has-clear' : '')}><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
        <input className="input" placeholder={t('Search…')} value={q} onChange={e => { setQ(e.target.value); setShown(40) }} />
        {narrowed && <span className="search-count" role="status" aria-label={exCount(exercises.length)}>{fmtNum(exercises.length)}</span>}
        {q && <button className="clear" onClick={() => { setQ(''); setShown(40) }} aria-label={t('Clear')}><Icon name="xmark" /></button>}
      </div><ExerciseViewToggle /></div>
      {/* Changing body part keeps the equipment filter (issue #71, same rule as Library): the
          eqOn fallback above drops it only for this view if the new body part has nothing under
          it, without forgetting the choice. "All" clears it, since it spans every body part. */}
      <div className="chips" style={{ marginBottom: eqOpts.length > 1 ? 8 : 12 }}>
        {favIds(S).length > 0 && <button className={'chip' + (favOn ? ' on' : '')} onClick={() => { setBp(FAV); setEq([]); setShown(40) }}><Icon name="starFill" className="fav-star" />{t('Favourites')} ({favHere})</button>}
        {/* "Body part: Shoulders" for a screen reader: the muscle groups above have a Shoulders too (P4). */}
        <button className={'chip nocap' + (!bp ? ' on' : '')} aria-label={nameIn(t('Body part'), t('All'))} onClick={() => { setBp(''); setEq([]); setShown(40) }}>{t('All')}</button>
        {BODYPARTS.map(b => <button key={b} className={'chip' + (bp === b ? ' on' : '')} aria-label={nameIn(t('Body part'), t(b))} onClick={() => { setBp(b); setShown(40) }}>{capFirst(t(b))}</button>)}
      </div>
      {eqOpts.length > 1 && <div className="chips" style={{ marginBottom: 12 }}>
        <button className={'chip nocap' + (!eqOn.length ? ' on' : '')} aria-pressed={!eqOn.length} onClick={() => { setEq([]); setShown(40) }}>{t('Any equipment')}</button>
        {eqOpts.map(x => <button key={x} className={'chip' + (eqOn.includes(x) ? ' on' : '')} aria-pressed={eqOn.includes(x)} onClick={() => { setEq(e => togglePick(e, x)); setShown(40) }}>{capFirst(t(x))}</button>)}
      </div>}
      <div className={'list' + (S.exerciseView === 'cards' ? ' ex-grid' : '')}>
        {exercises.slice(0, shown).map(e => {
          const top = best.get(e.id)
          const w = musclesOf(e)
          const primary = lit.some(m => w[m] === 1)
          // The name is the row's button, stretched over it; Plan is its sibling (card dismiss pass).
          return <div key={e.id} className="item tap-host">
            <Thumb ex={e} />
            <button type="button" className="grow item-open tap-main" onClick={() => choose(e)}><span className={`tt ${exerciseNameClass(e)}`}>{isFav(S, e.id) && <Icon name="starFill" className="fav-star" />}{exerciseNameFor(e)}</span><span className="ss">{t(primary ? 'Primary target' : 'Also trains')} · {capFirst(t(MUSCLE_NAME[e.tg] || e.tg || e.bp))} · {capFirst(t(e.eq))}</span></button>
            {onPick ? <Icon name={pickIcon} className="chev" /> : <>
              {top > 0 && <span className="tag acc">{fmtNum(top)}</span>}
              {/* A row has the Library's round button: "+ Plan" left a long name a third of a small phone. */}
              {S.exerciseView === 'cards'
                ? <Button size="sm" variant="tinted" icon="plus" aria-label={nameIn(exerciseNameText(e), t('Plan'))} onClick={() => onPlan(e)}>{t('Plan')}</Button>
                : <button type="button" className="iconbtn lib-add" aria-label={t('Add “{0}” to my plan', said(exerciseNameText(e)))} title={t('Add to my plan')}
                    onClick={() => onPlan(e)}><Icon name="plus" /></button>}
            </>}
          </div>
        })}
        {exercises.length === 0 && <div className="empty"><div className="ico"><Icon name="magnifier" /></div>{t('No match')}</div>}
      </div>
      {exercises.length > shown && <><div style={{ height: 10 }} /><Button ref={moreRef} onClick={() => setShown(s => s + 40)}>{t('Show more')}</Button></>}
    </>}
  </>
}
