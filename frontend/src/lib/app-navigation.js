import { t, EXERCISE_NAME_LANGS, baseLang } from './i18n.js'
import { effectiveLang } from './default-lang.js'
import { isOn } from './modules.js'
import { libraryOn } from './shared-api.js'
import { coachAvailable } from './coach.js'
import { showsDashboard } from './trainer-api.js'
import { scheduleModeOf } from './rotation.js'
import { queueOf } from './queue.js'
import { referencedFiles } from './media-refs.js'
import { activeSeason } from './seasonal.js'
import { adventOpenable } from './advent.js'
import { DEMO } from './demo.js'

// Routes keep their existing URLs. A secondary screen belongs to the same primary destination
// regardless of whether it was opened from a card, a bookmark or the feature directory.
const PARENT = {
  home: 'home', settings: 'settings', 'app-help': 'settings', account: 'settings', admin: 'settings',
  checkin: 'home', nutrition: 'home', assistants: 'settings', connect: 'settings', trainer: 'settings',
  plan: 'plan', replacements: 'stats', start: 'plan', coach: 'plan', workout: 'workout',
  library: 'library', muscles: 'library', learn: 'library', community: 'library', addons: 'library',
  stats: 'stats', history: 'stats', journal: 'stats', 'structural-balance': 'stats',
  tools: 'stats', 'progress-photos': 'stats', measurements: 'stats',
}

export function navigationParent(pathname, state) {
  const root = String(pathname || '').split('/')[1] || 'home'
  return root === 'muscles' && state?.from === '/stats' ? 'stats' : PARENT[root] || 'home'
}

// Only destinations, never actions that start a session or modify training data. These labels
// and descriptions are existing translation keys. Capabilities use the same predicates as
// their current entry points, so a route's existence alone never advertises a server feature.
export function navigationDestinations({ S = {}, user = null, config = null } = {}, tr = t) {
  S ||= {}
  const member = user && !user.guest ? user : null
  const list = []
  const sections = { today: 'Home', plan: 'Train', library: 'Explore', settings: 'You' }
  const add = (id, route, icon, title, description, group, keywords = '') => {
    const alias = sections[id] ? tr(sections[id]) : ''
    list.push({ id, route, icon, title: tr(title), description: tr(description), group: tr(group),
      alias, keywords: [title, description, keywords, alias].join(' ') })
  }
  add('today', '/home', 'house', 'Today', 'Today’s plan', 'Training', 'home dashboard daily start resume')
  add('plan', '/plan', 'calendar', 'Plan', 'Plan & schedule', 'Training', 'train routine routines schedule rotation')
  add('find-plan', '/start', 'sparkles', 'Find my plan', 'Answer six questions for a plan that fits you, or pick one yourself.', 'Training', 'beginner starter programme generator')
  add('programmes', '/plan/programmes', 'calendar', 'Programmes', 'Routines', 'Training', 'program program cycle training block')
  add('library', '/library', 'dumbbell', 'Library', 'Exercises', 'Training', 'explore exercise search equipment favourites favorites')
  add('muscles', '/muscles', 'figureStrength', 'Muscles', 'By muscle', 'Training', 'body map exercise anatomy')
  add('kinelab', './kinelab/index.html#home', 'camera', 'Open KineLab Motion', 'Movement lab', 'Explore', 'clearcam motion studio recording replay camera')
  add('learn', '/learn', 'lightbulb', 'Learn', 'Learn the basics', 'Training', 'guide glossary form technique ladders beginner')
  add('progress', '/stats', 'chart', 'Progress', 'Records & history', 'Progress', 'statistics analytics records charts goals targets')
  add('history', '/history', 'history', 'History', 'Recent workouts', 'Progress', 'logged sessions past activities import')
  add('journal', '/journal', 'note', 'Journal', 'Search your notes', 'Progress', 'notes diary pinned folders')
  add('tools', '/tools', 'calculator', 'Tools', 'Calculators, already filled in from your log.', 'Progress', 'one rep max 1rm pace body estimates')
  if ((S.workouts || []).length) add('balance', '/structural-balance', 'figureStrength', 'Structural balance', 'Strength levels', 'Progress', 'strength ratios')
  if (isOn(S, 'body')) {
    add('measurements', '/measurements', 'ruler', 'Body measurements', 'Body', 'Body and health', 'circumference body fat vitals heart sleep steps')
    add('photos', '/progress-photos', 'camera', 'Progress photos', 'Body', 'Body and health', 'pictures compare gallery')
  }
  if (isOn(S, 'nutrition')) add('nutrition', '/nutrition', 'list', 'Nutrition diary', 'Log food, servings and daily totals on this device, including offline.', 'Body and health', 'food meals calories protein hydration water')
  if (isOn(S, 'checkin')) add('checkin', '/checkin', 'qr', 'Check in', 'Gym check-in', 'Training', 'membership barcode qr card')
  if (isOn(S, 'coach') && coachAvailable(config, member, { demo: DEMO })) add('coach', '/coach', 'sparkles', 'AI Coach', 'Reviews your training and suggests changes. You still say yes or no.', 'Connections', 'assistant plan review')
  if (isOn(S, 'community') && libraryOn(config, member)) add('community', '/community', 'globe', 'Community', 'Exercises, plans and sounds people on your server shared, and a way to share yours.', 'Connections', 'shared library routines')
  if (isOn(S, 'integrations') && member && config?.mcp) add('assistants', '/assistants', 'chat', 'Use your subscription', 'Integrations', 'Connections', 'claude chatgpt gemini assistant connector mcp')
  if (member && !DEMO && showsDashboard(config)) add('trainer', '/trainer', 'personCircle', 'Trainer dashboard', 'The people you train, and how they are doing', 'Connections', 'members clients gym')
  add('addons', '/addons', 'grid', 'More ways to train', 'Movement lab', 'Extras', 'anatomy 3d movement lab activity fit gpx tcx progression')
  add('settings', '/settings', 'gear', 'Settings', 'Search settings', 'Settings', 'you profile preferences language units look appearance theme')
  add('modules', '/settings/modules', 'grid', 'Modules', 'Switch off what you don’t use. Nothing gets deleted: switch it back on and it’s all still there.', 'Settings', 'features enable disable show hide')
  add('data', '/settings/data', 'folder', 'Data & backup', 'Export & import', 'Settings', 'backup restore download transfer history csv')
  add('help', '/app-help', 'info', 'App help', 'Search settings', 'Settings', 'help how where')
  if (member?.admin) add('admin', '/admin', 'shield', 'Admin dashboard', 'Settings', 'Settings', 'server users administration')
  return list
}

// The help index is already Settings' source of truth. Supply its existing context shape;
// browser capabilities may be passed by the caller, while unknown capabilities stay hidden.
export function navigationSettingsContext({ S = {}, user = null, config = null, sync = null } = {}, capabilities = {}) {
  S ||= {}
  const member = user && !user.guest ? user : null
  const liveQueue = queueOf(S)
  const externalQueue = !!liveQueue && (!S.rotation || liveQueue.rotationId !== S.rotation.id)
  return {
    user: member, offline: false, demo: DEMO,
    wakeOK: false, pwOn: false, webauthn: false, playOnSilent: false, canVibrate: false,
    recordHints: false, pushOK: false, nfc: false, installTip: false, androidWeb: false, desktopWeb: false,
    sound: !!S.sound, vibrate: S.vibrate !== false, profiles: (S.equipProfiles || []).length > 0,
    hasMedia: referencedFiles(S).length > 0, synced: !!sync,
    nameLang: EXERCISE_NAME_LANGS.includes(baseLang(effectiveLang(S, config))),
    autoBackup: !!S.autoBackup, reminderOn: !!S.reminder?.on, nudge: !!S.reminder?.nudge,
    spokenCues: S.spokenCues === true, rotation: scheduleModeOf(S) === 'rotation' && !externalQueue,
    integrations: config?.integrations?.providers || [], trainers: !!config?.trainers?.on,
    apiTokens: !!config?.api_tokens, library: libraryOn(config, member), mod: id => isOn(S, id),
    advent: activeSeason(S) === 'christmas' && adventOpenable(),
    ...capabilities,
  }
}
