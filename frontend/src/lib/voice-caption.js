import { create } from 'zustand'
import { t, tn } from './i18n.js'
import { useVoiceLevel } from './voice-level.js'

const words = text => text.trim().split(/\s+/).filter(Boolean).length

export const captionKind = text => (words(text) <= 12 ? 'pill' : 'card')

export function holdMs (text, { silent } = {}) {
  if (captionKind(text) === 'card') return Infinity
  return silent ? Math.min(12000, Math.max(3000, 350 * words(text))) : 1200
}

export function ageText (sec) {
  if (sec >= 60) {
    const m = Math.floor(sec / 60)
    return tn('Not spoken, {0} minute ago', 'Not spoken, {0} minutes ago', m)
  }
  return t('Not spoken, {0} seconds ago', Math.max(10, Math.floor(sec / 10) * 10))
}

export function agoText (sec) {
  if (sec >= 60) {
    const m = Math.floor(sec / 60)
    return tn('{0} minute ago', '{0} minutes ago', m)
  }
  return t('{0} seconds ago', Math.max(10, Math.floor(sec / 10) * 10))
}

// shortcut: estimate, the phones send no end event; add a native end event if the pill hides early or late on device
export const speakMs = (text, speed = 1) => Math.round(words(text) * 400 / speed) + 300

let timer = null
let expired = false // the hold ran out while the pill was open
const clear = () => { clearTimeout(timer); timer = null }
const RECENT_TTL = 90000
const recent = new Map()
const pruneRecent = now => { for (const [k, v] of recent) if (now - v.at > RECENT_TTL) recent.delete(k) }
const record = (text, source) => {
  const now = Date.now()
  pruneRecent(now)
  recent.delete(text)
  recent.set(text, { source: source ?? null, at: now })
  if (recent.size > 10) recent.delete(recent.keys().next().value)
}

export const useCaption = create((set, get) => ({
  text: '', kind: null, source: null, silent: false, muted: false,
  speaking: false, expanded: false, shownAt: 0, last: '', lastAt: 0, beat: 0,

  show (text, { source = null, silent = false, muted = false, speed = 1 } = {}) {
    clear()
    expired = false
    if (muted) recent.clear()
    else if (silent) recent.delete(text)
    else if (text) record(text, source)
    const kind = captionKind(text)
    const speaking = !silent && !muted
    const now = Date.now()
    set({ text, kind, source, silent, muted, speaking, shownAt: now, last: text, lastAt: now, beat: get().beat + 1 })
    if (speaking) useVoiceLevel.getState().startLine(text, speed)
    if (muted || kind === 'card') {
      if (speaking) timer = setTimeout(() => set({ speaking: false }), speakMs(text, speed))
      return
    }
    const hold = () => { timer = setTimeout(get().hide, holdMs(text, { silent })) }
    if (speaking) {
      timer = setTimeout(() => { set({ speaking: false }); hold() }, speakMs(text, speed))
    } else hold()
  },

  // The phone says how long the line really is: restores a queued/native workout line too, then starts hold after it.
  heard (text, ms, { workout = false } = {}) {
    if (!text || !(ms > 0) || get().muted) return
    const now = Date.now()
    pruneRecent(now)
    const { text: cur, silent, kind, beat } = get()
    if (text === cur) {
      if (silent) return
      clear()
      expired = false // native playback is live again, so closing the panel must not hide it
      set({ speaking: true, beat: beat + 1 })
      const end = () => { set({ speaking: false }); if (kind === 'pill') timer = setTimeout(get().hide, holdMs(text)) }
      timer = setTimeout(end, ms)
      return
    }
    if (!recent.has(text) && workout !== true) return
    clear()
    expired = false
    const meta = recent.get(text)
    const nextKind = captionKind(text)
    set({ text, kind: nextKind, source: meta?.source ?? null, silent: false, muted: false, speaking: true, shownAt: now, last: text, lastAt: now, beat: beat + 1 })
    const end = () => { set({ speaking: false }); if (nextKind === 'pill') timer = setTimeout(get().hide, holdMs(text)) }
    timer = setTimeout(end, ms)
  },

  hide () {
    if (get().expanded) { expired = true; return }
    clear()
    set({ text: '', kind: null, source: null, silent: false, muted: false, speaking: false })
  },

  open () { set({ expanded: true }) },

  close () {
    set({ expanded: false })
    if (expired) get().hide()
  },

  replay () {
    const { last, source } = get()
    if (last) get().show(last, { source })
  },
}))

export const caption = { show: (...a) => useCaption.getState().show(...a), hide: () => useCaption.getState().hide() }
