// The sessions two devices logged differently: one screen where the person says which of the
// two versions is the one they trained (docs/next/REPLACEMENT-LINEAGE-RETENTION.md).
//
// A workout that replaces another says so (lib/replacement-lineage.js). When two devices each
// re-log the same day and each chose Replace, the merge keeps one of the two and records the
// other whole, so nothing is lost. This screen is where that record is read: the two versions
// side by side, what differs between them marked, and one tap to keep the one to keep.
//
// The choice is ONE change (store/useStore.js resolveReplacementConflict): the version kept goes
// back into the history if the merge had dropped it, the other is taken out, and the record
// says which version won — so a device that still holds another one cannot bring it back, and
// no device ever sees a moment with two sessions or with none.
//
// Everything here reads the local copy, so it works with no connection. The choice is an
// ordinary change and is owed to the server until it lands.
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t, exerciseNameFor } from '../lib/i18n.js'
import { EXIDX } from '../lib/exercises.js'
import { fmtDate, fmtClock, fmtNum } from '../lib/format.js'
import { fmtClock as fmtCircuitTime } from '../lib/circuit-copy.js'
import { setLabel } from '../lib/history.js'
import { entryDbLoad } from '../lib/dumbbells.js'
import { cleanBrand } from '../lib/gym-split.js'
import { setTagName, setTagOf } from '../lib/set-tags.js'
import { tempoOf } from '../lib/tempo.js'
import { isMissedAttempt, isSideSet, isWarmupRow, modeForSet } from '../lib/workout-model.js'
import { canonicalWorkout, conflictUsage, choiceStands } from '../lib/replacement-lineage.js'
import { Button } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import EmptyState from '../components/EmptyState.jsx'
import './Replacements.css'

// What can differ between two versions of one session, and what each is called on the screen.
const FIELDS = ['day', 'time', 'name', 'gym', 'exercises', 'note', 'media', 'circuits', 'bodyweight']
const FIELD_LABEL = {
  day: () => t('Day'),
  time: () => t('Time'),
  name: () => t('Name'),
  gym: () => t('Gym'),
  exercises: () => t('Exercises'),
  note: () => t('Note'),
  media: () => t('Photos and videos'),
  circuits: () => t('Circuit'),
  bodyweight: () => t('Body weight'),
}

/** The versions of one conflict, the latest of each: a record edited twice is one version. */
export function versionsOf(rec) {
  const byKey = new Map()
  for (const v of rec?.versions || []) {
    if (!v || v.key == null) continue
    const cur = byKey.get(v.key)
    if (!cur || (Number(v.at) || 0) > (Number(cur.at) || 0)) byKey.set(v.key, v)
  }
  return [...byKey.values()]
}

/**
 * The photos and videos of one version: the ones on the session and the form video of each of
 * its sets. Each with its kind and the first few characters of the file's own hash, so that two
 * versions holding the same number of different files can be told apart — a count alone says
 * "1" on both sides and hides the difference. The hash is the content of the file, not a path
 * into anybody's storage, and no more of it is shown than the account's own state already holds.
 */
export function mediaOf(w) {
  const refs = []
  for (const m of w?.media || []) if (m && typeof m === 'object') refs.push(m)
  for (const e of w?.entries || []) for (const s of e?.sets || []) for (const m of s?.media || []) if (m && typeof m === 'object') refs.push(m)
  return refs.map(m => ({
    kind: m?.kind === 'video' ? 'video' : m?.kind === 'audio' ? 'sound' : 'photo',
    id: typeof m?.hash === 'string' ? m.hash.slice(0, 6) : '',
  }))
}

const mediaKindLabel = kind => (kind === 'video' ? t('Video') : kind === 'sound' ? t('Sound') : t('Photo'))

/**
 * The gym a session was trained at, by name: the session holds the gym's id, and the account
 * holds the names. Without the name two versions trained at two gyms read alike.
 */
export function gymNameOf(w, profiles) {
  const g = w?.gym
  if (g == null || g === '') return ''
  const id = g && typeof g === 'object' ? (g.id ?? g.name ?? '') : g
  if (id === '' || id == null) return ''
  const p = (profiles || []).find(x => x && x.id === id)
  return String(p?.name || (typeof g === 'string' ? g : id))
}

/** The name of an exercise, of the catalogue or of the person's own ones. */
function exerciseLabel(entry, customEx) {
  const built = exerciseNameFor(EXIDX[entry.id])
  if (built) return built
  const own = (customEx || []).find(x => x && x.id === entry.id)
  return String(own?.n || own?.name || entry.id || '')
}

const completionLabel = set => t(set.done === true ? 'Completed' : 'Planned')

/** What differs between two versions of one session, in the order a person reads it. */
export function differenceFields(a, b) {
  const ca = canonicalWorkout(a), cb = canonicalWorkout(b)
  if (!ca || !cb) return []
  const out = []
  if (ca.d !== cb.d) out.push('day')
  if (ca.start !== cb.start || ca.end !== cb.end) out.push('time')
  if (ca.name !== cb.name) out.push('name')
  if (ca.gym !== cb.gym) out.push('gym')
  if (JSON.stringify(ca.entries) !== JSON.stringify(cb.entries)) out.push('exercises')
  if (ca.note !== cb.note) out.push('note')
  if (JSON.stringify(ca.media) !== JSON.stringify(cb.media)) out.push('media')
  // A session that ran on the clock is not a session of weighed sets: two versions that differ
  // only in what the circuit scored are two trainings, and the person has to see which is which
  // (review of PR #269).
  if (JSON.stringify(ca.circuits) !== JSON.stringify(cb.circuits)) out.push('circuits')
  if (ca.bw !== cb.bw) out.push('bodyweight')
  return out
}

/** The fields on which any two of the versions differ. */
function differingFields(versions, ctx) {
  const out = new Set()
  for (let i = 0; i < versions.length; i++) {
    for (let j = i + 1; j < versions.length; j++) {
      for (const f of differenceFields(versions[i].workout, versions[j].workout)) out.add(f)
    }
  }
  return FIELDS.filter(f => out.has(f))
}

function fieldValue(field, w, ctx) {
  const c = canonicalWorkout(w)
  if (!c) return ''
  if (field === 'day') return c.d ? fmtDate(c.d) : ''
  if (field === 'time') return fmtClock(c.start) + ' - ' + fmtClock(c.end)
  if (field === 'name') return c.name || ''
  if (field === 'gym') return gymNameOf(w, ctx?.profiles)
  if (field === 'exercises') {
    // The labels are read from the entries and the sets as they were logged, not from the
    // canonical form the comparison uses: that form turns a drop set's drops into tuples, and a
    // label built from those reads "100x5" for two versions that differ in their drops, so the
    // person cannot tell which one is theirs.
    //
    // The note of the exercise and the note of each set are part of what was trained, and the
    // comparison counts them: two versions that differ only in a note have to read differently
    // here too, or the person cannot tell which one is theirs.
    const entries = Array.isArray(w?.entries) ? w.entries : []
    return entries.map(e => {
      const name = [exerciseLabel(e, ctx?.customEx), cleanBrand(e?.brand)].filter(Boolean).join(' · ')
      const head = e?.note ? name + ' (' + String(e.note) + ')' : name
      const loggedLoad = entryDbLoad(e) === 'as' ? null : e.target
      const sets = (Array.isArray(e?.sets) ? e.sets : []).map(s => {
        const target = e.target || e
        const label = setLabel(e?.id, s, { ...loggedLoad, mode: modeForSet(s, target) })
        if (!label) return ''
        const tag = setTagOf(s)
        const tempo = tempoOf(e.target, s)
        const split = isSideSet(s)
        const completion = split
          ? ['L', 'R'].map(side => t(side) + ' ' + completionLabel(s.sides[side])).join(', ')
          : completionLabel(s)
        let missed = ''
        if (split) {
          if (!isWarmupRow(s)) {
            missed = ['L', 'R'].filter(side => isMissedAttempt(s.sides[side], target)).map(side => t('Missed') + ' ' + t(side)).join(', ')
          }
        } else if (isMissedAttempt(s, target)) {
          missed = t('Missed')
        }
        return [
          completion,
          s?.note ? label + ' (' + String(s.note) + ')' : label,
          tag && setTagName(tag.id),
          tempo && t('Tempo') + ' ' + tempo,
          missed,
        ].filter(Boolean).join(' · ')
      }).filter(Boolean)
      return sets.length ? head + ': ' + sets.join(', ') : head
    }).join(' · ')
  }
  if (field === 'note') return c.note || ''
  if (field === 'media') return mediaOf(w).map(m => (mediaKindLabel(m.kind) + ' ' + m.id).trim()).join(', ')
  if (field === 'circuits') {
    return c.circuits.filter(Boolean).map(x => {
      const score = [
        x.mode && String(x.mode).toUpperCase(),
        x.rounds > 0 && String(x.rounds),
        x.extra > 0 && '+' + x.extra,
      ].filter(Boolean).join(' ')
      const stations = x.ids.map(id => exerciseLabel({ id }, ctx?.customEx)).join(', ')
      const rounds = x.roundTimes.map((sec, i) => t('Round {0}', i + 1) + ' ' + fmtCircuitTime(sec))
      const duration = x.sec > 0 && t('Duration') + ' ' + fmtCircuitTime(x.sec)
      return [score, stations, ...rounds, duration].filter(Boolean).join(' · ')
    }).filter(Boolean).join(' / ')
  }
  if (field === 'bodyweight') return c.bw == null ? '' : fmtNum(c.bw)
  return ''
}

function ConflictCard({ rec, resolve, ctx, keptStands = false }) {
  const versions = versionsOf(rec)
  if (versions.length < 2) return null
  const fields = differingFields(versions, ctx)
  const kept = rec.kept ?? null
  const day = canonicalWorkout(versions[0].workout)?.d
  return <div className="repl-card" data-repl-target={rec.target}>
    <div className="repl-day">{day ? fmtDate(day) : rec.target}</div>
    <p className="repl-x">{t('Two versions of this session were logged on different devices. Choose the one to keep.')}</p>
    {fields.length
      ? <div className="repl-diff">{t('Differences')}</div>
      : <div className="repl-same">{t('No differences')}</div>}
    <div className="repl-cols">
      {versions.map(v => <div className="repl-col" key={v.key} data-repl-version={v.key}>
        {fields.map(f => {
          const value = fieldValue(f, v.workout, ctx)
          const differs = versions.some(o => o.key !== v.key && fieldValue(f, o.workout, ctx) !== value)
          return <div className={'repl-row' + (differs ? ' differs' : '')} key={f}>
            <span className="repl-lbl">{FIELD_LABEL[f]()}</span>
            <span className="repl-val">{value}</span>
          </div>
        })}
        {keptStands && kept === v.key
          ? <div className="repl-kept">{t('Kept')}</div>
          : <Button variant="tinted" onClick={() => resolve(rec.target, v.key)}>{t('Keep this version')}</Button>}
      </div>)}
    </div>
  </div>
}

export default function Replacements() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const resolve = useStore(s => s.resolveReplacementConflict)
  const records = Object.values(S.replaceConflicts || {})
  const usage = useMemo(() => conflictUsage(S.replaceConflicts), [S.replaceConflicts])
  // The names the differences are shown with: the gyms of the account and the person's own
  // exercises. Both are read from the local copy, so the screen works with no connection.
  const ctx = useMemo(() => ({
    profiles: S.equipProfiles || [],
    customEx: S.customEx || [],
  }), [S])
  const open = []
  const done = []
  for (const rec of records) {
    if (rec?.kept != null && choiceStands(S, rec.target, rec.kept)) done.push(rec)
    else open.push(rec)
  }
  return <>
    <div className="hdr">
      <button className="iconbtn" data-back="/history" onClick={() => nav('/history')} aria-label={t('History')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('Replaced workouts')}</h1></div>
    </div>
    {usage.over && <div className="repl-over" role="status">
      {t('The conflict records are over their limit. Nothing was deleted, but older records may not fit in a sync.')}
    </div>}
    {open.length > 1 && <div className="iv-conflict-index">{open.map((rec, index) =>
      <button type="button" key={rec.target} onClick={() => {
        document.getElementById('repl-' + index)?.focus()
      }}>{t('{0} of {1}', String(index + 1), String(open.length))}</button>)}</div>}
    {records.length ? <>
      {open.map((r, i) => <div key={r.target} id={'repl-' + i} tabIndex={-1}><ConflictCard rec={r} resolve={resolve} ctx={ctx} /></div>)}
      {done.length > 0 && <div className="repl-done">{t('Kept')}</div>}
      {done.map(r => <ConflictCard key={r.target} rec={r} resolve={resolve} ctx={ctx} keptStands />)}
      <p className="repl-note">{t('The version you did not keep stays here until the records are cleared.')}</p>
    </> : <EmptyState icon="history" text={t('There is nothing to reconcile.')} />}
  </>
}
