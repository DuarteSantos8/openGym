// The shared library on disk (docs/dev/SHARED-LIBRARY-API.md, "Storage"):
//
//	DATA_DIR/shared/items.json      every item, written durably, a .bak copy of each save
//	DATA_DIR/shared/media/          the files of shared items, <sha256>.<ext>, apart from uploads/
//	DATA_DIR/shared/blocklist.json  hashes that are never shared, served or copied again
//
// Plus the hashes of every built-in catalogue file (catalogue-hashes.json, made by
// scripts/catalogue/media-hashes.mjs from the bytes alone), which join the blocklist in memory:
// the licensed exercise media can never be shared, not even as a 1:1 copy someone uploaded.
// The JS reads that file from its own directory; the Go package embeds the same file at build
// time (a copy lives beside this one) so the binary needs nothing beside it.
//
// A file the size of a few thousand items is read once and kept in memory; every write goes
// through durable.js, so a host reset never leaves half a library.
package library

import (
	"crypto/rand"
	_ "embed"
	"errors"
	"io"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"time"

	"app/core"
	"app/media"
)

const (
	dayMs = 86400000
	b32   = "abcdefghijklmnopqrstuvwxyz234567"
)

// ItemIDRe is ITEM_ID_RE: what a shared item's id looks like.
var ItemIDRe = regexp.MustCompile(`^s_[a-z2-7]{16}$`)

var fileRe = regexp.MustCompile(`^([0-9a-f]{64})\.(jpg|png|webp|gif|mp4|mov|webm|wav)$`)

// NewItemId is newItemId: 's_' and 16 random base32 characters.
func NewItemId() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err) // crypto.randomBytes throws the same way
	}
	out := make([]byte, 0, 18)
	out = append(out, 's', '_')
	for _, x := range b {
		out = append(out, b32[x&31])
	}
	return string(out)
}

//go:embed catalogue-hashes.json
var catalogueHashesJSON []byte

// CatalogueHashesFile is CATALOGUE_HASHES_FILE in the JS (a path beside the module). Here an
// empty file means the copy embedded in this package; a test may pass the repo's own file.
const CatalogueHashesFile = ""

// LoadCatalogueHashes is loadCatalogueHashes(file): the catalogue's media hashes as a set; an
// image without the file (an old build) has none.
func LoadCatalogueHashes(file string) map[string]bool {
	out := map[string]bool{}
	raw := catalogueHashesJSON
	if file != "" {
		b, err := os.ReadFile(file)
		if err != nil {
			return out
		}
		raw = b
	}
	var parsed any
	if err := core.Unmarshal(raw, &parsed); err != nil {
		return out
	}
	doc, ok := parsed.(map[string]any)
	if !ok {
		return out
	}
	for _, h := range core.List(doc, "hashes") {
		if s, ok := h.(string); ok && media.HashRe.MatchString(s) {
			out[s] = true
		}
	}
	return out
}

// File is what Store.File answers: { path, ext, size } of a shared file.
type File struct {
	Path string
	Ext  string
	Size int64
}

// Options are createLibraryStore's arguments. A nil Catalogue loads the embedded list, and an
// empty one means no catalogue at all (the JS passes new Set() for that); a nil Now is Date.now.
type Options struct {
	Dir       string
	Now       func() float64
	Catalogue map[string]bool
	Logf      func(string, ...any)
}

// Store is createLibraryStore's object.
type Store struct {
	dir       string
	mediaDir  string
	itemsFile string
	blockFile string
	now       func() float64
	logf      func(string, ...any)
	catalogue map[string]bool

	doc   core.Obj // { v: 1, items: [...] }
	items core.Arr
	block core.Obj // { v: 1, hashes: { hash: { at, why } } }

	byID  map[string]core.Obj
	files map[string]fileSize // hash -> { ext, size }
}

type fileSize struct {
	ext  string
	size int64
}

// NewStore is createLibraryStore. A file that exists and cannot be read fails the start, the way
// the JS throws from module load; a damaged one is kept aside and its .bak used.
func NewStore(o Options) (*Store, error) {
	s := &Store{
		dir:       o.Dir,
		mediaDir:  filepath.Join(o.Dir, "media"),
		itemsFile: filepath.Join(o.Dir, "items.json"),
		blockFile: filepath.Join(o.Dir, "blocklist.json"),
		now:       o.Now,
		logf:      o.Logf,
		catalogue: o.Catalogue,
	}
	if s.now == nil {
		s.now = core.NowMs
	}
	if s.logf == nil {
		s.logf = log.Printf
	}
	if s.catalogue == nil {
		s.catalogue = LoadCatalogueHashes(CatalogueHashesFile)
	}

	emptyDoc := func() core.Obj { return core.Obj{"v": float64(1), "items": core.Arr{}} }
	doc, err := s.readJSON(s.itemsFile, emptyDoc)
	if err != nil {
		return nil, err
	}
	if _, ok := doc["items"].([]any); !ok {
		doc = emptyDoc()
	}
	s.doc = doc
	s.items = doc["items"].([]any)

	emptyBlock := func() core.Obj { return core.Obj{"v": float64(1), "hashes": core.Obj{}} }
	block, err := s.readJSON(s.blockFile, emptyBlock)
	if err != nil {
		return nil, err
	}
	if _, ok := block["hashes"].(map[string]any); !ok {
		block = emptyBlock()
	}
	s.block = block

	s.byID = map[string]core.Obj{}
	for _, iv := range s.items {
		if it, ok := iv.(core.Obj); ok {
			s.byID[core.Str(it, "id")] = it
		}
	}

	// The shared folder's files, from one readdir, kept current by every write.
	s.files = map[string]fileSize{}
	if entries, err := os.ReadDir(s.mediaDir); err == nil {
		for _, d := range entries {
			m := fileRe.FindStringSubmatch(d.Name())
			if m == nil || d.IsDir() {
				continue
			}
			if st, err := os.Stat(filepath.Join(s.mediaDir, d.Name())); err == nil && st.Size() > 0 {
				s.files[m[1]] = fileSize{ext: m[2], size: st.Size()}
			}
		}
	}
	return s, nil
}

// readJSON is readJson: the file, or empty(); a damaged file is kept aside and its last good
// copy used, the same rule as db.json.
func (s *Store) readJSON(file string, empty func() core.Obj) (core.Obj, error) {
	raw, err := os.ReadFile(file)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return empty(), nil
		}
		return nil, err
	}
	var parsed any
	perr := core.Unmarshal(raw, &parsed)
	if perr == nil {
		if obj, ok := parsed.(map[string]any); ok {
			return obj, nil
		}
		return empty(), nil
	}
	_ = copyFile(file, file+".unreadable-"+core.JSNumber(s.now())) // best effort
	s.logf("%s cannot be read (%v); trying the .bak copy", filepath.Base(file), perr)
	if b, berr := os.ReadFile(file + ".bak"); berr == nil {
		var bak any
		if core.Unmarshal(b, &bak) == nil {
			if obj, ok := bak.(map[string]any); ok {
				return obj, nil
			}
		}
	}
	return empty(), nil
}

func (s *Store) pathOf(hash, ext string) string { return filepath.Join(s.mediaDir, hash+"."+ext) }

// ensure is ensure(): 0700, and a chmod that a host filesystem may refuse.
func (s *Store) ensure(p string) {
	_ = os.MkdirAll(p, 0o700)
	_ = os.Chmod(p, 0o700)
}

func (s *Store) save() {
	s.ensure(s.dir)
	text, err := core.Marshal(s.doc)
	if err != nil {
		s.logf("items.json cannot be written: %v", err)
		return
	}
	if err := core.AtomicWrite(s.itemsFile, text, 0o600); err != nil {
		s.logf("items.json cannot be written: %v", err)
	}
	if err := core.AtomicWrite(s.itemsFile+".bak", text, 0o600); err != nil {
		s.logf("items.json.bak could not be written: %v", err)
	}
}

func (s *Store) saveBlock() {
	s.ensure(s.dir)
	text, err := core.Marshal(s.block)
	if err != nil {
		s.logf("blocklist.json cannot be written: %v", err)
		return
	}
	if err := core.AtomicWrite(s.blockFile, text, 0o600); err != nil {
		s.logf("blocklist.json cannot be written: %v", err)
	}
}

// Dir and MediaDir are the two folders the JS store exposes.
func (s *Store) Dir() string      { return s.dir }
func (s *Store) MediaDir() string { return s.mediaDir }

// All is all(): every item, in the order it was added.
func (s *Store) All() core.Arr { return s.items }

// Get is get(id): the item, or nil, which the routes write as a 404.
func (s *Store) Get(id string) core.Obj {
	if it, ok := s.byID[id]; ok {
		return it
	}
	return nil
}

// Add is add(item): appends and saves.
func (s *Store) Add(item core.Obj) core.Obj {
	s.items = append(s.items, item)
	s.doc["items"] = s.items
	s.byID[core.Str(item, "id")] = item
	s.save()
	return item
}

// Update is update(id, fn): applies fn and saves, or nil when there is no such item.
func (s *Store) Update(id string, fn func(core.Obj)) core.Obj {
	it, ok := s.byID[id]
	if !ok {
		return nil
	}
	fn(it)
	s.save()
	return it
}

// Batch is batch(fn): many changes, one write.
func (s *Store) Batch(fn func(core.Arr)) {
	fn(s.items)
	s.save()
}

// Blocked is blocked(hash): a catalogue file, or one the blocklist holds.
func (s *Store) Blocked(hash string) bool {
	return s.catalogue[hash] || s.blockHash(hash) != nil
}

// FromCatalogue is fromCatalogue(hash).
func (s *Store) FromCatalogue(hash string) bool { return s.catalogue[hash] }

// CatalogueCount is catalogueCount().
func (s *Store) CatalogueCount() int { return len(s.catalogue) }

func (s *Store) blockHash(hash string) any {
	if hashes, ok := s.block["hashes"].(map[string]any); ok {
		return hashes[hash]
	}
	return nil
}

// BlockHashes is blockHashes(hashes, why): those never shared again, answering how many were new.
func (s *Store) BlockHashes(hashes []string, why string) int {
	live, _ := s.block["hashes"].(map[string]any)
	n := 0
	for _, h := range hashes {
		if !media.HashRe.MatchString(h) {
			continue
		}
		if _, ok := live[h]; ok {
			continue
		}
		live[h] = core.Obj{"at": s.now(), "why": jsSlice(why, 40)}
		n++
	}
	if n > 0 {
		s.saveBlock()
	}
	return n
}

// File is file(hash): the shared file, or false when it is gone or empty.
func (s *Store) File(hash string) (File, bool) {
	f, ok := s.files[hash]
	if !ok {
		return File{}, false
	}
	p := s.pathOf(hash, f.ext)
	st, err := os.Stat(p)
	if err != nil {
		delete(s.files, hash)
		return File{}, false
	}
	if st.Size() <= 0 {
		return File{}, false
	}
	return File{Path: p, Ext: f.ext, Size: st.Size()}, true
}

// Put is put(hash, src, ext): copies a file from someone's uploads into the shared folder, a hard
// link when the two are on one filesystem (no extra bytes), a copy otherwise. Idempotent per hash.
func (s *Store) Put(hash, src, ext string) error {
	if _, ok := s.files[hash]; ok {
		if _, ok := s.File(hash); ok {
			return nil
		}
	}
	s.ensure(s.mediaDir)
	dst := s.pathOf(hash, ext)
	tmp := dst + ".tmp-" + strconv.Itoa(os.Getpid())
	_ = os.Remove(tmp)
	if err := os.Link(src, tmp); err != nil {
		if err := copyFile(src, tmp); err != nil {
			return err
		}
	}
	if err := os.Rename(tmp, dst); err != nil {
		return err
	}
	st, err := os.Stat(dst)
	if err != nil {
		return err
	}
	s.files[hash] = fileSize{ext: ext, size: st.Size()}
	return nil
}

// Drop is drop(hash): the file goes, answering whether there was one.
func (s *Store) Drop(hash string) bool {
	f, ok := s.files[hash]
	if !ok {
		return false
	}
	delete(s.files, hash)
	_ = os.Remove(s.pathOf(hash, f.ext))
	return true
}

// BytesOf is bytesOf(owner): the bytes of the files a person's items name (removed ones
// excepted), each file once.
func (s *Store) BytesOf(owner string) int64 {
	seen := map[string]bool{}
	var n int64
	for _, it := range core.Records(s.items) {
		if core.Str(it, "owner") != owner || core.Str(it, "status") == "removed" || core.Str(it, "status") == "withdrawn" {
			continue
		}
		for _, h := range core.List(it, "media") {
			hs, _ := h.(string)
			if seen[hs] {
				continue
			}
			seen[hs] = true
			n += s.files[hs].size
		}
	}
	return n
}

// Sweep is sweep({graceDays}): the shared folder's own GC. A file goes when no live, pending or
// hidden item names it, and no item withdrawn within the grace either (someone may share it
// again tomorrow). Answers how many were removed.
func (s *Store) Sweep(graceDays float64) int {
	keep := map[string]bool{}
	cut := s.now() - graceDays*dayMs
	for _, it := range core.Records(s.items) {
		status := core.Str(it, "status")
		holds := status == "live" || status == "pending" || status == "hidden" ||
			(status == "withdrawn" && core.Num(it, "updatedAt") >= cut)
		if holds {
			for _, h := range core.List(it, "media") {
				if hs, ok := h.(string); ok {
					keep[hs] = true
				}
			}
		}
	}
	removed := 0
	for _, h := range keysOf(s.files) {
		if !keep[h] && s.Drop(h) {
			removed++
		}
	}
	return removed
}

// RemoveUser is library.removeUser (routes.js, called from server.js's removeAccount): what they
// shared stops being shared, the files nobody else holds go now, and copies others took stay
// theirs.
func (s *Store) RemoveUser(uid string) {
	theirs := map[string]bool{}
	s.Batch(func(items core.Arr) {
		for _, it := range core.Records(items) {
			if core.Str(it, "owner") == uid {
				if st := core.Str(it, "status"); st != "removed" && st != "withdrawn" {
					it["status"] = "withdrawn"
				}
				for _, h := range core.List(it, "media") {
					if hs, ok := h.(string); ok {
						theirs[hs] = true
					}
				}
				// The hashes stay (they say nothing about anyone): an admin can still remove a
				// reported item, which blocks those bytes and takes the importers' copies.
				it["ownerGone"] = true
				it["updatedAt"] = core.NowMs()
				it["payload"] = core.Obj{}
				it["title"] = ""
				it["desc"] = ""
				it["src"] = nil
			}
			if importers := core.List(it, "importers"); containsString(importers, uid) {
				kept := core.Arr{}
				for _, x := range importers {
					if x != uid {
						kept = append(kept, x)
					}
				}
				it["importers"] = kept
			}
			if copies, ok := it["copies"].(map[string]any); ok {
				delete(copies, uid)
			}
			anonymiseReports(it, uid)
		}
	})
	// A file someone else shared too (the same bytes) stays for their item.
	held := map[string]bool{}
	for _, it := range core.Records(s.items) {
		if core.Str(it, "owner") == uid || core.Str(it, "status") == "removed" {
			continue
		}
		for _, h := range core.List(it, "media") {
			if hs, ok := h.(string); ok {
				held[hs] = true
			}
		}
	}
	for h := range theirs {
		if !held[h] {
			s.Drop(h)
		}
	}
}

func anonymiseReports(it core.Obj, uid string) {
	reports := core.List(it, "reports")
	mine := false
	for _, r := range reports {
		if rec, ok := r.(core.Obj); ok && core.Str(rec, "by") == uid {
			mine = true
			break
		}
	}
	if !mine {
		return
	}
	for _, r := range reports {
		if rec, ok := r.(core.Obj); ok && core.Str(rec, "by") == uid {
			rec["by"] = nil
		}
	}
}

func keysOf(m map[string]fileSize) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

// instance is the one store, made at start exactly as server.js makes libStore at module load.
var instance *Store

// Default is the shared library store. It is nil before core.OnStart has run (as media.Default
// is): the routes unit checks the library's switch before it reaches for it.
func Default() *Store { return instance }

func init() {
	core.OnStart(func() error {
		s, err := NewStore(Options{Dir: core.Path("shared")})
		if err != nil {
			return err
		}
		instance = s
		if LibraryConfig().On {
			// The shared folder's hourly GC. The JS starts the interval on load; the grace is
			// read once, and no pass runs at boot.
			graceDays := LibraryConfig().GraceDays
			go func() {
				t := time.NewTicker(3600000 * time.Millisecond)
				defer t.Stop()
				for range t.C {
					core.Locked(func() {
						if n := instance.Sweep(graceDays); n > 0 {
							log.Printf("library: swept %d unshared file(s)", n)
						}
					})
				}
			}()
		}
		return nil
	})
	core.OnRemoveUser(func(uid string) {
		if instance != nil {
			instance.RemoveUser(uid)
		}
	})
}

// containsString is a decoded list holding want, by string equality.
func containsString(list core.Arr, want string) bool {
	for _, v := range list {
		if s, ok := v.(string); ok && s == want {
			return true
		}
	}
	return false
}
