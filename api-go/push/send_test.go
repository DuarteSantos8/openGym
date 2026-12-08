/*
The sending half of web push, and the reminder tick, tested against the package's own functions:
the payload bytes and headers a phone receives (decrypted here as RFC 8291 describes), the pruning
of dead subscriptions, where a rest-timer alert goes, and the tick's decisions with an injected
clock (api/test/server-wrapped-push.test.js needs a fake clock and cannot target the Go binary, so
its assertions live here).

No app is built: core.DataDir and core.DB are the two globals a sender reads, and the tick is
called directly instead of waiting for a 10 s interval.
*/
package push

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"app/core"
	"app/netguard"
	"app/pushmessages"
)

func is(t *testing.T, what string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%s: got %#v, want %#v", what, got, want)
	}
}

// dataDir points the package at a fresh data directory and an empty db, as core.Register would.
func dataDir(t *testing.T, users, subs core.Arr) string {
	t.Helper()
	dir := t.TempDir()
	oldDir, oldDB := core.DataDir, core.DB
	core.DataDir = dir
	core.DB = core.Obj{"users": users, "creds": core.Arr{}, "subs": subs, "invites": core.Arr{}}
	t.Cleanup(func() { core.DataDir, core.DB = oldDir, oldDB })
	if err := loadVapid(); err != nil { // what core.OnStart does in a real server
		t.Fatal(err)
	}
	// A running server always has db.json on disk.
	text, err := core.MarshalIndent(core.DB)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "db.json"), text, 0o600); err != nil {
		t.Fatal(err)
	}
	return dir
}

func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	buf := &bytes.Buffer{}
	old := log.Writer()
	log.SetOutput(buf)
	t.Cleanup(func() { log.SetOutput(old) })
	return buf
}

func dbOnDisk(t *testing.T, dir string) core.Obj {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(dir, "db.json"))
	if err != nil {
		t.Fatal(err)
	}
	var db core.Obj
	if err := core.Unmarshal(raw, &db); err != nil {
		t.Fatal(err)
	}
	return db
}

type captured struct {
	method string
	path   string
	header http.Header
	body   []byte
}

// fakePush is a push service the sender can reach: an httptest TLS server whose client trusts its
// certificate, swapped in for netguard's (which refuses loopback and plain http, exactly what the
// product wants and not what these tests are about).
type fakePush struct {
	*httptest.Server
	mu     sync.Mutex
	got    []captured
	status func(path string) int
}

func newFakePush(t *testing.T) *fakePush {
	t.Helper()
	// The endpoint checks want an https URL to loopback; netguard refuses it by default, which is
	// the product's rule and not what these tests are about.
	netguard.SetAllowedPrivateIPs("127.0.0.1")
	t.Cleanup(func() { netguard.SetAllowedPrivateIPs("") })
	f := &fakePush{status: func(string) int { return 201 }}
	f.Server = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		f.got = append(f.got, captured{r.Method, r.URL.Path, r.Header.Clone(), body})
		code := f.status(r.URL.Path)
		f.mu.Unlock()
		w.WriteHeader(code)
	}))
	t.Cleanup(f.Close)
	old := pushClient
	pushClient = f.Client()
	t.Cleanup(func() { pushClient = old })
	return f
}

func (f *fakePush) requests() []captured {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]captured{}, f.got...)
}

func (f *fakePush) paths() []string {
	out := []string{}
	for _, r := range f.requests() {
		out = append(out, r.path)
	}
	return out
}

// browserKey is one subscription's key pair, the way a browser holds it.
type browserKey struct {
	p256dh, auth string
	priv         *ecdh.PrivateKey
}

func newBrowserKey(t *testing.T) *browserKey {
	t.Helper()
	priv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	auth := make([]byte, 16)
	if _, err := rand.Read(auth); err != nil {
		t.Fatal(err)
	}
	return &browserKey{
		p256dh: base64.RawURLEncoding.EncodeToString(priv.PublicKey().Bytes()),
		auth:   base64.RawURLEncoding.EncodeToString(auth),
		priv:   priv,
	}
}

func (k *browserKey) keys() core.Obj { return core.Obj{"p256dh": k.p256dh, "auth": k.auth} }

func sub(userId, endpoint string, k *browserKey, deviceId string) core.Obj {
	row := core.Obj{"userId": userId, "endpoint": endpoint, "keys": k.keys(), "created": "2025-01-01T00:00:00.000Z"}
	if deviceId != "" {
		row["deviceId"] = deviceId
	}
	return row
}

// decryptPush opens the aes128gcm record a send produced (RFC 8291), so a test reads the exact
// bytes the phone would show.
func decryptPush(t *testing.T, k *browserKey, body []byte) []byte {
	t.Helper()
	if len(body) < 21 {
		t.Fatalf("record too short: %d bytes", len(body))
	}
	salt := body[:16]
	idlen := int(body[20])
	if len(body) < 21+idlen+16 {
		t.Fatalf("record truncated: %d bytes, key id %d", len(body), idlen)
	}
	keyid := body[21 : 21+idlen]
	ct := body[21+idlen:]
	sender, err := ecdh.P256().NewPublicKey(keyid)
	if err != nil {
		t.Fatalf("key id is not a P-256 point: %v", err)
	}
	secret, err := k.priv.ECDH(sender)
	if err != nil {
		t.Fatal(err)
	}
	auth, err := base64.RawURLEncoding.DecodeString(k.auth)
	if err != nil {
		t.Fatal(err)
	}
	ikm, err := hkdf.Key(sha256.New, secret, auth,
		"WebPush: info\x00"+string(k.priv.PublicKey().Bytes())+string(keyid), 32)
	if err != nil {
		t.Fatal(err)
	}
	cek, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		t.Fatal(err)
	}
	nonce, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		t.Fatal(err)
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	plain, err := gcm.Open(nil, nonce, ct, nil)
	if err != nil {
		t.Fatalf("record does not open: %v", err)
	}
	// The last record ends with the 0x02 delimiter, then zero padding to the record size.
	if i := bytes.IndexByte(plain, 0x02); i >= 0 {
		plain = plain[:i]
	}
	return plain
}

func TestHelpersMatchTheJS(t *testing.T) {
	is(t, "empty key", pushKeyError(""), "invalid subscription keys")
	is(t, "non-string key", pushKeyError(core.Obj{"a": 1}), "invalid subscription keys")
	is(t, "256 characters is fine", pushKeyError(strings.Repeat("A", 256)), "")
	is(t, "257 is not", pushKeyError(strings.Repeat("A", 257)), "invalid subscription keys")
	is(t, "base64url and padding", pushKeyError("ab-_+/=="), "")
	is(t, "space", pushKeyError("x y"), "invalid subscription keys")

	is(t, "8 characters", deviceIDOf("dev_1234"), "dev_1234")
	is(t, "7 characters", deviceIDOf("dev_123"), "")
	is(t, "64 characters", deviceIDOf(strings.Repeat("a", 64)), strings.Repeat("a", 64))
	is(t, "65 characters", deviceIDOf(strings.Repeat("a", 65)), "")
	is(t, "punctuation", deviceIDOf("bad!"), "")
	is(t, "not a string", deviceIDOf(core.Obj{"evil": true}), "")

	is(t, "non-string endpoint", endpointError(5.0), "endpoint is too long")
	is(t, "http endpoint", endpointError("http://push.example/x"), "endpoint must be an https:// URL")

	is(t, "same keys", sameKeys(core.Obj{"p256dh": "p", "auth": "a"}, core.Obj{"p256dh": "p", "auth": "a"}), true)
	is(t, "another key", sameKeys(core.Obj{"p256dh": "p", "auth": "a"}, core.Obj{"p256dh": "p", "auth": "b"}), false)
}

func TestSendPayloadBytesAndHeaders(t *testing.T) {
	f := newFakePush(t)
	k := newBrowserKey(t)
	dataDir(t, core.Arr{}, core.Arr{sub("u1", f.URL+"/push/abc", k, "")})
	core.Locked(func() { sendPush("u1", pushmessages.TestPush("en"), "") })

	reqs := f.requests()
	if len(reqs) != 1 {
		t.Fatalf("%d requests, want 1", len(reqs))
	}
	r := reqs[0]
	is(t, "method", r.method, "POST")
	is(t, "path", r.path, "/push/abc")
	is(t, "TTL", r.header.Get("TTL"), "2419200") // web-push's four weeks
	is(t, "Urgency", r.header.Get("Urgency"), "high")
	is(t, "Content-Encoding", r.header.Get("Content-Encoding"), "aes128gcm")
	if !strings.HasPrefix(r.header.Get("Authorization"), "vapid t=") {
		t.Fatalf("Authorization = %q", r.header.Get("Authorization"))
	}
	// The payload is JSON.stringify(payload) with the fields in the order push-messages.js writes.
	want, err := core.Marshal(pushmessages.TestPush("en"))
	if err != nil {
		t.Fatal(err)
	}
	is(t, "payload", string(decryptPush(t, k, r.body)), string(want))
	if !strings.HasPrefix(string(want), `{"title":`) {
		t.Fatalf("payload field order: %s", want)
	}
}

func TestDeadSubscriptionIsPruned(t *testing.T) {
	for _, status := range []int{403, 404, 410} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			f := newFakePush(t)
			f.status = func(string) int { return status }
			k := newBrowserKey(t)
			dir := dataDir(t, core.Arr{}, core.Arr{sub("u1", f.URL+"/dead", k, "")})
			buf := captureLog(t)
			core.Locked(func() { sendPush("u1", pushmessages.TestPush("en"), "") })
			is(t, "one attempt", len(f.requests()), 1)
			if !strings.Contains(buf.String(), "push send failed u1") {
				t.Fatalf("log: %s", buf)
			}
			is(t, "row gone", len(core.Records(dbOnDisk(t, dir)["subs"])), 0)
		})
	}
	// A 201 keeps the row: only the three statuses above mean "never again".
	f := newFakePush(t)
	k := newBrowserKey(t)
	dir := dataDir(t, core.Arr{}, core.Arr{sub("u1", f.URL+"/ok", k, "")})
	core.Locked(func() { sendPush("u1", pushmessages.TestPush("en"), "") })
	is(t, "row kept", len(core.Records(dbOnDisk(t, dir)["subs"])), 1)
}

func TestPrivateEndpointIsRefusedWithoutASocket(t *testing.T) {
	f := newFakePush(t)
	k := newBrowserKey(t)
	dir := dataDir(t, core.Arr{}, core.Arr{
		sub("u1", "https://10.1.2.3/push/abc", k, ""),
		sub("u1", f.URL+"/ok", k, ""),
	})
	buf := captureLog(t)
	core.Locked(func() { sendPush("u1", core.Obj{"title": "x"}, "") })
	is(t, "only the reachable endpoint was contacted", f.paths(), []string{"/ok"})
	if !strings.Contains(buf.String(), "push endpoint refused u1") {
		t.Fatalf("log: %s", buf)
	}
	is(t, "the unusable row is gone", len(core.Records(dbOnDisk(t, dir)["subs"])), 1)
}

func TestAFailedPruneSaveIsLoggedNotReturned(t *testing.T) {
	f := newFakePush(t)
	f.status = func(string) int { return 410 }
	k := newBrowserKey(t)
	dir := dataDir(t, core.Arr{}, core.Arr{sub("u1", f.URL+"/dead", k, "")})
	// db.json is a directory now: every save fails, as a read-only mount would.
	if err := os.Remove(filepath.Join(dir, "db.json")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "db.json"), 0o755); err != nil {
		t.Fatal(err)
	}
	buf := captureLog(t)
	core.Locked(func() { sendPush("u1", pushmessages.TestPush("en"), "") }) // no panic, no failure
	if !strings.Contains(buf.String(), "push: could not save db.json") {
		t.Fatalf("log: %s", buf)
	}
	is(t, "the row is gone in memory", len(core.Records(core.Table("subs"))), 0)
}

func TestRestTimerBelongsToItsDevice(t *testing.T) {
	f := newFakePush(t)
	k := newBrowserKey(t)
	dataDir(t, core.Arr{}, core.Arr{
		sub("u1", f.URL+"/phone", k, "phoneBBBBBB"),
		sub("u1", f.URL+"/desk", k, "desktopAAAA"),
	})

	core.Locked(func() { scheduleRestTimer("u1", "desktopAAAA", 1, "en", nil) })
	waitFor(t, func() bool { return len(f.requests()) >= 1 })
	time.Sleep(300 * time.Millisecond) // nothing else may ring
	is(t, "the rest rings its own device only", f.paths(), []string{"/desk"})

	// Another device cancelling does not silence it.
	core.Locked(func() { scheduleRestTimer("u1", "desktopAAAA", 1, "en", nil) })
	core.Locked(func() { cancelRestTimer("u1", "phoneBBBBBB") })
	waitFor(t, func() bool { return len(f.requests()) >= 2 })

	// Its own device cancelling does.
	core.Locked(func() { scheduleRestTimer("u1", "desktopAAAA", 1, "en", nil) })
	core.Locked(func() { cancelRestTimer("u1", "desktopAAAA") })
	time.Sleep(1400 * time.Millisecond)
	is(t, "cancelled by its own device", len(f.requests()), 2)
}

func TestRestTimerWithNoSubscriptionOfItsOwnRingsTheIdlessRows(t *testing.T) {
	f := newFakePush(t)
	k := newBrowserKey(t)
	dataDir(t, core.Arr{}, core.Arr{
		sub("u1", f.URL+"/phone", k, "phoneBBBBBB"),
		sub("u1", f.URL+"/legacy", k, ""), // an older client, no device id
	})

	// The desktop has no subscription: the phone is left alone, the older client's row still rings.
	core.Locked(func() { scheduleRestTimer("u1", "desktopAAAA", 1, "en", nil) })
	waitFor(t, func() bool { return len(f.requests()) >= 1 })
	time.Sleep(300 * time.Millisecond)
	is(t, "rings the id-less row", f.paths(), []string{"/legacy"})
}

func TestAccountKeepsAtMostFiveRestTimers(t *testing.T) {
	f := newFakePush(t)
	k := newBrowserKey(t)
	dataDir(t, core.Arr{}, core.Arr{sub("u1", f.URL+"/any", k, "")})
	for i := 0; i < 8; i++ {
		core.Locked(func() { scheduleRestTimer("u1", "dev_cap0000"+string(rune('0'+i)), 1, "en", nil) })
	}
	waitFor(t, func() bool { return len(f.requests()) >= 5 })
	time.Sleep(400 * time.Millisecond)
	is(t, "three were dropped before they rang", len(f.requests()), 5)
}

func waitFor(t *testing.T, pred func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if pred() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("timed out waiting for the send")
}

/* ---------- the reminder tick, with a clock the test controls ---------- */

type person struct {
	user  core.Obj
	state core.Obj
	sub   bool
}

func forTick(t *testing.T, people []person) *bytes.Buffer {
	t.Helper()
	users, subs := core.Arr{}, core.Arr{}
	for _, p := range people {
		users = append(users, p.user)
		if p.sub {
			subs = append(subs, core.Obj{"userId": core.Str(p.user, "id"), "endpoint": "https://localhost/x",
				"keys": core.Obj{"p256dh": "p", "auth": "a"}, "created": "2025-01-01T00:00:00.000Z"})
		}
	}
	dataDir(t, users, subs)
	for _, p := range people {
		if p.state == nil {
			continue
		}
		text, err := core.Marshal(p.state)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(core.StateFile(core.Str(p.user, "id")), text, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return captureLog(t)
}

func who(id string) core.Obj {
	return core.Obj{"id": id, "name": id, "created": "2025-01-01T00:00:00.000Z"}
}

func byID(id string) core.Obj {
	for _, u := range core.Users() {
		if core.Str(u, "id") == id {
			return u
		}
	}
	return nil
}

func tickNow() { core.Locked(func() { tick(core.NowMs()) }) }

func firings(log, what string) int { return strings.Count(log, what) }

func reminderState(t *testing.T, time string, over core.Obj) core.Obj {
	t.Helper()
	S := core.Obj{
		"reminder": core.Obj{"on": true, "time": time, "tz": "UTC"},
		"routines": core.Arr{core.Obj{"id": "r1", "name": "Full body"}},
		"week":     core.Obj{"0": "r1", "1": "r1", "2": "r1", "3": "r1", "4": "r1", "5": "r1", "6": "r1"},
		"workouts": core.Arr{},
	}
	for k, v := range over {
		S[k] = v
	}
	return S
}

func TestReminderFiresInsideTheWindowOnce(t *testing.T) {
	now := time.Now().UTC()
	if now.Hour() == 0 && now.Minute() < 3 {
		t.Skip("just after midnight UTC: a same-day window cannot be set up")
	}
	buf := forTick(t, []person{{who("u_rem_1"), reminderState(t, now.Add(-3*time.Minute).Format("15:04"), nil), true}})
	tickNow()
	is(t, "fired", firings(buf.String(), "reminder firing u_rem_1 r1"), 1)
	tickNow()
	tickNow()
	is(t, "fired once inside the window", firings(buf.String(), "reminder firing u_rem_1 r1"), 1)
	if core.Str(byID("u_rem_1"), "lastReminder") == "" {
		t.Fatal("the day is not recorded")
	}
}

func TestReminderStaysSilentLateTrainedExcusedOrResting(t *testing.T) {
	now := time.Now().UTC()
	if now.Hour() == 0 && now.Minute() < 22 {
		t.Skip("just after midnight UTC: a same-day window cannot be set up")
	}
	today := now.Format("2006-01-02")
	cases := []struct {
		what  string
		state core.Obj
	}{
		{"20 minutes late", reminderState(t, now.Add(-20*time.Minute).Format("15:04"), nil)},
		{"already trained", reminderState(t, now.Add(-2*time.Minute).Format("15:04"),
			core.Obj{"workouts": core.Arr{core.Obj{"id": "w1", "d": today}}})},
		{"a day noted as sick", reminderState(t, now.Add(-2*time.Minute).Format("15:04"),
			core.Obj{"dayNotes": core.Obj{today: core.Obj{"tag": "sick", "_ts": 1.0}}})},
		{"a rest day", reminderState(t, now.Add(-2*time.Minute).Format("15:04"), core.Obj{"week": core.Obj{}})},
	}
	for _, c := range cases {
		buf := forTick(t, []person{{who("u_silent_1"), c.state, true}})
		tickNow()
		is(t, c.what, firings(buf.String(), "reminder firing"), 0)
	}
	// a profile with the reminder switched off
	buf := forTick(t, []person{{who("u_silent_2"), core.Obj{"reminder": core.Obj{"on": false, "time": "08:00", "tz": "UTC"}}, true}})
	tickNow()
	is(t, "reminder off", firings(buf.String(), "reminder firing"), 0)
	// a disabled profile gets no reminder
	buf = forTick(t, []person{{who("u_silent_3"), reminderState(t, now.Add(-2*time.Minute).Format("15:04"), nil), true}})
	byID("u_silent_3")["disabled"] = true
	tickNow()
	is(t, "disabled", firings(buf.String(), "reminder firing"), 0)
}

func TestReminderTickSkipsABadShapeAndKeepsGoing(t *testing.T) {
	now := time.Now().UTC()
	if now.Hour() == 0 && now.Minute() < 3 {
		t.Skip("just after midnight UTC: a same-day window cannot be set up")
	}
	late := now.Add(-2 * time.Minute).Format("15:04")
	buf := forTick(t, []person{
		{who("u_shape_1"), reminderState(t, late, core.Obj{"workouts": core.Obj{"not": "an array"}}), true},
		{who("u_shape_2"), reminderState(t, late, nil), true},
	})
	tickNow()
	if !strings.Contains(buf.String(), "reminder tick u_shape_1 TypeError") {
		t.Fatalf("log: %s", buf)
	}
	is(t, "the next user still fires", firings(buf.String(), "reminder firing u_shape_2 r1"), 1)

	// a null entry inside an otherwise fine list is skipped, not the user
	buf = forTick(t, []person{{who("u_shape_3"), reminderState(t, late, core.Obj{
		"workouts": core.Arr{nil, core.Obj{"id": "w1", "d": "2026-01-01"}},
	}), true}})
	tickNow()
	is(t, "null entry", firings(buf.String(), "reminder firing u_shape_3 r1"), 1)
	if strings.Contains(buf.String(), "TypeError") {
		t.Fatalf("log: %s", buf)
	}
}

func TestNudgeFiresOnTheEveningOfAMissedDay(t *testing.T) {
	tz := zoneAt(20)
	if tz == "" {
		t.Skip("no time zone database: cannot place the user at 20:00")
	}
	date := time.Now().In(mustLoc(t, tz)).Format("2006-01-02")
	yesterday := time.Now().In(mustLoc(t, tz)).AddDate(0, 0, -1).Format("2006-01-02")
	S := core.Obj{
		"reminder": core.Obj{"on": true, "time": "08:00", "tz": tz, "nudge": true, "tone": "drill"},
		"routines": core.Arr{core.Obj{"id": "r1", "name": "Push Day"}},
		"week":     core.Obj{"0": "r1", "1": "r1", "2": "r1", "3": "r1", "4": "r1", "5": "r1", "6": "r1"},
		"workouts": core.Arr{core.Obj{"id": "w1", "d": yesterday, "routineId": "r1"}},
	}
	buf := forTick(t, []person{{who("u_nudge_1"), S, true}})
	tickNow()
	is(t, "fired", firings(buf.String(), "nudge firing u_nudge_1 r1"), 1)
	tickNow()
	is(t, "once per local date", firings(buf.String(), "nudge firing u_nudge_1 r1"), 1)
	is(t, "the date is recorded", core.Str(byID("u_nudge_1"), "lastNudge"), date)
	is(t, "the plain reminder is out of its window", firings(buf.String(), "reminder firing"), 0)

	// switched off and without a push subscription: silent
	S2 := core.Obj{"reminder": core.Obj{"on": true, "time": "08:00", "tz": tz, "nudge": false},
		"routines": S["routines"], "week": S["week"], "workouts": S["workouts"]}
	buf = forTick(t, []person{{who("u_nudge_2"), S2, true}})
	tickNow()
	is(t, "nudge off", firings(buf.String(), "nudge firing"), 0)

	buf = forTick(t, []person{{who("u_nudge_3"), S, false}})
	tickNow()
	is(t, "no push subscription", firings(buf.String(), "nudge firing"), 0)
}

// The check-in reminder (checkin-reminder.js) has its own switch: it goes out with the workout
// reminder off, at its own time, once per local date, and only on a day something is due.
func TestCheckinReminderHasItsOwnSwitch(t *testing.T) {
	now := time.Now().UTC()
	if now.Hour() == 0 && now.Minute() < 3 {
		t.Skip("just after midnight UTC: a same-day window cannot be set up")
	}
	chk := func(over core.Obj) core.Obj {
		S := core.Obj{
			"reminder":        core.Obj{"on": false, "time": "08:00", "tz": "UTC"},
			"checkinReminder": core.Obj{"on": true, "time": now.Add(-2 * time.Minute).Format("15:04"), "items": core.Obj{"weight": core.Obj{"every": 7.0}}},
			"workouts":        core.Arr{},
		}
		for k, v := range over {
			S[k] = v
		}
		return S
	}

	buf := forTick(t, []person{{who("u_chk_1"), chk(nil), true}})
	tickNow()
	is(t, "fired with the workout reminder off", firings(buf.String(), "checkin reminder firing u_chk_1 measure"), 1)
	tickNow()
	is(t, "once per local date", firings(buf.String(), "checkin reminder firing"), 1)
	is(t, "the date is recorded", core.Str(byID("u_chk_1"), "lastCheckin"), now.Format("2006-01-02"))
	is(t, "the workout reminder stays off", core.Str(byID("u_chk_1"), "lastReminder"), "")

	// A weigh-in today makes the next one not due for a week: nothing fires, and the day is settled.
	buf = forTick(t, []person{{who("u_chk_2"), chk(core.Obj{
		"bodyweight": core.Arr{core.Obj{"d": now.Format("2006-01-02"), "w": 80.0}},
	}), true}})
	tickNow()
	is(t, "nothing due", firings(buf.String(), "checkin reminder firing"), 0)

	// Switched off, or no push subscription: silent.
	buf = forTick(t, []person{{who("u_chk_3"), chk(core.Obj{
		"checkinReminder": core.Obj{"on": false, "items": core.Obj{"weight": core.Obj{"every": 7.0}}},
	}), true}})
	tickNow()
	is(t, "switched off", firings(buf.String(), "checkin reminder firing"), 0)
	buf = forTick(t, []person{{who("u_chk_4"), chk(nil), false}})
	tickNow()
	is(t, "no push subscription", firings(buf.String(), "checkin reminder firing"), 0)
}

// zoneAt is an Etc/GMT zone whose local hour is `hour` right now (POSIX sign: Etc/GMT-5 is UTC+5),
// or "" when this machine has no zone database.
func zoneAt(hour int) string {
	off := (hour - time.Now().UTC().Hour() + 48) % 24
	if off > 14 {
		off -= 24
	}
	tz := "UTC"
	if off > 0 {
		tz = "Etc/GMT-" + strconv.Itoa(off)
	} else if off < 0 {
		tz = "Etc/GMT+" + strconv.Itoa(-off)
	}
	if _, err := time.LoadLocation(tz); err != nil {
		return ""
	}
	return tz
}

func mustLoc(t *testing.T, tz string) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation(tz)
	if err != nil {
		t.Skip(err)
	}
	return loc
}

func TestWrappedPushOnDecFirstFromSix(t *testing.T) {
	workouts := func(d string) core.Arr {
		return core.Arr{core.Obj{"id": "w1", "d": d, "start": 1.0, "end": 2.0, "entries": core.Arr{}}}
	}
	people := []person{
		{who("u_owed"), core.Obj{"workouts": workouts("2026-03-04"), "lang": "de"}, true},
		{who("u_off"), core.Obj{"workouts": workouts("2026-03-04"), "wrappedNotify": false}, true},
		{who("u_lastyear"), core.Obj{"workouts": workouts("2025-11-04")}, true},
		{who("u_phone"), core.Obj{"workouts": workouts("2026-05-04"), "wrapped": core.Obj{"phone": 2026.0}}, true},
		{core.Obj{"id": "u_disabled", "name": "u_disabled", "disabled": true}, core.Obj{"workouts": workouts("2026-05-04")}, true},
		{who("u_nosub"), core.Obj{"workouts": workouts("2026-05-04")}, false},
		{who("u_wrapped_off"), core.Obj{"workouts": workouts("2026-03-04"), "wrappedNotify": false, "_ts": 1.0}, true},
	}
	buf := forTick(t, people)
	// "Dec 1, 18:05" on the server's own clock, as the JS test sets TZ=UTC for its child.
	at := func(y int, mo time.Month, d, hh, mm int) {
		core.Locked(func() { tick(float64(time.Date(y, mo, d, hh, mm, 0, 0, time.Local).UnixMilli())) })
	}

	// The afternoon before: nothing.
	at(2026, time.December, 1, 17, 58)
	is(t, "nothing before 18:00", firings(buf.String(), "wrapped push firing"), 0)

	// 18:05: the one who is owed it gets it, once, however many ticks go by.
	at(2026, time.December, 1, 18, 5)
	at(2026, time.December, 1, 18, 6)
	is(t, "u_owed once", firings(buf.String(), "wrapped push firing u_owed 2026"), 1)
	for _, uid := range []string{"u_off", "u_lastyear", "u_phone", "u_disabled", "u_nosub"} {
		is(t, "not "+uid, firings(buf.String(), "wrapped push firing "+uid+" "), 0)
	}
	is(t, "the year went out is on record", core.Num(byID("u_owed"), "wrappedPush"), 2026.0)
	_, off := byID("u_off")["wrappedPush"]
	is(t, "the opted-out one has no record", off, false)

	// A restart later that evening sends nothing more (the year is on record).
	at(2026, time.December, 1, 21, 30)
	is(t, "once per year", firings(buf.String(), "wrapped push firing u_owed 2026"), 1)

	// Switching it back on before the evening is owed one after all; the next day is quiet.
	file := core.StateFile("u_wrapped_off")
	text, _ := core.Marshal(core.Obj{"workouts": workouts("2026-03-04"), "wrappedNotify": true, "_ts": 2.0})
	if err := os.WriteFile(file, text, 0o644); err != nil {
		t.Fatal(err)
	}
	at(2026, time.December, 1, 19, 0)
	is(t, "switched on", firings(buf.String(), "wrapped push firing u_wrapped_off 2026"), 1)
	at(2026, time.December, 2, 18, 30)
	is(t, "the next day is quiet", firings(buf.String(), "wrapped push firing"), 2)
}
