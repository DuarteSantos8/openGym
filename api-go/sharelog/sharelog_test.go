package sharelog

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"app/core"
)

// The share log case of api/test/trainers-core.test.js.
func TestShareLog(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 5, 10, 0, 0, 0, time.UTC).UnixMilli()
	log := Create(Options{Dir: dir, Now: func() float64 { return float64(now) }, KeepDays: 30, MaxEntries: 50})

	marco := core.Obj{"kind": "trainer", "id": "tr", "name": "Marco"}
	log.Append("m", Event{Ev: "grant.create", Actor: core.Obj{"kind": "self", "id": "m", "name": "Lea"}})
	for i := 0; i < 5; i++ {
		now += 1000
		log.NoteAccess("m", marco, "workouts")
	}
	log.NoteAccess("m", marco, "plans")
	now += 86400000
	log.NoteAccess("m", marco, "workouts")

	rows := core.Records(log.List("m", ListOptions{})["log"])
	if len(rows) != 4 {
		t.Fatalf("list: got %d rows, want 4", len(rows))
	}
	if core.Str(rows[0], "ev") != "access" || core.Num(rows[0], "n") != 1 {
		t.Errorf("newest row: %v", rows[0])
	}
	var folded core.Obj
	for _, e := range rows {
		if core.Str(e, "cat") == "workouts" && core.Num(e, "n") == 5 {
			folded = e
		}
	}
	if folded == nil || core.Str(folded, "day") != "2026-11-05" {
		t.Errorf("looks not folded into the day: %v", folded)
	}
	// Paging.
	p1 := log.List("m", ListOptions{Limit: 2})
	if n := len(core.Records(p1["log"])); n != 2 {
		t.Fatalf("first page: got %d rows, want 2", n)
	}
	p2 := log.List("m", ListOptions{Limit: 2, Before: core.Num(p1, "nextBefore")})
	if n := len(core.Records(p2["log"])); n != 2 {
		t.Fatalf("second page: got %d rows, want 2", n)
	}
	// Read back from disk by a new instance.
	if n := len(Create(Options{Dir: dir, Now: func() float64 { return float64(now) }}).All("m")); n != 4 {
		t.Fatalf("reopened: got %d rows, want 4", n)
	}
	log.Anonymize([]string{"m"}, "tr")
	for _, row := range log.All("m") {
		e, _ := row.(core.Obj)
		if core.Str(core.Sub(e, "actor"), "name") == "Marco" {
			t.Errorf("the trainer's name stayed: %v", e)
		}
		if core.Str(e, "ev") == "grant.create" && core.Str(core.Sub(e, "actor"), "name") != "Lea" {
			t.Errorf("the member lost their own name: %v", e)
		}
	}
	// Retention.
	now += 31 * 86400000
	log.Append("m", Event{Ev: "grant.end"})
	if n := len(log.All("m")); n != 1 {
		t.Fatalf("retention: got %d rows, want 1", n)
	}
	if runtime.GOOS != "windows" {
		if st, err := os.Stat(filepath.Join(dir, "m.json")); err != nil || st.Mode().Perm() != 0o600 {
			t.Errorf("file mode: %v %v", st, err)
		}
	}
	log.Remove("m")
	if _, err := os.Stat(filepath.Join(dir, "m.json")); !os.IsNotExist(err) {
		t.Errorf("file stayed after Remove: %v", err)
	}
	if n := len(log.All("m")); n != 0 {
		t.Errorf("got %d rows after Remove", n)
	}
}

func TestInboxAndUndo(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 5, 10, 0, 0, 0, time.UTC).UnixMilli()
	log := Create(Options{Dir: dir, Now: func() float64 { return float64(now) }})

	row := log.AddInbox("m", core.Obj{"kind": "suggest", "from": core.Obj{"kind": "trainer", "id": "tr"}, "text": "try 3x8"})
	if core.Str(row, "status") != "open" || core.Bool(row, "seen") || core.Str(row, "id") == "" {
		t.Fatalf("new inbox row: %v", row)
	}
	hit := log.UpdateInbox("m", func(i core.Obj) bool { return core.Str(i, "id") == core.Str(row, "id") },
		func(i core.Obj) core.Obj { return core.Obj{"status": "done", "answeredAt": float64(now)} })
	if len(hit) != 1 || core.Str(core.Records(hit)[0], "status") != "done" {
		t.Fatalf("update by function: %v", hit)
	}
	log.UpdateInbox("m", func(core.Obj) bool { return true }, core.Obj{"seen": true})
	if !core.Bool(core.Records(log.Inbox("m"))[0], "seen") {
		t.Error("update by object patch did not apply")
	}
	u := log.AddUndo("m", core.Obj{"grantId": "g1", "path": "workouts[0].w"})
	if core.Str(u, "id") == "" || core.Num(u, "at") != float64(now) {
		t.Fatalf("new undo row: %v", u)
	}
	if got := log.MarkUndone("m", core.Str(u, "id")); got == nil || core.Num(got, "undoneAt") != float64(now) {
		t.Fatalf("mark undone: %v", got)
	}
	if log.MarkUndone("m", "nope") != nil {
		t.Error("marking an unknown undo record found one")
	}
	// An answered inbox item and undo material older than 365 / 30 days go on the next write.
	now += 366 * 86400000
	log.AddInbox("m", core.Obj{"kind": "notice"})
	if n := len(log.Inbox("m")); n != 1 {
		t.Errorf("inbox retention: got %d items, want 1", n)
	}
	if n := len(log.Undos("m")); n != 0 {
		t.Errorf("undo retention: got %d, want 0", n)
	}
}
