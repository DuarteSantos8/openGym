package integrations

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"app/core"
)

func TestConnectionsAreCappedAndTheLogKeepsTheNewest50(t *testing.T) {
	dir := t.TempDir()
	key, _ := DeriveKey(testSecret)
	store := CreateStore(dir, key, nil)

	events := core.Arr{}
	for i := 0; i < 40; i++ {
		events = append(events, "e"+core.JSNumber(float64(i)))
	}
	r, err := store.Add("u1", core.Obj{
		"id": "c1", "provider": "webhook", "label": strings.Repeat("x", 500),
		"events": events, "info": core.Obj{"url": strings.Repeat("y", 5000)},
		"secrets": core.Obj{"url": strings.Repeat("z", 9000)}, "extra": "dropped",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(core.Str(r, "label")) != LABEL_MAX {
		t.Errorf("label: %d", len(core.Str(r, "label")))
	}
	if got := len(core.List(r, "events")); got != EVENTS_MAX {
		t.Errorf("events: %d", got)
	}
	if got := len(core.Str(core.Sub(r, "info"), "url")); got != INFO_MAX {
		t.Errorf("info.url: %d", got)
	}
	if got := core.Sub(r, "secrets"); len(got) != 0 {
		t.Errorf("an oversized sealed value is not stored: %v", got)
	}
	if _, ok := r["extra"]; ok {
		t.Error("unknown keys are dropped")
	}
	for i := 0; i < 80; i++ {
		store.Log("u1", "c1", core.Obj{
			"ev": "workout.finished", "ok": i%2 == 0,
			"msg": strings.Repeat("m", 400) + core.JSNumber(float64(i)),
		})
	}
	back := store.Get("u1", "c1")
	log := core.Records(back["log"])
	if len(log) != LOG_MAX {
		t.Fatalf("log: %d", len(log))
	}
	for _, e := range log {
		if len(core.Str(e, "msg")) > MSG_MAX {
			t.Errorf("msg: %d", len(core.Str(e, "msg")))
		}
	}

	// Read back from disk the same way, with the mode a secret-holding file gets.
	file := filepath.Join(dir, "u-u1.json")
	if runtime.GOOS != "windows" { // Windows has no 0600 bit to check
		info, err := os.Stat(file)
		if err != nil {
			t.Fatal(err)
		}
		if mode := info.Mode().Perm(); mode != 0o600 {
			t.Errorf("mode: %o", mode)
		}
	}
	again := CreateStore(dir, key, nil).Get("u1", "c1")
	if got := len(core.List(again, "log")); got != LOG_MAX {
		t.Errorf("log after a restart: %d", got)
	}
	store.RemoveUser("u1")
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Error("removeUser leaves no file")
	}
	full := core.Arr{}
	for i := 0; i < 500; i++ {
		full = append(full, core.Obj{"ev": "x"})
	}
	if got := len(core.List(CapRecord(core.Obj{"log": full}, 0), "log")); got != LOG_MAX {
		t.Errorf("capRecord log: %d", got)
	}
}

func TestAConnectionSecretSealsIntoTheFileAndRevealsOnlyInPlace(t *testing.T) {
	dir := t.TempDir()
	key, _ := DeriveKey(testSecret)
	store := CreateStore(dir, key, nil)
	sealed := store.Seal("u1", "c1", "url", "https://ha.example.com/api/webhook/secret")
	rec, err := store.Add("u1", core.Obj{
		"id": "c1", "provider": "webhook", "secrets": core.Obj{"url": sealed},
	})
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "u-u1.json"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "webhook/secret") {
		t.Fatal("nothing secret in the clear on disk")
	}
	again := CreateStore(dir, key, nil).Get("u1", "c1")
	if again == nil {
		t.Fatal("the record comes back")
	}
	if got, ok := store.Reveal("u1", again, "url"); !ok || !strings.HasSuffix(got, "webhook/secret") {
		t.Errorf("reveal: %q %v", got, ok)
	}
	if _, ok := store.Reveal("u2", again, "url"); ok {
		t.Error("another profile must not open it")
	}
	if _, ok := store.Reveal("u1", again, "token"); ok {
		t.Error("another field must not open it")
	}
	_ = rec
}

func TestAtMostTwentyConnections(t *testing.T) {
	store := CreateStore(t.TempDir(), nil, nil)
	for i := 0; i < MAX_CONNECTIONS; i++ {
		if _, err := store.Add("u1", core.Obj{"id": "c" + core.JSNumber(float64(i))}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.Add("u1", core.Obj{"id": "c20"}); err != ErrTooMany {
		t.Fatalf("the 21st: %v", err)
	}
	if _, err := store.Add("u2", core.Obj{"id": "c1"}); err != nil {
		t.Fatalf("per profile: %v", err)
	}
}
