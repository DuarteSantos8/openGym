// The moderation tokens the admin cards translate. REPORT_REASONS is the app's own list, so a
// new report reason reaches the admin packs through the coverage test.
import { REPORT_REASONS } from './shared-api.js'

// API report reason → the admin locale key. Most differ: the API says `offensive`, the packs
// say `rude or not okay`.
const REASON_LABELS: Record<string, string> = {
  spam: 'spam',
  offensive: 'rude or not okay',
  'not-theirs': 'not theirs',
  licensed: 'licensed material',
  personal: 'personal data',
  other: 'other',
  reports: 'reports',
}

// Every reason the API can send, plus the moderation's own `reports` token.
export const MODERATION_REASONS: string[] = [...REPORT_REASONS, 'reports']

// A reason without a label falls back to itself, so the translation test fails instead of
// silently showing the API token.
export const MODERATION_REASON_LABELS: Record<string, string> = Object.fromEntries(
  MODERATION_REASONS.map(reason => [reason, REASON_LABELS[reason] || reason])
)

// API action token → the admin locale key. The four admin actions read as capitals; the three
// automatic ones are their own tokens.
export const MODERATION_ACTIONS: Record<string, string> = {
  approve: 'Approve',
  hide: 'Hide',
  restore: 'Restore',
  remove: 'Remove for good',
  'auto-hide': 'auto-hide',
  ban: 'ban',
  unban: 'unban',
}
