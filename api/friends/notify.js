/* Non-blocking push notifications for friend events (docs/FRIENDS.md).
 * Copy lives in push-copy.js, generated from frontend/src/lib/friend-notices.js and all locale packs. */
import { FRIEND_COPY } from './push-copy.js';

export const FRIEND_PUSH_COPY = FRIEND_COPY;

const fill = (s, names) => String(s || '').replace(/\{(\d)\}/g, (_, i) => names[+i] ?? '');
const copyFor = lang => FRIEND_COPY[lang] || FRIEND_COPY[String(lang || '').split('-')[0]] || FRIEND_COPY.en;

export function friendPushPayload(lang, kind, names = []) {
  const c = copyFor(lang)[kind] || FRIEND_COPY.en[kind];
  if (!c) return null;
  return {
    title: fill(c.title, names),
    body: fill(c.body, names),
    tag: 'friend-' + kind,
    url: '#/friends',
  };
}

export function createFriendNotify({ sendPush = () => {}, langOf = () => 'en', prefsOf = () => ({}) }) {
  const push = (uid, kind, names = []) => {
    try {
      const prefs = prefsOf(uid);
      if (prefs && prefs.notifications === false) return;
      const p = friendPushPayload(langOf(uid), kind, names);
      if (!p) return;
      Promise.resolve(sendPush(uid, p)).catch(e => console.error('friend push', e.message));
    } catch (e) {
      console.error('friend push', e.message);
    }
  };
  return { push };
}
