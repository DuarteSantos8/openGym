// Use the same artwork for a destination, its overview tile and its settings entry.
// These keys never supply a URL or confer access. Routes come from the live directory.
export const featureArt = {
  today: 'dumbbell', checkin: 'bag', nutrition: 'nutrition',
  plan: 'notebook', 'open-routines': 'notebook', 'open-schedule': 'calendar',
  'find-plan': 'learn', programmes: 'calendar', coach: 'coach',
  library: 'rack', muscles: 'profile', kinelab: 'camera', learn: 'learn',
  'open-band': 'bands', 'open-resistance-band': 'bands', community: 'coach', addons: 'bag',
  progress: 'plates', history: 'journal', journal: 'notebook', tools: 'tools', repbuddy: 'camera',
  balance: 'dumbbell', weight: 'scale', measurements: 'profile', photos: 'camera',
  settings: 'gear', modules: 'tools', data: 'journal', help: 'learn', account: 'profile',
  admin: 'gear', assistants: 'coach', trainer: 'profile', subscription: 'trophy',
}
// Only secondary pages that use the standard page heading. No profile or route
// parameter is ever interpolated into an asset URL.
const pages = {
  '/checkin': 'checkin', '/nutrition': 'nutrition', '/plan/programmes': 'programmes',
  '/start': 'find-plan', '/muscles': 'muscles', '/learn': 'learn', '/community': 'community',
  '/addons': 'addons', '/history': 'history', '/journal': 'journal', '/tools': 'tools',
  '/measurements': 'measurements', '/progress-photos': 'photos', '/structural-balance': 'balance',
  '/replacements': 'library', '/assistants': 'assistants', '/trainer': 'trainer',
  '/admin': 'admin', '/app-help': 'help',
}
export const pageArt = path => featureArt[pages[path]]

export const preferenceArt = {
  workout: 'dumbbell', alerts: 'timer', plan: 'calendar', reminders: 'notebook',
  units: 'scale', equipment: 'bag', look: 'gear', modules: 'tools', integrations: 'bands',
  data: 'journal', about: 'learn', account: 'profile', advanced: 'tools', voice: 'coach',
  'api-tokens': 'gear', trainer: 'profile', themes: 'gear',
}
