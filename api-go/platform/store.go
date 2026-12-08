// In-memory, ephemeral stores: WebAuthn challenges, the phone pairing codes and live presence
// (server.js 916-960 and 1065-1089). Never persisted; all three live and die in this process.

package platform

import (
	"crypto/rand"
	"encoding/base64"

	"app/core"
)

/* ---------- challenge store (in-memory, 5 min TTL) ---------- */
// Every challenge says which ceremony it was handed out for (kind), and every route that takes one
// back accepts only its own kind. Signing up, signing in, adding a passkey in Settings and
// redeeming a device link all share this store, and the last two carry a uid exactly like a
// sign-up's; taking a challenge without checking its kind let a device-link code finish a
// sign-up instead (server.js explains the bug this store's `kind` prevents).
var challenges = map[string]core.Obj{} // cid -> {kind, challenge, name?, uid?, exp}
var challengeOrder []string

// MaxChallenges is the store's ceiling: /api/login/options is anonymous and unthrottled, and
// every call leaves a challenge here for five minutes.
const MaxChallenges = 20000

// ChallengeTTLMs is how long a challenge is good for.
const ChallengeTTLMs = 5 * 60 * 1000

// PutChallenge stores data as a challenge and returns its id. Only fields the ceremony needs
// (kind, challenge, name, uid, and a route's own sv or proof) are ever read back.
func PutChallenge(data core.Obj) string {
	for len(challenges) >= MaxChallenges && len(challengeOrder) > 0 {
		old := challengeOrder[0]
		challengeOrder = challengeOrder[1:]
		delete(challenges, old) // a stale entry is already gone: this just skips it
	}
	cid := randomToken(16)
	c := core.Clone(data)
	c["exp"] = core.NowMs() + ChallengeTTLMs
	challenges[cid] = c
	challengeOrder = append(challengeOrder, cid)
	return cid
}

// TakeChallenge is the challenge with that id, removed from the store, or nil when it is unknown
// or expired. One shot, whatever the ceremony does next.
func TakeChallenge(cid string) core.Obj {
	c := challenges[cid]
	delete(challenges, cid)
	if c == nil || core.Num(c, "exp") < core.NowMs() {
		return nil
	}
	return c
}

func sweepChallenges() {
	now := core.NowMs()
	for k, v := range challenges {
		if core.Num(v, "exp") < now {
			delete(challenges, k)
		}
	}
	if len(challenges) == 0 {
		challengeOrder = nil
	}
}

/* ---------- device pairing (mobile app "connect to my server", no WebAuthn ceremony) ---------- */
// A passkey ceremony cannot run inside the app's WebView (its origin never matches RP_ID), so the
// app authenticates by redeeming a short code minted from an already signed-in browser tab:
// same 5-minute, one-shot shape as the challenge store above.
var pairings = map[string]core.Obj{} // code -> {uid, exp}

// PairCodeTTLMs is how long a pairing code is good for.
const PairCodeTTLMs = 5 * 60 * 1000

// PairCodeAlphabet has no 0/O/1/I: a code is read off a screen.
const PairCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

// MakePairCode is one unused code.
func MakePairCode() string {
	for {
		b := make([]byte, 8)
		_, _ = rand.Read(b)
		code := make([]byte, 8)
		for i, x := range b {
			code[i] = PairCodeAlphabet[int(x)%len(PairCodeAlphabet)]
		}
		if _, taken := pairings[string(code)]; !taken {
			return string(code)
		}
	}
}

// NewPairing mints the one live code of a profile: the newest is the one on screen, and keeping
// every code ever minted let one session grow the map without limit.
func NewPairing(uid string) string {
	dropPairings(uid)
	code := MakePairCode()
	pairings[code] = core.Obj{"uid": uid, "exp": core.NowMs() + PairCodeTTLMs}
	return code
}

// TakePairing is the profile a code stands for, or nil once it was used, replaced or expired.
func TakePairing(code string) core.Obj {
	p := pairings[code]
	delete(pairings, code)
	if p == nil || core.Num(p, "exp") < core.NowMs() {
		return nil
	}
	return p
}

// DropPairings forgets a profile's unredeemed pairing codes: a session-in-waiting (POST /api/logout/all).
func DropPairings(uid string) { dropPairings(uid) }

func dropPairings(uid string) {
	for k, v := range pairings {
		if core.Str(v, "uid") == uid {
			delete(pairings, k)
		}
	}
}

func sweepPairings() {
	now := core.NowMs()
	for k, v := range pairings {
		if core.Num(v, "exp") < now {
			delete(pairings, k)
		}
	}
}

/* ---------- live presence (in-memory) ---------- */
// Clients heartbeat /api/activity while a workout is on screen; the admin dashboard reads who is
// live. Purely ephemeral: never persisted, expires shortly after the last ping.
var presence = map[string]core.Obj{} // uid -> {name, exIdx, exTotal, setsDone, setsTotal, startedAt, updatedAt, hiddenAt?}

// PresenceTTL is about 3.5x the 20 s client heartbeat.
const PresenceTTL = 70000

// PresenceHiddenGrace: a "left" with reason `hidden` (the page went to the background) marks the
// row away instead of dropping it. A phone locked between sets keeps heartbeating and the next
// heartbeat clears the mark; an iOS home-screen app swiped away sends `hidden` and nothing after
// it, so it is gone this long after instead of the full TTL.
const PresenceHiddenGrace = 45000

// PresenceListed is whether a row counts as "training now". The one place that decides it.
func PresenceListed(p core.Obj, now float64) bool {
	hidden, hasHidden := p["hiddenAt"].(float64)
	return now-core.Num(p, "updatedAt") < PresenceTTL &&
		(!hasHidden || now-hidden < PresenceHiddenGrace)
}

// LivePresence is the row the dashboard gets, without the bookkeeping mark, or nil.
func LivePresence(uid string) core.Obj {
	p := presence[uid]
	if p == nil {
		return nil
	}
	if !PresenceListed(p, core.NowMs()) {
		delete(presence, uid)
		return nil
	}
	live := make(core.Obj, len(p))
	for k, v := range p {
		if k != "hiddenAt" {
			live[k] = v
		}
	}
	return live
}

// DropPresence takes a profile off "training now" at once (disabled, deleted, recovered).
func DropPresence(uid string) { delete(presence, uid) }

func sweepPresence() {
	now := core.NowMs()
	for k, v := range presence {
		if !PresenceListed(v, now) {
			delete(presence, k)
		}
	}
}

// randomToken is crypto.randomBytes(n).toString('base64url').
func randomToken(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}
