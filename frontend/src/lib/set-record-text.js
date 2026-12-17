// The words of the line before a set (lib/set-records.js recordHint). Kept apart from the
// records themselves: the translated strings load the i18n packs, and the records are read by
// the api and the MCP server too (lib/tenrm.js, lib/record-rebuild.js), where they cannot.
import { t, tn } from './i18n.js'

/** The words of the line before a set (lib/set-records.js recordHint), or null. */
export function recordHintText(hint) {
  if (!hint) return null
  const parts = []
  if (hint.record.includes('weight')) parts.push(t('Heavier than ever. No pressure.'))
  else if (hint.record.includes('reps')) parts.push(t('These reps would be a record'))
  else if (hint.moreReps != null) parts.push(tn('{0} more rep for a record at this weight', '{0} more reps for a record at this weight', hint.moreReps))
  if (hint.pct != null) parts.push(hint.pct > 100 ? t('Beats your best e1RM') : t('{0}% of your best e1RM', hint.pct))
  return parts.length ? parts.join(' · ') : null
}
