// What a friend is told when something happens between friends on the same server (push
// notifications). English here, translated in the locale packs like every t() string;
// api/scripts/build-friend-copy.mjs copies them into the server (api/friends/push-copy.js),
// which cannot import the frontend. {0} is the friend's name.
export const FRIEND_PUSH = {
  request: { title: 'Friend request', body: '{0} wants to connect on openGym.' },
  accepted: { title: 'Friend request accepted', body: 'You are now friends with {0}.' },
  kudos: { title: 'New kudos', body: '{0} reacted to your workout.' },
  challenge: { title: 'New challenge', body: '{0} challenged you on openGym.' },
  challengeAccepted: { title: 'Challenge accepted', body: '{0} accepted your challenge.' },
}
export const FRIEND_NOTICE_KINDS = Object.keys(FRIEND_PUSH)
