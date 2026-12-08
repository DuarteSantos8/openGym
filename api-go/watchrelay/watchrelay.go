// Package watchrelay ports api/watch-relay.js: the watch relay, a mailbox on the user's own server
// for watches whose phone app cannot be openGym's (docs/ZEPP_OS.md). A Zepp OS watch talks to the
// phone through a "Side Service" that runs inside the Zepp app, not inside openGym, so the two meet
// here instead of on the phone:
//
//	openGym (phone or web)  --PUT snapshot-->  [ this mailbox ]  <--GET snapshot--  Side Service
//	openGym (phone or web)  <--GET events---   [ this mailbox ]  <--POST events---  Side Service
//
// The messages are exactly the Apple Watch's (frontend/src/lib/watch-sync.js), and nothing here
// reads either one beyond what keeps the mailbox sane (sizes, ids, types): the page stays the only
// place that applies them.
//
// A watch link is a token of its own, never a session: it reaches the two mailbox routes and
// nothing else, it is stored only as a SHA-256 (a copy of db.json holds no token that works), and
// it carries the account's session version, so "sign out everywhere", a new password and a
// disabled account end it with every session. A link nobody used for WatchIdleMs is dropped.
//
// Pure bookkeeping on db.watchLinks and on one mailbox object per profile; the routes, the
// throttle, the audit and the file are the caller's (ReadBox and WriteBox are the one exception,
// the two lines server.js keeps beside its routes).
package watchrelay

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"math"
	"os"
	"sort"
	"strconv"
	"strings"

	"app/core"
)

const (
	// WatchCodeTTLMs is long enough to find the Zepp app's settings page and type the code; short
	// enough to be dead by the time anyone who photographed the screen could use it.
	WatchCodeTTLMs = 10 * 60 * 1000
	WatchIdleMs    = 90 * 24 * 3600 * 1000
	WatchLinksMax  = 5
	// SnapshotMaxBytes: the page keeps its snapshots under 48 KB (watch-sync.js SNAPSHOT_MAX_BYTES);
	// room to spare.
	SnapshotMaxBytes = 64 * 1024
	EventMaxBytes    = 4096
	EventsPerPost    = 50
	QueueMax         = 500
	// EventMaxAgeMs: an event the page never came to fetch in two weeks is about a workout long over.
	EventMaxAgeMs = 14 * 24 * 3600 * 1000
)

// EventTypes are the watch events the mailbox accepts. Read-only.
var EventTypes = map[string]bool{
	"start":       true,
	"setDone":     true,
	"setHr":       true,
	"finish":      true,
	"discard":     true,
	"watchStatus": true,
	"weighIn":     true,
}

const (
	alphabet   = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	codeLength = 12
)

func clean(code string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(code) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func sha(tag, v string) string {
	sum := sha256.Sum256([]byte(tag + v))
	return hex.EncodeToString(sum[:])
}

func sameHash(a, b string) bool {
	x, err1 := hex.DecodeString(a)
	y, err2 := hex.DecodeString(b)
	return err1 == nil && err2 == nil && len(x) == len(y) && len(x) > 0 && subtle.ConstantTimeCompare(x, y) == 1
}

// randomBytes is crypto.randomBytes: it throws rather than hand back short bytes.
func randomBytes(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return b
}

/* ---------- pairing codes (in memory: a restart only means asking for a new one) ---------- */

// Code is one pairing code as the in-memory map holds it.
type Code struct {
	UserID string
	Exp    float64
}

// Codes is server.js's watchCodes: sha256 of the typed code → the profile and its expiry.
type Codes map[string]Code

// CreateWatchCode is a new code for userId, replacing the one before: 12 characters, 60 bits,
// typed as XXXX-XXXX-XXXX.
func CreateWatchCode(codes Codes, userId string, now float64) (code string, exp float64) {
	for k, v := range codes {
		if v.UserID == userId || v.Exp <= now {
			delete(codes, k)
		}
	}
	raw := make([]byte, codeLength)
	for i, x := range randomBytes(codeLength) {
		raw[i] = alphabet[x%byte(len(alphabet))]
	}
	r := string(raw)
	exp = now + WatchCodeTTLMs
	codes[sha("opengym-watch-code:", r)] = Code{UserID: userId, Exp: exp}
	return r[:4] + "-" + r[4:8] + "-" + r[8:], exp
}

// TakeWatchCode is the profile a code belongs to, and the code used up; false for a wrong, used or
// expired one.
func TakeWatchCode(codes Codes, code string, now float64) (userId string, ok bool) {
	c := clean(code)
	if len(c) != codeLength {
		return "", false
	}
	h := sha("opengym-watch-code:", c)
	for k, v := range codes {
		if !sameHash(k, h) {
			continue
		}
		delete(codes, k)
		if v.Exp > now {
			return v.UserID, true
		}
		return "", false
	}
	return "", false
}

// DropWatchCodes forgets every code of one profile.
func DropWatchCodes(codes Codes, userId string) {
	for k, v := range codes {
		if v.UserID == userId {
			delete(codes, k)
		}
	}
}

/* ---------- links ---------- */

func linkName(v string) string {
	var b strings.Builder
	for _, r := range v {
		if r <= 0x1f || r == 0x7f {
			continue
		}
		b.WriteRune(r)
	}
	s := []rune(strings.TrimSpace(b.String()))
	if len(s) > 40 {
		s = s[:40]
	}
	if len(s) == 0 {
		return "Zepp OS watch"
	}
	return string(s)
}

// watchLinks is `db.watchLinks || []`.
func watchLinks(db core.Obj) core.Arr {
	a, _ := db["watchLinks"].(core.Arr)
	return a
}

func seenOrCreated(l core.Obj) float64 {
	if n := core.Num(l, "seen"); n != 0 {
		return n
	}
	if n := core.Num(l, "created"); n != 0 {
		return n
	}
	return 0
}

func seenOf(l any) float64 {
	o, _ := l.(core.Obj)
	return core.Num(o, "seen")
}

func belongsTo(l core.Obj, userId string) bool {
	s, ok := l["userId"].(string)
	return ok && s == userId
}

func prune(db core.Obj, now float64) {
	out := core.Arr{}
	for _, l := range watchLinks(db) {
		o, ok := l.(core.Obj)
		if !ok {
			continue
		}
		if _, ok := o["h"].(string); !ok {
			continue
		}
		if now-seenOrCreated(o) < WatchIdleMs {
			out = append(out, o)
		}
	}
	db["watchLinks"] = out
}

// CreateWatchLink is a new link for user (its session version sv): the token, returned once and
// never stored, and the record. Past WatchLinksMax the least recently used link of the profile goes.
func CreateWatchLink(db core.Obj, userId string, sv float64, name string, now float64) (token string, link core.Obj) {
	prune(db, now)
	token = "ogw_" + base64.RawURLEncoding.EncodeToString(randomBytes(32))
	link = core.Obj{
		"id":      hex.EncodeToString(randomBytes(6)),
		"userId":  userId,
		"sv":      sv,
		"h":       sha("opengym-watch:", token),
		"name":    linkName(name),
		"created": now,
		"seen":    now,
	}
	links := watchLinks(db)
	mine := make([]int, 0, len(links))
	for i, l := range links {
		if o, ok := l.(core.Obj); ok && belongsTo(o, userId) {
			mine = append(mine, i)
		}
	}
	sort.SliceStable(mine, func(a, b int) bool {
		return seenOf(links[mine[a]]) < seenOf(links[mine[b]])
	})
	dropN := max(0, len(mine)-WatchLinksMax+1)
	drop := make(map[int]bool, dropN)
	for _, i := range mine[:dropN] {
		drop[i] = true
	}
	out := core.Arr{}
	for i, l := range links {
		if !drop[i] {
			out = append(out, l)
		}
	}
	db["watchLinks"] = append(out, link)
	return token, link
}

// FindWatchLink is the live link a token stands for, or nil. svOf(userId) is the account's session
// version, false when it may not sign in.
func FindWatchLink(db core.Obj, token string, svOf func(userId string) (float64, bool), now float64) core.Obj {
	if !strings.HasPrefix(token, "ogw_") || len(token) > 100 {
		return nil
	}
	h := sha("opengym-watch:", token)
	var link core.Obj
	for _, l := range watchLinks(db) {
		o, ok := l.(core.Obj)
		if !ok {
			continue
		}
		if hs, ok := o["h"].(string); ok && sameHash(hs, h) {
			link = o
			break
		}
	}
	if link == nil || now-seenOrCreated(link) >= WatchIdleMs {
		return nil
	}
	sv, ok := svOf(core.Str(link, "userId"))
	if !ok {
		return nil
	}
	lsv, ok := link["sv"].(float64)
	if !ok || sv != lsv {
		return nil
	}
	return link
}

// TouchWatchLink marks a link used; true when that is worth a save (at most once an hour per link).
func TouchWatchLink(link core.Obj, now float64) bool {
	if now-core.Num(link, "seen") < 3600e3 {
		return false
	}
	link["seen"] = now
	return true
}

// ListWatchLinks is a profile's links as Settings lists them: no hash. id is null in JS when a
// field is missing; JSON drops it, so the key is left out here too.
func ListWatchLinks(db core.Obj, userId string) core.Arr {
	out := core.Arr{}
	for _, l := range watchLinks(db) {
		o, ok := l.(core.Obj)
		if !ok || !belongsTo(o, userId) {
			continue
		}
		rec := core.Obj{}
		for _, k := range [...]string{"id", "name", "created", "seen"} {
			if v, ok := o[k]; ok {
				rec[k] = v
			}
		}
		out = append(out, rec)
	}
	return out
}

// DropWatchLinks removes one link (id), or all of a profile's (id ""), and says whether anything
// went. server.js passes null for "all".
func DropWatchLinks(db core.Obj, userId, id string) bool {
	links := watchLinks(db)
	before := len(links)
	out := core.Arr{}
	for _, l := range links {
		o, ok := l.(core.Obj)
		if ok && belongsTo(o, userId) && (id == "" || core.Str(o, "id") == id) {
			continue
		}
		out = append(out, l)
	}
	db["watchLinks"] = out
	return len(out) != before
}

/* ---------- the mailbox ---------- */

// BoxOf is a mailbox read back from its file (or nothing): always the full shape.
func BoxOf(raw any) core.Obj {
	b, _ := raw.(core.Obj)
	if b == nil {
		b = core.Obj{}
	}
	events := core.Arr{}
	if list, ok := b["events"].(core.Arr); ok {
		for _, e := range list {
			o, ok := e.(core.Obj)
			if !ok {
				continue
			}
			if _, ok := o["id"].(string); !ok {
				continue
			}
			if !isJSONObject(o["ev"]) {
				continue
			}
			events = append(events, o)
		}
	}
	var snap any
	if s, ok := b["snapshot"].(string); ok {
		snap = s
	}
	return core.Obj{
		"snapshot": snap,
		"snapAt":   jsNumber(b["snapAt"]),
		"events":   events,
	}
}

// SnapshotText is the page's snapshot, as the JSON text it sends to its watches; false when it is
// not one.
func SnapshotText(json any) (string, bool) {
	text, ok := json.(string)
	if !ok || text == "" || len(text) > SnapshotMaxBytes {
		return "", false
	}
	var v any
	if core.Unmarshal([]byte(text), &v) != nil {
		return "", false
	}
	o, ok := v.(core.Obj)
	if !ok {
		return "", false
	}
	if _, ok := o["v"].(float64); !ok {
		return "", false
	}
	return text, true
}

// PutSnapshot stores the page's snapshot when it is one; false leaves the mailbox as it was.
func PutSnapshot(box core.Obj, json any, now float64) bool {
	text, ok := SnapshotText(json)
	if !ok {
		return false
	}
	box["snapshot"] = text
	box["snapAt"] = now
	return true
}

// eventOk: one event from the watch that holds up. An object with a short string id and a known
// type, small.
func eventOk(ev any) bool {
	o, ok := ev.(core.Obj)
	if !ok {
		return false
	}
	id, ok := o["id"].(string)
	if !ok || id == "" || len(id) > 80 {
		return false
	}
	if !EventTypes[core.Str(o, "type")] {
		return false
	}
	b, err := core.Marshal(o)
	return err == nil && len(b) <= EventMaxBytes
}

// PushEvents queues events from a watch in order. It answers the ids the watch may forget: queued
// now, queued before, or refused for good (malformed). Ids missing from the answer (the queue is
// full) are sent again.
func PushEvents(box core.Obj, events any, now float64) []string {
	done := []string{}
	list, ok := events.(core.Arr)
	if !ok {
		return done
	}
	kept := core.Arr{}
	for _, e := range boxEvents(box) {
		if now-atOf(e) < EventMaxAgeMs {
			kept = append(kept, e)
		}
	}
	have := map[string]bool{}
	for _, e := range kept {
		if id, ok := eventID(e); ok {
			have[id] = true
		}
	}
	n := min(len(list), EventsPerPost)
	for _, ev := range list[:n] {
		id, hasID := eventID(ev)
		if !eventOk(ev) {
			if hasID && len(id) <= 80 {
				done = append(done, id)
			}
			continue
		}
		if have[id] {
			done = append(done, id)
			continue
		}
		if len(kept) >= QueueMax {
			break
		}
		kept = append(kept, core.Obj{"id": id, "at": now, "ev": ev})
		have[id] = true
		done = append(done, id)
	}
	box["events"] = kept
	return done
}

// QueuedEvents is what waits for the page, oldest first.
func QueuedEvents(box core.Obj, now float64) []any {
	out := []any{}
	for _, e := range boxEvents(box) {
		if now-atOf(e) < EventMaxAgeMs {
			o, _ := e.(core.Obj)
			out = append(out, o["ev"])
		}
	}
	return out
}

// AckEvents drops the events the page applied; says whether anything went.
func AckEvents(box core.Obj, ids any) bool {
	list, ok := ids.(core.Arr)
	if !ok {
		return false
	}
	gone := map[string]bool{}
	for _, x := range list {
		if s, ok := x.(string); ok {
			gone[s] = true
		}
	}
	events := boxEvents(box)
	out := core.Arr{}
	for _, e := range events {
		if id, ok := eventID(e); ok && gone[id] {
			continue
		}
		out = append(out, e)
	}
	box["events"] = out
	return len(out) != len(events)
}

func boxEvents(box core.Obj) core.Arr {
	a, _ := box["events"].(core.Arr)
	return a
}

func eventID(e any) (string, bool) {
	o, _ := e.(core.Obj)
	if o == nil {
		return "", false
	}
	s, ok := o["id"].(string)
	return s, ok
}

func atOf(e any) float64 {
	o, _ := e.(core.Obj)
	return core.Num(o, "at")
}

// isJSONObject is `typeof v === 'object'` for a truthy decoded value: an object or an array.
func isJSONObject(v any) bool {
	switch v.(type) {
	case core.Obj, core.Arr:
		return true
	}
	return false
}

// jsNumber is JavaScript's Number(v); NaN, which `|| 0` turns into 0, comes back as 0.
func jsNumber(v any) float64 {
	var n float64
	switch x := v.(type) {
	case float64:
		n = x
	case string:
		n, _ = strconv.ParseFloat(strings.TrimSpace(x), 64)
	case bool:
		if x {
			n = 1
		}
	}
	if math.IsNaN(n) || math.IsInf(n, 0) || n == 0 {
		return 0
	}
	return n
}

/* ---------- the file (server.js readBox / writeBox) ---------- */

// ReadBox is a profile's mailbox as it sits on disk, or an empty one.
func ReadBox(uid string) core.Obj {
	raw, err := os.ReadFile(core.WatchFile(uid))
	if err != nil {
		return BoxOf(nil)
	}
	var v any
	if core.Unmarshal(raw, &v) != nil {
		return BoxOf(nil)
	}
	return BoxOf(v)
}

// WriteBox stores a profile's whole mailbox. The snapshot is a workout, so the file is 0600.
func WriteBox(uid string, box core.Obj) error {
	text, err := core.Marshal(box)
	if err != nil {
		return err
	}
	return core.AtomicWrite(core.WatchFile(uid), text, 0o600)
}
