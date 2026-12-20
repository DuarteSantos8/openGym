// The Forge's words, each written inside t() so scripts/check-source-strings.mjs finds them: a key
// handed over in a variable is invisible to it and would quietly stay English. The Forge reads its
// station names from a table (lib/forge.js) and its link labels from a table here, so without this
// file not one of those strings would ever reach the checker at all.
//
// The same pattern as lib/modules-copy.js: the words live in one place, in t(), and the view asks
// for them by the key it already has.
//
// These are already translated: the view must not pass them through t() a second time. A
// translated word can be the translation of another key (Spanish "Stats" is "Progreso", which is
// also "Progress"), and the second t() would look that word up and answer with the other string.
import { t } from './i18n.js'

// The station names of lib/forge.js, in the language of the moment.
export const stationCopy = () => ({
  'Overview': t('Overview'),
  'Strength': t('Strength'),
  'Rep Buddy': t('Rep Buddy'),
  'Recovery': t('Recovery'),
  'Progress': t('Progress'),
  'Coach': t('Coach'),
  'Gym floor': t('Gym floor'),
})

// What each destination of the Forge is called in the app it opens.
export const linkCopy = () => ({
  '/plan': t('Plan'),
  '/library': t('Library'),
  '/tools?repbuddy=1': t('Video'),
  '/stats': t('Stats'),
  '/history': t('History'),
  '/coach': t('Coach'),
  '/muscles': t('Muscles'),
  '/checkin': t('Gym check-in'),
  '/tools': t('Tools'),
})
