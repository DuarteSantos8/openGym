// Package push is web push (api/server.js ~291-436, ~594-701, ~2216-2232 and the /api/push
// routes): the VAPID pair, sendPush, the rest timer, the per-account budgets and the reminder
// tick that sends the day reminder, the missed-workout nudge, the check-in reminder and the
// December "your year" push.
//
// A subscription's endpoint is a URL this server connects out to, chosen by whoever is signed in,
// so the endpoint is judged twice (at subscribe, and again before every send) and the send itself
// goes through netguard, never http.DefaultClient.
package push

import (
	"crypto/sha256"
	"crypto/subtle"
	"io"
	"log"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	"app/core"
	"app/netguard"
	"app/platform"
	"app/pushmessages"
	"app/ratelimit"
	"app/services"
)

const (
	// PUSH_TIMEOUT_MS: an endpoint that accepts TCP and then stalls used to hang the request
	// handler that awaited it, indefinitely. web-push sets no timeout of its own.
	PUSH_TIMEOUT_MS = 10000
	// PUSH_CONCURRENCY: one small request must not turn into an unbounded burst of outbound
	// connections.
	PUSH_CONCURRENCY = 6
	// MAX_SUBS_PER_USER: a browser holds one subscription per device, so this is far above real
	// use; without it one account could pile up endpoints without limit.
	MAX_SUBS_PER_USER = 20
	// MAX_PUSH_KEY: real keys are 87 (p256dh, a 65-byte point) and 22 (auth, 16 bytes) base64url
	// characters, and everything here lands in db.json, which every save rewrites whole
	// (GHSA-g65f-rj2m-6wj9).
	MAX_PUSH_KEY = 256
	// MAX_REST_TIMERS_PER_USER: a browser holds one device id, so a person has a timer or two
	// pending. Each request with a new id used to leave another hour-long timer behind.
	MAX_REST_TIMERS_PER_USER = 5
	// defaultTTL is web-push's TTL (four weeks): a briefly offline device still gets its push once
	// it reconnects. TTL is left at the library default.
	defaultTTL = 2419200
)

var (
	vapidPublic  string
	vapidPrivate string
)

// pushClient sends every push: https only, private addresses refused on the address actually
// dialled, never http.DefaultClient. A test may swap it for an httptest TLS server's own client.
var pushClient webpush.HTTPClient = netguard.NewClient(PUSH_TIMEOUT_MS * time.Millisecond)

var (
	// Every push route makes the server send pushes, one per subscription of the account. A person
	// taps "send test" a few times and starts a rest after each set; a loop does neither.
	PUSH_TESTS      = ratelimit.NewWindow(ratelimit.WindowOptions{Max: 10, WindowMs: 600000})
	REST_TIMER_SETS = ratelimit.NewWindow(ratelimit.WindowOptions{Max: 60, WindowMs: 60000})
)

var (
	pushKeyRe  = regexp.MustCompile(`^[A-Za-z0-9_\-+/]+={0,2}$`)
	deviceIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
)

// vapidSubject is VAPID_SUBJECT, else the origin on an https instance, else a local address.
func vapidSubject() string {
	if v := core.Env("VAPID_SUBJECT"); v != "" {
		return v
	}
	if core.Secure {
		return core.Origin
	}
	return "mailto:admin@localhost"
}

// pushKeyError is why a subscription key is refused, or "". Keys are base64url; nothing bigger or
// stranger than that is ever stored.
func pushKeyError(v any) string {
	s, ok := v.(string)
	if !ok || s == "" || core.JSLen(s) > MAX_PUSH_KEY || !pushKeyRe.MatchString(s) {
		return "invalid subscription keys"
	}
	return ""
}

// endpointError is pushEndpointError for a value out of a JSON body: the JS judges a non-string
// with the same words as an over-long one.
func endpointError(v any) string {
	s, ok := v.(string)
	if !ok {
		return "endpoint is too long"
	}
	return netguard.PushEndpointError(s)
}

// deviceIDOf is the browser-made id, or "" for anything else: one short token per browser profile,
// nothing identifying.
func deviceIDOf(v any) string {
	if s, ok := v.(string); ok && deviceIDRe.MatchString(s) {
		return s
	}
	return ""
}

// loadVapid reads DATA_DIR/vapid.json, or writes a fresh pair there 0600 when it is missing or
// unreadable. The pair is the same base64url a web-push instance wrote, so subscriptions made
// against an existing file keep working.
func loadVapid() error {
	file := core.Path("vapid.json")
	if raw, err := os.ReadFile(file); err == nil {
		var v core.Obj
		if core.Unmarshal(raw, &v) == nil {
			if pub, priv := core.Str(v, "publicKey"), core.Str(v, "privateKey"); pub != "" && priv != "" {
				vapidPublic, vapidPrivate = pub, priv
				return nil
			}
		}
	}
	priv, pub, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		return err
	}
	vapidPublic, vapidPrivate = pub, priv
	text, err := core.Marshal(core.Obj{"publicKey": pub, "privateKey": priv})
	if err != nil {
		return err
	}
	return core.AtomicWrite(file, text, 0o600)
}

// sendPush sends one payload to the subscriptions of an account, and drops the ones the push
// service says are gone. `deviceId` narrows the send to the subscriptions one browser registered
// (the rest-timer alert belongs to the device that started the rest, #348); a subscription stored
// without one (an older client) still gets everything. A resting device with no subscription of
// its own gets nothing: the phone in the bag must not ring for a rest timed on the desktop.
//
// Runs holding core.Mu; the network waits are inside one core.Yield, at most PUSH_CONCURRENCY
// sockets at a time.
func sendPush(userId string, payload any, deviceId string) {
	var subs []core.Obj
	for _, s := range core.Records(core.Table("subs")) {
		if core.Str(s, "userId") != userId {
			continue
		}
		if deviceId != "" && core.Str(s, "deviceId") != "" && core.Str(s, "deviceId") != deviceId {
			continue
		}
		subs = append(subs, s)
	}
	if len(subs) == 0 {
		return
	}
	body, err := core.Marshal(payload)
	if err != nil {
		return
	}
	dirty := false
	// Re-judged before every send: the dial guard never sees a literal address, so an endpoint that
	// is private (however it got into db.json) is dropped here rather than connected to.
	live := make([]core.Obj, 0, len(subs))
	for _, sub := range subs {
		if bad := endpointError(sub["endpoint"]); bad != "" {
			log.Printf("push endpoint refused %s %s", userId, bad)
			dropSub(core.Str(sub, "endpoint"))
			dirty = true
			continue
		}
		live = append(live, sub)
	}
	for i := 0; i < len(live); i += PUSH_CONCURRENCY {
		batch := live[i:min(i+PUSH_CONCURRENCY, len(live))]
		out := make([]sendResult, len(batch))
		core.Yield(func() {
			var wg sync.WaitGroup
			for j, sub := range batch {
				wg.Add(1)
				go func(j int, sub core.Obj) {
					defer wg.Done()
					out[j] = sendOne(sub, body)
				}(j, sub)
			}
			wg.Wait()
		})
		for j, r := range out {
			if !r.failed {
				continue
			}
			log.Printf("push send failed %s %s", userId, r.text())
			// 404/410: the push service says the subscription is gone. 403: it refuses our VAPID
			// signature, a subscription made against a key this instance no longer has. Neither
			// will ever deliver again; the client re-subscribes on its next boot.
			if r.prune {
				dropSub(core.Str(batch[j], "endpoint"))
				dirty = true
			}
		}
	}
	// Pruning dead subscriptions is bookkeeping, not the send: most callers do not await it, so a
	// ./data that cannot be written right now must not fail the send.
	if dirty {
		if err := core.SaveDB(); err != nil {
			log.Printf("push: could not save db.json %v", err)
		}
	}
}

type sendResult struct {
	failed bool
	status int
	msg    string
	prune  bool
}

func (r sendResult) text() string {
	if r.status == 0 {
		return r.msg
	}
	return strconv.Itoa(r.status) + " " + r.msg
}

// sendOne is one webpush.sendNotification: urgency 'high' is the one lever over delivery speed
// (iOS and Android throttle low-urgency background push harder under battery saving).
func sendOne(sub core.Obj, body []byte) sendResult {
	keys := core.Sub(sub, "keys")
	resp, err := webpush.SendNotification(body, &webpush.Subscription{
		Endpoint: core.Str(sub, "endpoint"),
		Keys:     webpush.Keys{P256dh: core.Str(keys, "p256dh"), Auth: core.Str(keys, "auth")},
	}, &webpush.Options{
		TTL:             defaultTTL,
		Urgency:         webpush.UrgencyHigh,
		Subscriber:      vapidSubject(),
		VAPIDPublicKey:  vapidPublic,
		VAPIDPrivateKey: vapidPrivate,
		HTTPClient:      pushClient,
	})
	if err != nil {
		return sendResult{failed: true, msg: err.Error()}
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		text, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return sendResult{
			failed: true, status: resp.StatusCode, msg: string(text),
			prune: resp.StatusCode == 404 || resp.StatusCode == 410 || resp.StatusCode == 403,
		}
	}
	return sendResult{}
}

// dropSub removes every row with that endpoint, as the JS filters db.subs.
func dropSub(endpoint string) {
	if endpoint == "" {
		return
	}
	kept := core.Arr{}
	for _, s := range core.Table("subs") {
		if m, ok := s.(core.Obj); ok && core.Str(m, "endpoint") == endpoint {
			continue
		}
		kept = append(kept, s)
	}
	core.SetTable("subs", kept)
}

/* ---------- rest-timer alerts ---------- */
// The client schedules on start/extend and cancels on skip or on-screen completion: this only
// fires when the tab was backgrounded and never got to cancel it itself. One timer per device, not
// per account. In memory only: an API restart drops whatever is pending.
type restTimer struct {
	key   string
	timer *time.Timer
}

var restTimers []*restTimer // oldest first, as the JS Map's insertion order

func restKey(userId, deviceId string) string { return userId + ":" + deviceId }

func scheduleRestTimer(userId, deviceId string, sec int, lang string, next any) {
	k := restKey(userId, deviceId)
	removeRest(k) // re-inserted below, so the list stays oldest first
	for countRest(userId+":") >= MAX_REST_TIMERS_PER_USER {
		dropFirstRest(userId + ":")
	}
	restTimers = append(restTimers, &restTimer{k, time.AfterFunc(time.Duration(sec)*time.Second, func() {
		core.Locked(func() {
			removeRest(k)
			sendPush(userId, pushmessages.RestTimerPush(lang, next), deviceId)
		})
	})})
}

// cancelRestTimer: no device id is an older client, and clears everything the account has pending.
func cancelRestTimer(userId, deviceId string) {
	for i := len(restTimers) - 1; i >= 0; i-- {
		k := restTimers[i].key
		if (deviceId != "" && k == restKey(userId, deviceId)) ||
			(deviceId == "" && strings.HasPrefix(k, userId+":")) {
			restTimers[i].timer.Stop()
			restTimers = append(restTimers[:i], restTimers[i+1:]...)
		}
	}
}

func countRest(prefix string) int {
	n := 0
	for _, t := range restTimers {
		if strings.HasPrefix(t.key, prefix) {
			n++
		}
	}
	return n
}

func dropFirstRest(prefix string) {
	for i, t := range restTimers {
		if strings.HasPrefix(t.key, prefix) {
			t.timer.Stop()
			restTimers = append(restTimers[:i], restTimers[i+1:]...)
			return
		}
	}
}

// removeRest stops (if it has not fired) and forgets one timer.
func removeRest(key string) {
	for i, t := range restTimers {
		if t.key == key {
			t.timer.Stop()
			restTimers = append(restTimers[:i], restTimers[i+1:]...)
			return
		}
	}
}

// keyDigest and sameKeys: the keys are what the browser holds (the auth secret never leaves it and
// this server), so a shared browser signing into a second account may move the row, and a caller
// that only learned the endpoint may not.
func keyDigest(k core.Obj) []byte {
	p, a := "undefined", "undefined"
	if v, ok := k["p256dh"]; ok {
		p = core.Text(v)
	}
	if v, ok := k["auth"]; ok {
		a = core.Text(v)
	}
	sum := sha256.Sum256([]byte(p + "\n" + a))
	return sum[:]
}

func sameKeys(a, b core.Obj) bool {
	return subtle.ConstantTimeCompare(keyDigest(a), keyDigest(b)) == 1
}

// oversizedSubs drops rows from before these limits at boot, before the next save has to write
// them again. Only size decides: a row is never dropped for its format.
func oversizedSubs() {
	n := len(core.Table("subs"))
	tooBig := func(v any) bool { s, ok := v.(string); return ok && core.JSLen(s) > MAX_PUSH_KEY }
	kept := core.Arr{}
	for _, s := range core.Table("subs") {
		m, ok := s.(core.Obj)
		if !ok {
			kept = append(kept, s)
			continue
		}
		keys := core.Sub(m, "keys")
		if core.JSLen(core.Text(m["endpoint"])) > netguard.MaxPushEndpoint ||
			tooBig(keys["p256dh"]) || tooBig(keys["auth"]) {
			continue
		}
		kept = append(kept, s)
	}
	if len(kept) != n {
		log.Printf("push: dropped %d oversized subscription(s)", n-len(kept))
		core.SetTable("subs", kept)
		if err := core.SaveDB(); err != nil {
			log.Printf("db save failed %v", err)
		}
	}
}

func init() {
	// removeAccount drops the account's push rows with it (server.js ~1610): an endpoint left in
	// db.json would otherwise keep being contacted for a person who no longer exists.
	core.OnRemoveUser(func(uid string) {
		kept := core.Arr{}
		for _, s := range core.Table("subs") {
			if m, ok := s.(core.Obj); ok && core.Str(m, "userId") == uid {
				continue
			}
			kept = append(kept, s)
		}
		core.SetTable("subs", kept)
	})
	core.OnStart(func() error {
		if err := loadVapid(); err != nil {
			return err
		}
		oversizedSubs()
		// server.js hands sendPush to the trainer notifier; it runs on that notifier's own
		// goroutine, so it takes the lock itself.
		services.SendPush = func(uid string, payload core.Obj) error {
			core.Locked(func() { sendPush(uid, payload, "") })
			return nil
		}
		go every(600*time.Second, func() {
			PUSH_TESTS.Sweep()
			REST_TIMER_SETS.Sweep()
		})
		go every(time.Duration(platform.ReminderTickMs())*time.Millisecond, func() { tick(core.NowMs()) })
		return nil
	})
}

// every runs f on its own goroutine every d, holding core.Mu, as the Node intervals did.
func every(d time.Duration, f func()) {
	t := time.NewTicker(d)
	defer t.Stop()
	for range t.C {
		core.Locked(f)
	}
}
