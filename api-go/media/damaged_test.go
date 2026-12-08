/*
A stored upload that is not whole — an empty or truncated file left by a host reset right after

	the upload, or by a damaged restore — used to be vouched for forever: /api/media/missing said
	"not missing", GET served 0 bytes, and a re-upload of the good bytes answered "existed" and kept
	the damage. Once the original phone was gone, so was the photo. (QA 2026-10-06.)
*/
package media

import (
	"os"
	"path/filepath"
	"testing"

	"app/core"
)

func TestDamagedStoredFile(t *testing.T) {
	for _, damage := range []string{"empty", "truncated"} {
		t.Run(damage, func(t *testing.T) {
			dir := filepath.Join(t.TempDir(), "uploads")
			l := MediaLimits(emptyEnv)
			l.MinFreeMB = 0
			make := func() *Store { return NewStore(Options{Dir: dir, Limits: &l, Log: quietLogger{}}) }

			bytes := samplePNG(4000)
			hash := shaOf(bytes)
			store := make()
			res, err := store.Receive("u1", hash, fakeReq(bytes, "image/png"))
			if err != nil || res.Status != 201 {
				t.Fatalf("first upload: %v %v", res.Status, err)
			}
			file := filepath.Join(dir, "u1", hash+".png")
			n := int64(1000)
			if damage == "empty" {
				n = 0
			}
			if err := os.Truncate(file, n); err != nil {
				t.Fatal(err)
			}
			store = make() // the server starts again after the reset
			// an empty file is missing; a truncated one is only found out when its bytes come again
			if damage == "empty" {
				if got := store.Missing("u1", []string{hash}); len(got["missing"].(core.Arr)) != 1 {
					t.Fatalf("missing %v", got["missing"])
				}
				if store.File("u1", hash) != nil {
					t.Fatal("an empty file was served")
				}
			}
			res, err = store.Receive("u1", hash, fakeReq(bytes, "image/png"))
			if err != nil || res.Status != 201 {
				t.Fatalf("the good bytes again: %v %v", res.Status, err)
			}
			if st, err := os.Stat(file); err != nil || st.Size() != 4000 {
				t.Fatalf("stored %v %v", st, err)
			}
			if got := store.Missing("u1", []string{hash}); len(got["missing"].(core.Arr)) != 0 {
				t.Fatalf("still missing: %v", got["missing"])
			}
			if got := core.Num(store.Usage("u1"), "bytes"); got != 4000 {
				t.Fatalf("bytes %v", got)
			}
			if got := core.Num(store.Usage("u1"), "count"); got != 1 {
				t.Fatalf("count %v", got)
			}
		})
	}
}

func TestAWholeStoredFileIsStillTakenAsItIs(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "uploads")
	l := MediaLimits(emptyEnv)
	l.MinFreeMB = 0
	store := NewStore(Options{Dir: dir, Limits: &l, Log: quietLogger{}})
	bytes := samplePNG(4000)
	hash := shaOf(bytes)
	if res, err := store.Receive("u1", hash, fakeReq(bytes, "image/png")); err != nil || res.Status != 201 {
		t.Fatalf("first: %v %v", res.Status, err)
	}
	again, err := store.Receive("u1", hash, fakeReq(bytes, "image/png"))
	if err != nil || again.Status != 200 || again.Body["existed"] != true {
		t.Fatalf("again: %v %v", again.Status, again.Body)
	}
}
