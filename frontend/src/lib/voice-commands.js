// Pure transcript-to-action helper for hands-free workout voice commands.
//
// The phone's recognizer sends up to five finalized alternatives for one utterance. Only exact
// English command words (case, surrounding whitespace and trailing punctuation ignored) act;
// extra words, spoken numbers, non-English words, partials and conflicting command alternatives
// are ignored. Nothing here touches Capacitor, React, the stores, storage or logging: the
// caller passes live workout state and the clock, and gets back the existing handler to run.
import { nextOpenSet } from './workout-keys.js'
import { modeOf } from './history.ts'

export const VOICE_COMMANDS = ['start', 'done', 'cancel', 'skip']
export const DUPLICATE_WINDOW_MS = 2000

/** Normalize one finalized transcript: trim, lower-case, strip trailing punctuation/whitespace. */
export function normalizeTranscript(text) {
  if (typeof text !== 'string') return ''
  let s = text.trim().toLowerCase()
  // Strip trailing punctuation and any whitespace after/between trailing punctuation repeatedly,
  // preserving internal spaces so "skip, please" stays a phrase and does not match "skip".
  while (s.length) {
    const next = s.replace(/[\p{P}\s]+$/u, '')
    if (next === s) break
    s = next
  }
  return s.trim()
}

/** The command word when the normalized transcript is exactly one command, else null. */
export function parseVoiceCommand(text) {
  const n = normalizeTranscript(text)
  return VOICE_COMMANDS.includes(n) ? n : null
}

/**
 * The single command word across finalized alternatives, or null. Any one alternative matching
 * exactly one command word matches; two different command words across alternatives are
 * ambiguous and do nothing.
 */
export function parseVoiceAlternatives(alternatives) {
  if (!Array.isArray(alternatives) || !alternatives.length) return null
  const matched = new Set()
  for (const alt of alternatives) {
    const cmd = parseVoiceCommand(alt)
    if (cmd) matched.add(cmd)
  }
  return matched.size === 1 ? [...matched][0] : null
}

/**
 * Resolve a command word against live workout state into the existing handler to run.
 * `state` is { editing, sheetsOpen, paused, entries, cur, work, countIn, timer }; this function
 * never mutates it. A paused workout hears nothing: whoever paused it is on the phone or talking.
 */
export function resolveVoiceAction(command, state) {
  if (!VOICE_COMMANDS.includes(command)) return null
  const s = state && typeof state === 'object' ? state : {}
  if (s.editing || s.sheetsOpen || s.paused) return null
  if (command === 'start') {
    if (s.work) return null
    // A hold that starts by itself is counting 3-2-1: its bar's "Go now", never a second hold.
    if (s.countIn) return { type: 'go' }
    if (!Array.isArray(s.entries) || !s.entries.length) return null
    const next = nextOpenSet(s.entries, s.cur)
    if (!next || next.side) return null
    const entry = s.entries[next.idx]
    if (!entry) return null
    if (modeOf({ ...(entry.target || {}), id: entry.id }) !== 'time') return null
    return { type: 'start', idx: next.idx, i: next.i }
  }
  if (command === 'done') return s.work ? { type: 'done' } : null
  if (command === 'cancel') return s.work ? { type: 'cancel' } : null
  if (command === 'skip') {
    if (!s.timer || s.timer.ready || s.work || s.countIn) return null
    return { type: 'skip' }
  }
  return null
}

/**
 * One deterministic step for a finalized recognition result: match the alternatives, apply the
 * 2-second duplicate guard, resolve the action, and update caller-owned `lastActed` only when an
 * action results. `lastActed` is { transcript, at } or null in memory only.
 */
export function voiceCommandStep({ alternatives, now, state, lastActed } = {}) {
  const command = parseVoiceAlternatives(alternatives)
  if (!command) return { action: null, lastActed }
  if (lastActed && lastActed.transcript === command) {
    const delta = now - lastActed.at
    if (delta >= 0 && delta < DUPLICATE_WINDOW_MS) return { action: null, lastActed }
  }
  const action = resolveVoiceAction(command, state)
  if (!action) return { action: null, lastActed }
  return { action, lastActed: { transcript: command, at: now } }
}
