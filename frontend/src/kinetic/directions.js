import { t } from '../lib/i18n.js'

// Only refine destinations already available to this account. Match the whole phrase so
// equipment in an exercise name never hijacks ordinary text search.
const shortcuts = [
  ['today', /^(today|today s workout|what am i doing today)$/],
  ['history', /^(previous workout|last workout|workout history)$/],
  ['progress', /^(how much did i lift|my progress)$/],
  ['plan', /^(routines?|saved routines?|my workouts|where are my workouts)$/, 'routines'],
  ['plan', /^(schedule|my schedule|change my schedule)$/, 'schedule'],
  ['library', /^bands?( exercises?)?$/, 'band'],
  ['library', /^resistance bands?( exercises?)?$/, 'resistance band'],
]

export function shortcutFor(text, destinations) {
  const words = text.toLowerCase().replace(/[^a-z0-9\p{L}]+/gu, ' ').trim()
  const shortcut = shortcuts.find(([, match]) => match.test(words))
  if (!shortcut) return
  return resolveShortcut(shortcut, destinations)
}

// Only reconstitute known selections from the shelf, never a user query or an old route.
export function savedShortcuts(destinations, ids) {
  return shortcuts.filter(([, , action]) => action && ids.includes(shortcutId(action)))
    .map(entry => resolveShortcut(entry, destinations)).filter(Boolean)
}

const shortcutId = action => 'open-' + action.replace(' ', '-')

function resolveShortcut([id, , action], destinations) {
  const item = destinations.find(d => d.id === id)
  if (!item) return
  const title = action === 'routines' ? t('Routines') : action === 'schedule' ? t('Schedule')
    : action === 'resistance band' ? t('resistance band') + ' · ' + t('Exercises')
    : action === 'band' ? t('Band') + ' · ' + t('Exercises') : item.title
  return { ...item, id: action ? shortcutId(action) : id, parent: id, action, title }
}

let sequence = 0
export function shortcutState(action) {
  // A repeated click is a new request. Dismissing a dialog restores the same request.
  const id = String(++sequence) + '-' + Date.now()
  if (action === 'band' || action === 'resistance band') return { librarySearch: { id, query: '', equipment: action } }
  if (action === 'schedule' || action === 'routines') return { planView: { id, view: action } }
}
