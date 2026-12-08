// Ported from api/test/library-unit.test.js: the "store: ids, catalogue hashes blocked, blocklist
// kept, files and GC" and "the real catalogue list blocks every built-in media file" cases, plus
// the account-removal half of server.js (library.removeUser).
package library

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"app/core"
)

// hashOf is the JS test's h(n): the sha256 of String(n), as hex.
func hashOf(n any) string {
	sum := sha256.Sum256([]byte(fmt.Sprint(n)))
	return hex.EncodeToString(sum[:])
}

func TestStoreIDsCatalogueHashesBlockedBlocklistKeptFilesAndGC(t *testing.T) {
	for i := 0; i < 20; i++ {
		if id := NewItemId(); !ItemIDRe.MatchString(id) {
			t.Fatalf("id %q does not match ITEM_ID_RE", id)
		}
	}

	dir := t.TempDir()
	now := 1e12
	s, err := NewStore(Options{
		Dir:       dir,
		Catalogue: map[string]bool{hashOf("cat"): true},
		Now:       func() float64 { return now },
	})
	if err != nil {
		t.Fatal(err)
	}
	if !s.Blocked(hashOf("cat")) {
		t.Fatal("a catalogue hash is not blocked")
	}
	if !s.FromCatalogue(hashOf("cat")) {
		t.Fatal("fromCatalogue said no to a catalogue hash")
	}
	if s.Blocked(hashOf("mine")) {
		t.Fatal("an unknown hash is blocked")
	}
	if n := s.BlockHashes([]string{hashOf("mine")}, "removed"); n != 1 {
		t.Fatalf("blockHashes: got %d, want 1", n)
	}
	reopened, err := NewStore(Options{Dir: dir, Catalogue: map[string]bool{}})
	if err != nil {
		t.Fatal(err)
	}
	if !reopened.Blocked(hashOf("mine")) {
		t.Fatal("the blocklist is not on disk")
	}
	// A reason is cut at 40 characters, the way the JS slices it.
	if n := reopened.BlockHashes([]string{hashOf("mine")}, "gone"); n != 0 {
		t.Fatalf("a hash already on the blocklist was counted again: %d", n)
	}

	src := filepath.Join(dir, "src.wav")
	if err := os.WriteFile(src, wavBytes(10), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := s.Put(hashOf("a"), src, "wav"); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.File(hashOf("a")); !ok {
		t.Fatal("the file was not copied in")
	}
	s.Add(core.Obj{"id": "s_a", "owner": "u1", "status": "withdrawn", "media": core.Arr{hashOf("a")}, "updatedAt": now})
	if n := s.Sweep(14); n != 0 {
		t.Fatalf("a withdrawal within the grace was swept: %d", n)
	}
	now += 15 * 86400000
	if n := s.Sweep(14); n != 1 {
		t.Fatalf("the sweep removed %d files, want 1", n)
	}
	if _, ok := s.File(hashOf("a")); ok {
		t.Fatal("the file is still there after the sweep")
	}
}

func TestStoreItemsAndBlocklistSurviveADamagedFile(t *testing.T) {
	dir := t.TempDir()
	s, err := NewStore(Options{Dir: dir, Catalogue: map[string]bool{}})
	if err != nil {
		t.Fatal(err)
	}
	s.Add(core.Obj{"id": "s_keep", "owner": "u1", "status": "live"})

	// items.json damaged, the .bak copy good: the library comes back from the .bak.
	if err := os.WriteFile(filepath.Join(dir, "items.json"), []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	again, err := NewStore(Options{Dir: dir, Catalogue: map[string]bool{}})
	if err != nil {
		t.Fatal(err)
	}
	if again.Get("s_keep") == nil {
		t.Fatal("the .bak copy was not used")
	}
	if _, err := os.Stat(filepath.Join(dir, "items.json.bak")); err != nil {
		t.Fatal(err)
	}
	asides, err := filepath.Glob(filepath.Join(dir, "items.json.unreadable-*"))
	if err != nil || len(asides) != 1 {
		t.Fatalf("the damaged file was not kept aside: %v %v", asides, err)
	}
}

func TestRemoveUserWithdrawsTheirItemsAndTakesTheirFiles(t *testing.T) {
	dir := t.TempDir()
	now := 1e12
	s, err := NewStore(Options{Dir: dir, Catalogue: map[string]bool{}, Now: func() float64 { return now }})
	if err != nil {
		t.Fatal(err)
	}
	src := filepath.Join(dir, "src.wav")
	if err := os.WriteFile(src, wavBytes(10), 0o600); err != nil {
		t.Fatal(err)
	}
	mine, shared := hashOf("mine"), hashOf("shared")
	for _, h := range []string{mine, shared} {
		if err := s.Put(h, src, "wav"); err != nil {
			t.Fatal(err)
		}
	}
	s.Add(core.Obj{
		"id": "s_one", "owner": "u1", "type": "sound", "status": "live",
		"title": "Gong", "desc": "a gong", "src": "/api/shared/media/x.wav",
		"payload": core.Obj{"name": "Gong"}, "media": core.Arr{mine, shared},
		"importers": core.Arr{"u1", "u2"}, "copies": core.Obj{"u1": core.Obj{"at": 1.0}, "u2": core.Obj{"at": 2.0}},
		"reports": core.Arr{core.Obj{"by": "u1", "reason": "spam", "at": 1.0}, core.Obj{"by": "u2", "reason": "spam", "at": 2.0}},
	})
	// Someone else shared the same bytes: their file stays.
	s.Add(core.Obj{"id": "s_two", "owner": "u2", "status": "live", "media": core.Arr{shared}})

	s.RemoveUser("u1")

	gone := s.Get("s_one")
	if got := core.Str(gone, "status"); got != "withdrawn" {
		t.Fatalf("status: got %q, want withdrawn", got)
	}
	if !core.Bool(gone, "ownerGone") {
		t.Fatal("ownerGone is not set")
	}
	// removeUser uses Date.now(), as the JS does, not the store's injected clock.
	if got := core.Num(gone, "updatedAt"); got < now {
		t.Fatalf("updatedAt: got %v, want at least %v", got, now)
	}
	if p := core.Sub(gone, "payload"); p == nil || len(p) != 0 {
		t.Fatalf("payload: got %v, want {}", gone["payload"])
	}
	if core.Str(gone, "title") != "" || core.Str(gone, "desc") != "" {
		t.Fatal("the words stayed")
	}
	if v, ok := gone["src"]; !ok || v != nil {
		t.Fatalf("src: got %v, want null", v)
	}
	if got := core.List(gone, "importers"); len(got) != 1 || got[0] != "u2" {
		t.Fatalf("importers: got %v", got)
	}
	if copies := core.Sub(gone, "copies"); copies == nil {
		t.Fatalf("copies: got %v", gone["copies"])
	} else if _, ok := copies["u1"]; ok {
		t.Fatal("their copy was left in the list")
	}
	reports := core.Records(gone["reports"])
	if reports[0]["by"] != nil || reports[1]["by"] != "u2" {
		t.Fatalf("reports: got %v", reports)
	}
	if _, ok := s.File(mine); ok {
		t.Fatal("a file only they shared is still there")
	}
	if _, ok := s.File(shared); !ok {
		t.Fatal("a file someone else shares too was dropped")
	}
	// The hashes stay, so an admin can still remove a reported item.
	if len(core.List(gone, "media")) != 2 {
		t.Fatalf("media: got %v", gone["media"])
	}
}

func TestTheRealCatalogueListBlocksEveryBuiltInMediaFile(t *testing.T) {
	set := LoadCatalogueHashes(CatalogueHashesFile)
	if len(set) <= 10000 {
		t.Fatalf("only %d catalogue hashes: refresh api-go/library/catalogue-hashes.json from api/library/", len(set))
	}
	// The embedded copy must be the one the JS has, or the licence rule drifts.
	if api := LoadCatalogueHashes(filepath.Join("..", "..", "api", "library", "catalogue-hashes.json")); len(api) > 0 {
		if len(api) != len(set) {
			t.Fatalf("the embedded catalogue list has %d hashes, api/library has %d", len(set), len(api))
		}
		for h := range api {
			if !set[h] {
				t.Fatalf("hash %s is in api/library's list but not in the embedded copy", h)
			}
		}
	}

	// A handful of files, read as bytes for the checksum only.
	media := filepath.Join("..", "..", "catalogue", "media")
	for _, sub := range []string{"still", "clip"} {
		names, err := os.ReadDir(filepath.Join(media, sub))
		if err != nil {
			continue // an image without the catalogue
		}
		if len(names) > 3 {
			names = names[:3]
		}
		for _, n := range names {
			path := filepath.Join(media, sub, n.Name())
			b, err := os.ReadFile(path)
			if err != nil {
				t.Fatalf("%s: %v", path, err)
			}
			sum := sha256.Sum256(b)
			if !set[hex.EncodeToString(sum[:])] {
				t.Fatalf("%s is not on the catalogue blocklist", path)
			}
		}
	}
}
