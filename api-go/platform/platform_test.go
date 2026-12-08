package platform

import (
	"math"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"go.laravel.com/web"

	"app/coachkit"
	"app/core"
)

func req(t *testing.T, remote string) *web.Request {
	t.Helper()
	r := web.NewRequest(httptest.NewRequest("POST", "/", nil))
	r.RemoteAddr = remote
	return r
}

func TestClientIPIsOffUntilAsked(t *testing.T) {
	r := req(t, "203.0.113.9:1234")
	r.Header.Set("Cf-Connecting-Ip", "198.51.100.7")
	t.Setenv("AUDIT_IP", "")
	if got := ClientIP(r); got != "" {
		t.Fatalf("off should record nothing, got %q", got)
	}
	t.Setenv("AUDIT_IP", "full")
	if got := ClientIP(r); got != "198.51.100.7" {
		t.Fatalf("cf-connecting-ip wins, got %q", got)
	}
	t.Setenv("AUDIT_IP", "net")
	if got := ClientIP(r); got != "198.51.100.0/24" {
		t.Fatalf("net mode drops the host, got %q", got)
	}
}

func TestClientIPHeadersAndSocket(t *testing.T) {
	t.Setenv("AUDIT_IP", "full")
	r := req(t, "203.0.113.9:1234")
	r.Header.Set("X-Forwarded-For", "198.51.100.7, 10.0.0.1")
	if got := ClientIP(r); got != "198.51.100.7" {
		t.Fatalf("first X-Forwarded-For entry, got %q", got)
	}
	r.Header.Set("X-Forwarded-For", "")
	r.Header.Set("X-Real-Ip", "2001:db8::1")
	if got := ClientIP(r); got != "2001:db8::1" {
		t.Fatalf("x-real-ip, got %q", got)
	}
	r.Header.Set("X-Real-Ip", "")
	if got := ClientIP(r); got != "203.0.113.9" {
		t.Fatalf("socket fallback without its port, got %q", got)
	}
	r.Header.Set("Cf-Connecting-Ip", "not an address")
	if got := ClientIP(r); got != "" {
		t.Fatalf("a header is never stored verbatim, got %q", got)
	}
	t.Setenv("AUDIT_IP", "net")
	r = req(t, "2001:db8:1:2:3:4:5:6:7")
	r.RemoteAddr = "2001:db8:1:2:3:4:5:6"
	if got := ClientIP(r); got != "2001:db8:1::/48" {
		t.Fatalf("net mode keeps three groups, got %q", got)
	}
}

func TestLimitAddress(t *testing.T) {
	core.TrustProxy = false
	t.Cleanup(func() { core.TrustProxy = false })
	cases := []struct{ remote, want string }{
		{"198.51.100.4:1234", "198.51.100.4"},
		{"[2001:db8:1:2:abcd::1]:443", "2001:db8:1:2::/64"},
		{"[::ffff:198.51.100.4]:443", "198.51.100.4"},
		{"garbage", "unknown"},
	}
	for _, c := range cases {
		if got := LimitAddress(req(t, c.remote)); got != c.want {
			t.Errorf("%s: got %q, want %q", c.remote, got, c.want)
		}
	}
	core.TrustProxy = true
	r := req(t, "10.0.0.1:1000")
	r.Header.Set("X-Forwarded-For", "6.6.6.6, 198.51.100.9")
	if got := LimitAddress(r); got != "198.51.100.9" {
		t.Errorf("the last X-Forwarded-For entry is the proxy's own, got %q", got)
	}
	r.Header.Set("Cf-Connecting-Ip", "198.51.100.20")
	if got := LimitAddress(r); got != "198.51.100.20" {
		t.Errorf("cf-connecting-ip wins behind a proxy, got %q", got)
	}
}

func TestAuditLineShapeAndRetention(t *testing.T) {
	t.Setenv("AUDIT_LOG", "1")
	t.Setenv("AUDIT_MAX", "")
	t.Setenv("AUDIT_DAYS", "")
	t.Setenv("AUDIT_IP", "full")
	core.DataDir = t.TempDir()
	auditSeq, auditCount = 0, 0

	user := core.Obj{"id": "u1", "name": "Ana"}
	Audit(req(t, "203.0.113.9:1"), "auth.password.ok", core.Obj{"user": user})
	Audit(nil, "auth.proof.fail", core.Obj{"ok": false, "uid": "u1", "name": "Ana", "msg": "step-up-failed", "act": "email"})

	rows := AuditLines()
	if len(rows) != 2 {
		t.Fatalf("got %d rows, want 2", len(rows))
	}
	first := rows[0]
	if core.Num(first, "id") != 1 || first["ev"] != "auth.password.ok" || first["ok"] != true ||
		first["uid"] != "u1" || first["name"] != "Ana" || first["ip"] != "203.0.113.9" {
		t.Fatalf("unexpected first row: %v", first)
	}
	second := rows[1]
	if second["ok"] != false || second["msg"] != "step-up-failed" || second["act"] != "email" {
		t.Fatalf("unexpected second row: %v", second)
	}
	if _, has := second["ip"]; has {
		t.Fatalf("no request, no address: %v", second)
	}
	if second["tgt"] != nil {
		t.Fatalf("no target, no tgt: %v", second)
	}
}

func TestCompactAuditKeepsNewestAndDropsOld(t *testing.T) {
	t.Setenv("AUDIT_LOG", "1")
	t.Setenv("AUDIT_DAYS", "1")
	t.Setenv("AUDIT_MAX", "2")
	core.DataDir = t.TempDir()
	auditSeq, auditCount = 0, 0
	now := int64(core.NowMs())
	at := func(ms int64) string { return strconv.FormatInt(ms, 10) }
	lines := []string{
		`{"id":1,"ts":1,"ev":"old","ok":true}`,
		`{"id":2,"ts":` + at(now-1) + `,"ev":"a","ok":true}`,
		`{"id":3,"ts":` + at(now-2) + `,"ev":"b","ok":true}`,
		`{"id":4,"ts":` + at(now) + `,"ev":"c","ok":true}`,
		`{"id":5,"ts":` + at(now-3) + `,"ev":"d","ok":true}`,
		`torn line`,
	}
	path := filepath.Join(core.DataDir, "audit.log")
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	CompactAudit()
	rows := AuditLines()
	// The 10-day-old (ts 1) row is dropped by age; of the four left the newest two stay.
	if len(rows) != 2 || rows[0]["ev"] != "c" || rows[1]["ev"] != "d" {
		t.Fatalf("retention kept %v", rows)
	}
	if auditSeq != 5 {
		t.Fatalf("auditSeq seeds from the whole file, got %d", auditSeq)
	}
}

func TestAuditFailKeepsAFloodOutOfTheLog(t *testing.T) {
	t.Setenv("AUDIT_LOG", "1")
	t.Setenv("AUDIT_IP", "")
	core.DataDir = t.TempDir()
	auditSeq, auditCount = 0, 0
	initThrottles()
	r := req(t, "198.51.100.30:1234")
	for i := 0; i < 30; i++ {
		AuditFail(r, "auth.pair.fail", core.Obj{"ok": false, "msg": "code-invalid"})
	}
	if n := len(AuditLines()); n != 10 {
		t.Fatalf("ten a minute per address and event, got %d", n)
	}
}

func TestAddressPause(t *testing.T) {
	t.Setenv("AUDIT_LOG", "0")
	core.TrustProxy = false
	t.Cleanup(func() { core.TrustProxy = false })
	initThrottles()
	r := req(t, "198.51.100.40:1234")
	for i := 0; i < 20; i++ {
		if res := AddressPaused(r, "signup"); res != nil {
			t.Fatalf("the first 20 wrong answers are free, %d at %d", res.Status, i)
		}
		StrikeAddress(r, "signup")
	}
	StrikeAddress(r, "signup") // the 21st starts the pause
	res := AddressPaused(r, "signup")
	if res == nil || res.Status != 429 || res.Header.Get("Retry-After") != "30" {
		t.Fatalf("paused with %v", res)
	}
	if res := AddressPaused(r, "watch"); res != nil {
		t.Fatal("kinds are counted apart")
	}
}

func TestChallengesAreOneShotAndKindful(t *testing.T) {
	challenges = map[string]core.Obj{}
	challengeOrder = nil
	data := core.Obj{"kind": "login", "challenge": "abc"}
	cid := PutChallenge(data)
	if _, has := data["exp"]; has {
		t.Fatal("PutChallenge must not change the caller's object")
	}
	got := TakeChallenge(cid)
	if got == nil || core.Str(got, "kind") != "login" || core.Str(got, "challenge") != "abc" {
		t.Fatalf("challenge read back as %v", got)
	}
	if TakeChallenge(cid) != nil {
		t.Fatal("a challenge is one shot")
	}
	expired := PutChallenge(core.Obj{"kind": "login"})
	challenges[expired]["exp"] = 1.0
	if TakeChallenge(expired) != nil {
		t.Fatal("an expired challenge is refused")
	}
}

func TestPairingCodes(t *testing.T) {
	pairings = map[string]core.Obj{}
	first := NewPairing("u1")
	if len(first) != 8 {
		t.Fatalf("code length %d", len(first))
	}
	for _, c := range first {
		if !strings.ContainsRune(PairCodeAlphabet, c) {
			t.Fatalf("code %q has %q outside the alphabet", first, c)
		}
	}
	second := NewPairing("u1")
	if first == second {
		t.Fatal("a new code should differ")
	}
	if TakePairing(first) != nil {
		t.Fatal("the previous code is retired")
	}
	p := TakePairing(second)
	if p == nil || core.Str(p, "uid") != "u1" {
		t.Fatalf("newest code redeemed as %v", p)
	}
	if TakePairing(second) != nil {
		t.Fatal("a pairing code is one shot")
	}
	third := NewPairing("u2")
	pairings[third]["exp"] = 1.0
	if TakePairing(third) != nil {
		t.Fatal("an expired code is refused")
	}
}

func TestPresenceListed(t *testing.T) {
	now := 1_000_000.0
	live := core.Obj{"updatedAt": now - PresenceTTL + 1}
	if !PresenceListed(live, now) {
		t.Fatal("a fresh heartbeat is listed")
	}
	old := core.Obj{"updatedAt": now - PresenceTTL}
	if PresenceListed(old, now) {
		t.Fatal("at the TTL the row is gone")
	}
	hiddenFresh := core.Obj{"updatedAt": now - 1, "hiddenAt": now - PresenceHiddenGrace + 1}
	if !PresenceListed(hiddenFresh, now) {
		t.Fatal("inside the hidden grace")
	}
	hiddenOld := core.Obj{"updatedAt": now - 1, "hiddenAt": now - PresenceHiddenGrace}
	if PresenceListed(hiddenOld, now) {
		t.Fatal("at the hidden grace the row is gone")
	}
}

func TestLivePresenceHidesTheMark(t *testing.T) {
	presence = map[string]core.Obj{}
	now := core.NowMs()
	presence["u1"] = core.Obj{"name": "Push Day", "exIdx": 1.0, "updatedAt": now, "hiddenAt": now}
	live := LivePresence("u1")
	if live == nil || live["name"] != "Push Day" {
		t.Fatalf("row as %v", live)
	}
	if _, has := live["hiddenAt"]; has {
		t.Fatal("the dashboard never gets the mark")
	}
	presence["u2"] = core.Obj{"updatedAt": now - PresenceTTL}
	if LivePresence("u2") != nil {
		t.Fatal("an expired row is dropped")
	}
	if _, has := presence["u2"]; has {
		t.Fatal("and taken out of the map")
	}
}

func TestUserNowAndHhmm(t *testing.T) {
	now := UserNow("UTC")
	if now == nil || len(now.Hhmm) != 5 || !strings.Contains(now.Hhmm, ":") {
		t.Fatalf("wall clock %v", now)
	}
	if now.Weekday != int(time.Now().UTC().Weekday()) {
		t.Fatalf("weekday %d, want %d", now.Weekday, time.Now().UTC().Weekday())
	}
	if UserNow("Not/AZone") != nil {
		t.Fatal("an unknown zone is nil, not a guess")
	}
	if UserNow("") != nil {
		t.Fatal("no zone is nil, as Intl throws on an empty one")
	}
	if got := HHMMToMin("09:30"); got != 570 {
		t.Fatalf("HHMMToMin %v", got)
	}
	if !math.IsNaN(HHMMToMin("9:30")) {
		t.Fatal("the JS regex wants two digits")
	}
	if got := MinutesLate("09:00", &coachkit.WallClock{Hhmm: "09:10"}); got != 10 {
		t.Fatalf("minutes late %v", got)
	}
	if !math.IsNaN(MinutesLate("09:00", nil)) {
		t.Fatal("no clock, NaN")
	}
}
