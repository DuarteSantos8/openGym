// Who connected what: one small JSON file per profile under DATA_DIR/integrations/, never db.json
// (which is rewritten whole on every save) and never the profile's own state file (which syncs to
// every device and rides in every backup). Written temp-then-rename like every other file here,
// mode 0600, and whatever is secret (a webhook URL, its signing secret, later OAuth tokens) is
// sealed with crypto.go before it gets near the disk.
//
// Every field is capped on the way in, not only the ones a form sends: the lesson of GHSA-g65f
// was that a stored value nobody limits is a value somebody makes huge.
//
// A record:
//
//	{ id, provider, label, createdAt, updatedAt, events: [..], paused,
//	  secrets: { name: sealed },            // Seal(), bound to uid + id + name
//	  info: { key: short string },          // what the app may show (a masked URL)
//	  status: 'ok' | 'attention', failures, lastOk, lastError: { at, msg, code } | null,
//	  log: [{ at, ev, ok, status, ms, msg }]   // the newest LOG_MAX, newest last
//	}

package integrations

import (
	"errors"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"app/core"
)

const (
	LOG_MAX         = 50
	MAX_CONNECTIONS = 20
	LABEL_MAX       = 60
	INFO_MAX        = 200
	SECRET_MAX      = 4096
	MSG_MAX         = 160
	EVENTS_MAX      = 10
)

var controlChars = regexp.MustCompile(`[\x00-\x1f\x7f]`)

// ErrTooMany is Add past MAX_CONNECTIONS: the Node error carries status 409, code "too-many".
var ErrTooMany = errors.New("too many connections")

// LogEntry is one log line, capped.
func LogEntry(e core.Obj, now float64) core.Obj {
	at := now
	if n, ok := finiteNum(e["at"]); ok {
		at = n
	}
	ev := e["ev"]
	if !core.Truthy(ev) {
		ev = "event"
	}
	out := core.Obj{
		"at": at,
		"ev": clip(ev, 40),
		"ok": e["ok"] == true,
	}
	if n, ok := wholeNum(e["status"]); ok && n >= 0 && n < 1000 {
		out["status"] = n
	}
	if n, ok := finiteNum(e["ms"]); ok && n >= 0 {
		out["ms"] = math.Min(math.Round(n), 600000)
	}
	if core.Truthy(e["msg"]) {
		out["msg"] = clip(e["msg"], MSG_MAX)
	}
	return out
}

// CapRecord is a record as it may be stored: unknown keys dropped, every value capped.
func CapRecord(r core.Obj, now float64) core.Obj {
	secrets := core.Obj{}
	if sub := core.Sub(r, "secrets"); sub != nil {
		for _, k := range keysOf(sub, 8) {
			if v, ok := sub[k].(string); ok && len(v) <= SECRET_MAX {
				secrets[clip(k, 40)] = v
			}
		}
	}
	info := core.Obj{}
	if sub := core.Sub(r, "info"); sub != nil {
		for _, k := range keysOf(sub, 8) {
			info[clip(k, 40)] = clip(sub[k], INFO_MAX)
		}
	}
	var lastError any
	if sub := core.Sub(r, "lastError"); sub != nil {
		at := now
		if n, ok := finiteNum(sub["at"]); ok {
			at = n
		}
		le := core.Obj{"at": at, "msg": clip(sub["msg"], MSG_MAX)}
		if core.Truthy(sub["code"]) {
			le["code"] = clip(sub["code"], 40)
		}
		lastError = le
	}
	created := now
	if n, ok := finiteNum(r["createdAt"]); ok {
		created = n
	}
	updated := now
	if n, ok := finiteNum(r["updatedAt"]); ok {
		updated = n
	}
	seen := map[string]bool{}
	events := core.Arr{}
	for _, e := range core.List(r, "events") {
		s := clip(e, 40)
		if !seen[s] {
			seen[s] = true
			events = append(events, s)
		}
	}
	if len(events) > EVENTS_MAX {
		events = events[:EVENTS_MAX]
	}
	failures := 0
	if n, ok := wholeNum(r["failures"]); ok && n > 0 {
		failures = min(n, 1000)
	}
	var lastOk any
	if n, ok := finiteNum(r["lastOk"]); ok {
		lastOk = n
	}
	log := core.Arr{}
	for _, e := range core.Records(r["log"]) {
		log = append(log, LogEntry(e, now))
	}
	if len(log) > LOG_MAX {
		log = log[len(log)-LOG_MAX:]
	}
	status := "ok"
	if core.Str(r, "status") == "attention" {
		status = "attention"
	}
	return core.Obj{
		"id":        clip(r["id"], 40),
		"provider":  clip(r["provider"], 40),
		"label":     strings.TrimSpace(clip(r["label"], LABEL_MAX)),
		"createdAt": created,
		"updatedAt": updated,
		"events":    events,
		"paused":    r["paused"] == true,
		"secrets":   secrets,
		"info":      info,
		"status":    status,
		"failures":  float64(failures),
		"lastOk":    lastOk,
		"lastError": lastError,
		"log":       log,
	}
}

var unsafeFileChars = regexp.MustCompile(`[^a-zA-Z0-9_-]`)

func safeUid(uid string) string { return cut(unsafeFileChars.ReplaceAllString(uid, ""), 64) }

// Store is createStore(): the connections of every profile, cached in memory and written per
// profile. Like every module map here it is used holding core.Mu.
type Store struct {
	dir   string
	key   []byte
	now   func() float64
	cache map[string][]core.Obj
}

// CreateStore opens (and creates, if missing) the connections directory. now nil is core.NowMs.
func CreateStore(dir string, key []byte, now func() float64) *Store {
	if now == nil {
		now = core.NowMs
	}
	_ = os.MkdirAll(dir, 0o755)
	return &Store{dir: dir, key: key, now: now, cache: map[string][]core.Obj{}}
}

func (s *Store) fileOf(uid string) string {
	return filepath.Join(s.dir, "u-"+safeUid(uid)+".json")
}

func (s *Store) aad(uid, id, name string) string {
	return safeUid(uid) + ":" + id + ":" + name
}

func (s *Store) load(uid string) []core.Obj {
	if list, ok := s.cache[uid]; ok {
		return list
	}
	list := []core.Obj{}
	raw, err := os.ReadFile(s.fileOf(uid))
	if err == nil {
		var doc any
		if core.Unmarshal(raw, &doc) != nil {
			err = errors.New("invalid json")
		} else if d, ok := doc.(core.Obj); ok {
			for _, x := range core.Records(d["connections"]) {
				if len(list) >= MAX_CONNECTIONS {
					break
				}
				list = append(list, CapRecord(x, s.now()))
			}
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		core.LogError("integrations: cannot read the connections of "+safeUid(uid), err)
	}
	s.cache[uid] = list
	return list
}

func (s *Store) save(uid string, list []core.Obj) {
	s.cache[uid] = list
	if len(list) == 0 {
		_ = os.Remove(s.fileOf(uid)) // never written
		return
	}
	text, err := core.Marshal(core.Obj{"v": 1, "connections": objList(list)})
	if err != nil {
		panic(err)
	}
	// Node's save does not catch a failed write: the caller's change fails, nothing pretends.
	if err := core.AtomicWrite(s.fileOf(uid), text, 0o600); err != nil {
		panic(err)
	}
}

// List is every connection of the profile, a copy.
func (s *Store) List(uid string) []core.Obj {
	list := s.load(uid)
	out := make([]core.Obj, len(list))
	for i, r := range list {
		out[i] = copyRecord(r)
	}
	return out
}

// Has is whether the profile has any connection.
func (s *Store) Has(uid string) bool { return len(s.load(uid)) > 0 }

// Get is one connection of the profile, a copy, or nil.
func (s *Store) Get(uid, id string) core.Obj {
	for _, r := range s.load(uid) {
		if core.Str(r, "id") == id {
			return copyRecord(r)
		}
	}
	return nil
}

// Add stores a new connection, capped. ErrTooMany when the profile already has MAX_CONNECTIONS.
func (s *Store) Add(uid string, rec core.Obj) (core.Obj, error) {
	list := s.load(uid)
	if len(list) >= MAX_CONNECTIONS {
		return nil, ErrTooMany
	}
	now := s.now()
	next := copyRecord(rec)
	next["createdAt"] = now
	next["updatedAt"] = now
	r := CapRecord(next, now)
	s.save(uid, append(append([]core.Obj{}, list...), r))
	return copyRecord(r), nil
}

// Update changes a copy with fn; the copy is capped and stored. Answers the stored record or nil.
func (s *Store) Update(uid, id string, fn func(core.Obj)) core.Obj {
	list := s.load(uid)
	i := -1
	for j, x := range list {
		if core.Str(x, "id") == id {
			i = j
			break
		}
	}
	if i < 0 {
		return nil
	}
	now := s.now()
	next := core.Clone(list[i])
	fn(next)
	next["id"] = list[i]["id"]
	next["provider"] = list[i]["provider"]
	next["createdAt"] = list[i]["createdAt"]
	next["updatedAt"] = now
	r := CapRecord(next, now)
	stored := append([]core.Obj{}, list...)
	stored[i] = r
	s.save(uid, stored)
	return copyRecord(r)
}

// Remove deletes a connection. It answers whether there was one.
func (s *Store) Remove(uid, id string) bool {
	list := s.load(uid)
	found := false
	kept := make([]core.Obj, 0, len(list))
	for _, x := range list {
		if core.Str(x, "id") == id {
			found = true
			continue
		}
		kept = append(kept, x)
	}
	if !found {
		return false
	}
	s.save(uid, kept)
	return true
}

// RemoveUser deletes the profile's file and its cache entry.
func (s *Store) RemoveUser(uid string) {
	delete(s.cache, uid)
	_ = os.Remove(s.fileOf(uid))
}

// Log is one more line in the connection's log, the oldest dropping out past LOG_MAX.
func (s *Store) Log(uid, id string, entry core.Obj) core.Obj {
	return s.Update(uid, id, func(r core.Obj) {
		log := append(core.Arr{}, core.List(r, "log")...)
		log = append(log, LogEntry(entry, s.now()))
		if len(log) > LOG_MAX {
			log = log[len(log)-LOG_MAX:]
		}
		r["log"] = log
	})
}

// Seal seals a secret of a connection, bound to its profile, id and field name.
func (s *Store) Seal(uid, id, name, value string) string {
	return Seal(s.key, value, s.aad(uid, id, name))
}

// Reveal is the plain secret, or false when it does not open any more.
func (s *Store) Reveal(uid string, rec core.Obj, name string) (string, bool) {
	if rec == nil {
		return "", false
	}
	return Open(s.key, core.Sub(rec, "secrets")[name], s.aad(uid, core.Str(rec, "id"), name))
}

// Forget drops the profile from the cache (the next read comes from disk).
func (s *Store) Forget(uid string) { delete(s.cache, uid) }

// keysOf is Object.keys(o).slice(0, max), sorted so a cap is deterministic.
func keysOf(o core.Obj, max int) []string {
	keys := make([]string, 0, len(o))
	for k := range o {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	if len(keys) > max {
		keys = keys[:max]
	}
	return keys
}

// copyRecord is `{ ...r }`.
func copyRecord(r core.Obj) core.Obj {
	if r == nil {
		return nil
	}
	out := make(core.Obj, len(r))
	for k, v := range r {
		out[k] = v
	}
	return out
}

func objList(list []core.Obj) core.Arr {
	out := make(core.Arr, len(list))
	for i, r := range list {
		out[i] = r
	}
	return out
}

// clip is store.js `str`: String(v ?? ”), control characters as spaces, cut to max.
func clip(v any, max int) string {
	return cut(controlChars.ReplaceAllString(jsText(v), " "), max)
}

// jsText is String(v ?? ”) for the values JSON carries.
func jsText(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case float64:
		return core.JSNumber(x)
	case bool:
		if x {
			return "true"
		}
		return "false"
	}
	return ""
}

// cut is slice(0, max), over runes so a cut never splits a character.
func cut(s string, max int) string {
	if len(s) <= max {
		return s
	}
	r := []rune(s)
	if len(r) > max {
		r = r[:max]
	}
	return string(r)
}

// finiteNum is Number.isFinite(v): the number and true, else false.
func finiteNum(v any) (float64, bool) {
	n, ok := v.(float64)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0, false
	}
	return n, true
}

// wholeNum is Number.isInteger(v).
func wholeNum(v any) (int, bool) {
	n, ok := finiteNum(v)
	if !ok || n != math.Trunc(n) || math.Abs(n) > 1<<52 {
		return 0, false
	}
	return int(n), true
}
