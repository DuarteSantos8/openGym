/* Non-blocking push notifications for friend events (docs/FRIENDS.md). */
export const FRIEND_PUSH_COPY = {
  en: {
    request: { title: 'Friend request', body: '{0} wants to connect on openGym.' },
    accepted: { title: 'Friend request accepted', body: 'You are now friends with {0}.' },
    kudos: { title: 'New kudos', body: '{0} reacted to your workout.' },
    challenge: { title: 'New challenge', body: '{0} challenged you on openGym.' },
  },
  de: {
    request: { title: 'Freundschaftsanfrage', body: '{0} möchte sich auf openGym mit dir verbinden.' },
    accepted: { title: 'Anfrage angenommen', body: 'Du bist jetzt mit {0} befreundet.' },
    kudos: { title: 'Neues Kudos', body: '{0} hat auf dein Training reagiert.' },
    challenge: { title: 'Neue Challenge', body: '{0} hat dich auf openGym herausgefordert.' },
  },
};

const fill = (s, names) => String(s || '').replace(/\{(\d)\}/g, (_, i) => names[+i] ?? '');
const copyFor = lang => FRIEND_PUSH_COPY[lang] || FRIEND_PUSH_COPY[String(lang || '').split('-')[0]] || FRIEND_PUSH_COPY.en;

export function friendPushPayload(lang, kind, names = []) {
  const c = copyFor(lang)[kind] || FRIEND_PUSH_COPY.en[kind];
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
