/* A member's sharing log: who connected, what was agreed, who looked at what and who changed
 * what. One file per member, DATA_DIR/share/<uid>.json, outside the state document so a sync
 * merge never touches it. Entries are only ever appended; the one exception is a look, which is
 * folded into that day's line per person and category ("Marco looked at your workouts on
 * 5 Nov"), so a dashboard that polls does not write a thousand lines. Only the member reads it. */
package sharelog

import (
	"crypto/rand"
	"encoding/base64"
	"math"
	"os"
	"path/filepath"
	"time"

	"app/core"
)

const (
	day       = 86400000
	inboxDays = 365
)

// Options is createShareLog's argument. The zero value keeps the JS defaults: 365 days of log,
// 5000 entries, 30 days of undo material.
//
// A negative KeepDays or UndoDays keeps everything, and a negative MaxEntries has no cap. (The
// JS takes keepDays: 0 to mean "keep everything" too; here 0 is the default, so server wiring
// that reads SHARE_LOG_DAYS must map 0 to -1.)
type Options struct {
	Dir        string
	MaxEntries int
	KeepDays   int
	UndoDays   int
	Now        func() float64
}

// Log is one sharing log store over a directory, with the files it has read cached in memory.
type Log struct {
	dir        string
	maxEntries int
	keepDays   int
	undoDays   int
	now        func() float64
	cache      map[string]core.Obj
}

// Create opens the store (createShareLog).
func Create(opts Options) *Log {
	l := &Log{
		dir:        opts.Dir,
		maxEntries: opts.MaxEntries,
		keepDays:   opts.KeepDays,
		undoDays:   opts.UndoDays,
		now:        opts.Now,
		cache:      map[string]core.Obj{},
	}
	if l.maxEntries == 0 {
		l.maxEntries = 5000
	}
	if l.keepDays == 0 {
		l.keepDays = 365
	}
	if l.undoDays == 0 {
		l.undoDays = 30
	}
	if l.now == nil {
		l.now = core.NowMs
	}
	return l
}

func (l *Log) file(uid string) string { return filepath.Join(l.dir, core.SafeID(uid)+".json") }

func (l *Log) read(uid string) core.Obj {
	if doc, ok := l.cache[uid]; ok {
		return doc
	}
	var doc core.Obj
	if raw, err := os.ReadFile(l.file(uid)); err == nil {
		var v any
		if core.Unmarshal(raw, &v) == nil {
			doc, _ = v.(core.Obj)
		}
	}
	if doc == nil || !isArray(doc["log"]) {
		doc = core.Obj{"v": float64(1), "log": core.Arr{}}
	}
	if !isArray(doc["inbox"]) {
		doc["inbox"] = core.Arr{}
	}
	if !isArray(doc["undo"]) {
		doc["undo"] = core.Arr{}
	}
	l.cache[uid] = doc
	return doc
}

func (l *Log) write(uid string, doc core.Obj) {
	// Retention: older than keepDays goes, and the file never grows past maxEntries lines.
	cut := math.Inf(-1)
	if l.keepDays > 0 {
		cut = l.now() - float64(l.keepDays)*day
	}
	log := core.Records(doc["log"])
	kept := make(core.Arr, 0, len(log))
	for _, e := range log {
		if core.Num(e, "at") >= cut {
			kept = append(kept, e)
		}
	}
	if l.maxEntries > 0 && len(kept) > l.maxEntries {
		kept = kept[len(kept)-l.maxEntries:]
	}
	doc["log"] = kept
	// The inbox: an answered or expired item goes after INBOX_DAYS, an open one stays until it is
	// answered or its offer runs out. Undo material lives undoDays (design 4.3: 30 days).
	t := l.now()
	inbox := make(core.Arr, 0)
	for _, i := range core.Records(doc["inbox"]) {
		if core.Str(i, "status") == "open" {
			if core.Truthy(i["expires"]) && core.Num(i, "expires") < t-inboxDays*day {
				continue
			}
		} else {
			when := core.Num(i, "at")
			if core.Truthy(i["answeredAt"]) {
				when = core.Num(i, "answeredAt")
			}
			if when < t-inboxDays*day {
				continue
			}
		}
		inbox = append(inbox, i)
	}
	if len(inbox) > 500 {
		inbox = inbox[len(inbox)-500:]
	}
	doc["inbox"] = inbox
	undo := make(core.Arr, 0)
	for _, u := range core.Records(doc["undo"]) {
		if core.Num(u, "at") >= t-float64(l.undoDays)*day {
			undo = append(undo, u)
		}
	}
	if len(undo) > 300 {
		undo = undo[len(undo)-300:]
	}
	doc["undo"] = undo
	if err := os.MkdirAll(l.dir, 0o700); err != nil {
		core.LogError("share log", err)
	} else if text, err := core.Marshal(doc); err != nil {
		core.LogError("share log", err)
	} else if err := core.AtomicWrite(l.file(uid), text, 0o600); err != nil {
		core.LogError("share log", err)
	}
	l.cache[uid] = doc
}

func isArray(v any) bool { _, ok := v.(core.Arr); return ok }

// clip is String.slice(0, n). Names are short; astral characters count one rune here where JS
// counts two UTF-16 units. shortcut: rune clipping, until a name with an emoji needs the exact cut.
func clip(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

func randomID(prefix string, size int) string {
	b := make([]byte, size)
	_, _ = rand.Read(b)
	return prefix + base64.RawURLEncoding.EncodeToString(b)
}

// actorOf keeps only what a log row shows of a person.
func actorOf(a core.Obj) core.Obj {
	if a == nil {
		return nil
	}
	out := core.Obj{}
	if v, ok := a["kind"]; ok {
		out["kind"] = v
	}
	if v, ok := a["id"]; ok {
		out["id"] = v
	}
	name := ""
	if core.Truthy(a["name"]) {
		name = core.Text(a["name"])
	}
	out["name"] = clip(name, 60)
	return out
}

// Event is one appended event. Ev is a short code ('grant.create', 'grant.end',
// 'data.admin-view', ...); Peer is the other side of a grant event (the trainer, the gym), kept
// apart from Msg so a deleted trainer's name can be taken out again.
type Event struct {
	Ev      string
	Actor   core.Obj
	Peer    core.Obj
	Cat     string
	GrantID string
	Msg     string
}

// Append appends one event and returns the stored row.
func (l *Log) Append(uid string, ev Event) core.Obj {
	doc := l.read(uid)
	entry := core.Obj{"id": randomID("l_", 6), "at": l.now(), "ev": ev.Ev}
	if ev.Actor != nil {
		entry["actor"] = actorOf(ev.Actor)
	}
	if ev.Peer != nil {
		entry["peer"] = actorOf(ev.Peer)
	}
	if ev.Cat != "" {
		entry["cat"] = ev.Cat
	}
	if ev.GrantID != "" {
		entry["grantId"] = ev.GrantID
	}
	if ev.Msg != "" {
		entry["msg"] = clip(ev.Msg, 200)
	}
	doc["log"] = append(core.List(doc, "log"), entry)
	l.write(uid, doc)
	return entry
}

// NoteAccess counts a look at one category into today's line for that person and category.
func (l *Log) NoteAccess(uid string, actor core.Obj, cat string) {
	doc := l.read(uid)
	now := l.now()
	day := time.UnixMilli(int64(now)).UTC().Format("2006-01-02")
	rows := core.Records(doc["log"])
	for i := len(rows) - 1; i >= 0; i-- { // findLast
		e := rows[i]
		if core.Str(e, "ev") != "access" || core.Str(e, "day") != day || core.Str(e, "cat") != cat {
			continue
		}
		a := core.Sub(e, "actor")
		if core.Str(a, "id") == core.Str(actor, "id") && core.Str(a, "kind") == core.Str(actor, "kind") {
			if core.Truthy(e["n"]) {
				e["n"] = core.Num(e, "n") + 1
			} else {
				e["n"] = float64(2)
			}
			e["last"] = now
			l.write(uid, doc)
			return
		}
	}
	doc["log"] = append(core.List(doc, "log"), core.Obj{
		"id": randomID("l_", 6), "at": now, "ev": "access", "day": day, "cat": cat,
		"actor": actorOf(actor), "n": float64(1),
	})
	l.write(uid, doc)
}

// ListOptions is list's argument. Limit 0 takes 100; Before 0 takes no bound.
type ListOptions struct {
	Limit  int
	Before float64
}

// List returns the log newest first, paged by Before (an `at`).
func (l *Log) List(uid string, opts ListOptions) core.Obj {
	limit := opts.Limit
	if limit <= 0 {
		limit = 100
	}
	before := opts.Before
	if before == 0 {
		before = math.Inf(1)
	}
	all := make([]core.Obj, 0)
	for _, e := range core.Records(l.read(uid)["log"]) {
		if core.Num(e, "at") < before {
			all = append(all, e)
		}
	}
	rows := make(core.Arr, 0, limit)
	for i := len(all) - 1; i >= 0 && len(rows) < limit; i-- {
		rows = append(rows, all[i])
	}
	var next any
	if len(all) > limit {
		next = all[len(all)-limit]["at"]
	}
	return core.Obj{"log": rows, "nextBefore": next}
}

// All is the whole log, oldest first, as a copy.
func (l *Log) All(uid string) core.Arr {
	rows := core.Records(l.read(uid)["log"])
	out := make(core.Arr, len(rows))
	for i, e := range rows {
		out[i] = e
	}
	return out
}

// Inbox is the member's inbox: a trainer's suggestions and comments, notices about their
// connections. Same file as the log, so export and delete carry them without a second place to
// forget.
func (l *Log) Inbox(uid string) core.Arr {
	rows := core.Records(l.read(uid)["inbox"])
	out := make(core.Arr, len(rows))
	for i, e := range rows {
		out[i] = e
	}
	return out
}

// AddInbox appends one inbox item and returns the stored row.
func (l *Log) AddInbox(uid string, item core.Obj) core.Obj {
	doc := l.read(uid)
	row := core.Obj{"id": randomID("i_", 8), "at": l.now(), "status": "open", "seen": false}
	for k, v := range item {
		row[k] = v
	}
	doc["inbox"] = append(core.List(doc, "inbox"), row)
	l.write(uid, doc)
	return row
}

// UpdateInbox changes the items match picks and returns them. patch is a core.Obj of fields or a
// func(core.Obj) core.Obj.
func (l *Log) UpdateInbox(uid string, match func(core.Obj) bool, patch any) core.Arr {
	doc := l.read(uid)
	hit := make([]core.Obj, 0)
	for _, i := range core.Records(doc["inbox"]) {
		if match(i) {
			hit = append(hit, i)
		}
	}
	for _, i := range hit {
		switch p := patch.(type) {
		case core.Obj:
			for k, v := range p {
				i[k] = v
			}
		case func(core.Obj) core.Obj:
			for k, v := range p(i) {
				i[k] = v
			}
		}
	}
	if len(hit) > 0 {
		l.write(uid, doc)
	}
	out := make(core.Arr, len(hit))
	for i, row := range hit {
		out[i] = row
	}
	return out
}

// Undos is the Undo material of every change a trainer made.
func (l *Log) Undos(uid string) core.Arr {
	rows := core.Records(l.read(uid)["undo"])
	out := make(core.Arr, len(rows))
	for i, e := range rows {
		out[i] = e
	}
	return out
}

// AddUndo appends one undo record and returns the stored row.
func (l *Log) AddUndo(uid string, rec core.Obj) core.Obj {
	doc := l.read(uid)
	row := core.Obj{"id": randomID("u_", 8), "at": l.now()}
	for k, v := range rec {
		row[k] = v
	}
	doc["undo"] = append(core.List(doc, "undo"), row)
	l.write(uid, doc)
	return row
}

// MarkUndone stamps an undo record as used and returns it, or nil when it is not there.
func (l *Log) MarkUndone(uid, id string) core.Obj {
	doc := l.read(uid)
	for _, u := range core.Records(doc["undo"]) {
		if core.Str(u, "id") == id {
			u["undoneAt"] = l.now()
			l.write(uid, doc)
			return u
		}
	}
	return nil
}

// Remove drops the member's own log with their account.
func (l *Log) Remove(uid string) {
	delete(l.cache, uid)
	_ = os.Remove(l.file(uid)) // never had one
}

// Anonymize takes a deleted trainer's or lead's name out of every log it is in (design 10.4.4).
func (l *Log) Anonymize(memberIDs []string, actorID string) {
	for _, uid := range memberIDs {
		doc := l.read(uid)
		changed := false
		all := make([]core.Obj, 0)
		all = append(all, core.Records(doc["log"])...)
		all = append(all, core.Records(doc["inbox"])...)
		all = append(all, core.Records(doc["undo"])...)
		for _, e := range all {
			for _, k := range []string{"actor", "peer", "from", "by"} {
				sub := core.Sub(e, k)
				if sub == nil || core.Str(sub, "id") != actorID || core.Str(sub, "kind") == "self" {
					continue
				}
				repl := core.Obj{"id": nil, "name": ""}
				if kind, ok := sub["kind"]; ok {
					repl["kind"] = kind
				}
				e[k] = repl
				changed = true
			}
		}
		if changed {
			l.write(uid, doc)
		}
	}
}
