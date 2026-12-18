// Import previews are loaded only after someone chooses an import. Their parsers and foreign
// exercise dictionaries do not belong in the initial workout screen's bundle.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { fmtDate, fmtDateRange } from '../lib/format.js'
import { effortOf } from '../lib/history.js'
import { mergeImport, importHasWeighIn } from '../lib/import-csv.js'
import { parseImportFile, mergeImportedRoutines, freshRoutines } from '../lib/import-apps.js'
import { importHevyData, parseHevyAccount, HevyApiError, HEVY_DEV_SETTINGS, mergeHevyRoutines, hevyRoutinesHere, hevySummaryCounts } from '../lib/import-hevy.js'
import { aliasMatches, choiceOpts, combineNames, rememberPicks } from '../lib/import-choices.js'
import ImportChoices, { freshChoices, choicesChanged } from './ImportChoices.jsx'
import { Button, Switch, TextField } from './ui.jsx'
import { menuSheet, exercisePicker } from '../sheets.jsx'

const S = () => useStore.getState().S
const update = (...args) => useStore.getState().update(...args)
const ui = () => useUI.getState()
const toast = message => ui().toast(message)

/* ============================ import from another app ============================ */
// "12 sets bring an RPE with them": the file rated its sets. The column is off by default, so
// with it off the line says where to switch it on.
const effortLine = (effort, n, scale) => effort === 'none'
  ? tn('{0} set brings an {1} with it. Switch on Effort per set in Settings to see it.', '{0} sets bring an {1} with them. Switch on Effort per set in Settings to see it.', n, scale)
  : tn('{0} set brings an {1} with it.', '{0} sets bring an {1} with them.', n, scale)
// Shows what a parsed export would actually do before anything is written. An import is
// the one action where "just try it" is expensive — it's someone's entire training
// history — so the numbers, the unit conversion and the exercises we couldn't recognise
// are all on screen before the confirm button.
function ImportSummary({ parsed: initial, read, close, owner }) {
  const st = useStore(s => s.S)
  // What you chose under "Check and choose" (#931, #849): the file is read again with it, so the
  // tiles and lines below show what Import will do. Nothing is written before Import.
  const [choices, setChoices] = useState(freshChoices)
  const parsed = useMemo(() => {
    if (read == null || !choicesChanged(choices)) return initial
    try {
      const p = read(choiceOpts(S(), choices))
      return p && !p.error ? p : initial
    } catch { return initial }
  }, [read, choices, initial])
  const isBW = parsed.kind === 'bodyweight'
  // Our own body CSV brings measurement check-ins along (#718); a day that has one keeps it.
  const checkIns = isBW ? parsed.measurements || [] : []
  const haveM = checkIns.filter(m => (st.measurements || []).some(x => x.d === m.d)).length
  const have = (isBW
    ? parsed.bodyweight.filter(b => importHasWeighIn(st, b)).length
    : parsed.workouts.filter(w => st.workouts.some(x => x.d === w.d)).length) + haveM
  // Liftosaur and Liftoff bring plans as well (lib/import-apps.js); one already imported stays as it is.
  const plans = !isBW && parsed.routines?.routines?.length ? parsed.routines : null
  const newPlans = plans ? freshRoutines(st, plans) : 0
  // Activities from an Apple Health export (lib/activities.js): one already here is not new.
  const newActs = (parsed.activities || []).filter(a => !Object.hasOwn(st.activities || {}, a.id)).length
  const fresh = (isBW ? parsed.bodyweight.length + checkIns.length : parsed.workouts.length) - have + newPlans + newActs
  const hasWorkouts = isBW || parsed.workouts.length > 0
  const unmatched = [...new Set([...(isBW ? [] : parsed.unmatchedNames), ...(plans?.unmatchedNames || [])])].sort()

  const doImport = () => {
    if (useStore.getState().user?.id !== owner) { close(); return }
    let res, planRes
    update(s => {
      res = mergeImport(s, parsed)
      if (plans) planRes = mergeImportedRoutines(s, plans)
      rememberPicks(s, choices.picks)
    })
    close()
    const measured = res.measurements ? tn('{0} measurement check-in imported', '{0} measurement check-ins imported', res.measurements) : ''
    const routinesLine = planRes?.added ? tn('{0} routine imported', '{0} routines imported', planRes.added) : ''
    // Runs and matches (lib/activities.js): the export's workouts, or sessions that were only sport.
    const sportLine = res.activities ? tn('{0} activity imported', '{0} activities imported', res.activities) : ''
    toast(isBW
      ? [res.added || (!measured && !sportLine) ? tn('{0} weigh-in imported', '{0} weigh-ins imported', res.added) : '', measured, sportLine].filter(Boolean).join(' · ')
      : [res.added || (!routinesLine && !sportLine) ? tn('{0} workout imported', '{0} workouts imported', res.added) : '', routinesLine, sportLine].filter(Boolean).join(' · '))
  }

  return <>
    <h3>{parsed.source ? t('Import from {0}', parsed.source) : t('Import history')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {hasWorkouts && fmtDateRange(parsed.from, parsed.to, true)}
    </div>

    <div className="tiles" style={{ textAlign: 'start' }}>
      {isBW ? <>
        <div className="tile"><div className="l">{t('Weigh-ins')}</div><div className="v v-sm">{parsed.bodyweight.length}</div></div>
        {parsed.activities?.length > 0 && <div className="tile"><div className="l">{t('Activities')}</div><div className="v v-sm">{parsed.activities.length}</div></div>}
        {checkIns.length > 0 && <div className="tile"><div className="l">{t('Body measurements')}</div><div className="v v-sm">{checkIns.length}</div></div>}
        <div className="tile"><div className="l">{t('New')}</div><div className="v v-sm">{fresh}</div></div>
      </> : <>
        {hasWorkouts && <>
          <div className="tile"><div className="l">{t('Workouts')}</div><div className="v v-sm">{parsed.workouts.length}</div></div>
          <div className="tile"><div className="l">{t('Sets')}</div><div className="v v-sm">{parsed.sets}</div></div>
        </>}
        {plans && <div className="tile"><div className="l">{t('Routines')}</div><div className="v v-sm">{plans.routines.length}</div></div>}
        <div className="tile"><div className="l">{t('Exercises matched')}</div><div className="v v-sm">{plans ? new Set([...(parsed.matchedIds || []), ...plans.matchedIds]).size : parsed.matched}</div></div>
        <div className="tile"><div className="l">{t('Added as your own')}</div><div className="v v-sm">{plans ? unmatched.length : parsed.created}</div></div>
      </>}
    </div>

    {parsed.mixedUnits ? <div className="small" style={{ color: 'var(--gold-ink)', marginBottom: 10 }}>
      {t('The file mixes kg and lb, so each set is converted to {0}.', st.unit)}
    </div> : parsed.converted ? <div className="small" style={{ color: 'var(--gold-ink)', marginBottom: 10 }}>
      {t('The file is in {0} and your profile is in {1}, so weights get converted.', parsed.fileUnit, st.unit)}
    </div> : null}
    {hasWorkouts && !isBW && !parsed.fileUnit && !parsed.mixedUnits && <div className="small dim" style={{ marginBottom: 10 }}>
      {t('The file doesn’t say which unit it uses, so numbers are imported as they are.')}
    </div>}
    {have > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {t('{0} days already have data here and will be left alone.', have)}
    </div>}
    {/* The file rated its sets. Say so: the column is off by default, so the ratings would
        otherwise arrive invisibly and look like they had been dropped. */}
    {!isBW && (parsed.rirSets + parsed.rpeSets) > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {effortLine(effortOf(st), parsed.rirSets || parsed.rpeSets, parsed.rirSets ? 'RIR' : 'RPE')}
    </div>}
    {/* Rows the parser could not use (no date or name, nothing measured, impossible numbers)
        are left out; say how many, so a short history does not look like a lost one. */}
    {!isBW && parsed.skipped > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {tn('{0} row skipped (couldn’t read it)', '{0} rows skipped (couldn’t read them)', parsed.skipped)}
    </div>}
    {/* A Liftosaur plan's progression is a script; it arrives as a note on each exercise. */}
    {plans?.scripted > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {t('Liftoscript progressions come along as notes on the exercises. openGym doesn’t run them.')}
    </div>}
    {plans && newPlans < plans.routines.length && <div className="small dim" style={{ marginBottom: 10 }}>
      {tn('{0} routine is already here and will be left alone.', '{0} routines are already here and will be left alone.', plans.routines.length - newPlans)}
    </div>}
    {!isBW && unmatched.length > 0 && <>
      <h4 className="sec">{t('Not in the library, so they’re added as your own exercises')}</h4>
      <div className="mchips" style={{ marginBottom: 12 }}>
        {unmatched.slice(0, 12).map(n => <span key={n} className="mchip capitalize">{n}</span>)}
        {unmatched.length > 12 && <span className="mchip">+{unmatched.length - 12}</span>}
      </div>
    </>}
    {!isBW && <ImportChoicesFor parsed={parsed} plans={plans} bounds={initial} choices={choices} setChoices={setChoices} st={st} />}

    <Button variant="primary" onClick={doImport} disabled={!fresh}>
      {fresh ? t('Import') : t('Nothing new to import')}
    </Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}

// The summaries' "Check and choose", for a parse: its names with the plans' beside them.
function ImportChoicesFor({ parsed, plans, bounds, choices, setChoices, st, extraNames }) {
  const names = combineNames(parsed.names, plans?.names, extraNames)
  const remembered = useMemo(() => new Set(aliasMatches(st).keys()), [st.exAliases, st.customEx]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!names.length) return null
  return <ImportChoices names={names} choices={choices} setChoices={setChoices}
    remembered={new Set(names.filter(n => remembered.has(n.key)).map(n => n.key))}
    bounds={{ from: bounds?.from || '', to: bounds?.to || '' }}
    notesSeen={parsed.notesSeen || 0} effortSeen={parsed.effortSeen || 0}
    onMenu={menuSheet}
    onLibrary={cb => { const picker = exercisePicker(ex => { picker.close(); cb(ex) }, { title: t('Pick from the library'), actionIcon: 'check' }) }} />
}

/** Read a CSV/XML/JSON export or a Garmin .fit activity, then show what it would do. */
export function importFromApp(file, onDone, current = () => true) {
  const owner = useStore.getState().user?.id
  const allowed = () => current() && useStore.getState().user?.id === owner
  if (/\.fit$/i.test(file?.name || '')) return importFitFile(file, onDone, allowed, owner)
  return new Promise(resolve => {
    const rd = new FileReader()
    rd.onload = () => {
      try {
        if (allowed()) {
          const text = String(rd.result)
          showImport(opts => parseImportFile(text, opts), onDone, owner)
        }
      } finally { resolve() }
    }
    rd.onerror = () => { if (allowed()) toast(t('Could not read that file')); resolve() }
    rd.onabort = () => resolve()
    rd.readAsText(file)
  })
}

// A .fit file is binary: decoded once (lib/import-fit.js, loaded only now), then read like the
// others whenever "Check and choose" changes.
function importFitFile(file, onDone, allowed, owner) {
  return new Promise(resolve => {
    const rd = new FileReader()
    rd.onload = async () => {
      try {
        if (!allowed()) return
        const { parseFit, readFitFile } = await import('../lib/import-fit.js')
        const fit = await readFitFile(rd.result)
        if (!allowed()) return
        if (fit?.error) { toast(t('Could not read that file')); return }
        showImport(opts => parseFit(fit, opts), onDone, owner)
      } catch { if (allowed()) toast(t('Could not read that file')) }
      finally { resolve() }
    }
    rd.onerror = () => { if (allowed()) toast(t('Could not read that file')); resolve() }
    rd.onabort = () => resolve()
    rd.readAsArrayBuffer(file)
  })
}

// `read(opts)` parses the file with the given choices; the summary calls it again as they change.
function showImport(read, onDone, owner) {
  if (useStore.getState().user?.id !== owner) return
  let parsed
  // Read with the names you already gave exercises, so a pick made on an earlier import holds.
  try { parsed = read(choiceOpts(S(), freshChoices())) }
  catch (e) { toast(t('Could not read that file')); return }
  if (parsed.error === 'empty') { toast(t('That file is empty')); return }
  // It looks like that app's export but does not read as one: say so rather than guess.
  if (parsed.error === 'format') { toast(t('This looks like a {0} export, but we couldn’t read it. Nothing was imported.', parsed.app)); return }
  if (parsed.error === 'opengym') { toast(t('That’s an openGym backup or plan file. Use Import backup, or import it on the Plan screen.')); return }
  if (parsed.error) { toast(t("We don't recognise that file's columns. Check the docs for supported apps.")); return }
  // An Apple Health export with runs and no weigh-in is a body-weight read with activities: still something to import.
  if (parsed.kind === 'bodyweight' ? !parsed.bodyweight.length && !parsed.measurements?.length && !parsed.activities?.length : !parsed.workouts.length && !parsed.routines?.routines?.length) {
    toast(t('Nothing to import from that file')); return
  }
  ui().openSheet(close => <ImportSummary parsed={parsed} read={read} close={close} owner={owner} />)
  onDone && onDone()
}

/* ============================ import from Hevy API ============================ */
// The key lives in React state for this sheet only — dismissed with the sheet, never
// written to the store / localStorage / the server. After a successful fetch the user
// picks workouts and/or weigh-ins before anything is merged.

export function importFromHevy(current = () => true) {
  if (!current()) return
  const owner = useStore.getState().user?.id
  ui().openSheet(close => <HevyImportSheet close={close} owner={owner} />)
}

function hevyProgressLabel(p) {
  if (!p) return t('Fetching from Hevy…')
  if (p.stage === 'templates') return t('Fetching exercises… ({0}/{1})', p.page, p.pageCount)
  if (p.stage === 'workouts') return t('Fetching workouts… ({0}/{1})', p.page, p.pageCount)
  if (p.stage === 'routines') return t('Fetching routines… ({0}/{1})', p.page, p.pageCount)
  if (p.stage === 'body') return t('Fetching weigh-ins… ({0}/{1})', p.page, p.pageCount)
  if (p.stage === 'parse') return t('Matching exercises…')
  return t('Fetching from Hevy…')
}

function HevyImportSheet({ close, owner }) {
  const st = useStore(s => s.S)
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)
  const [payload, setPayload] = useState(null) // { workouts, routines, bodyweight, raw }
  const [choices, setChoices] = useState(freshChoices)
  // Read again from what Hevy sent when a choice changes (#931, #849); the key is long gone.
  const view = useMemo(() => {
    if (!payload || !choicesChanged(choices)) return payload
    try { return parseHevyAccount(payload.raw, choiceOpts(S(), choices)) } catch { return payload }
  }, [payload, choices])
  const [wantWorkouts, setWantWorkouts] = useState(true)
  const [wantRoutines, setWantRoutines] = useState(true)
  const [wantBody, setWantBody] = useState(true)
  const keyRef = useRef(null)

  // Drop the key from memory when the sheet goes away (unmount or successful import).
  useEffect(() => () => { setApiKey('') }, [])

  const wipeKey = () => { setApiKey(''); if (keyRef.current) keyRef.current.value = '' }

  const fetchAccount = async () => {
    if (useStore.getState().user?.id !== owner) { close(); return }
    const key = apiKey.trim()
    if (!key) { toast(t('Paste your Hevy API key first')); return }
    setBusy(true)
    setProgress({ stage: 'templates', page: 1, pageCount: 1 })
    setPayload(null)
    try {
      const data = await importHevyData(key, { ...choiceOpts(S(), freshChoices()), onProgress: setProgress })
      wipeKey()
      if (useStore.getState().user?.id !== owner) { close(); return }
      const empty = !data.workouts.workouts.length && !data.routines.routines.length && !data.bodyweight.bodyweight.length
      if (empty) {
        toast(t('Nothing to import from Hevy'))
        return
      }
      setWantWorkouts(!!data.workouts.workouts.length)
      setWantRoutines(!!data.routines.routines.length)
      setWantBody(!!data.bodyweight.bodyweight.length)
      setChoices(freshChoices())
      setPayload(data)
    } catch (e) {
      if (e instanceof HevyApiError && e.message === 'auth') toast(t('That Hevy API key was refused'))
      else if (e instanceof HevyApiError && e.message === 'rate-limit') toast(t('Hevy is rate-limiting requests. Wait a minute and try again'))
      else if (e instanceof HevyApiError && e.message === 'empty') toast(t('Paste your Hevy API key first'))
      else toast(t('Couldn’t reach Hevy. Check the key and try again'))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const doImport = () => {
    if (useStore.getState().user?.id !== owner) { close(); return }
    if (!view) return
    const payload = view
    const parts = []
    let addedW = 0, addedR = 0, addedB = 0
    update(s => {
      if (wantWorkouts && payload.workouts.workouts.length) {
        const res = mergeImport(s, payload.workouts)
        addedW = res.added
        parts.push(tn('{0} workout imported', '{0} workouts imported', res.added))
      }
      if (wantRoutines && payload.routines.routines.length) {
        // A routine imported from Hevy before is replaced, not added (the sheet said so): it counts as imported.
        const res = mergeHevyRoutines(s, payload.routines)
        addedR = res.added + res.updated
        parts.push(tn('{0} routine imported', '{0} routines imported', addedR))
      }
      if (wantBody && payload.bodyweight.bodyweight.length) {
        const res = mergeImport(s, payload.bodyweight)
        addedB = res.added
        parts.push(tn('{0} weigh-in imported', '{0} weigh-ins imported', res.added))
      }
      rememberPicks(s, choices.picks)
    })
    close()
    if (!addedW && !addedR && !addedB) toast(t('Nothing new to import'))
    else toast(parts.join(' · '))
  }

  if (!payload) {
    return <>
      <h3>{t('Import from Hevy')}</h3>
      <div className="muted small" style={{ marginBottom: 14, lineHeight: 1.5 }}>
        {t('Pull your history with a Hevy Pro API key. The key is only used for this import and is not saved.')}
      </div>
      <label className="small dim" style={{ display: 'block', marginBottom: 6 }}>{t('Hevy API key')}</label>
      <TextField
        ref={keyRef}
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
        value={apiKey}
        disabled={busy}
        onChange={e => setApiKey(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !busy) fetchAccount() }}
      />
      <div className="small" style={{ margin: '10px 0 16px', lineHeight: 1.45 }}>
        <a href={HEVY_DEV_SETTINGS} target="_blank" rel="noopener noreferrer">{t('Get your API key')}</a>
        <span className="dim"> · {t('Hevy → Settings → Developer')}</span>
      </div>
      {busy && <div className="small dim" style={{ marginBottom: 12 }}>{hevyProgressLabel(progress)}</div>}
      <Button variant="primary" onClick={fetchAccount} disabled={busy || !apiKey.trim()}>
        {busy ? t('Fetching from Hevy…') : t('Fetch from Hevy')}
      </Button>
      <div style={{ height: 8 }} />
      <Button variant="ghost" className="dim" onClick={close} disabled={busy}>{t('Cancel')}</Button>
    </>
  }

  const w = view.workouts
  const r = view.routines
  const b = view.bodyweight
  const haveW = w.workouts.filter(x => st.workouts.some(y => y.d === x.d)).length
  const freshW = w.workouts.length - haveW
  const haveB = b.bodyweight.filter(x => importHasWeighIn(st, x)).length
  const freshB = b.bodyweight.length - haveB
  // Routines are added as new copies (same as plan import), except one imported from Hevy before:
  // that one is replaced with Hevy's version (mergeHevyRoutines), and the row below says so.
  const totalR = r.routines.length
  const replacedR = hevyRoutinesHere(st, r)
  const canImport = (wantWorkouts && freshW > 0) || (wantRoutines && totalR > 0) || (wantBody && freshB > 0)
  const unmatched = [...new Set([
    ...(wantWorkouts ? w.unmatchedNames : []),
    ...(wantRoutines ? r.unmatchedNames : []),
  ])].sort()
  const counts = hevySummaryCounts(w, r, { workouts: wantWorkouts, routines: wantRoutines })

  return <>
    <h3>{t('Import from Hevy')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {w.from && (w.from === w.to ? fmtDate(w.from, true) : fmtDate(w.from, true) + ' – ' + fmtDate(w.to, true))}
      {!w.from && b.from && (b.from === b.to ? fmtDate(b.from, true) : fmtDate(b.from, true) + ' – ' + fmtDate(b.to, true))}
    </div>

    <div className="tiles" style={{ textAlign: 'start' }}>
      <div className="tile"><div className="l">{t('Workouts')}</div><div className="v v-sm">{w.workouts.length}</div></div>
      <div className="tile"><div className="l">{t('Routines')}</div><div className="v v-sm">{r.routines.length}</div></div>
      <div className="tile"><div className="l">{t('Exercises matched')}</div><div className="v v-sm">{counts.matched}</div></div>
      <div className="tile"><div className="l">{t('Added as your own')}</div><div className="v v-sm">{counts.created}</div></div>
    </div>

    {w.workouts.length > 0 && <div className="row between" style={{ padding: '10px 2px', borderTop: '1px solid var(--sep)', gap: 12 }}>
      <div>
        <div className="tt" style={{ fontSize: 'var(--fs-subhead)' }}>{t('Import workouts')}</div>
        <div className="small dim">{t('{0} new · {1} days already here', freshW, haveW)}</div>
      </div>
      <Switch checked={wantWorkouts} onChange={setWantWorkouts} />
    </div>}
    {r.routines.length > 0 && <div className="row between" style={{ padding: '10px 2px', borderTop: '1px solid var(--sep)', gap: 12 }}>
      <div>
        <div className="tt" style={{ fontSize: 'var(--fs-subhead)' }}>{t('Import routines')}</div>
        <div className="small dim">{replacedR > 0
          ? <>{t('{0} new of {1}', totalR - replacedR, totalR)} · {tn('{0} exercise', '{0} exercises', r.exerciseCount)}</>
          : t('{0} routines · {1} exercises, added as new plans', totalR, r.exerciseCount)}</div>
        {wantRoutines && replacedR > 0 && <div className="small" style={{ color: 'var(--gold-ink)' }}>
          {t('Routines you already imported from Hevy are replaced with Hevy’s version. Changes you made to them are lost.')}
        </div>}
      </div>
      <Switch checked={wantRoutines} onChange={setWantRoutines} />
    </div>}
    {b.bodyweight.length > 0 && <div className="row between" style={{ padding: '10px 2px', borderTop: '1px solid var(--sep)', borderBottom: '1px solid var(--sep)', gap: 12, marginBottom: 8 }}>
      <div>
        <div className="tt" style={{ fontSize: 'var(--fs-subhead)' }}>{t('Import weigh-ins')}</div>
        <div className="small dim">{t('{0} new · {1} days already here', freshB, haveB)}</div>
      </div>
      <Switch checked={wantBody} onChange={setWantBody} />
    </div>}
    {!b.bodyweight.length && <div style={{ borderBottom: '1px solid var(--sep)', marginBottom: 8 }} />}

    {(w.converted || r.converted) && <div className="small" style={{ color: 'var(--gold-ink)', marginBottom: 10 }}>
      {t('Hevy stores weights in kg, so they’ll be converted to {0}.', st.unit)}
    </div>}
    {wantWorkouts && (w.rirSets + w.rpeSets) > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {effortLine(effortOf(st), w.rirSets || w.rpeSets, w.rirSets ? 'RIR' : 'RPE')}
    </div>}
    {unmatched.length > 0 && <>
      <h4 className="sec">{t('Not in the library, so they’re added as your own exercises')}</h4>
      <div className="mchips" style={{ marginBottom: 12 }}>
        {unmatched.slice(0, 12).map(n => <span key={n} className="mchip capitalize">{n}</span>)}
        {unmatched.length > 12 && <span className="mchip">+{unmatched.length - 12}</span>}
      </div>
    </>}
    {(wantWorkouts || wantRoutines) && <ImportChoicesFor parsed={wantWorkouts ? w : { names: [] }} plans={wantRoutines ? r : null}
      bounds={payload.workouts} choices={choices} setChoices={setChoices} st={st} />}

    <Button variant="primary" onClick={doImport} disabled={!canImport}>
      {canImport ? t('Import') : t('Nothing new to import')}
    </Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={() => { setPayload(null); wipeKey() }}>{t('Back')}</Button>
  </>
}
