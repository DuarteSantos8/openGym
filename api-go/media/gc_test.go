/*
Which stored photos and videos go, and — the half that matters more — which never do.

	A file goes when the profile's own readable state has not referenced it for the grace period
	(14 days; one hour when the quota is full; none for an explicit sweep). Nothing is ever deleted
	because something is missing or unreadable: the state file, the user in db.json, or .gc.json.
	Other devices and stashes may still hold refs that are gone from the server state, and the
	grace is what keeps their files for them. In-process, with the clock injected.
*/
package media

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"app/core"
)

const (
	day  = dayMs
	hour = hourMs
)

type gcHarness struct {
	dir      string
	clock    float64
	states   map[string]core.Obj
	throws   map[string]bool
	store    *Store
	warnings []string
}

func (h *gcHarness) Errorf(string, ...any) {}

func (h *gcHarness) Warnf(format string, args ...any) {
	h.warnings = append(h.warnings, fmt.Sprintf(format, args...))
}

func setupGC(t *testing.T, tweak func(*Limits)) *gcHarness {
	t.Helper()
	h := &gcHarness{
		dir:    filepath.Join(t.TempDir(), "uploads"),
		clock:  1_800_000_000_000,
		states: map[string]core.Obj{},
		throws: map[string]bool{},
	}
	l := MediaLimits(emptyEnv)
	if tweak != nil {
		tweak(&l)
	}
	h.store = NewStore(Options{
		Dir:    h.dir,
		Limits: &l,
		Now:    func() float64 { return h.clock },
		ReadState: func(uid string) core.Obj {
			if h.throws[uid] {
				panic(errors.New("EIO"))
			}
			return h.states[uid]
		},
		Log: h,
	})
	return h
}

// place puts a file in place the way an upload leaves it, before the store has looked.
func (h *gcHarness) place(uid string, bytes []byte, ext string) string {
	d := filepath.Join(h.dir, uid)
	if err := os.MkdirAll(d, 0o700); err != nil {
		panic(err)
	}
	hash := shaOf(bytes)
	if err := os.WriteFile(filepath.Join(d, hash+"."+ext), bytes, 0o600); err != nil {
		panic(err)
	}
	return hash
}

func (h *gcHarness) files(uid string) []string {
	des, err := os.ReadDir(filepath.Join(h.dir, uid))
	if err != nil {
		return nil
	}
	var out []string
	for _, d := range des {
		if !strings.HasPrefix(d.Name(), ".") {
			out = append(out, d.Name())
		}
	}
	sort.Strings(out)
	return out
}

func (h *gcHarness) marks(uid string) map[string]float64 {
	raw, err := os.ReadFile(filepath.Join(h.dir, uid, ".gc.json"))
	if err != nil {
		panic(err)
	}
	var out map[string]float64
	if err := core.Unmarshal(raw, &out); err != nil {
		panic(err)
	}
	return out
}

func assertMarks(t *testing.T, got, want map[string]float64) {
	t.Helper()
	g, _ := core.Marshal(got)
	w, _ := core.Marshal(want)
	if string(g) != string(w) {
		t.Fatalf("marks %s, want %s", g, w)
	}
}

func assertPanics(t *testing.T, f func(), label string) {
	t.Helper()
	defer func() {
		if recover() == nil {
			t.Fatalf("%s did not panic", label)
		}
	}()
	f()
}

func ref(hashes ...string) core.Obj {
	ex := core.Arr{}
	for i, h := range hashes {
		ex = append(ex, core.Obj{
			"id": fmt.Sprintf("cx%d", i), "n": "x", "bp": "back", "custom": true,
			"media": core.Obj{"kind": "image", "hash": h, "mime": "image/jpeg", "size": 1,
				"width": 1, "height": 1, "at": 1},
		})
	}
	return core.Obj{"customEx": ex}
}

func wref(hashes ...string) core.Obj {
	media := core.Arr{}
	for i, h := range hashes {
		media = append(media, core.Obj{"kind": "image", "hash": h, "mime": "image/jpeg", "size": 1,
			"width": 1, "height": 1, "at": float64(i + 1)})
	}
	return core.Obj{"workouts": core.Arr{core.Obj{
		"id": "w1", "d": "2026-09-20", "start": 1, "end": 2, "entries": core.Arr{}, "media": media,
	}}}
}

func TestNoteStateMarksAndClears(t *testing.T) {
	h := setupGC(t, nil)
	a := h.place("u1", sampleJPEG(1000), "jpg")
	b := h.place("u1", sampleJPEG(1000), "jpg")
	if changed, err := h.store.NoteState("u1", ref(a, b)); changed || err != nil {
		t.Fatalf("both referenced: %v %v", changed, err)
	}
	if _, err := os.Stat(filepath.Join(h.dir, "u1", ".gc.json")); !os.IsNotExist(err) {
		t.Fatal(".gc.json was written for a state that references everything")
	}

	if changed, err := h.store.NoteState("u1", ref(a)); !changed || err != nil {
		t.Fatalf("got %v %v", changed, err)
	}
	assertMarks(t, h.marks("u1"), map[string]float64{b: h.clock})

	h.clock += day
	if changed, err := h.store.NoteState("u1", ref(a)); changed || err != nil {
		t.Fatalf("an existing mark keeps its time: %v %v", changed, err)
	}
	assertMarks(t, h.marks("u1"), map[string]float64{b: h.clock - day})

	if changed, err := h.store.NoteState("u1", ref(a, b)); !changed || err != nil {
		t.Fatalf("got %v %v", changed, err)
	}
	assertMarks(t, h.marks("u1"), map[string]float64{})
}

func TestNoteStateNothingForAProfileThatNeverUploaded(t *testing.T) {
	h := setupGC(t, nil)
	if changed, err := h.store.NoteState("u1", ref(strings.Repeat("a", 64))); changed || err != nil {
		t.Fatalf("got %v %v", changed, err)
	}
	if _, err := os.Stat(h.dir); !os.IsNotExist(err) {
		t.Fatal("no uploads folder may be created by a state push")
	}
}

func TestSweepKeepsReferencedFilesUntilTheGrace(t *testing.T) {
	h := setupGC(t, nil)
	keep := h.place("u1", sampleJPEG(1000), "jpg")
	h.place("u1", sampleJPEG(3000), "jpg") // the one nobody references
	h.states["u1"] = ref(keep)
	assertBody(t, h.store.Usage("u1"), core.Obj{"bytes": float64(4000), "count": float64(2), "quotaBytes": float64(200 * mb)})
	_, _ = h.store.NoteState("u1", ref(keep))

	h.clock += 14*day - 1
	if got, want := h.store.Sweep("u1", nil), (SweepResult{}); got != want {
		t.Fatalf("a day short of the grace: %+v", got)
	}
	if len(h.files("u1")) != 2 {
		t.Fatal("a day short of the grace: still there")
	}

	h.clock += 1
	if got, want := h.store.Sweep("u1", nil), (SweepResult{Removed: 1, FreedBytes: 3000}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	if got := h.files("u1"); len(got) != 1 || got[0] != keep+".jpg" {
		t.Fatalf("files %v", got)
	}
	assertBody(t, h.store.Usage("u1"), core.Obj{"bytes": float64(1000), "count": float64(1), "quotaBytes": float64(200 * mb)})
	assertMarks(t, h.marks("u1"), map[string]float64{})
}

func TestSweepStartsTheGraceAtTheFirstSweepThatSeesIt(t *testing.T) {
	h := setupGC(t, nil)
	x := h.place("u1", sampleJPEG(1000), "jpg")
	h.states["u1"] = ref()
	if got := h.store.Sweep("u1", nil); got.Removed != 0 {
		t.Fatalf("removed %d", got.Removed)
	}
	assertMarks(t, h.marks("u1"), map[string]float64{x: h.clock})
	h.clock += 14 * day
	if got := h.store.Sweep("u1", nil); got.Removed != 1 {
		t.Fatalf("removed %d", got.Removed)
	}
}

func TestExplicitSweepRemovesAtOnce(t *testing.T) {
	h := setupGC(t, nil)
	keep := h.place("u1", sampleJPEG(1000), "jpg")
	a := h.place("u1", samplePNG(1000), "png")
	b := h.place("u1", sampleGIF(1000, "89a"), "gif")
	h.states["u1"] = ref(keep)
	zero := 0.0
	if got := h.store.Sweep("u1", &zero); got.Removed != 2 {
		t.Fatalf("removed %d", got.Removed)
	}
	if got := h.files("u1"); len(got) != 1 || got[0] != keep+".jpg" {
		t.Fatalf("files %v", got)
	}
	if h.store.Has("u1", a) || h.store.Has("u1", b) {
		t.Fatal("a swept file is still known")
	}
}

func TestAProfileWhoseStateCannotBeReadIsNeverSwept(t *testing.T) {
	h := setupGC(t, nil)
	// (A state that is not an object cannot come out of core.ReadState, which answers nil for it;
	// the reference walk itself is covered by the shared fixture.)
	h.states["bad"] = nil
	h.throws["boom"] = true
	for _, uid := range []string{"gone", "bad", "boom"} {
		h.place(uid, sampleJPEG(1000), "jpg")
		h.clock += 30 * day
		zero := 0.0
		if got, want := h.store.Sweep(uid, &zero), (SweepResult{Skipped: true}); got != want {
			t.Fatalf("%s: got %+v, want %+v", uid, got, want)
		}
		if len(h.files(uid)) != 1 {
			t.Fatalf("%s: swept", uid)
		}
	}
}

func TestUnreadableGcFileIsNoMarks(t *testing.T) {
	h := setupGC(t, nil)
	x := h.place("u1", sampleJPEG(1000), "jpg")
	h.states["u1"] = ref()
	h.store.Sweep("u1", nil) // marked now
	h.clock += 20 * day
	if err := os.WriteFile(filepath.Join(h.dir, "u1", ".gc.json"), []byte(`{"torn`), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := h.store.Sweep("u1", nil); got.Removed != 0 {
		t.Fatal("a mark that cannot be read is not a mark")
	}
	assertMarks(t, h.marks("u1"), map[string]float64{x: h.clock})
	h.clock += 14 * day
	if got := h.store.Sweep("u1", nil); got.Removed != 1 {
		t.Fatalf("removed %d", got.Removed)
	}
}

func TestGcFileAsADirectory(t *testing.T) {
	h := setupGC(t, nil)
	h.place("u1", sampleJPEG(1000), "jpg")
	h.states["u1"] = ref()
	if err := os.Mkdir(filepath.Join(h.dir, "u1", ".gc.json"), 0o700); err != nil {
		t.Fatal(err)
	}
	h.clock += 60 * day
	if got := h.store.Sweep("u1", nil); got.Removed != 0 {
		t.Fatalf("removed %d", got.Removed)
	}
	if len(h.files("u1")) != 1 {
		t.Fatal("swept")
	}
	if _, err := h.store.NoteState("u1", core.Obj{"customEx": core.Arr{}}); err == nil {
		t.Fatal("noteState must report the write it could not do")
	}
	if _, err := os.Stat(filepath.Join(h.dir, "u1", ".gc.json.tmp")); !os.IsNotExist(err) {
		t.Fatal("the failed write left a temp file")
	}
}

func TestSweepAllLeavesUnknownFoldersAlone(t *testing.T) {
	h := setupGC(t, nil)
	h.place("u1", sampleJPEG(1000), "jpg")
	h.place("u2", sampleJPEG(1000), "jpg")
	h.states["u1"], h.states["u2"] = ref(), ref()
	h.clock += 60 * day
	zero := 0.0
	for i := 0; i < 3; i++ {
		r := h.store.SweepAll(nil, &zero)
		if r.Removed != 0 || r.Orphans != 2 {
			t.Fatalf("got %+v", r)
		}
	}
	if len(h.files("u1"))+len(h.files("u2")) != 2 {
		t.Fatal("a folder that belongs to nobody was swept")
	}
	if len(h.warnings) != 2 {
		t.Fatalf("one line per folder per process, not one per hour: %v", h.warnings)
	}
	if !strings.Contains(h.warnings[0], "belongs to no profile") {
		t.Fatalf("warning %q", h.warnings[0])
	}
}

func TestSweepAllSweepsOnlyWhatItIsGiven(t *testing.T) {
	h := setupGC(t, nil)
	h.place("u1", sampleJPEG(1000), "jpg")
	h.place("u2", sampleJPEG(1000), "jpg")
	h.states["u1"] = ref() // readable, references nothing; u2 has no state at all
	zero := 0.0
	r := h.store.SweepAll([]string{"u1", "u2"}, &zero)
	if r.Removed != 1 || r.Swept != 1 || r.Skipped != 1 {
		t.Fatalf("got %+v", r)
	}
	if len(h.files("u1")) != 0 || len(h.files("u2")) != 1 {
		t.Fatalf("files %v %v", h.files("u1"), h.files("u2"))
	}
}

func TestTempFileAges(t *testing.T) {
	h := setupGC(t, nil)
	h.place("u1", sampleJPEG(1000), "jpg")
	tmp := filepath.Join(h.dir, "u1", ".tmp")
	if err := os.MkdirAll(tmp, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"old", "new"} {
		if err := os.WriteFile(filepath.Join(tmp, name), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	old := time.UnixMilli(int64(h.clock - 2*hour))
	fresh := time.UnixMilli(int64(h.clock - 10*60*1000))
	if err := os.Chtimes(filepath.Join(tmp, "old"), old, old); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(filepath.Join(tmp, "new"), fresh, fresh); err != nil {
		t.Fatal(err)
	}
	if r := h.store.SweepAll(nil, nil); r.Tmp != 1 {
		t.Fatalf("got %+v", r)
	}
	if got, _ := os.ReadDir(tmp); len(got) != 1 || got[0].Name() != "new" {
		t.Fatalf("left %v", got)
	}
	if n := h.store.CleanTmp(); n != 1 {
		t.Fatalf("boot removed %d", n)
	}
	if got, _ := os.ReadDir(tmp); len(got) != 0 {
		t.Fatalf("left %v", got)
	}
}

func TestDotfilesAndUnknownNamesAreNeverBlobs(t *testing.T) {
	h := setupGC(t, nil)
	x := h.place("u1", sampleJPEG(1000), "jpg")
	d := filepath.Join(h.dir, "u1")
	for name, body := range map[string]string{
		".gc.json":                             "{}",
		x + ".svg":                             "<svg/>",
		"notes.txt":                            "hello",
		"." + strings.Repeat("e", 64) + ".jpg": "x",
	} {
		if err := os.WriteFile(filepath.Join(d, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	assertBody(t, h.store.Usage("u1"), core.Obj{"bytes": float64(1000), "count": float64(1), "quotaBytes": float64(200 * mb)})
	h.states["u1"] = ref()
	zero := 0.0
	h.store.Sweep("u1", &zero)
	want := []string{".gc.json", "." + strings.Repeat("e", 64) + ".jpg", x + ".svg", "notes.txt"}
	sort.Strings(want)
	got := h.files("u1")
	got = append(got, ".gc.json", "."+strings.Repeat("e", 64)+".jpg") // dotfiles left alone too
	sort.Strings(got)
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("left %v, want %v", got, want)
	}
}

func TestRemoveUserDeletesTheWholeFolder(t *testing.T) {
	h := setupGC(t, nil)
	h.place("u1", sampleJPEG(1000), "jpg")
	h.place("u2", sampleJPEG(1000), "jpg")
	h.store.RemoveUser("u1")
	if _, err := os.Stat(filepath.Join(h.dir, "u1")); !os.IsNotExist(err) {
		t.Fatal("u1 kept its folder")
	}
	if _, err := os.Stat(filepath.Join(h.dir, "u2")); err != nil {
		t.Fatal("u2 lost its folder")
	}
	if got := core.Num(h.store.Usage("u1"), "count"); got != 0 {
		t.Fatalf("count %v", got)
	}
	// '../..' would otherwise name uploads/ itself — everybody's files.
	assertPanics(t, func() { h.store.RemoveUser("../..") }, "removeUser('../..')")
	assertPanics(t, func() { h.store.RemoveUser("") }, "removeUser('')")
	if _, err := os.Stat(filepath.Join(h.dir, "u2")); err != nil {
		t.Fatal("u2 lost its folder")
	}
}

func TestUnderQuotaPressureTheGraceIsOneHour(t *testing.T) {
	// 2500 bytes of quota; 1000 already stored and unreferenced; a 2000-byte upload needs room.
	h := setupGC(t, func(l *Limits) {
		l.QuotaMB = 2500.0 / mb
		l.MinFreeMB = 0
	})
	old := h.place("u1", sampleJPEG(1000), "jpg")
	h.states["u1"] = ref()
	_, _ = h.store.NoteState("u1", ref()) // marked now
	next := sampleJPEG(2000)

	h.clock += 30 * 60 * 1000 // half an hour: still protected
	_, err := h.store.Receive("u1", shaOf(next), fakeReq(next, "image/jpeg"))
	ae := assertAPIError(t, err, 413, "media-quota")
	if core.Num(ae.Body, "quotaMB") <= 0 {
		t.Fatalf("quotaMB %v", ae.Body["quotaMB"])
	}
	if !h.store.Has("u1", old) {
		t.Fatal("the protected file went")
	}

	h.clock += 31 * 60 * 1000 // past the hour: it makes room
	res, err := h.store.Receive("u1", shaOf(next), fakeReq(next, "image/jpeg"))
	if err != nil || res.Status != 201 {
		t.Fatalf("got %v %v", res.Status, err)
	}
	if h.store.Has("u1", old) {
		t.Fatal("the stale file stayed")
	}
	if got := core.Num(h.store.Usage("u1"), "bytes"); got != 2000 {
		t.Fatalf("bytes %v", got)
	}
}

func TestANewUploadNobodyReferencesIsMarked(t *testing.T) {
	h := setupGC(t, func(l *Limits) { l.MinFreeMB = 0 })
	a, b := sampleJPEG(1000), sampleJPEG(1000)
	h.states["u1"] = ref(shaOf(b))
	if _, err := h.store.Receive("u1", shaOf(a), fakeReq(a, "image/jpeg")); err != nil {
		t.Fatal(err)
	}
	if _, err := h.store.Receive("u1", shaOf(b), fakeReq(b, "image/jpeg")); err != nil {
		t.Fatal(err)
	}
	assertMarks(t, h.marks("u1"), map[string]float64{shaOf(a): h.clock})
}

func TestAFileOnlyAWorkoutReferencesIsNeverSwept(t *testing.T) {
	h := setupGC(t, nil)
	photo := h.place("u1", sampleJPEG(1000), "jpg")
	gone := h.place("u1", sampleJPEG(3000), "jpg")
	h.states["u1"] = wref(photo)
	if changed, err := h.store.NoteState("u1", wref(photo)); !changed || err != nil {
		t.Fatalf("the other file gets its mark: %v %v", changed, err)
	}
	if got := h.marks("u1"); len(got) != 1 || got[gone] != h.clock {
		t.Fatalf("marks %v", got)
	}
	h.clock += 365 * day
	if got, want := h.store.Sweep("u1", nil), (SweepResult{Removed: 1, FreedBytes: 3000}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	zero := 0.0
	if got := h.store.Sweep("u1", &zero); got != (SweepResult{}) {
		t.Fatalf("got %+v", got)
	}
	if got := h.files("u1"); len(got) != 1 || got[0] != photo+".jpg" {
		t.Fatalf("files %v", got)
	}
}

func TestAPhotoTakenOffAWorkoutIsSweptAfterTheGrace(t *testing.T) {
	h := setupGC(t, nil)
	a := h.place("u1", sampleJPEG(1000), "jpg")
	b := h.place("u1", sampleJPEG(2000), "jpg")
	h.states["u1"] = wref(a, b)
	if changed, err := h.store.NoteState("u1", wref(a, b)); changed || err != nil {
		t.Fatalf("got %v %v", changed, err)
	}
	// The owner removes b from the workout; the push lands.
	h.states["u1"] = wref(a)
	if changed, err := h.store.NoteState("u1", wref(a)); !changed || err != nil {
		t.Fatalf("got %v %v", changed, err)
	}
	assertMarks(t, h.marks("u1"), map[string]float64{b: h.clock})
	h.clock += 14*day - 1
	if got := h.store.Sweep("u1", nil); got.Removed != 0 {
		t.Fatal("inside the grace another device may still show it")
	}
	h.clock += 1
	if got, want := h.store.Sweep("u1", nil), (SweepResult{Removed: 1, FreedBytes: 2000}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	if got := h.files("u1"); len(got) != 1 || got[0] != a+".jpg" {
		t.Fatalf("files %v", got)
	}
}
