// What a person is told when the server could not remove everything with their account.
//
// The server answers a delete with `complete: false` and `left`: short names of what stayed on
// disk (removeAccount in api/server.js). Those names are the server's, in the third person; a
// person reading "their sharing log" in a message about their own account deserves better. A
// name this table does not know is shown as the server gave it, so nothing is ever left out.
import { t } from './i18n.js'

export const WORDS = {
  'their training history': 'your training history',
  'their watch link': 'your watch link',
  'a file an older Coach kept of them': 'a file an older Coach kept of you',
  'their photos and videos': 'your photos and videos',
  'their activity files': 'your activity files',
  'their integrations': 'your connected apps',
  'their grants, consents and roles': 'your trainer and gym connections',
  'their sharing log': 'your sharing log',
  "their name in other members' logs": 'your name in other members’ logs',
  'what their API tokens did': 'your API token activity',
  'their shared items': 'what you shared',
  'the account record': 'your account record',
}

/** The server's `left` as words for the person; nothing when it named nothing. */
export const leftBehind = left => (Array.isArray(left) ? left : []).map(name => t(WORDS[name] || String(name)))

/** The sentence for a delete the server could not finish. */
export const incompleteDelete = left => {
  const words = leftBehind(left)
  return words.length
    ? t('Your account is gone, but the delete did not finish: {0} could not be removed. The server admin has been told.', words.join(', '))
    : t('Your account is gone, but the delete did not finish. The server admin has been told what could not be removed.')
}
