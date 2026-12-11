// Today's main job at the start of Trainer Mode, and the story + job answer at the finish (#1393, T4).
import { lastEntryFor, modeOf } from './history.js'
import { sessionHistory } from './backfill.js'
import { isWarmupRow, isSideSet, hasCompletedWork } from './workout-model.js'
import { setOutcome } from './set-outcome.js'
import { shownWeight, exUnitOf } from './ex-unit.js'
import { opensNext } from './voice-next.js'
import { spokenName, weightWords } from './voice-lines.js'
import { TRAINER } from './voice-styles.js'
import { EXIDX } from './exercises.js'
import { exerciseNameFor, t } from './i18n-core.js'
import { fmtNum } from './format.js'

const entryName = (S, entry) => {
  const ex = EXIDX[entry?.id]
  const raw = ex ? exerciseNameFor(ex) : (entry?.n || (S?.customEx || []).find(c => c.id === entry?.id)?.n || '')
  return spokenName(raw || '')
}

/**
 * Picks today's one focus exercise for Trainer Mode: the first lift moving up in weight from its
 * last session, else (when a routine is loaded) the first lift carrying a work weight.
 */
export function dayJob (S, entriesOverride = null) {
  const entries = entriesOverride || S?.active?.entries || []
  if (!entries.length) return null
  const hist = sessionHistory(S)
  const hasRoutine = !!(S?.active?.routineIds?.length || S?.active?.routineId || entries.some(e => e?.rid))
  let firstWeighted = null
  for (let idx = 0; idx < entries.length; idx++) {
    const entry = entries[idx]
    if (!entry || modeOf({ ...(entry.target || {}), id: entry.id }) !== 'reps') continue
    const firstWork = (entry.sets || []).find(s => !isWarmupRow(s))
    const weight = Number(firstWork?.w) || 0
    if (!(weight > 0)) continue
    const name = entryName(S, entry)
    if (!name) continue
    const prev = lastEntryFor(hist, entry.id, entry.rid)
    const prevWork = prev?.sets?.filter(s => !isWarmupRow(s)) || []
    const prevW = Number(prevWork[0]?.w) || 0
    const prevShort = prev ? prev.sets.find((s, j) => !isWarmupRow(s) && setOutcome(S, prev, j)?.outcome === 'short') : null
    const deload = entry.planned?.kind === 'deload' || entry.target?.deload === true
    const up = !deload && prevW > 0 && weight > prevW && !prevShort
    let memory = null
    if (!up && prevShort) {
      const r = isSideSet(prevShort)
        ? Math.min(Number(prevShort.sides.L.r) || 0, Number(prevShort.sides.R.r) || 0)
        : (Number(prevShort.r) || 0)
      if (r > 0) memory = { kind: 'shortLast', reps: r }
    }
    const job = { idx, id: entry.id, name, up, weight, unit: exUnitOf(S, entry.id), memory }
    if (up) return job
    if (!firstWeighted && hasRoutine) firstWeighted = job
  }
  return firstWeighted
}

/** Spoken start-of-session job line (plus at most one specific memory), or ''. */
export function dayJobLine (S) {
  const job = dayJob(S)
  if (!job) return ''
  const wt = weightWords(shownWeight(S, job.id, job.weight), job.unit)
  const main = t(job.up ? TRAINER.jobUp : TRAINER.jobMain, job.name, wt)
  const mem = job.memory?.kind === 'shortLast' ? t(TRAINER.jobShortLast, fmtNum(job.memory.reps)) : ''
  return [main, mem].filter(Boolean).join(' ')
}

/** Spoken end-of-session summary of sets hit and next-session step on today's focus lift, or ''. */
export function finishStory (S, w) {
  const entries = w?.entries || []
  if (!entries.length) return ''
  let total = 0, onTarget = 0
  for (const e of entries) {
    for (let j = 0; j < (e?.sets || []).length; j++) {
      const s = e.sets[j]
      if (isWarmupRow(s) || !hasCompletedWork(s) || s.side === 'R') continue
      total++
      if (setOutcome(S, e, j)?.outcome !== 'short') onTarget++
    }
  }
  const parts = []
  if (total >= 3) {
    if (onTarget === total) parts.push(t(TRAINER.finishAllOnTarget))
    else if (onTarget >= Math.ceil(total * 0.6)) parts.push(t(TRAINER.finishOnTarget, fmtNum(onTarget), fmtNum(total)))
  }
  const job = dayJob(S, entries)
  if (job) {
    const focus = entries[job.idx]
    if ((focus?.sets || []).some(s => !isWarmupRow(s) && hasCompletedWork(s))) {
      const nx = opensNext({ ...S, active: { ...S.active, ...w } }, job.idx, w.end || Date.now())
      const hadShort = (focus.sets || []).some((s, k) => !isWarmupRow(s) && setOutcome(S, focus, k)?.outcome === 'short')
      if (nx?.up && nx.weight > 0) {
        parts.push(t(TRAINER.finishMoves, job.name, weightWords(shownWeight(S, job.id, nx.weight), job.unit)))
      } else if (hadShort && nx?.kind === 'hold' && nx.weight > 0) {
        parts.push(t(TRAINER.finishStays, job.name, weightWords(shownWeight(S, job.id, nx.weight), job.unit)))
      }
    }
  }
  return parts.filter(Boolean).join(' ')
}
